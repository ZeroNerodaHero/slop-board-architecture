import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    const source = readFileSync(fileURLToPath(url), 'utf8').replace("import { createPortal } from 'react-dom';", 'const createPortal = (what: unknown) => what;');
    return { format: 'module', source: ts.transpileModule(source, { compilerOptions }).outputText, shortCircuit: true };
  }
});
registerHooks({
  resolve: (specifier, context, next) => next(specifier.endsWith('/avatar-data') ? `${specifier}.ts` : specifier, context)
});
await import('./alias.ts');

const nothing = () => undefined;
type Node = Record<string, unknown> & { id?: string; kids: Node[]; scrollTop: number };
class Box {}
const nodeOf = (name: string): Node => {
  const kids: Node[] = [];
  const add = (kid: Node) => void kids.push(kid);
  const rect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
  const node = Object.assign(new Box(), {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    tagName: name.toUpperCase(),
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: page,
    style: { setProperty: nothing, removeProperty: nothing, getPropertyValue: () => '' },
    dataset: {},
    textContent: '',
    scrollTop: 0,
    kids,
    ...Object.fromEntries(['focus', 'blur', 'addEventListener', 'removeEventListener', 'removeAttribute'].map((what) => [what, nothing])),
    setAttribute(what: string, value: string) {
      if (what === 'id') Object.assign(node, { id: value });
    },
    appendChild: add,
    insertBefore: add,
    removeChild: (kid: Node) => void kids.splice(kids.indexOf(kid), 1),
    querySelector: () => null,
    querySelectorAll: () => [],
    getContext: () => null,
    getBoundingClientRect: () => rect,
    contains: () => false
  }) as unknown as Node;
  return node;
};
const page: Record<string, unknown> = {
  nodeType: 9,
  nodeName: '#document',
  addEventListener: nothing,
  removeEventListener: nothing,
  activeElement: null,
  visibilityState: 'visible',
  createElement: nodeOf,
  createElementNS: (_: string, name: string) => nodeOf(name),
  createTextNode: () => ({ nodeType: 3, ownerDocument: page, kids: [] }),
  getElementById: () => null,
  querySelector: () => null
};
Object.assign(page, { documentElement: nodeOf('html'), body: nodeOf('body') });
const kept = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  HTMLIFrameElement: class {},
  HTMLElement: Box,
  Element: Box,
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  location: { pathname: '/', search: '', hash: '', host: 'x', origin: 'http://x', href: 'http://x/', protocol: 'http:' },
  matchMedia: (query: string) => ({ matches: query.includes('767.98'), addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: nothing
});
Object.defineProperty(globalThis, 'history', { value: { state: null, length: 1, pushState: nothing, replaceState: nothing, back: nothing } });

