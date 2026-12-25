import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  load(url, context, next) {
    if (/\/(PageFrame|Face)\.tsx$/.test(url)) return { format: 'module', source: 'export const CallBarSlot = () => null; export const Face = () => null', shortCircuit: true };
    if (url.endsWith('/Button.tsx')) return { format: 'module', source: 'export const Button = (props) => { globalThis.cells.push(props); return null }', shortCircuit: true };
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

interface Cell {
  children: string;
  onClick: (e: { currentTarget: { focus: () => void } }) => void;
  'aria-expanded': boolean;
}
const cells: Cell[] = [];
Object.assign(globalThis, { cells });

const { Provider } = await import('jotai');
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { authDialogAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { friendsOpenAtom } = await import('../src/infra/atoms/follow-atoms.ts');
const { store } = await import('../src/infra/store.ts');
const { PhoneTop } = await import('../src/shared-components/PhoneTop.tsx');

const draw = () => renderToStaticMarkup(createElement(Provider, { store }, createElement(PhoneTop, null, null)));

beforeEach(() => {
  cells.length = 0;
  store.set(friendsOpenAtom, false);
  store.set(authDialogAtom, null);
});

test('signed out, a tap on the header cell opens the account page and no log in dialog', () => {
  store.set(meAtom, null);
  draw();
  assert.equal(cells.length, 1);
  assert.equal(cells[0]?.children, 'log in');
  assert.equal(cells[0]?.['aria-expanded'], false);
  let focused = 0;
  cells[0]?.onClick({ currentTarget: { focus: () => (focused += 1) } });
  assert.equal(focused, 1);
  assert.equal(store.get(friendsOpenAtom), true);
  assert.equal(store.get(authDialogAtom), null);
});

test('signed in or still loading, the header cell has no log in button', () => {
  store.set(meAtom, 'ann');
  assert.match(draw(), /aria-label="you, friends and dms"/);
  store.set(meAtom, undefined);
  assert.doesNotMatch(draw(), /user-drawer-open/);
  assert.equal(cells.length, 0);
});

test('no line is drawn beside the picture or the log in button', () => {
  for (const me of ['ann', null, undefined]) {
    store.set(meAtom, me);
    const cell = /<div id="phone-you" class="([^"]*)"/.exec(draw())?.[1] ?? '';
    assert.match(cell, /\bh-14 w-14\b/);
    assert.match(cell, /\bpl-px\b/);
    assert.doesNotMatch(cell, /border|divide/);
  }
});
