import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

await import('./alias.ts');

const heard = new EventTarget();
const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  __BUILD__: 'test',
  location: new URL('http://localhost/'),
  localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
});

const { ApiError } = await import('../src/infra/api.ts');
const { askAgain } = await import('../src/infra/ask-again.ts');

const TRIES = 5;
let asks = 0;
let answers: 'down' | 'refused' | 'ok' = 'down';
const asker = (tries?: number, givenBack?: number) => {
  const again = askAgain(ask, () => true, tries, givenBack);
  function ask() {
    asks += 1;
    again.asking();
    if (answers === 'ok') again.stop();
    else again.missed(answers === 'down' ? new Error('cut') : new ApiError('slow down', 429, { retry_after: 20 }));
  }
  return { again, ask };
};
const pass = (seconds: number) => {
  const before = asks;
  for (let i = 0; i < seconds * 10; i++) mock.timers.tick(100);
  return asks - before;
};
const comeBack = () => {
  page.dispatchEvent(new Event('visibilitychange'));
  heard.dispatchEvent(new Event('focus'));
};

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
  asks = 0;
  answers = 'down';
});
afterEach(() => mock.timers.reset());

test('after the last try every return asks once, however many events it brings', () => {
  const { again, ask } = asker(TRIES);
  ask();
  pass(600);
  assert.equal(asks, TRIES);
  for (let i = 0; i < 3; i++) {
    comeBack();
    comeBack();
    assert.equal(pass(600), 1);
  }
  again.stop();
});

test('a return while a refusal still holds waits for its end and asks once', () => {
  const { again, ask } = asker(TRIES);
  ask();
  pass(600);
  answers = 'refused';
  comeBack();
  assert.equal(pass(1), 1);
  comeBack();
  assert.equal(pass(10), 0);
  comeBack();
  assert.equal(pass(600), 1);
  again.stop();
});

test('an asker that gets two tries back asks twice on every return, however many events it brings', () => {
  const { again, ask } = asker(TRIES, 2);
  ask();
  pass(600);
  assert.equal(asks, TRIES);
  for (let i = 0; i < 3; i++) {
    comeBack();
    comeBack();
    assert.equal(pass(1), 1);
    assert.equal(pass(600), 1);
  }
  again.stop();
});

test('the second ask of a return waits until the refusal of the first is over', () => {
  const { again, ask } = asker(TRIES, 2);
  ask();
  pass(600);
  answers = 'refused';
  comeBack();
  assert.equal(pass(1), 1);
  assert.equal(pass(19), 0);
  assert.equal(pass(600), 1);
  again.stop();
});

test('an ask that succeeds after the last try starts the count anew', () => {
  const { again, ask } = asker(TRIES);
  ask();
  pass(600);
  answers = 'ok';
  comeBack();
  assert.equal(pass(600), 1);
  assert.equal(again.missing(), false);
  comeBack();
  assert.equal(pass(600), 0);
  answers = 'down';
  asks = 0;
  ask();
  pass(600);
  assert.equal(asks, TRIES);
  again.stop();
});

test('a return before the last try still starts the short waits again', () => {
  const { again, ask } = asker(10);
  ask();
  while (asks < 7) pass(1);
  comeBack();
  assert.equal(pass(600), 7);
  again.stop();
});

test('without a last try a return asks at once and the asks go on', () => {
  const { again, ask } = asker();
  ask();
  pass(600);
  comeBack();
  assert.equal(pass(1), 1);
  assert.ok(pass(600) > 10);
  again.stop();
});
