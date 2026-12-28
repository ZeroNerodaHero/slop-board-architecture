import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

await import('./alias.ts');

class El extends EventTarget {
  isContentEditable = false;
  readOnly = false;
  disabled = false;
  type = 'text';
  id = '';
  parentElement: El | null = null;
  attrs = new Set<string>();
  setAttribute = (name: string) => void this.attrs.add(name);
  removeAttribute = (name: string) => void this.attrs.delete(name);
  showPopover = () => void this.attrs.add('shown');
  in = (up: El) => Object.assign(this, { parentElement: up });
  contains(one: El | null): boolean {
    return one === this || (one?.parentElement ? this.contains(one.parentElement) : false);
  }
  closest(asked: string): El | null {
    if (asked === `#${this.id}` || (asked === 'dialog:modal' && this instanceof Modal)) return this;
    return this.parentElement?.closest(asked) ?? null;
  }
}
class Input extends El {}
class Area extends El {}
class Modal extends El {}

let mutated: () => void = () => undefined;
const heard = new EventTarget();
const body = new El();
const page = Object.assign(new EventTarget(), { body, activeElement: body as El | null });
Object.assign(globalThis, {
  window: heard,
  document: page,
  Element: El,
  HTMLElement: El,
  HTMLInputElement: Input,
  HTMLTextAreaElement: Area,
  CSS: { escape: (text: string) => text },
  MutationObserver: class {
    run: () => void;
    constructor(run: () => void) {
      this.run = run;
    }
    observe = (on: unknown, { childList, subtree }: MutationObserverInit) => {
      if (on === page && childList && subtree) mutated = this.run;
    };
    disconnect = () => undefined;
  }
});

const { canStandBeside, isTypingKey, noticeHost, REST_MS, standBeside, typingBeside } = await import('../src/infra/notice-focus.ts');

let now = 0;
let said: string[] = [];
let stop: () => void = () => undefined;
let room: El;
const field = (kind: 'input' | 'area' | 'editable' = 'input') => (kind === 'input' ? new Input() : kind === 'area' ? new Area() : Object.assign(new El(), { isContentEditable: true })).in(body);
const pass = (ms: number) => {
  now += ms;
  mock.timers.tick(ms);
};
const key = (name: string, more: object = {}) => {
  const e = Object.assign(new Event('keydown', { cancelable: true }), { key: name, isComposing: false, keyCode: 0, ...more });
  let went = true;
  e.stopPropagation = () => void (went = false);
  heard.dispatchEvent(e);
  return { stopped: e.defaultPrevented, went };
};
const stand = (at: El = field(), untilRest = false) => {
  page.activeElement = at;
  room = new El().in(noticeHost() as unknown as El);
  assert.equal(canStandBeside(room as unknown as HTMLElement), true);
  stop = standBeside(room as unknown as HTMLElement, { front: () => void said.push('front'), close: () => void said.push('close'), untilRest });
};

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  mock.method(performance, 'now', () => now);
  now = 10_000;
  said = [];
  page.activeElement = body;
});
afterEach(() => {
  stop();
  stop = () => undefined;
  mock.restoreAll();
  mock.timers.reset();
});

for (const kind of ['input', 'area', 'editable'] as const)
  test(`a notice stands beside somebody who types in ${kind}`, () => {
    stand(field(kind));
    assert.deepEqual([[...room.attrs], said], [['data-sheet-open', 'popover', 'shown'], []]);
    stop();
    assert.deepEqual([...room.attrs], ['shown']);
  });

for (const [what, at] of [
  ['nothing', body],
  ['a button', new El().in(body)],
  ['a tick box', Object.assign(new Input(), { type: 'checkbox' }).in(body)],
  ['a field that takes no words', Object.assign(new Input(), { readOnly: true }).in(body)]
] as const)
  test(`with the focus on ${what} the notice takes it`, () => {
    page.activeElement = at;
    assert.deepEqual([typingBeside(null), canStandBeside(new El().in(body) as unknown as HTMLElement)], [null, false]);
  });

test('no letter, space, enter or tab answers the notice or is held back', () => {
  stand();
  for (const name of ['a', ' ', 'Enter', 'Tab', 'Backspace', 'a', 'a']) {
    assert.deepEqual(key(name), { stopped: false, went: true }, name);
    pass(100);
  }
  pass(REST_MS * 3);
  assert.deepEqual(key('Enter'), { stopped: false, went: true });
  assert.deepEqual(said, []);
});

test('an escape of a word being composed belongs to the word', () => {
  stand();
  pass(REST_MS * 2);
  assert.deepEqual([key('Escape', { isComposing: true }), key('Escape', { keyCode: 229 })], [{ stopped: false, went: true }, { stopped: false, went: true }]);
  assert.deepEqual(said, []);
});

test('an escape right behind a letter only brings the notice to the front, a later one closes it, and nothing behind hears either', () => {
  stand();
  pass(REST_MS * 2);
  key('a');
  pass(REST_MS - 1);
  assert.deepEqual([key('Escape'), said], [{ stopped: true, went: false }, ['front']]);
  pass(REST_MS);
  assert.deepEqual([key('Escape'), said], [{ stopped: true, went: false }, ['front', 'close']]);
});

test('an escape before anybody can have read the notice does not close it', () => {
  stand();
  pass(REST_MS - 1);
  key('Escape');
  assert.deepEqual(said, ['front']);
});

