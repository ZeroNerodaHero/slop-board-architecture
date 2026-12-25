import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

const ROOM = 226;
const nothing = () => undefined;
const page = { nodeType: 9, nodeName: '#document', addEventListener: nothing, removeEventListener: nothing, activeElement: null };
const box = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, addEventListener: nothing, removeEventListener: nothing };
let words = 0;
let measured = 0;
const line = {
  clientWidth: ROOM,
  get scrollWidth() {
    measured += 1;
    return Math.max(ROOM, Math.ceil(words));
  },
  getBoundingClientRect: () => ({ width: ROOM })
};
const late = () => {
  let arrive: () => void = nothing;
  const loaded = new Promise<void>((done) => (arrive = done));
  return { status: 'loading', loaded, arrive };
};
const fonts = Object.assign([] as ReturnType<typeof late>[], { addEventListener: nothing, removeEventListener: nothing });
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: nothing,
  removeEventListener: nothing,
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  HTMLIFrameElement: class {},
  ResizeObserver: class {
    observe = nothing;
    disconnect = nothing;
  },
  document: { ...page, fonts, createRange: () => ({ selectNodeContents: nothing, getBoundingClientRect: () => ({ width: words }) }) }
});

const { createElement, useLayoutEffect } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { useCut } = await import('../src/app/profile/PhoneBio.tsx');

const settle = () => new Promise((done) => setImmediate(done));
const seen = { cut: false };
let leave: () => void = nothing;
let font = late();

function Line() {
  const cut = useCut(line as unknown as HTMLElement, 'words');
  useLayoutEffect(() => {
    Object.assign(seen, { cut });
  }, [cut]);
  return null;
}

async function arrive(width: number) {
  words = width;
  font.arrive();
  await settle();
  flushSync(nothing);
  await settle();
}

beforeEach(() => {
  font = late();
  fonts.splice(0, fonts.length, font);
  words = 258.5;
  const root = createRoot(box as unknown as Element);
  flushSync(() => root.render(createElement(Line)));
  leave = () => flushSync(() => root.unmount());
  assert.equal(seen.cut, true);
});
afterEach(() => leave());

test('a bio that fits once its font is there is no longer cut, without a loadingdone', async () => {
  await arrive(204.4);
  assert.equal(seen.cut, false);
});

test('a bio still too long in its font stays cut', async () => {
  await arrive(240);
  assert.equal(seen.cut, true);
});

test('a font that arrives after the page is left measures nothing', async () => {
  leave();
  leave = nothing;
  const before = measured;
  await arrive(204.4);
  assert.equal(measured, before);
});
