import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

type State = Record<string, unknown> | null;
const nothing = () => undefined;
const heard = new Map<string, Set<() => void>>();
const listen = (what: string, run: () => void) => void heard.set(what, (heard.get(what) ?? new Set()).add(run));
const tell = (what: string) => [...(heard.get(what) ?? [])].forEach((run) => run());
let entries: State[] = [{ at: 'people' }, { at: 'page' }];
let index = 1;
let steps: number[] = [];
let pushes = 0;
let phone = true;
class Box {}
const slideFor = (ms: number) => ({ transitionProperty: 'transform', playState: 'running', ready: Promise.resolve(), finished: new Promise((done) => setTimeout(done, ms)) });
let sliding: () => object[] = () => [slideFor(200)];
const nodeOf = (name: string): Record<string, unknown> =>
  Object.assign(new Box(), {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing, removeProperty: nothing },
    textContent: '',
    ...Object.fromEntries(['focus', 'addEventListener', 'removeEventListener', 'setAttribute', 'removeAttribute', 'appendChild', 'insertBefore', 'removeChild'].map((what) => [what, nothing])),
    querySelector: () => null,
    querySelectorAll: () => [],
    getAnimations: () => sliding(),
    contains: () => false
  });
const page: Record<string, unknown> = {
  nodeType: 9,
  nodeName: '#document',
  addEventListener: nothing,
  removeEventListener: nothing,
  activeElement: null,
  createElement: nodeOf,
  createElementNS: (_: string, name: string) => nodeOf(name),
  createTextNode: () => ({ nodeType: 3, ownerDocument: page }),
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => []
};
Object.assign(page, { documentElement: nodeOf('html'), body: nodeOf('body') });
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  HTMLIFrameElement: class {},
  HTMLElement: Box,
  matchMedia: (query: string) => ({
    get matches() {
      return query.includes('767.98') && phone;
    },
    addEventListener: listen,
    removeEventListener: (what: string, run: () => void) => void heard.get(what)?.delete(run)
  }),
  addEventListener: listen,
  removeEventListener: (what: string, run: () => void) => void heard.get(what)?.delete(run),
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: nothing
});
Object.defineProperty(globalThis, 'history', {
  value: {
    get state() {
      return entries[index];
    },
    get length() {
      return entries.length;
    },
    pushState(state: State) {
      entries = [...entries.slice(0, index + 1), state];
      index += 1;
      pushes += 1;
    },
    replaceState(state: State) {
      entries[index] = state;
    },
    back: () => void steps.push(-1),
    forward: () => void steps.push(1)
  }
});

const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { useIsMobile } = await import('../src/infra/mobile.ts');
const sheets = await import('../src/infra/sheet-back.ts');
const { UNDER_SHEETS, useSheetBack, useSheetPlace } = await import('../src/shared-components/MobileSheet.tsx');
const { useStackPlace } = await import('../src/shared-components/useStackedWindow.ts');
const { SwipeDrawer } = await import('../src/shared-components/SwipeDrawer.tsx');
sheets.installSheetBack();

let open: string[] = [];
let closed: string[] = [];
let draw: () => void = nothing;
const close = (name: string) => {
  closed.push(name);
  open = open.filter((one) => one !== name);
  draw();
};

