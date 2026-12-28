import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8').replace("import { createPortal } from 'react-dom';", 'const createPortal = (what: unknown) => what;'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');
Object.assign(globalThis, { document: { body: null } });

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { SwipeDrawer } = await import('../src/shared-components/SwipeDrawer.tsx');

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const draw = (given: { strip?: boolean; open?: boolean }) => {
  const props = { side: 'right' as const, stack: 'account' as const, open: true, onOpenChange: () => undefined, label: 'you', children: () => 'inside', ...given };
  return renderToStaticMarkup(createElement(SwipeDrawer, props));
};

test('a drawer with a strip leaves 12% of the page, at least 32px, under a light shade that lies still behind the panel', () => {
  const html = draw({ strip: true });
  assert.match(html, /w-\[calc\(100%-max\(32px,12vw\)\)\]/);
  assert.match(html, /<div aria-hidden="true" data-drawer-shade="" class="absolute inset-0 touch-none bg-black\/35 transition-opacity duration-200 [^"]*motion-reduce:transition-none" style="opacity:1"><\/div><div /);
  assert.match(html, /role="dialog"[^>]*? class="[^"]* right-0 border-l border-primaryStroke /);
  assert.doesNotMatch(html, /background-color:|backdrop-blur|#0a0b0e/);
});

test('the shade of a drawer with a strip fades by opacity alone, and is gone when it is closed', () => {
  assert.match(draw({ strip: true, open: false }), /data-drawer-shade="" class="[^"]*" style="opacity:0"/);
  const src = read('shared-components/SwipeDrawer.tsx');
  assert.match(src, /style=\{strip \? \{ opacity: fraction \} : /);
  assert.match(src, /drag === null && cn\(strip \? 'transition-opacity' : 'transition-colors', SLIDE\)/);
});

test('an open drawer with a strip covers the whole page, so nothing under it counts as read', () => {
  const page = /^<div data-drawer="right" data-drawer-open="true" data-covers="" class="fixed inset-0 z-50 /;
  assert.match(draw({ strip: true }), page);
  assert.doesNotMatch(draw({ strip: true, open: false }), /data-covers/);
  assert.doesNotMatch(draw({}), /data-covers/);
});

test('the drawer itself is not see-through', () => {
  for (const strip of [true, false]) {
    const box = draw({ strip }).match(/role="dialog"[^>]*? class="([^"]*)"/)?.[1]?.split(' ') ?? [];
    assert.deepEqual(box.filter((name) => /^(bg|opacity|backdrop)-/.test(name)), ['bg-background']);
  }
});

test('a closed drawer with a strip is off the screen', () => {
  assert.match(draw({ strip: true, open: false }), /transform:translateX\(calc\(100% \+ 1 \* max\(32px, 12vw\)\)\)/);
});

test('a drawer without a strip looks as it always did', () => {
  const html = draw({});
  assert.match(html, /class="absolute inset-y-0 flex flex-col [^"]* w-\[90%\] right-0 border-l /);
  assert.match(html, /background-color:rgb\(0 0 0 \/ 0\.6\)/);
  assert.match(html, /transform:translateX\(0%\)/);
  assert.doesNotMatch(html, /data-drawer-shade|transition-opacity|backdrop-blur/);
});

test('only the account page has the strip, and it has a back arrow and no x', () => {
  assert.match(read('shared-components/UserPanel.tsx'), /<SwipeDrawer\s+id="user-drawer"[\s\S]*?\sstrip\s+>/);
  assert.match(read('app/explore/ServerRoom.tsx'), /<SwipeDrawer id="group-drawer" stack="group" side="right" open=\{drawer\} onOpenChange=\{setDrawer\} label=\{[^}]*\}[^}]*\}>/);
  const account = read('shared-components/PhoneAccount.tsx');
  assert.match(account, /id="user-drawer-back"/);
  assert.doesNotMatch(account, /user-drawer-close|RiCloseLine/);
});
