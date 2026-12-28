import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

await import('./alias.ts');

class El extends EventTarget {
  isContentEditable = false;
  readOnly = false;
  disabled = false;
  type = 'text';
  id = '';
  nodeType = 1;
  nodeValue: string | null = null;
  childNodes: El[] = [];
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
class Input extends El {
  selectionStart: number | null = 0;
  selectionEnd: number | null = 0;
  selectionDirection: string | null = 'none';
  setSelectionRange = (selectionStart: number, selectionEnd: number, selectionDirection: string) => void Object.assign(this, { selectionStart, selectionEnd, selectionDirection });
}
class Area extends Input {}
class Modal extends El {}

let mutated: () => void = () => undefined;
const heard = new EventTarget();
const body = new El();
const page = Object.assign(new EventTarget(), { body, activeElement: body as El | null });
const selection = {
  anchorNode: body as El,
  anchorOffset: 0,
  focusNode: body as El,
  focusOffset: 0,
  setBaseAndExtent: (anchorNode: El, anchorOffset: number, focusNode: El, focusOffset: number) => void Object.assign(selection, { anchorNode, anchorOffset, focusNode, focusOffset })
};
const picked = () => [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset];
Object.assign(heard, { getSelection: () => selection });
Object.assign(globalThis, {
  window: heard,
  document: page,
  Element: El,
  HTMLElement: El,
  Node: { TEXT_NODE: 3 },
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

const { canStandBeside, givesBackTo, isTypingKey, justUncovered, noticeHost, REST_MS, standBeside, takesFront, typingBeside } = await import('../src/infra/notice-focus.ts');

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

const cropUnder = (place: (up: El) => El = (up) => up) => {
  const at = field();
  page.activeElement = at;
  const crop = new El().in(place(noticeHost() as unknown as El));
  const went: string[] = [];
  const leave = standBeside(crop as unknown as HTMLElement, { front: () => void went.push('crop front'), close: () => void went.push('crop closed'), untilRest: true });
  const over = new El().in(noticeHost() as unknown as El);
  const goes = standBeside(over as unknown as HTMLElement, {
    front: () => void went.push('notice front'),
    close: () => {
      went.push('notice closed');
      goes();
    }
  });
  stop = () => {
    goes();
    leave();
  };
  pass(REST_MS);
  key('Escape');
  assert.deepEqual(went, ['notice closed']);
  return { at, crop, went };
};

for (const [where, place] of [
  ['in the page', (up: El) => up],
  ['deep in the app', (up: El) => new El().in(new El().in(up))]
] as const) {
  test(`a window ${where} that waits under a notice goes on waiting while the typing goes on`, () => {
    const { went } = cropUnder(place);
    pass(200);
    for (const more of [' ', 'a', 'n', 'd', ' ', '-']) {
      assert.deepEqual(key(more), { stopped: false, went: true }, more);
      pass(REST_MS - 50);
    }
    assert.deepEqual(went, ['notice closed']);
    pass(100);
    assert.deepEqual(went, ['notice closed', 'crop front']);
  });

  test(`a window ${where} that waits stays where it is when the next field is typed in`, () => {
    const { went } = cropUnder(place);
    page.activeElement = field('area');
    page.dispatchEvent(new Event('focusin'));
    pass(200);
    assert.deepEqual(went, ['notice closed']);
  });
}

const passes = (ms: number) => {
  for (let left = ms; left > 0; left -= 10) pass(Math.min(left, 10));
};
const movesTo = (at: El) => {
  page.activeElement = at;
  page.dispatchEvent(new Event('focusin'));
  return at;
};
const otherField = { 'in the same window': () => field('area'), 'in another window': () => field().in(new Modal().in(body)) };

for (const [where, make] of Object.entries(otherField)) {
  for (const gap of [10, 80, 200, 600, REST_MS - 1])
    test(`a field ${where} that is moved to gets every letter from ${gap} ms on, and the waiting window comes a second after the last`, () => {
      const { went } = cropUnder();
      pass(200);
      key('a');
      passes(700);
      movesTo(make());
      passes(gap);
      for (const more of ['b', ' ', 'c', '-']) {
        assert.deepEqual([key(more), went], [{ stopped: false, went: true }, ['notice closed']], more);
        passes(REST_MS - 50);
      }
      assert.deepEqual(went, ['notice closed']);
      pass(100);
      assert.deepEqual(went, ['notice closed', 'crop front']);
    });

  test(`with no key in a field ${where} the waiting window comes a second after the move`, () => {
    const { went } = cropUnder();
    passes(REST_MS - 100);
    movesTo(make());
    passes(REST_MS - 50);
    assert.deepEqual(went, ['notice closed']);
    pass(100);
    assert.deepEqual(went, ['notice closed', 'crop front']);
  });
}

test('an escape in another window belongs to that window and not to the one that waits under it', () => {
  const { went } = cropUnder();
  pass(200);
  movesTo(otherField['in another window']());
  for (const gap of [100, REST_MS - 100]) {
    pass(gap);
    assert.deepEqual([key('Escape'), went], [{ stopped: false, went: true }, ['notice closed']]);
  }
  movesTo(body);
  pass(100);
  assert.deepEqual(went, ['notice closed', 'crop front']);
});

test('a window that came up over settings hears the escape of somebody who types in settings', () => {
  page.activeElement = field().in(new Modal().in(body));
  const went: string[] = [];
  stop = standBeside(new El().in(new El().in(body)) as unknown as HTMLElement, { front: () => void went.push('crop front'), close: () => void went.push('crop closed'), untilRest: true });
  pass(200);
  assert.deepEqual([key('Escape'), went], [{ stopped: true, went: false }, ['crop closed']]);
});

test('a window that came up over settings still hears an escape once settings is closed', () => {
  const at = field().in(new Modal().in(body));
  page.activeElement = at;
  const crop = new El().in(body);
  const went: string[] = [];
  stop = standBeside(crop as unknown as HTMLElement, { front: () => void went.push('crop front'), close: () => void went.push('crop closed'), untilRest: true });
  movesTo(field());
  pass(200);
  assert.deepEqual([key('Escape'), went], [{ stopped: true, went: false }, ['crop closed']]);
});

for (const gap of [10, 150, 300, 500, 800, REST_MS - 1])
  test(`an escape ${gap} ms after the one that closed the notice brings the window under it to the front`, () => {
    const { went, crop } = cropUnder((up) => new El().in(up));
    pass(gap);
    assert.equal(justUncovered(crop as unknown as Element), true);
    assert.deepEqual([key('Escape'), went], [{ stopped: true, went: false }, ['notice closed', 'crop front']]);
  });

test('an escape a second after the one that closed the notice closes the window under it', () => {
  const { went, crop } = cropUnder((up) => new El().in(up));
  pass(REST_MS / 2);
  key('a');
  pass(REST_MS / 2);
  assert.equal(justUncovered(crop as unknown as Element), false);
  assert.deepEqual([key('Escape'), went], [{ stopped: true, went: false }, ['notice closed', 'crop closed']]);
});

const closes = (dialog: El) => {
  heard.dispatchEvent(Object.defineProperty(new Event('close'), 'target', { value: dialog }));
  dialog.dispatchEvent(new Event('close'));
};

test('a notice under a notice hears every escape itself', () => {
  const [under, over] = [0, 1].map(() => Object.assign(new El().in(body), { open: true, isConnected: true })) as [El, El];
  takesFront(under as unknown as HTMLDialogElement);
  takesFront(over as unknown as HTMLDialogElement);
  closes(over);
  page.activeElement = under;
  assert.deepEqual(key('Escape'), { stopped: false, went: true });
  closes(under);
});

test('an escape with nobody typing any more brings the uncovered window to the front and goes no further', () => {
  const { went } = cropUnder();
  page.activeElement = body;
  assert.deepEqual([key('Escape'), went], [{ stopped: true, went: false }, ['notice closed', 'crop front']]);
});

test('a window with the focus is not closed by an escape within a second of the notice over it', () => {
  const button = new El();
  const under = Object.assign(new El().in(body), { open: true, isConnected: true });
  const over = Object.assign(new El().in(body), { open: true, isConnected: true });
  button.in(under);
  takesFront(under as unknown as HTMLDialogElement, true);
  page.activeElement = button;
  assert.deepEqual(key('Escape'), { stopped: false, went: true }, 'nothing lay over it yet');
  takesFront(over as unknown as HTMLDialogElement);
  assert.deepEqual(key('Escape'), { stopped: false, went: true }, 'the notice hears its own escape');
  closes(over);
  pass(REST_MS - 1);
  assert.deepEqual([key('Escape'), key('a'), key('Escape', { isComposing: true })], [{ stopped: true, went: false }, { stopped: false, went: true }, { stopped: false, went: true }]);
  page.activeElement = new El().in(new Modal().in(body));
  assert.deepEqual(key('Escape'), { stopped: false, went: true }, 'another window has the focus');
  page.activeElement = button;
  pass(1);
  assert.deepEqual(key('Escape'), { stopped: false, went: true });
  closes(under);
  page.activeElement = body;
  assert.deepEqual(key('Escape'), { stopped: false, went: true }, 'a closed window hears nothing');
});

test('a window that was brought to the front by the second escape is not closed by a third within the second', () => {
  const { went, crop } = cropUnder();
  const dialog = Object.assign(new El().in(crop), { open: true, isConnected: true });
  pass(200);
  key('Escape');
  assert.deepEqual(went, ['notice closed', 'crop front']);
  stop();
  takesFront(dialog as unknown as HTMLDialogElement, true);
  page.activeElement = dialog;
  pass(200);
  assert.deepEqual(key('Escape'), { stopped: true, went: false });
  pass(REST_MS);
  assert.deepEqual(key('Escape'), { stopped: false, went: true });
  dialog.dispatchEvent(new Event('close'));
});

const many = (names: string[], at: El = field()) => {
  page.activeElement = at;
  const lies = new Map<string, () => void>();
  const went: string[] = [];
  const again: string[] = [];
  const modals = new Map<string, { isConnected: boolean }>();
  const lose = (name: string) => void (modals.get(name)!.isConnected = false);
  const leaves = (name: string) => {
    lies.get(name)?.();
    lies.delete(name);
  };
  const stands = (name: string) => {
    const one = new El().in(noticeHost() as unknown as El);
    const front = () => {
      went.push(`${name} front`);
      leaves(name);
      if (one.parentElement !== (noticeHost() as unknown as El)) return stands(name);
      const dialog = Object.assign(new EventTarget(), { open: true, isConnected: true, contains: () => false });
      modals.set(name, dialog);
      takesFront(dialog as unknown as HTMLDialogElement);
      lies.set(name, () => void dialog.dispatchEvent(new Event('close')));
      page.activeElement = new El().in(one);
      page.dispatchEvent(new Event('focusin'));
    };
    const close = () => {
      went.push(`${name} closed`);
      leaves(name);
    };
    lies.set(name, standBeside(one as unknown as HTMLElement, { front, close, again: () => void again.push(name) }));
  };
  names.forEach(stands);
  stop = () => [...lies.keys()].forEach(leaves);
  const closeModal = (name: string, back: El = at) => {
    page.activeElement = back;
    leaves(name);
  };
  return { went, again, closeModal, lose };
};

for (const names of [['a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd']])
  test(`of ${names.length} notices one escape closes only the one in front`, () => {
    const { went } = many(names);
    const left = [...names].reverse();
    left.forEach((_, n) => {
      pass(REST_MS);
      assert.deepEqual(key('Escape'), { stopped: true, went: false });
      pass(200);
      assert.deepEqual(went, left.slice(0, n + 1).map((name) => `${name} closed`));
    });
    pass(REST_MS);
    assert.deepEqual(key('Escape'), { stopped: false, went: true });
  });

test('of three notices an escape right behind a letter gives only the one in front the focus, and the others wait beside the field', () => {
  const { went, closeModal } = many(['a', 'b', 'c']);
  const wanted: string[] = [];
  for (const name of ['c', 'b', 'a']) {
    pass(REST_MS);
    assert.deepEqual(key('n'), { stopped: false, went: true });
    key('Escape');
    wanted.push(`${name} front`);
    pass(REST_MS * 2);
    assert.deepEqual(went, wanted);
    assert.deepEqual([key('Escape'), went], [{ stopped: false, went: true }, wanted], 'the notice with the focus is closed by the browser');
    closeModal(name);
    pass(200);
    assert.deepEqual(went, wanted);
  }
});

test('each notice that comes out from under a closed one is told again once, and no other', () => {
  const { again } = many(['a', 'b', 'c']);
  pass(REST_MS * 2);
  assert.deepEqual(again, []);
  for (const told of [['b'], ['b', 'a'], ['b', 'a']]) {
    key('Escape');
    pass(REST_MS * 2);
    page.dispatchEvent(new Event('focusin'));
    pass(200);
    assert.deepEqual(again, told);
  }
});

test('a notice under one that takes the focus is told again only when that one is closed', () => {
  const { went, again, closeModal } = many(['a', 'b']);
  key('Escape');
  pass(REST_MS * 2);
  assert.deepEqual([went, again], [['b front'], []]);
  closeModal('b');
  pass(200);
  assert.deepEqual([went, again], [['b front'], ['a']]);
});

test('a notice that takes the focus itself, moves along or was never covered is not told again', () => {
  const left = many(['a', 'b']);
  key('Escape');
  left.closeModal('b', body);
  pass(200);
  assert.deepEqual([left.went, left.again], [['b front', 'a front'], []]);
  stop();
  const behind = many(['a', 'b']);
  behind.closeModal('a');
  pass(200);
  assert.deepEqual(behind.again, []);
  stop();
  const along = many(['a', 'b']);
  page.activeElement = field().in(new Modal().in(body));
  page.dispatchEvent(new Event('focusin'));
  pass(200);
  assert.deepEqual([along.went, along.again], [['a front', 'b front'], []]);
});

test('a notice that is covered again before its turn is told only once nothing is over it', () => {
  const { again, closeModal } = many(['a', 'b']);
  key('Escape');
  const over = new El().in(body);
  const leave = standBeside(over as unknown as HTMLElement, { front: () => undefined, close: () => undefined });
  closeModal('b');
  pass(200);
  assert.deepEqual(again, []);
  leave();
  pass(200);
  assert.deepEqual(again, ['a']);
});

test('a notice that was covered is not closed by an escape before anybody can have read it', () => {
  const { went } = many(['a', 'b']);
  pass(REST_MS);
  key('Escape');
  pass(REST_MS - 1);
  key('Escape');
  assert.deepEqual(went, ['b closed', 'a front']);
});

test('once the field is left only the notice in front takes the focus, and the next one when it is closed', () => {
  const { went, closeModal } = many(['a', 'b']);
  page.activeElement = body;
  page.dispatchEvent(new Event('focusout'));
  pass(200);
  assert.deepEqual(went, ['b front']);
  closeModal('b', body);
  pass(200);
  assert.deepEqual(went, ['b front', 'a front']);
});

test('a notice behind that goes by itself changes nothing for the one in front', () => {
  const { went, closeModal } = many(['a', 'b']);
  closeModal('a');
  pass(REST_MS);
  assert.deepEqual(went, []);
  key('Escape');
  assert.deepEqual(went, ['b closed']);
});

test('all notices move along when another window is typed in', () => {
  const { went } = many(['a', 'b']);
  page.activeElement = field().in(new Modal().in(body));
  page.dispatchEvent(new Event('focusin'));
  pass(200);
  assert.deepEqual(went, ['a front', 'b front']);
  pass(REST_MS);
  key('Escape');
  pass(REST_MS);
  key('Escape');
  assert.deepEqual(went, ['a front', 'b front', 'b closed', 'a closed']);
});

test('a notice with the focus whose window is taken away does not hold back the one behind it', () => {
  const { went, lose } = many(['a', 'b']);
  key('Escape');
  lose('b');
  page.activeElement = body;
  mutated();
  pass(200);
  assert.deepEqual(went, ['b front', 'a front']);
});

test('a second escape before the closed notice has said so belongs to the next one', () => {
  const { went, lose } = many(['a', 'b']);
  key('Escape');
  key('Escape');
  lose('b');
  page.activeElement = field();
  pass(100);
  assert.deepEqual([key('Escape'), went], [{ stopped: true, went: false }, ['b front', 'a front']]);
});

test('a window in front with a field of its own is typed in without the notices behind it coming over it', () => {
  const { went, closeModal } = many(['a', 'b']);
  key('Escape');
  page.activeElement = field().in(new Modal().in(body));
  page.dispatchEvent(new Event('focusin'));
  key('x');
  pass(200);
  assert.deepEqual(went, ['b front']);
  closeModal('b', body);
  pass(200);
  assert.deepEqual(went, ['b front', 'a front']);
});

const front = () => {
  const dialog = Object.assign(new El().in(body), { open: true, isConnected: true });
  takesFront(dialog as unknown as HTMLDialogElement);
  return dialog;
};
const closed = (dialog: El, focus: El) => {
  page.activeElement = focus;
  dialog.dispatchEvent(new Event('close'));
};
const words = (at: El) => Object.assign(new El().in(at), { nodeType: 3, nodeValue: 'one two six' });
const inside = (at: El) => Object.assign(at, { isConnected: true, focus: () => void (page.activeElement = at) });

for (const kind of ['input', 'area'] as const)
  for (const [what, start, end, way] of [['caret', 4, 4, 'none'], ['pick', 2, 6, 'forward'], ['pick made backwards', 2, 6, 'backward']] as const)
    test(`a notice that is closed gives the ${what} back to ${kind}`, () => {
      const at = inside(field(kind)) as unknown as Input;
      page.activeElement = at;
      at.setSelectionRange(start, end, way);
      const dialog = front();
      at.setSelectionRange(0, 0, 'none');
      closed(dialog, at);
      assert.deepEqual([at.selectionStart, at.selectionEnd, at.selectionDirection], [start, end, way]);
    });

for (const [what, from, to] of [['caret', 4, 4], ['pick', 2, 6], ['pick made backwards', 6, 2]] as const)
  test(`a notice that is closed gives the ${what} back to a block`, () => {
    const at = inside(field('editable'));
    const line = words(at);
    page.activeElement = at;
    selection.setBaseAndExtent(line, from, line, to);
    const dialog = front();
    selection.setBaseAndExtent(at, 0, at, 0);
    closed(dialog, at);
    assert.deepEqual(picked(), [line, from, line, to]);
  });

for (const [what, change] of [
  ['painted again', (line: El) => void (line.parentElement = null)],
  ['made shorter', (line: El) => void (line.nodeValue = 'one')]
] as const)
  test(`words that were ${what} meanwhile keep the place their box gave them`, () => {
    const at = inside(field('editable'));
    const line = words(at);
    page.activeElement = at;
    selection.setBaseAndExtent(line, 5, line, 5);
    const dialog = front();
    change(line);
    const other = words(at);
    selection.setBaseAndExtent(other, 2, other, 2);
    closed(dialog, at);
    assert.deepEqual(picked(), [other, 2, other, 2]);
  });

test('the field gets the focus when nothing else has it, and never from another field', () => {
  const at = inside(field()) as unknown as Input;
  const other = field();
  for (const [then, wanted] of [[body, at], [other, other]] as const) {
    page.activeElement = at;
    at.setSelectionRange(4, 4, 'none');
    const dialog = front();
    at.setSelectionRange(0, 0, 'none');
    closed(dialog, then);
    assert.deepEqual([page.activeElement === wanted, at.selectionStart], [true, wanted === at ? 4 : 0]);
  }
});

test('what holds the field knows that it comes back until the notice is closed or taken away', () => {
  const panel = new El().in(body);
  const at = inside(field().in(panel));
  const owed = () => [panel, at, new El().in(body), null].map((one) => givesBackTo(one as unknown as Element | null));
  page.activeElement = at;
  assert.deepEqual(owed(), [false, false, false, false]);
  const dialog = front();
  assert.deepEqual(owed(), [true, true, false, false]);
  closed(dialog, at);
  assert.deepEqual(owed(), [false, false, false, false]);
  const lost = front();
  lost.isConnected = false;
  assert.deepEqual(owed(), [false, false, false, false]);
});

test('a notice that comes to the front with nobody typing gives nothing back', () => {
  page.activeElement = new El().in(body);
  const dialog = front();
  assert.equal(givesBackTo(body as unknown as Element), false);
  closed(dialog, body);
  assert.equal(page.activeElement, body);
});