function Drawer({ name }: { name: 'account' | 'group' }) {
  const props = { side: 'right' as const, stack: name, open: open.includes(name), onOpenChange: () => close(name), label: name, children: () => null };
  return createElement(SwipeDrawer, props);
}
type Place = ReturnType<typeof useSheetPlace>;
function Pins({ place }: { place: Place }) {
  useSheetBack(() => close('pins'), open.includes('pins'), true, place);
  return null;
}
function Dialog({ name, place }: { name: string; place?: Place }) {
  useSheetBack(() => close(name), true, false, place);
  return null;
}
function News() {
  useStackPlace('notifications', true);
  useSheetBack(() => close('news'), true, 'notifications');
  return null;
}
function Window({ name }: { name: string }) {
  useStackPlace('messages', true);
  useSheetBack(() => close(name), true, 'messages');
  return null;
}
function Search() {
  useSheetBack(() => close('search'), true, true, UNDER_SHEETS);
  return null;
}
function Chat() {
  const mobile = useIsMobile();
  useStackPlace('dm', open.includes('chat'));
  const place = useSheetPlace(open.includes('chat'));
  useSheetBack(() => close('chat'), mobile && open.includes('chat'), 'dm', place);
  return null;
}
function Page() {
  const mobile = useIsMobile();
  useStackPlace('account', open.includes('account'));
  useStackPlace('group', open.includes('group'));
  const place = useSheetPlace(open.includes('pins'));
  const boxPlace = useSheetPlace(open.includes('dialog rebuilt'));
  return [
    mobile && createElement(Drawer, { key: 'account', name: 'account' }),
    mobile && createElement(Pins, { key: 'pins', place }),
    mobile && createElement(Drawer, { key: 'group', name: 'group' }),
    open.includes('dialog rebuilt') && createElement(Dialog, { key: mobile ? 'narrow' : 'wide', name: 'dialog rebuilt', place: boxPlace }),
    mobile && open.includes('search') && createElement(Search, { key: 'search' }),
    createElement(Chat, { key: 'chat' }),
    open.includes('news') && createElement(News, { key: 'news' }),
    open.includes('window') && createElement(Window, { key: 'window', name: 'window' }),
    ...open.filter((name) => name.startsWith('dialog') && name !== 'dialog rebuilt').map((name) => createElement(Dialog, { key: name, name }))
  ];
}

const settle = async () => {
  for (let i = 0; i < 4; i += 1) {
    flushSync(nothing);
    await new Promise((done) => setTimeout(done, 2));
    while (steps.length > 0) {
      const to = index + steps.shift()!;
      if (to < 0 || to >= entries.length) continue;
      index = to;
      tell('popstate');
    }
  }
};
const show = async (...names: string[]) => {
  for (const name of names) {
    open = [...open, name];
    draw();
    await settle();
  }
};
const turn = async () => {
  phone = !phone;
  flushSync(() => tell('resize'));
  await settle();
};
const back = async () => {
  steps.push(-1);
  await settle();
};
const start = () => {
  phone = true;
  entries = [{ at: 'people' }, { at: 'page' }];
  index = 1;
  pushes = 0;
  [open, closed] = [[], []];
  const root = createRoot(nodeOf('div') as unknown as Element);
  draw = () => flushSync(() => root.render(createElement(Page)));
  draw();
  drop = () => flushSync(() => root.unmount());
};
let drop: () => void = nothing;
afterEach(async () => {
  drop();
  await settle();
});

const closesIn = async (order: string[], touches = 1) => {
  for (let i = 1; i <= order.length; i += 1) {
    await back();
    assert.deepEqual(closed, order.slice(0, i));
    assert.deepEqual(entries[index], i < order.length ? { at: 'page', mobileSheet: true } : { at: 'page' });
  }
  assert.equal(entries.length, 3);
  assert.equal(pushes, touches, 'an entry is written with a touch that opens the first window, never by a turn or a back');
  await back();
  assert.deepEqual(entries[index], { at: 'people' });
};

for (const under of ['account', 'group', 'pins', 'chat']) {
  for (const turns of [0, 1, 3]) {
    test(`a dialog over ${under} closes first after ${turns} turns there and back`, async () => {
      start();
      await show(under, 'dialog');
      for (let i = 0; i < turns * 2; i += 1) await turn();
      await closesIn(['dialog', under]);
    });
  }
  test(`two dialogs over ${under} close from the top after a turn`, async () => {
    start();
    await show(under, 'dialog', 'dialog 2');
    await turn();
    await turn();
    await closesIn(['dialog 2', 'dialog', under]);
  });
  test(`a dialog opened sideways over ${under} closes first`, async () => {
    start();
    await show(under);
    await turn();
    await show('dialog');
    await turn();
    await closesIn(['dialog', under]);
  });
  test(`a dialog closed sideways leaves only ${under}`, async () => {
    start();
    await show(under, 'dialog');
    await turn();
    close('dialog');
    await settle();
    closed = [];
    await turn();
    await closesIn([under]);
  });
}

