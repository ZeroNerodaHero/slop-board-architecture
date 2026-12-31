import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { runInNewContext } from 'node:vm';

const reports: { kind: string; message: string; stack?: string }[] = [];
const heard = new Map<string, (e: object) => void>();
let now = 1_000_000;
mock.method(Date, 'now', () => now);
Object.assign(globalThis, { location: new URL('http://local/board'), addEventListener: (type: string, fn: (e: object) => void) => heard.set(type, fn) });
Object.defineProperty(navigator, 'sendBeacon', { value: (_path: string, body: string) => !!reports.push(JSON.parse(body)) });

const { installReporting } = await import('../src/infra/report.ts');
installReporting();

beforeEach(() => {
  now += 60_000;
  reports.length = 0;
});

const elsewhere = (code: string): unknown => runInNewContext(code);

function rejected(reason: unknown): string {
  now += 60_000;
  heard.get('unhandledrejection')!({ reason });
  const last = reports.at(-1);
  assert.equal(last?.kind, 'rejection');
  return last.message;
}

test('an error made in another frame says its kind and message, not {}', () => {
  assert.equal(rejected(elsewhere("new TypeError('Cannot redefine property: ethereum')")), 'TypeError: Cannot redefine property: ethereum');
  assert.equal(rejected(elsewhere("new Error('')")), 'Error');
});

test('a thing that prints as {} says what it is and nothing it holds', () => {
  assert.equal(rejected(new Map([['a', 'my words']])), 'Map');
  assert.equal(rejected({}), 'Object');
  assert.equal(rejected(Object.create(null)), 'Object');
  class Refusal {
    #why = 'my words';
    get message() {
      return this.#why;
    }
  }
  assert.equal(rejected(new Refusal()), 'Refusal');
  assert.equal(rejected(new File(['my words'], 'my letter.txt')), 'File');
});

test('quoted words, addresses and long keys stay out of a foreign message', () => {
  const says = (message: string) => rejected(elsewhere(`new Error(${JSON.stringify(message)})`));
  assert.equal(says('Unexpected token, "my secret words"... is not valid JSON'), 'Error: Unexpected token, …... is not valid JSON');
  assert.equal(says("'my words' is not a selector, can't go on"), "Error: … is not a selector, can't go on");
  assert.equal(says('no answer from https://ann:pw@site.example/in/abc?token=s3cret#key now'), 'Error: no answer from https://site.example now');
  assert.equal(says('chrome-extension://abcdefghijklmnop/in.js failed'), 'Error: chrome-extension://abcdefghijklmnop failed');
  assert.equal(says('lost /invite/abc and data:text/plain,words and ann@site.example'), 'Error: lost … and … and …');
  assert.equal(says(`bad key ${'k'.repeat(40)}`), 'Error: bad key …');
  assert.equal(says('an open "quote that never ends'), 'Error: an open …');
});

let loads = 0;
async function foreign(message: string, code = `new Error(${JSON.stringify(message)})`): Promise<string> {
  const fresh = await import(`../src/infra/report.ts?load=${++loads}`);
  fresh.report('soft', elsewhere(code));
  return reports.at(-1)!.message.replace(/^Error: /, '');
}

test('quotes inside quoted words let none of them out', async () => {
  const parse = await foreign('', `(() => { try { JSON.parse('say "meet bob at nine" now'); } catch (e) { return e; } })()`);
  assert.match(parse, /^SyntaxError: Unexpected token …/);
  assert.doesNotMatch(parse, /say|meet|bob/);
  assert.equal(await foreign("'my friend isn't at home today' is no name"), '… is no name');
  assert.equal(await foreign("can't read 'my \"own\" words' or `more` here, don't ask"), "can't read … here, don't ask");
});

test('every kind of quote mark is known', async () => {
  for (const [open, close] of ['‘’', '‚‘', '„“', '“”', '””', '«»', '»«', '‹›', '「」', '´´', '``', '""', "''"]) {
    assert.equal(await foreign(`bad ${open}my words${close} here`), 'bad … here');
    assert.equal(await foreign(`bad ${open}my words`), 'bad …');
  }
  assert.equal(await foreign('can’t go on'), 'can’t go on');
});