test('an escape that was answered before the notice hears it closes nothing', () => {
  const answered = (e: Event) => e.preventDefault();
  heard.addEventListener('keydown', answered, { capture: true });
  stand();
  pass(REST_MS * 2);
  assert.deepEqual([key('Escape'), said], [{ stopped: true, went: false }, []]);
  heard.removeEventListener('keydown', answered, { capture: true });
  assert.deepEqual([key('Escape'), said], [{ stopped: true, went: false }, ['close']]);
});

test('the notice takes the focus once the field is left, also when the field is taken away', () => {
  for (const how of ['left', 'taken']) {
    said = [];
    stand();
    page.activeElement = body;
    if (how === 'left') page.dispatchEvent(new Event('focusout'));
    else mutated();
    assert.deepEqual(said, []);
    pass(200);
    assert.deepEqual(said, ['front'], how);
    stop();
  }
});

test('going from one field to the next is still typing', () => {
  stand();
  page.activeElement = field('area');
  page.dispatchEvent(new Event('focusout'));
  page.dispatchEvent(new Event('focusin'));
  pass(200);
  assert.deepEqual(said, []);
});

test('a key pressed after the field is gone finds the notice in front', () => {
  stand();
  page.activeElement = body;
  key('Enter');
  assert.deepEqual(said, ['front']);
});

test('a press in the notice leaves the cursor where it is', () => {
  stand();
  const e = new Event('mousedown', { cancelable: true });
  room.dispatchEvent(e);
  assert.equal(e.defaultPrevented, true);
});

test('a notice stands in the window that is typed in, and moves when that window goes', () => {
  const window = new Modal().in(body);
  stand(field().in(window));
  assert.equal(room.parentElement, window);
  page.activeElement = field();
  page.dispatchEvent(new Event('focusin'));
  pass(200);
  assert.deepEqual(said, ['front']);
});

test('only keys typed outside the notice belong to the typing', () => {
  const notice = Object.assign(new El(), { id: 'about-newer-draft' }).in(body);
  const is = (target: El, name: string, more: object = {}) => isTypingKey({ target, key: name, isComposing: false, keyCode: 0, ...more } as unknown as KeyboardEvent, 'about-newer-draft');
  assert.deepEqual([is(field(), ' '), is(field(), 'Escape'), is(field(), 'Escape', { isComposing: true }), is(new El().in(notice), ' '), is(field().in(notice), ' '), is(body, 'Enter')], [true, false, true, false, false, false]);
});

const touch = (kind: string, fingers: number) => room.dispatchEvent(Object.assign(new Event(kind), { touches: { length: fingers } }));
const pointer = (pointerType: string) => room.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType }));

test('a window that waits for a rest takes the focus a second after the last key, word or correction', () => {
  stand(field(), true);
  for (const more of ['a', ' ', 'Enter', '-', 'ArrowLeft']) {
    pass(REST_MS - 10);
    assert.deepEqual(key(more), { stopped: false, went: true }, more);
  }
  pass(REST_MS - 10);
  page.dispatchEvent(new Event('input'));
  pass(REST_MS - 10);
  assert.deepEqual(said, []);
  pass(100);
  assert.deepEqual(said, ['front']);
});

test('keys that waited behind a stall of the page are still typed', () => {
  stand(field(), true);
  pass(REST_MS * 3);
  assert.deepEqual(said, []);
  key('a');
  pass(REST_MS - 100);
  assert.deepEqual(said, []);
});

test('a word being composed keeps the focus however long it takes', () => {
  const at = field();
  page.activeElement = at;
  const compose = (kind: string) => heard.dispatchEvent(Object.defineProperty(new Event(kind), 'target', { value: at }));
  compose('compositionstart');
  stand(at, true);
  for (let i = 0; i < 5; i++) pass(REST_MS);
  assert.deepEqual(said, []);
  compose('compositionend');
  for (let i = 0; i < 3; i++) pass(REST_MS);
  assert.equal(said[0], 'front');
});

test('a mouse press in a window that waits brings it to the front at once, a finger when it lifts', () => {
  stand(field(), true);
  pointer('mouse');
  assert.deepEqual(said, ['front']);
  stop();
  said = [];
  stand(field(), true);
  pointer('touch');
  touch('touchstart', 1);
  for (let i = 0; i < 4; i++) pass(REST_MS);
  assert.deepEqual(said, []);
  touch('touchend', 0);
  pass(100);
  assert.deepEqual(said, ['front']);
});

test('escape closes a window that waits for a rest at once', () => {
  stand(field(), true);
  key('a');
  assert.deepEqual([key('Escape'), said], [{ stopped: true, went: false }, ['close']]);
});

test('escape belongs to a notice over the window, and the window waits until it is gone', () => {
  stand(field(), true);
  const over = new El().in(body);
  const heard: string[] = [];
  const leave = standBeside(over as unknown as HTMLElement, { front: () => void heard.push('front'), close: () => void heard.push('close') });
  for (let i = 0; i < 4; i++) pass(REST_MS);
  key('Escape');
  assert.deepEqual([said, heard], [[], ['close']]);
  leave();
  for (let i = 0; i < 3; i++) pass(REST_MS);
  assert.equal(said[0], 'front');
});