const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter } = await import('react-router-dom');
const { QueryClientProvider } = await import('@tanstack/react-query');
const { useAtomValue, Provider } = await import('jotai');
const { store } = await import('../src/infra/store.ts');
const { queryClient } = await import('../src/infra/query-client.ts');
const { friendsOpenAtom } = await import('../src/infra/atoms/follow-atoms.ts');
const { closeNotifications, notificationsAtom, notificationsOpenAtom, openNotificationsOver } = await import('../src/infra/atoms/notification-atoms.ts');
const { closeUserModal, openUserModalOver, userModalOpenAtom } = await import('../src/infra/atoms/user-modal-atoms.ts');
const { dmOpenAtom, hideDms, openDmList } = await import('../src/infra/atoms/dm-atoms.ts');
const { authDialogAtom, closeAuthDialog } = await import('../src/infra/atoms/auth-atoms.ts');
const { logoutWarningAtom, shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts');
const { openChatUnasked } = await import('../src/infra/atoms/chat-unasked.ts');
const { acceptRequest } = await import('../src/infra/friend-asks.ts');
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { overArrived } = await import('../src/infra/atoms/account-over.ts');
const { PhoneAccount } = await import('../src/shared-components/PhoneAccount.tsx');

interface Who {
  me: string | null;
  page: string | null;
}

function Sheet({ who }: { who: Who }) {
  const shown = useAtomValue(friendsOpenAtom);
  return shown ? createElement(PhoneAccount, { shown, ...who, avatar: null, onClose: () => store.set(friendsOpenAtom, false) }) : null;
}

let drop: () => void = nothing;
afterEach(() => {
  drop();
  closeNotifications();
  closeUserModal();
  hideDms();
  closeAuthDialog();
  store.set(logoutWarningAtom, false);
  store.set(shieldStateAtom, 'off');
  store.set(meAtom, null);
});
queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } });
after(() => queryClient.clear());
const find = (node: Node, id: string): Node | undefined => (node.id === id ? node : node.kids.map((kid) => find(kid, id)).find(Boolean));
const press = (node: Node | undefined) => {
  const key = Object.keys(node ?? {}).find((name) => name.startsWith('__reactProps$'));
  const props = node?.[key ?? ''] as { onClick: (e: unknown) => void };
  flushSync(() => props.onClick({ currentTarget: node }));
};
const start = (who: Partial<Who> = {}) => {
  const host = nodeOf('div');
  const root = createRoot(host as unknown as Element);
  store.set(friendsOpenAtom, true);
  store.set(notificationsAtom, []);
  const sheet = createElement(MemoryRouter, null, createElement(Sheet, { who: { me: 'ann', page: '/profile/ann', ...who } }));
  flushSync(() => root.render(createElement(Provider, { store }, createElement(QueryClientProvider, { client: queryClient }, sheet))));
  drop = () => flushSync(() => root.unmount());
  const list = find(host, 'account-page');
  assert.ok(list);
  list.scrollTop = 240;
  return { host, list };
};

for (const id of ['drawer-notifications', 'notifications-new']) {
  test(`${id} opens notifications and leaves the account sheet as it was`, () => {
    const { host, list } = start();
    press(find(host, id));
    assert.equal(store.get(notificationsOpenAtom), true);
    assert.equal(store.get(friendsOpenAtom), true);
    assert.equal(find(host, 'account-page'), list);
    flushSync(closeNotifications);
    assert.equal(store.get(friendsOpenAtom), true);
    assert.equal(find(host, 'account-page'), list);
    assert.equal(list.scrollTop, 240);
  });
}

test('settings open and leave the account sheet as it was', () => {
  const { host, list } = start();
  press(find(host, 'settings'));
  assert.equal(store.get(userModalOpenAtom), true);
  assert.equal(store.get(friendsOpenAtom), true);
  flushSync(closeUserModal);
  assert.equal(find(host, 'account-page'), list);
  assert.equal(list.scrollTop, 240);
});

const SHEET_OF: Record<string, string> = { 'drawer-notifications': 'news', 'notifications-new': 'news', settings: 'settings', 'dms-open': 'chat', 'friends-manage': 'chat', logout: 'settings' };
const openNow = () =>
  Object.entries({ news: store.get(notificationsOpenAtom), settings: store.get(userModalOpenAtom), chat: store.get(dmOpenAtom), login: store.get(authDialogAtom) !== null, account: store.get(friendsOpenAtom) })
    .filter(([, on]) => on)
    .map(([name]) => name)
    .join(' ');
const passed = () => new Promise((done) => setTimeout(done, 5));
const accepting = () => {
  store.set(meAtom, 'ann');
  globalThis.fetch = (url) => Promise.resolve(Response.json(String(url).endsWith('/accept') ? { name: 'pal1' } : []));
};
const warned = () => {
  store.set(shieldStateAtom, 'ready');
  globalThis.fetch = () => Promise.resolve(Response.json({ logins: 1 }));
};

