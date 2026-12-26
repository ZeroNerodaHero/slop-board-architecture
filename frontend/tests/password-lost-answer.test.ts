import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

await import('./alias.ts');

const OLD = 'teapot42!';
const NOW = 'kettle7!';
const TRIES = 10;

type Sent = { old: string; new: string };
type Path = 'through' | 'answer lost' | 'never sent' | 'gateway' | 'stuck';

let real: string | null = OLD;
let tries = 0;
let sent: Sent[] = [];
let paths: Path[] = [];

const says = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });

function saves(body: Sent): Response {
  if (real !== null) {
    tries += 1;
    if (tries > TRIES) return says(429, 'too many tries. wait 15 minutes');
    if (body.old !== real) return says(403, 'wrong password');
    tries = 0;
  }
  real = body.new;
  return new Response(null, { status: 204 });
}

const window = { addEventListener: () => undefined, location: { href: 'http://localhost/' } };
const document = { visibilityState: 'visible', addEventListener: () => undefined };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', sendBeacon: () => true } });
Object.assign(globalThis, { window, document, location: new URL('http://localhost/'), __BUILD__: 'test' });

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  assert.equal(String(input), '/api/password');
  const body = JSON.parse(String(init?.body)) as Sent;
  sent.push(body);
  const path = paths.shift() ?? 'through';
  if (path === 'never sent') throw new TypeError('Failed to fetch');
  if (path === 'stuck') return new Promise<Response>((_, stop) => init?.signal?.addEventListener('abort', () => stop(init.signal!.reason)));
  const answer = saves(body);
  if (path === 'answer lost') throw new TypeError('Failed to fetch');
  return path === 'gateway' ? new Response('<html></html>', { status: 502 }) : answer;
}) as typeof fetch;

const { accountAtom, askPassword, hasPasswordAtom, meAtom, passwordBusyAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { messageOf } = await import('../src/infra/api.ts');
const { store } = await import('../src/infra/store.ts');

const press = async (old: string, next: string, unsure = false) => {
  const answer = await askPassword(old, next, unsure);
  return answer.ok ? { said: 'changed', unsure: false } : { said: messageOf(answer.err), unsure: answer.unsure === true };
};

beforeEach(() => {
  [real, tries, sent, paths] = [OLD, 0, [], []];
  store.set(meAtom, 'ann');
  store.set(hasPasswordAtom, true);
});

for (const path of ['answer lost', 'gateway'] as const) {
  test(`saved, but the answer is gone (${path}): it asks once and says changed`, async () => {
    paths = [path];
    assert.deepEqual(await press(OLD, NOW), { said: 'changed', unsure: false });
    assert.equal(real, NOW);
    assert.deepEqual(sent, [{ old: OLD, new: NOW }, { old: NOW, new: NOW }]);
    assert.equal(tries, 0);
    assert.equal(store.get(passwordBusyAtom), false);
  });
}

test('saved, and the question is lost too: the next press says changed', async () => {
  paths = ['answer lost', 'never sent'];
  const first = await press(OLD, NOW);
  assert.deepEqual(first, { said: 'could not reach the server', unsure: true });
  assert.deepEqual(await press(OLD, NOW, first.unsure), { said: 'changed', unsure: false });
  assert.equal(sent.length, 4);
  assert.equal(tries, 0);
});

test('a first password whose answer is gone is told as set', async () => {
  real = null;
  store.set(hasPasswordAtom, false);
  paths = ['answer lost'];
  assert.equal((await press('', NOW)).said, 'changed');
  assert.equal(store.get(hasPasswordAtom), true);
});

test('never sent: nothing changed, and the next press works', async () => {
  paths = ['never sent', 'never sent'];
  const first = await press(OLD, NOW);
  assert.deepEqual(first, { said: 'could not reach the server', unsure: true });
  assert.equal(real, OLD);
  assert.equal(tries, 0);
  assert.equal((await press(OLD, NOW, first.unsure)).said, 'changed');
  assert.equal(sent.length, 3);
});

test('an answer is never asked about', async () => {
  assert.deepEqual(await press('nope 1!', NOW), { said: 'wrong password', unsure: false });
  assert.equal(sent.length, 1);
  tries = TRIES;
  assert.deepEqual(await press(OLD, NOW), { said: 'too many tries. wait 15 minutes', unsure: false });
  assert.equal(sent.length, 2);
});

test('one lost answer costs at most two tries, however often a wrong one is pressed', async () => {
  paths = ['never sent'];
  let unsure = false;
  for (let i = 0; i < 6; i += 1) unsure = (await press('nope 1!', NOW, unsure)).unsure;
  assert.equal(sent.length, 6 + 2);
  assert.equal(tries, 5 + 2);
  assert.equal((await press(OLD, NOW, unsure)).said, 'changed');
  assert.equal(tries, 0);
});

test('a question refused by the limit is asked again later', async () => {
  paths = ['answer lost', 'never sent'];
  const first = await press(OLD, NOW);
  tries = TRIES - 1;
  const second = await press(OLD, NOW, first.unsure);
  assert.deepEqual(second, { said: 'wrong password', unsure: true });
  tries = 0;
  assert.equal((await press(OLD, NOW, second.unsure)).said, 'changed');
});

test('a question that gets no answer ends after ten seconds', async () => {
  const waits: number[] = [];
  const limit = mock.method(AbortSignal, 'timeout', (ms: number) => {
    waits.push(ms);
    return AbortSignal.abort(new DOMException('late', 'TimeoutError'));
  });
  paths = ['answer lost', 'never sent'];
  assert.equal((await press(OLD, NOW)).unsure, true);
  limit.mock.restore();
  assert.deepEqual(waits, [10_000]);
});

test('another account is never asked about this one', async () => {
  const before = store.get(accountAtom);
  paths = ['answer lost'];
  const asked = askPassword(OLD, NOW, false);
  store.set(meAtom, 'bob');
  const answer = await asked;
  assert.notEqual(store.get(accountAtom), before);
  assert.equal(answer.ok, false);
  assert.equal(sent.length, 1);
});