const cases: [string, string[], string[]][] = [
  ['the group drawer lies over the account page', ['group', 'turn', 'account', 'turn'], ['group', 'account']],
  ['the account page opened sideways lies over the pins', ['pins', 'turn', 'account', 'turn'], ['account', 'pins']],
  ['a window opened sideways lies over the pins', ['pins', 'turn', 'window', 'turn'], ['window', 'pins']],
  ['a window opened sideways over a chat stays over it', ['chat', 'turn', 'window', 'turn'], ['window', 'chat']],
  ['a chat opened sideways over a window stays over it', ['window', 'turn', 'chat', 'turn'], ['chat', 'window']],
  ['the pins under a chat stay under it when a window lies over both', ['pins', 'chat', 'turn', 'window', 'turn'], ['window', 'chat', 'pins']],
  ['the group drawer under a chat stays under it when a window lies over both', ['group', 'chat', 'turn', 'window', 'turn'], ['window', 'chat', 'group']],
  ['the search and the account page stay under a chat when a window lies over all', ['search', 'account', 'chat', 'turn', 'window', 'turn'], ['window', 'chat', 'account', 'search']],
  ['a drawer lies over a window that was there first', ['window', 'account'], ['account', 'window']],
  ['a drawer still lies over that window after a turn', ['window', 'account', 'turn', 'turn'], ['account', 'window']],
  ['the account page opened sideways lies over a window', ['window', 'turn', 'account', 'turn'], ['account', 'window']],
  ['a window opened from a dialog lies over it without a turn', ['dialog', 'window'], ['window', 'dialog']],
  ['a dialog opened after a turn lies over the one that turned', ['group', 'dialog', 'turn', 'turn', 'dialog 2'], ['dialog 2', 'dialog', 'group']],
  ['a dialog opened again after a turn is new', ['dialog', 'turn', 'turn', 'close dialog', 'account', 'dialog', 'window'], ['window', 'dialog', 'account']],
  ['a dialog the turn builds anew lies over a chat', ['chat', 'turn', 'dialog rebuilt', 'turn'], ['dialog rebuilt', 'chat']],
  ...['account', 'group', 'pins', 'chat', 'window', 'dialog'].flatMap((over): [string, string[], string[]][] => [
    [`the search of a page lies under ${over}`, ['search', over], [over, 'search']],
    [`the search of a page the turn builds anew still lies under ${over}`, ['search', over, 'turn', 'turn'], [over, 'search']]
  ]),
  ['the account page of a chat opened sideways lies over the notifications', ['turn', 'news', 'account', 'chat', 'turn'], ['chat', 'account', 'news']],
  ['a chat brings the account page along over the notifications', ['account', 'turn', 'news', 'chat', 'turn'], ['chat', 'account', 'news']],
  ...['account', 'group'].map((under): [string, string[], string[]] => [`notifications opened sideways lie over ${under}`, [under, 'turn', 'news', 'turn'], ['news', under]]),
  ['a dialog lies over a drawer and a window', ['window', 'group', 'dialog', 'turn', 'turn'], ['dialog', 'group', 'window']]
];
for (const [what, steps, order] of cases) {
  test(what, async () => {
    start();
    for (const step of steps) {
      if (step === 'turn') await turn();
      else if (step.startsWith('close ')) {
        close(step.slice(6));
        await settle();
      } else await show(step);
    }
    closed = [];
    await closesIn(order, steps.some((step) => step.startsWith('close ')) ? 2 : 1);
  });
}

