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

let mutated: () => void;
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
    constructor(run: () => void) {
      mutated = run;
    }
    observe = () => undefined;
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
const stand = (at: El = field()) => {
  page.activeElement = at;
  room = new El().in(noticeHost() as unknown as El);
  assert.equal(canStandBeside(room as unknown as HTMLElement), true);
  stop = standBeside(room as unknown as HTMLElement, { front: () => void said.push('front'), close: () => void said.push('close') });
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
