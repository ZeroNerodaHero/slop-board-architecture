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
const { closeNotifications, notificationsAtom, notificationsOpenAtom, notificationsOverAtom } = await import('../src/infra/atoms/notification-atoms.ts');
const { closeUserModal, userModalOpenAtom, userModalOverAtom } = await import('../src/infra/atoms/user-modal-atoms.ts');
const { PhoneAccount } = await import('../src/shared-components/PhoneAccount.tsx');

function Sheet() {
  const shown = useAtomValue(friendsOpenAtom);
  return shown ? createElement(PhoneAccount, { shown, me: 'ann', page: '/profile/ann', avatar: null, onClose: () => store.set(friendsOpenAtom, false) }) : null;
}

let drop: () => void = nothing;
afterEach(() => {
  drop();
  closeNotifications();
  closeUserModal();
});
after(() => queryClient.clear());
const find = (node: Node, id: string): Node | undefined => (node.id === id ? node : node.kids.map((kid) => find(kid, id)).find(Boolean));
const press = (node: Node | undefined) => {
  const key = Object.keys(node ?? {}).find((name) => name.startsWith('__reactProps$'));
  const props = node?.[key ?? ''] as { onClick: (e: unknown) => void };
  flushSync(() => props.onClick({ currentTarget: node }));
};
const start = () => {
  const host = nodeOf('div');
  const root = createRoot(host as unknown as Element);
  store.set(friendsOpenAtom, true);
  store.set(notificationsAtom, []);
  const sheet = createElement(MemoryRouter, null, createElement(Sheet));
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

for (const [first, second] of [['drawer-notifications', 'settings'], ['notifications-new', 'settings'], ['settings', 'drawer-notifications'], ['settings', 'notifications-new']] as const) {
  test(`${second} pressed after ${first} is the only one open`, () => {
    const { host } = start();
    press(find(host, first));
    press(find(host, second));
    assert.equal(store.get(userModalOpenAtom), second === 'settings');
    assert.equal(store.get(userModalOverAtom), second === 'settings' ? second : null);
    assert.equal(store.get(notificationsOpenAtom), second !== 'settings');
    assert.equal(store.get(notificationsOverAtom), second === 'settings' ? null : second);
    assert.equal(store.get(friendsOpenAtom), true);
  });
}

test('the head of the account sheet holds the back arrow and nothing else to press', () => {
  const { host } = start();
  const parts = (node: Node): Node[] => [node, ...(['account-page', 'user-drawer-tools'].includes(node.id ?? '') ? [] : node.kids.flatMap(parts))];
  const pressed = parts(host).filter((node) => ['BUTTON', 'A', 'INPUT'].includes(String(node.tagName)));
  assert.deepEqual(pressed.map((node) => node.id), ['user-drawer-back']);
});
