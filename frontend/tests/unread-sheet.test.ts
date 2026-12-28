import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

await import('./alias.ts');

const SHEET = 'about-status-notice';
const nothing = () => undefined;
class Box {
  id = SHEET;
  matches = () => false;
  closest = () => null;
}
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
  HTMLTextAreaElement: class {},
  CSS: { escape: (text: string) => text },
  HTMLInputElement: class {},
  matchMedia: () => ({ matches: true, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: (type: string, listener: () => void, how?: boolean) => removeHeard(type, listener, how ? { capture: true } : undefined)
});

const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { SAME_PRESS_MS } = await import('../src/infra/press-row.ts');
const { useUnreadSheet } = await import('../src/shared-components/about/useUnreadSheet.ts');

let now = 0;
let keeps: ReturnType<typeof useUnreadSheet>;
let root: ReturnType<typeof createRoot>;
type Take = (hook: typeof keeps) => void;
function Sheet({ up, take }: { up: boolean; take: Take }) {
  take(useUnreadSheet(SHEET, true, up));
  return null;
}
const take: Take = (hook) => void (keeps = hook);
const draw = (up: boolean) => flushSync(() => root.render(createElement(Sheet, { up, take })));
const tell = (type: string, about: object = {}, at = now, id = SHEET) => {
  const e = Object.assign(new Event(type, { cancelable: true }), about);
  Object.defineProperty(e, 'timeStamp', { value: at });
  Object.defineProperty(e, 'target', { value: Object.assign(new Box(), { id }) });
  heard.dispatchEvent(e);
  return e.defaultPrevented;
};
const down = (at = now) => tell('pointerdown', { clientX: 190, clientY: 90 }, at);
const enter = (at = now) => tell('keydown', { key: 'Enter', repeat: false }, at);
const ignoredTap = () => {
  now += 100;
  down();
  assert.equal(keeps('press'), true, 'the tap is ignored');
};

beforeEach(() => {
  now = 1000;
  mock.method(performance, 'now', () => now);
  root = createRoot(nodeOf('div') as unknown as Element);
  draw(false);
  draw(true);
});
afterEach(() => {
  flushSync(() => root.unmount());
  mock.restoreAll();
});

test('an ignored tap leaves the focus on the sheet, a tap that counts does not hold it', () => {
  ignoredTap();
  assert.equal(tell('mousedown'), true);
  tell('click');
  now += SAME_PRESS_MS + 1;
  down();
  assert.equal(tell('mousedown'), false);
});

for (const end of ['click', 'pointercancel']) {
  test(`enter on ok counts after an ignored tap that ended in a ${end}`, () => {
    ignoredTap();
    tell(end);
    now += SAME_PRESS_MS + 1;
    assert.equal(enter(), false);
    assert.equal(keeps('press'), false);
  });
}

const shownAgain = () => {
  draw(false);
  now += 5000;
  const pressed = now;
  down(pressed);
  tell('click');
  now += 60;
  draw(true);
  return pressed;
};

test('a double tap the page hears late is still a double tap', () => {
  const pressed = shownAgain();
  now += 900;
  down(pressed + 250);
  assert.equal(keeps('press'), true);
});

test('two slow taps the page hears at once count', () => {
  const pressed = shownAgain();
  now = pressed + 5000;
  down(pressed + 4000);
  assert.equal(keeps('press'), false);
});

test('a press made before the sheet stood does not count, however late the page hears it', () => {
  draw(false);
  now += 5000;
  const pressed = now;
  now += 700;
  draw(true);
  now += 40;
  assert.equal(enter(pressed), true);
  down(pressed + 10);
  assert.equal(keeps('press'), true);
});

test('a tap beside the sheet as it comes does not count, in the sheet or in the room around it, a tap on ok does', () => {
  const tapped = (id: string) => {
    draw(false);
    now += 5000;
    draw(true);
    now += SAME_PRESS_MS - 1;
    tell('pointerdown', { clientX: 190, clientY: 90 }, now, id);
    return keeps('press');
  };
  assert.deepEqual([tapped(SHEET), tapped(`${SHEET}-room`), tapped(`${SHEET}-ok`)], [true, true, false]);
});

test('a letter typed twice in a field as the sheet comes is written twice', () => {
  const typed = (key: string) => {
    const e = Object.assign(new Event('keydown', { cancelable: true }), { key, repeat: true });
    Object.defineProperty(e, 'timeStamp', { value: now });
    Object.defineProperty(e, 'target', { value: Object.assign(new Box(), { isContentEditable: true, closest: () => null }) });
    heard.dispatchEvent(e);
    return e.defaultPrevented;
  };
  assert.deepEqual([typed('l'), typed('l'), enter()], [false, false, false]);
});