const lines = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8').split('\n').map((line) => line.trim());
const written: [string, string, string[]][] = [
  ['the pins sheet is low and keeps the place it is given', 'app/explore/PinSheet.tsx', ['useSheetBack(() => change.current(false), open, true, place);']],
  ['the group page keeps the place of its pins through a turn', 'app/explore/ServerRoom.tsx', ['const pinPlace = useSheetPlace(pinSheet);', 'place={pinPlace}']],
  ['notifications tell their layer', 'shared-components/Notifications.tsx', ["useSheetBack(closeNotifications, true, 'notifications');"]],
  ['the search of the phone home and of a phone board lies under every sheet', 'app/search/phone-search.tsx', ['useSheetBack(close, on, true, UNDER_SHEETS)']],
  ['a chat tells its layer', 'shared-components/FriendChat.tsx', ["useSheetBack(() => setLeaving(true), active, 'dm', place);", 'const place = useSheetPlace(open);']],
  ['a block of the about page tells its layer', 'shared-components/about/BlockModal.tsx', ["useSheetBack(onClose, true, 'about-block');"]],
  ['the colors of a block lie in its layer', 'shared-components/about/BlockTools.tsx', ["useSheetBack(() => shut(true), picking !== null, 'about-block');"]],
  ['the preview of the about page tells its layer', 'shared-components/about/AboutPreview.tsx', ["useSheetBack(onClose, true, 'about-preview');"]],
  ['a call tells its layer', 'app/explore/VoicePip.tsx', ["useSheetBack(() => go(false), up, 'voice');"]],
  ['the phone home has that search', 'app/home/PhoneHome.tsx', ['const search = usePhoneSearch({ ...SEARCH, opener: pencil ? PENCIL : SEARCH.opener })']],
  ['a phone board has that search', 'app/board/phone-board.tsx', ['const search = usePhoneSearch({ place, field: FIELD, opener: OPENER, page: board })']],
  ['a debug window tells its layer', 'shared-components/debug/DebugPanel.tsx', ['useSheetBack(onClose, true, id);']]
];
for (const [what, path, wanted] of written) {
  test(what, () => {
    for (const line of wanted) assert.equal(lines(path).filter((one) => one === line).length, 1, `${path}: ${line}`);
  });
}

for (const [what, look] of [['the account page', { side: 'right', stack: 'account', strip: true }], ['the group drawer', { side: 'left', stack: 'group' }]] as const) test(`${what} that closes is drawn until its slide is over, every time`, async () => {
  const seen: boolean[] = [];
  const root = createRoot(nodeOf('div') as never);
  const draw = (open: boolean) => {
    const props = { ...look, open, onOpenChange: nothing, label: 'you', children: (shown: boolean) => (seen.push(shown), null) };
    flushSync(() => root.render(createElement(SwipeDrawer, props)));
  };
  const slide = () => new Promise((done) => setTimeout(done, 260));
  draw(false);
  await slide();
  assert.equal(seen.at(-1), false);
  for (let i = 0; i < 3; i += 1) {
    draw(true);
    await slide();
    assert.equal(seen.at(-1), true);
    draw(false);
    assert.equal(seen.at(-1), true, `gone at once, close ${i + 1}`);
    await slide();
    assert.equal(seen.at(-1), false);
  }
  root.unmount();
});

type Drawn = { attrs: Map<string, string>; heard: Map<string, (e: unknown) => void>; style: Record<string, string>; className?: string };
const drawer = (strip: boolean) => {
  const made: Drawn[] = [];
  const plain = page.createElement;
  page.createElement = (name: string) => {
    const attrs: Drawn['attrs'] = new Map();
    const heard: Drawn['heard'] = new Map();
    const node = Object.assign(nodeOf(name), {
      attrs,
      heard,
      offsetWidth: 300,
      setAttribute: (what: string, value: string) => void attrs.set(what, String(value)),
      removeAttribute: (what: string) => void attrs.delete(what),
      addEventListener: (what: string, run: (e: unknown) => void) => void heard.set(what, run)
    });
    made.push(node as unknown as Drawn);
    return node;
  };
  const root = createRoot(nodeOf('div') as never);
  const draw = (open: boolean) => {
    const props = { side: 'right' as const, stack: 'account' as const, strip, open, onOpenChange: nothing, label: 'you', children: () => null };
    flushSync(() => root.render(createElement(SwipeDrawer, props)));
  };
  const one = (what: string) => made.find((node) => node.attrs.has(what))!;
  const classes = () => (one('data-drawer').attrs.get('class') ?? one('data-drawer').className ?? '').split(' ');
  return {
    draw,
    look: () => ({ covers: one('data-drawer').attrs.has('data-covers'), passes: classes().includes('pointer-events-none'), hidden: classes().includes('invisible') }),
    opened: () => one('data-drawer').attrs.has('data-drawer-open'),
    panelInert: () => one('role').attrs.has('inert'),
    panelAt: () => one('role').style.transform,
    touch: (what: string, x: number, timeStamp: number) => flushSync(() => one('data-drawer').heard.get(what)!({ touches: [{ clientX: x, clientY: 100 }], timeStamp, preventDefault: nothing })),
    drop: () => {
      root.unmount();
      page.createElement = plain;
    }
  };
};
const slideOver = () => new Promise((done) => setTimeout(done, 260));