for (const first of Object.keys(SHEET_OF)) {
  for (const second of Object.keys(SHEET_OF)) {
    test(`${first} then ${second}, nothing loaded yet: only the last one opens`, async () => {
      warned();
      const { host } = start();
      press(find(host, first));
      if (first === 'logout') await passed();
      press(find(host, second));
      await passed();
      assert.equal(openNow(), `${SHEET_OF[second]} account`);
      assert.equal(store.get(logoutWarningAtom), second === 'logout');
    });
  }
  for (const wait of [true, false]) {
    test(`${first}, then the account sheet closes ${wait ? 'before its file came' : 'at once'}: nothing opens`, async () => {
      warned();
      const { host } = start();
      press(find(host, first));
      if (wait) await passed();
      press(find(host, 'user-drawer-back'));
      await passed();
      assert.equal(openNow(), '');
      assert.equal(store.get(logoutWarningAtom), false);
    });
  }
}

test('a press while the log out check still runs keeps its sheet', async () => {
  warned();
  const { host } = start();
  press(find(host, 'logout'));
  press(find(host, 'drawer-notifications'));
  await passed();
  assert.equal(openNow(), 'news account');
  assert.equal(store.get(logoutWarningAtom), false);
});

test('picking a name drops the notifications on their way and still opens settings', () => {
  const { host } = start({ page: null });
  press(find(host, 'drawer-notifications'));
  press(find(host, 'you'));
  assert.equal(openNow(), 'settings');
});

test('a guest who presses log in and then settings gets settings alone, and the other way round', () => {
  const { host } = start({ me: null, page: null });
  press(find(host, 'account-login'));
  press(find(host, 'settings'));
  assert.equal(openNow(), 'settings account');
  press(find(host, 'signup-link'));
  assert.equal(openNow(), 'login account');
});

test('a sheet asked for from elsewhere stays when the account sheet closes', () => {
  store.set(friendsOpenAtom, false);
  openDmList();
  store.set(friendsOpenAtom, true);
  store.set(friendsOpenAtom, false);
  assert.equal(openNow(), 'chat');
});

for (const id of ['settings', 'drawer-notifications']) {
  test(`${id} pressed while its sheet was already on its way from elsewhere closes with the account sheet`, () => {
    store.set(friendsOpenAtom, false);
    if (id === 'settings') openUserModalOver('x');
    else openNotificationsOver('x');
    const { host } = start();
    press(find(host, id));
    press(find(host, 'user-drawer-back'));
    assert.equal(openNow(), '');
  });

  test(`a chat brought back by itself leaves ${id} on its way alone`, () => {
    const { host } = start();
    press(find(host, id));
    openChatUnasked(openDmList);
    assert.equal(openNow(), `${SHEET_OF[id]} account`);
  });

  test(`a friend request accepted late leaves ${id} pressed after it alone`, async () => {
    const { host } = start();
    accepting();
    const accepted = acceptRequest('1');
    press(find(host, id));
    await accepted;
    assert.equal(openNow(), `${SHEET_OF[id]} account`);
  });
}

test('a chat brought back by itself opens over the account sheet alone and does not swallow the log out warning', async () => {
  warned();
  const { host } = start();
  press(find(host, 'logout'));
  openChatUnasked(openDmList);
  assert.equal(openNow(), 'chat account');
  await passed();
  assert.equal(openNow(), 'settings account');
  assert.equal(store.get(logoutWarningAtom), true);
});

test('a friend request accepted with nothing pressed after it opens its chat', async () => {
  start();
  accepting();
  await acceptRequest('1');
  assert.equal(openNow(), 'chat account');
});

test('the head of the account sheet holds the back arrow and nothing else to press', () => {
  const { host } = start();
  const parts = (node: Node): Node[] => [node, ...(['account-page', 'user-drawer-tools'].includes(node.id ?? '') ? [] : node.kids.flatMap(parts))];
  const pressed = parts(host).filter((node) => ['BUTTON', 'A', 'INPUT'].includes(String(node.tagName)));
  assert.deepEqual(pressed.map((node) => node.id), ['user-drawer-back']);
});

test('a sheet that has arrived stays when another opens over it or the account sheet closes', () => {
  store.set(friendsOpenAtom, true);
  overArrived('chat');
  overArrived('settings');
  openDmList();
  openUserModalOver('settings');
  assert.equal(openNow(), 'settings chat account');
  store.set(friendsOpenAtom, false);
  assert.equal(openNow(), 'settings chat');
});
