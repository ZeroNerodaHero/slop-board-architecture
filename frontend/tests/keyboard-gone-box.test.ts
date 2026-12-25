import './alias.ts';

import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

mock.timers.enable({ apis: ['setTimeout'] });

const GRACE = 150;
const LOCK = 'data-kbd-lock';
const watchers = new Set<Watcher>();
const attrs = new Map<string, string>();
const vars = new Map<string, string>();
const frames: (() => void)[] = [];
const scrolls: number[] = [];

class Watcher {
  on = false;
  changed: () => void;
  constructor(changed: () => void) {
    this.changed = changed;
  }
  observe() {
    this.on = true;
    watchers.add(this);
  }
  disconnect() {
    this.on = false;
  }
}

class Element extends EventTarget {
  isConnected = true;
  closest() {
    return null;
  }
}
class HTMLElement extends Element {
  isContentEditable = false;
  parentElement = null;
}
class HTMLInputElement extends HTMLElement {}
class HTMLTextAreaElement extends HTMLElement {
  readOnly = false;
  disabled = false;
}

const body = new HTMLElement();
const root = {
  style: { setProperty: (name: string, value: string) => vars.set(name, value), removeProperty: (name: string) => vars.delete(name) },
  setAttribute: (name: string, value: string) => attrs.set(name, value),
  removeAttribute: (name: string) => attrs.delete(name),
  toggleAttribute: (name: string, on: boolean) => (on ? attrs.set(name, '') : attrs.delete(name))
};
const doc = Object.assign(new EventTarget(), { documentElement: root, body, activeElement: body as HTMLElement });
const view = Object.assign(new EventTarget(), {
  innerHeight: 844,
  innerWidth: 390,
  scrollY: 0,
  visualViewport: null,
  matchMedia: () => Object.assign(new EventTarget(), { matches: true }),
  scrollTo: (_: number, y: number) => {
    view.scrollY = y;
    scrolls.push(y);
  },
  setTimeout: (...of: Parameters<typeof setTimeout>) => setTimeout(...of),
  clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id)
});
const place = { pathname: '/profile/ann' };

Object.assign(globalThis, {
  window: view,
  document: doc,
  location: place,
  Element,
  HTMLElement,
  HTMLInputElement,
  HTMLTextAreaElement,
  MutationObserver: Watcher,
  requestAnimationFrame: (run: () => void) => frames.push(run),
  cancelAnimationFrame: () => {}
});

const { installMobileKeyboard } = await import('../src/infra/keyboard.ts');
installMobileKeyboard();

const tell = (type: string, target: HTMLElement) => doc.dispatchEvent(Object.defineProperty(new Event(type), 'target', { value: target }));
const changed = () => [...watchers].filter((one) => one.on).forEach((one) => one.changed());
const settle = (ms: number) => {
  mock.timers.tick(ms);
  frames.splice(0).forEach((run) => run());
};
const locked = () => attrs.has(LOCK);

function focus(box: HTMLElement) {
  const was = doc.activeElement;
  doc.activeElement = body;
  if (was !== body) tell('focusout', was);
  doc.activeElement = box;
  tell('focusin', box);
}
function blur() {
  const was = doc.activeElement;
  doc.activeElement = body;
  tell('focusout', was);
}
function removeLikeSafari(box: HTMLElement) {
  box.isConnected = false;
  if (doc.activeElement === box) doc.activeElement = body;
  changed();
}
function moveLikeSafari(box: HTMLElement) {
  if (doc.activeElement === box) doc.activeElement = body;
  changed();
}

beforeEach(() => {
  if (doc.activeElement !== body) blur();
  settle(GRACE);
  place.pathname = '/profile/ann';
  view.scrollY = 0;
  scrolls.length = 0;
});

test('a focused box that leaves the page without a focusout lets the page go', () => {
  const box = new HTMLTextAreaElement();
  focus(box);
  assert.equal(locked(), true);
  place.pathname = '/news';
  removeLikeSafari(box);
  settle(GRACE);
  assert.equal(locked(), false);
  assert.equal(vars.has('--lock-y'), false);
  assert.deepEqual(scrolls, []);
});

test('the page under a removed box is back where it was', () => {
  view.scrollY = 300;
  const box = new HTMLTextAreaElement();
  focus(box);
  assert.equal(vars.get('--lock-y'), '300px');
  view.scrollY = 0;
  removeLikeSafari(box);
  settle(GRACE);
  assert.equal(locked(), false);
  assert.equal(view.scrollY, 300);
});

test('a page that keeps changing does not put off letting go', () => {
  const box = new HTMLTextAreaElement();
  focus(box);
  removeLikeSafari(box);
  for (let at = 0; at < GRACE; at += 10) {
    changed();
    settle(10);
  }
  assert.equal(locked(), false);
});

test('a page that changes around a box being typed in stays held', () => {
  const box = new HTMLTextAreaElement();
  focus(box);
  for (let at = 0; at < GRACE * 3; at += 10) {
    changed();
    settle(10);
  }
  assert.equal(locked(), true);
  assert.deepEqual(scrolls, []);
});

test('a box that takes over from a removed one keeps the page held, and lets go when it is removed too', () => {
  const first = new HTMLTextAreaElement();
  const next = new HTMLTextAreaElement();
  focus(first);
  removeLikeSafari(first);
  settle(GRACE / 2);
  focus(next);
  settle(GRACE * 2);
  assert.equal(locked(), true);
  removeLikeSafari(next);
  settle(GRACE);
  assert.equal(locked(), false);
});

test('moving from one box to another and removing the first keeps the page held', () => {
  const first = new HTMLTextAreaElement();
  const next = new HTMLTextAreaElement();
  focus(first);
  focus(next);
  removeLikeSafari(first);
  settle(GRACE * 2);
  assert.equal(locked(), true);
});

test('a box still focused after the window lost focus lets go when it is removed', () => {
  const box = new HTMLTextAreaElement();
  focus(box);
  tell('focusout', box);
  settle(GRACE);
  assert.equal(locked(), true);
  removeLikeSafari(box);
  settle(GRACE);
  assert.equal(locked(), false);
});

test('a focused box that moves inside the page without a focusout lets the page go', () => {
  view.scrollY = 300;
  const box = new HTMLTextAreaElement();
  focus(box);
  view.scrollY = 0;
  moveLikeSafari(box);
  settle(GRACE - 1);
  assert.equal(locked(), true);
  settle(1);
  assert.equal(box.isConnected, true);
  assert.equal(locked(), false);
  assert.equal(view.scrollY, 300);
});

test('a moved box that is focused again in time keeps the page held, and lets go when it moves again', () => {
  const box = new HTMLTextAreaElement();
  focus(box);
  moveLikeSafari(box);
  settle(GRACE / 2);
  focus(box);
  settle(GRACE * 2);
  assert.equal(locked(), true);
  assert.deepEqual(scrolls, []);
  moveLikeSafari(box);
  settle(GRACE);
  assert.equal(locked(), false);
});
