import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

await import('./alias.ts');

const nothing = () => undefined;
class Box {}
const nodeOf = (name: string): Record<string, unknown> =>
  Object.assign(new Box(), {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    ...Object.fromEntries(['addEventListener', 'removeEventListener', 'appendChild', 'insertBefore', 'removeChild'].map((what) => [what, nothing]))
  });
const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null };
Object.assign(page, { documentElement: nodeOf('html'), body: nodeOf('body') });

const heard = new EventTarget();
const removeHeard = heard.removeEventListener.bind(heard);
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  Element: Box,
  HTMLElement: Box,
  HTMLIFrameElement: class {},
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: (type: string, listener: () => void, how?: boolean) => removeHeard(type, listener, how ? { capture: true } : undefined)
});

const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { usePressGuard } = await import('../src/shared-components/about/usePressGuard.ts');

type Hook = ReturnType<typeof usePressGuard>;
let now = 0;
let hook: Hook;
let root: ReturnType<typeof createRoot>;
function Editor({ take }: { take: (hook: Hook) => void }) {
  take(usePressGuard());
  return null;
}
const take = (drawn: Hook) => void (hook = drawn);

const made = (type: string, about: object, at: number) => {
  const e = Object.assign(new Event(type, { cancelable: true }), about);
  Object.defineProperty(e, 'timeStamp', { value: at });
  return e;
};
const drawn = <T,>(native: Event, about: object) => ({ ...about, timeStamp: native.timeStamp || Date.now(), preventDefault: nothing }) as T;

const FINGER = { pointerType: 'touch' };
const down = (at: number) => hook.on.onPointerDown(drawn(made('pointerdown', FINGER, at), FINGER));
const up = (at: number) => heard.dispatchEvent(made('pointerup', FINGER, at));
const click = (at: number, detail = 1) => hook.take(drawn(made('click', { detail }, at), { detail }), detail);
const tap = (at: number) => {
  down(at);
  up(at + 40);
  return click(at + 41);
};
const savedAfterRetry = () => {
  hook.setFailed(true);
  down(1000);
  now = 1300;
  hook.setFailed(false);
};

beforeEach(() => {
  now = 1000;
  mock.method(performance, 'now', () => now);
  root = createRoot(nodeOf('div') as unknown as Element);
  flushSync(() => root.render(createElement(Editor, { take })));
});
afterEach(() => {
  flushSync(() => root.unmount());
  mock.restoreAll();
});

for (const failed of [false, true])
  test(`a double tap the page hears more than half a second apart ${failed ? 'retries' : 'publishes'} once`, () => {
    if (failed) hook.setFailed(true);
    down(1000);
    up(1040);
    now = 1900;
    down(1080);
    up(1120);
    assert.equal(click(1121, 2), failed ? 'retry' : 'go');
    assert.equal(click(1122, 2), null);
  });

test('a tap soon after a failed press that was freed counts, however late the page hears it', () => {
  assert.equal(tap(1000), 'go');
  now = 1100;
  hook.setFailed(true);
  hook.free();
  hook.setFailed(false);
  now = 2000;
  down(1300);
  up(1340);
  assert.equal(click(1341, 2), 'go');
});

test('a press made inside the clear second and heard after it does not publish', () => {
  savedAfterRetry();
  now = 2000;
  up(2000);
  assert.equal(click(2000), null);
  now = 3500;
  assert.equal(tap(2200), null);
});

test('a press made past the clear second and heard together with the lift publishes', () => {
  savedAfterRetry();
  now = 4000;
  up(2000);
  assert.equal(click(2000), null);
  assert.equal(tap(3010), 'go');
});

test('a key let go long before the page hears it starts the clear second when it was let go', () => {
  const key = { key: 'Enter', repeat: false };
  const enter = (at: number) => {
    hook.on.onKeyDown(drawn(made('keydown', key, at), key));
    return click(at, 0);
  };
  hook.setFailed(true);
  assert.equal(enter(1000), 'retry');
  now = 1300;
  hook.setFailed(false);
  now = 3500;
  heard.dispatchEvent(made('keyup', key, 1500));
  assert.equal(enter(2510), 'go');
});

test('leaving the window starts the clear second when it was left', () => {
  savedAfterRetry();
  now = 4000;
  heard.dispatchEvent(made('blur', {}, 2000));
  assert.equal(tap(3010), 'go');
});

for (const [name, stamp] of [
  ['of zero', () => 0],
  ['that runs ahead', () => now + 1e9]
] as const)
  test(`a press with a time ${name} counts from when the page hears it`, () => {
    assert.equal(tap(stamp()), 'go');
    savedAfterRetry();
    now = 2000;
    up(stamp());
    assert.equal(click(stamp()), null);
    now = 2500;
    assert.equal(tap(stamp()), null);
    now = 3600;
    assert.equal(tap(stamp()), 'go');
  });