test('short keys stay out', async () => {
  const keys = ['abcdefghijklmnopqrstuvwx', 'AIzaSyA-12345678901234', 'AKIAIOSFODNN7EXAMPLE', 'JBSWY3DPEHPK3PXP', 'xKqTzWvBnMrLpQsD', '9f86d081884c7d65', 'a1b2-c3d4-e5f6-g7h8'];
  for (const word of keys) assert.equal(await foreign(`bad ${word} here`), 'bad … here');
});

test('IP addresses stay out', async () => {
  const ips = ['192.168.1.20', '10.0.0.1:3000', 'http://10.0.0.1:3000/in', '2001:db8::1', '[::1]:80', '2001:db8:0:0:1:0:0:1', 'fe80::1'];
  for (const word of ips) assert.equal(await foreign(`bad ${word} here`), 'bad … here');
});

test('names from code stay', async () => {
  const names =
    'ethereum addEventListener getOwnPropertyDescriptor getElementById unhandledrejection lostpointercapture requestAnimationFrame RTCPeerConnection XMLHttpRequest createObjectURL BigUint64Array Uint8ClampedArray WebGL2RenderingContext uniformMatrix3x2fv QUOTA_EXCEEDED_ERR x-requested-with app.js:120:15 131.0.6778.86 -32603';
  for (const name of names.split(' ')) assert.equal(await foreign(`lost ${name} here`), `lost ${name} here`);
});

test('a huge foreign message is quick and shows no piece of a cut key', async () => {
  const began = performance.now();
  for (const piece of ['"', "'", "a'", 'a', 'aB', '1', '1.', 'a:', '://', 'a://@', ' ', '-']) await foreign(`x${piece.repeat(100_000)}`);
  const took = performance.now() - began;
  assert.ok(took < 2000, `${took} ms`);
  assert.equal(await foreign(`lost https://ann:${'pw'.repeat(400)}@site.example/in and https://site.example/${'in/'.repeat(400)}`), 'lost … and https://site.example');
  assert.equal(await foreign(`${'k'.repeat(490)} Zq8${'v7'.repeat(20)}`), '… …');
});

test('a long foreign message is cut', () => {
  const said = rejected(elsewhere(`new Error('so many words '.repeat(5000))`));
  assert.ok(said.startsWith('Error: so many words so many'));
  assert.ok(said.length <= 130, `${said.length} letters`);
});

test('what was readable before is sent as before', () => {
  assert.equal(rejected(new Error('ours, "as it is"')), 'ours, "as it is"');
  assert.equal(rejected('just words'), 'just words');
  assert.equal(rejected({ code: 4001, token: 's3cret' }), '{"code":4001,"token":"…"}');
  assert.equal(rejected(undefined), 'undefined');
  assert.equal(rejected([]), '[]');
});

class WindowError extends Event {
  error: unknown;
  message: string;
  filename = '';
  lineno = 0;
  colno = 0;
  constructor(message: string, error: unknown = null) {
    super('error');
    this.message = message;
    this.error = error;
  }
}

function broke(message: string, error?: unknown): string[] {
  now += 60_000;
  const before = reports.length;
  heard.get('error')!(new WindowError(message, error));
  return reports.slice(before).map((r) => `${r.kind}: ${r.message}`);
}

test('a size watcher that goes on in the next frame is no error, every other one is sent', () => {
  const own = globalThis.ErrorEvent;
  Object.assign(globalThis, { ErrorEvent: WindowError });
  try {
    assert.deepEqual(broke('ResizeObserver loop completed with undelivered notifications.'), []);
    assert.deepEqual(broke('ResizeObserver loop limit exceeded'), []);
    assert.deepEqual(broke('Script error.'), ['error: Script error.']);
    assert.deepEqual(broke('ResizeObserver is not defined'), ['error: ResizeObserver is not defined']);
    assert.deepEqual(broke('Uncaught Error: boom', new Error('boom')), ['error: boom']);
    assert.deepEqual(broke('Uncaught Error: ResizeObserver loop of ours', new Error('ResizeObserver loop of ours')), ['error: ResizeObserver loop of ours']);
  } finally {
    Object.assign(globalThis, { ErrorEvent: own });
  }
});
