import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { runInNewContext } from 'node:vm';

const reports: { kind: string; message: string; stack?: string }[] = [];
const heard = new Map<string, (e: object) => void>();
let now = 1_000_000;
mock.method(Date, 'now', () => now);
Object.assign(globalThis, { __BUILD__: 'b1', location: new URL('http://local/board'), addEventListener: (type: string, fn: (e: object) => void) => heard.set(type, fn) });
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
