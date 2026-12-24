import './alias.ts';

import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

mock.timers.enable({ apis: ['setTimeout'] });

const GRACE = 150;
const LOCK = 'data-kbd-lock';
const attrs = new Set<string>();
const vars = new Map<string, string>();
const frames = new Map<number, () => void>();
let framed = 0;

class Element extends EventTarget {
  closest() {
    return null;
  }
}
class HTMLElement extends Element {
  isContentEditable = false;
  parentElement = null;
}
class HTMLInputElement extends HTMLElement {
  type = 'text';
  readOnly = false;
  disabled = false;
}
class HTMLTextAreaElement extends HTMLElement {}

const body = new HTMLElement();
const doc = Object.assign(new EventTarget(), {
  body,
  activeElement: body as HTMLElement,
  documentElement: {
    style: { setProperty: (name: string, value: string) => vars.set(name, value), removeProperty: (name: string) => vars.delete(name) },
    setAttribute: (name: string) => {
      attrs.add(name);
      if (name === LOCK) view.scrollY = 0;
    },
    removeAttribute: (name: string) => attrs.delete(name),
    toggleAttribute: (name: string, on: boolean) => (on ? attrs.add(name) : attrs.delete(name))
  }
});
const locked = () => attrs.has(LOCK);
const view = Object.assign(new EventTarget(), {
  innerHeight: 844,
  innerWidth: 390,
  scrollY: 0,
  visualViewport: null,
  history: { scrollRestoration: 'auto' },
  matchMedia: () => Object.assign(new EventTarget(), { matches: true }),
  scrollTo: (to: number | { top: number }, y?: number) => {
    if (!locked()) view.scrollY = typeof to === 'number' ? (y ?? 0) : to.top;
  },
  setTimeout: (...of: Parameters<typeof setTimeout>) => setTimeout(...of),
  clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id)
});
const place = { pathname: '/groups' };

Object.assign(globalThis, {
  window: view,
  document: doc,
  location: place,
  Element,
  HTMLElement,
  HTMLInputElement,
  HTMLTextAreaElement,
  MutationObserver: class {
    observe() {}
    disconnect() {}
  },
  requestAnimationFrame: (run: () => void) => (frames.set(++framed, run), framed),
  cancelAnimationFrame: (id: number) => frames.delete(id)
});

const { installMobileKeyboard } = await import('../src/infra/keyboard.ts');
const { landScroll, trackScroll } = await import('../src/infra/scroll-memory.ts');
installMobileKeyboard();

type Track = Parameters<typeof trackScroll>[0];
type Routed = Track['state'];
const spot = (pathname: string, key: string) => ({ pathname, search: '', hash: '', state: null, key });
let moved: (state: Routed) => void = () => {};
trackScroll({ state: { location: spot('/groups', 'start'), historyAction: 'POP' }, subscribe: (fn) => (moved = fn) });

const tell = (type: string, target: HTMLElement) => doc.dispatchEvent(Object.defineProperty(new Event(type), 'target', { value: target }));
function frame() {
  const now = [...frames.values()];
  frames.clear();
  now.forEach((run) => run());
}
function settle(ms: number) {
  for (let past = 0; past < ms; past += 10) {
    mock.timers.tick(10);
    frame();
  }
}
function type() {
  const box = new HTMLInputElement();
  doc.activeElement = box;
  tell('focusin', box);
  settle(20);
}
function leaveBox() {
  const box = doc.activeElement;
  doc.activeElement = body;
  if (box !== body) tell('focusout', box);
}
function ask(pathname: string, key: string, historyAction: Routed['historyAction']) {
  place.pathname = pathname;
  moved({ location: spot(pathname, key), historyAction });
}
function go(pathname: string, key: string, historyAction: Routed['historyAction']) {
  ask(pathname, key, historyAction);
  landScroll(key, () => ({ y: 0, final: true }));
}
const drawnAt = () => 0 - (locked() ? Number.parseInt(vars.get('--lock-y') ?? '0', 10) : view.scrollY);

let nth = 0;
let home = '';
beforeEach(() => {
  leaveBox();
  settle(GRACE + 50);
  home = `home${++nth}`;
  go('/groups', home, 'PUSH');
  settle(100);
  view.scrollTo(0, 900);
  assert.equal(drawnAt(), -900);
});

test('a page opened from a search box is drawn from its top at once', () => {
  type();
  assert.equal(drawnAt(), -900);
  go('/groups/art', `group${nth}`, 'PUSH');
  assert.equal(locked(), true);
  assert.equal(drawnAt(), 0);
  leaveBox();
  settle(GRACE + 50);
  assert.equal(drawnAt(), 0);
});

test('the page behind the search stays still until the next page is there', () => {
  type();
  ask('/groups/art', `group${nth}`, 'PUSH');
  assert.equal(drawnAt(), -900);
  landScroll(`group${nth}`, () => ({ y: 0, final: true }));
  assert.equal(drawnAt(), 0);
});

test('back from a page opened from a search box returns to the reading place', () => {
  type();
  go('/profile/zed', `person${nth}`, 'PUSH');
  leaveBox();
  settle(GRACE + 50);
  assert.equal(drawnAt(), 0);
  go('/groups', home, 'POP');
  settle(100);
  assert.equal(drawnAt(), -900);
});

test('back while the search box still holds the page returns to the reading place', () => {
  type();
  go('/groups/art', `group${nth}`, 'PUSH');
  leaveBox();
  settle(50);
  assert.equal(locked(), true);
  go('/groups', home, 'POP');
  settle(GRACE + 50);
  assert.equal(locked(), false);
  assert.equal(drawnAt(), -900);
});

test('a page left while typing further down does not hand its place to the next one', () => {
  type();
  go('/profile/zed', `person${nth}`, 'PUSH');
  go('/groups', home, 'POP');
  leaveBox();
  settle(GRACE + 100);
  assert.equal(drawnAt(), -900);
  go('/profile/zed', `person${nth}`, 'POP');
  settle(100);
  assert.equal(drawnAt(), 0);
});

test('typing that ends on the same page leaves it where it was', () => {
  type();
  leaveBox();
  settle(GRACE + 50);
  assert.equal(locked(), false);
  assert.equal(drawnAt(), -900);
});

test('an address that is replaced while typing leaves the page where it is', () => {
  type();
  go('/groups/', `slash${nth}`, 'REPLACE');
  assert.equal(drawnAt(), -900);
});
