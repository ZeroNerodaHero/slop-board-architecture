import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import type { ReactElement, ReactNode, RefObject } from 'react';
import ts from 'typescript';

registerHooks({
  resolve(specifier, context, next) {
    if (!/^\.\.?\//.test(specifier) || !context.parentURL?.includes('/src/')) return next(specifier, context);
    const base = new URL(specifier, context.parentURL).href;
    const hit = [base, `${base}.ts`, `${base}.tsx`].find((href) => existsSync(fileURLToPath(href)));
    return next(hit ?? specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

const nothing = () => undefined;
const doc = Object.assign(new EventTarget(), {
  nodeType: 9,
  nodeName: '#document',
  activeElement: null,
  visibilityState: 'visible',
  cookie: '',
  documentElement: { dataset: {}, style: {}, classList: { toggle: nothing, add: nothing, remove: nothing } },
  querySelector: () => null,
  getElementById: () => null
});
const kept = new Map<string, string>();
const watching: (() => void)[] = [];
class Watch {
  constructor(run: () => void) {
    watching.push(run);
  }
  observe = nothing;
  disconnect = nothing;
}
Object.assign(globalThis, {
  window: globalThis,
  document: doc,
  location: new URL('http://local/groups'),
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  getComputedStyle: () => ({ fontSize: '16px' }),
  HTMLIFrameElement: class {},
  HTMLElement: class {},
  ResizeObserver: Watch,
  addEventListener: nothing,
  removeEventListener: nothing
});
globalThis.fetch = (async () => new Response('[]', { headers: { 'content-type': 'application/json' } })) as typeof fetch;

const { Provider } = await import('jotai');
const { createElement, isValidElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter } = await import('react-router-dom');
const { Friends } = await import('../src/shared-components/Friends.tsx');
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { myServersAtom } = await import('../src/infra/atoms/groups-atoms.ts');
const { queryClient } = await import('../src/infra/query-client.ts');
const { store } = await import('../src/infra/store.ts');
after(() => queryClient.clear());

const pause = (ms = 5) => new Promise((done) => setTimeout(done, ms));

function giveHeight(node: ReactNode): void {
  if (Array.isArray(node)) return node.forEach(giveHeight);
  if (!isValidElement(node)) return;
  const { ref, children } = (node as ReactElement<{ ref?: RefObject<unknown>; children?: ReactNode }>).props;
  if (ref && typeof ref === 'object') ref.current = { clientHeight: 400 };
  giveHeight(children);
}

function Panel() {
  giveHeight(Friends({ open: true } as Parameters<typeof Friends>[0]));
  return null;
}

function opened(): WeakRef<object> {
  const den = { name: 'den', slug: 'den', title: 'den', badge: 'AB', color: '#112233', about: '', members: 1, mine: true, public: true, channels: [], muted: [] };
  store.set(myServersAtom, [den] as never);
  const box = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener: nothing, removeEventListener: nothing, textContent: '' };
  const root = createRoot(box as unknown as Element);
  flushSync(() => root.render(createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(Panel)))));
  after(() => root.unmount());
  return new WeakRef(den);
}

test('the open sidebar lets go of the groups it was first drawn with', async () => {
  store.set(meAtom, 'ann');
  const den = opened();
  await pause();
  assert.equal(watching.length, 1);
  flushSync(() => store.set(meAtom, null));
  for (const servers of [undefined, [], undefined]) flushSync(() => store.set(myServersAtom, servers));
  await pause();
  for (let i = 0; i < 5; i++) {
    gc();
    await pause();
  }
  assert.equal(den.deref() === undefined, true);
});
