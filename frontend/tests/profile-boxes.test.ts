import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  resolve(specifier, context, next) {
    if (!/^\.{1,2}\//.test(specifier) || !context.parentURL?.includes('/src/') || /\.\w+$/.test(specifier)) return next(specifier, context);
    try {
      return next(`${specifier}.ts`, context);
    } catch {
      return next(`${specifier}.tsx`, context);
    }
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { PhoneProfile, PhoneProfileLoading } = await import('../src/app/profile/PhoneProfile.tsx');

const drawn = (phone: boolean, editing: boolean, more: object = {}) => {
  const peek = { card: undefined, presence: undefined, failed: false, gone: false, retry: () => undefined };
  const props = { phone, name: 'ann', mine: true, editing, peek, children: createElement('main'), ...more };
  return renderToStaticMarkup(createElement(PhoneProfile, props));
};

test('on a computer the boxes of the phone profile take no room around the page', () => {
  for (const editing of [false, true]) assert.equal(drawn(false, editing), '<div class="contents"><div class="contents"><main></main></div></div>');
});

test('on a phone the page keeps its room', () => {
  assert.match(drawn(true, false), /<div class="p-3"><main>/);
  assert.match(drawn(true, true), /<div class="pt-\[calc\(0\.6875rem\+4px\)\]"><main>/);
});

test('on the phone home the page starts closer to the bar, which has no line there', () => {
  assert.match(drawn(true, false, { tab: true }), /<div class="px-3 pb-3 pt-0\.5"><main>/);
});

test('your own phone profile has no buttons, a visitor gets two', () => {
  assert.doesNotMatch(drawn(true, false), /<button|profile-actions|joined/);
  assert.match(drawn(true, false, { mine: false }), /id="profile-actions" aria-busy="true"/);
  assert.doesNotMatch(drawn(false, false, { mine: false }), /profile-actions/);
});

test('the loading shapes have the buttons of a visitor alone, and wait to know whose page it is', () => {
  const bones = (mine: boolean | undefined) => renderToStaticMarkup(createElement(PhoneProfileLoading, { mine })).match(/<span /g)?.length ?? 0;
  assert.deepEqual([bones(undefined), bones(true), bones(false)], [0, 3, 5]);
});