test('the account page that closes covers the page and takes the presses until its slide is over, every time', async () => {
  const account = drawer(true);
  try {
    account.draw(false);
    assert.deepEqual(account.look(), { covers: false, passes: true, hidden: true });
    for (let i = 0; i < 3; i += 1) {
      account.draw(true);
      await slideOver();
      assert.deepEqual(account.look(), { covers: true, passes: false, hidden: false });
      assert.equal(account.panelInert(), false);
      account.draw(false);
      assert.deepEqual(account.look(), { covers: true, passes: false, hidden: false }, `close ${i + 1}`);
      assert.equal(account.panelInert(), true, 'log out takes no press on the way out');
      assert.equal(account.opened(), false);
      await slideOver();
      assert.deepEqual(account.look(), { covers: false, passes: true, hidden: true });
    }
  } finally {
    account.drop();
  }
});

test('a drawer with nothing left to slide is gone at once', () => {
  const account = drawer(true);
  const plain = sliding;
  try {
    account.draw(true);
    sliding = () => [];
    account.draw(false);
    assert.deepEqual(account.look(), { covers: false, passes: true, hidden: true });
  } finally {
    sliding = plain;
    account.drop();
  }
});

test('a drawer opened again on its way out is not hidden by the slide it broke off', async () => {
  const account = drawer(true);
  try {
    account.draw(true);
    account.draw(false);
    await new Promise((done) => setTimeout(done, 100));
    account.draw(true);
    await slideOver();
    assert.deepEqual(account.look(), { covers: true, passes: false, hidden: false });
  } finally {
    account.drop();
  }
});

test('a drawer closed under a finger slides out from there and hears that finger no more', () => {
  const account = drawer(true);
  try {
    account.draw(true);
    account.touch('touchstart', 100, 0);
    account.touch('touchmove', 175, 50);
    assert.equal(account.panelAt(), 'translateX(25%)');
    account.draw(false);
    assert.equal(account.panelAt(), 'translateX(100%)');
    account.touch('touchmove', 200, 100);
    assert.equal(account.panelAt(), 'translateX(100%)');
  } finally {
    account.drop();
  }
});

test('a finger on the account page that slides out does not pull it back', async () => {
  const account = drawer(true);
  try {
    account.draw(true);
    await slideOver();
    account.touch('touchstart', 100, 0);
    account.touch('touchmove', 175, 50);
    assert.equal(account.panelAt(), 'translateX(25%)');
    account.touch('touchcancel', 175, 60);
    account.draw(false);
    assert.equal(account.panelAt(), 'translateX(100%)');
    account.touch('touchstart', 100, 100);
    account.touch('touchmove', 175, 150);
    assert.equal(account.panelAt(), 'translateX(100%)');
  } finally {
    account.drop();
  }
});

test('a drawer without a strip takes the presses until its slide is over, and never says it covers', async () => {
  const group = drawer(false);
  try {
    group.draw(false);
    group.draw(true);
    await slideOver();
    assert.equal(group.look().covers, false);
    assert.equal(group.look().passes, false);
    group.draw(false);
    assert.deepEqual(group.look(), { covers: false, passes: false, hidden: false });
    assert.equal(group.panelInert(), true);
    await slideOver();
    assert.deepEqual(group.look(), { covers: false, passes: true, hidden: true });
  } finally {
    group.drop();
  }
});
