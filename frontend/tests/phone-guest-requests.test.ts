import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  load(url, context, next) {
    if (/\/(PhoneFriends|Face)\.tsx$/.test(url)) return { format: 'module', source: 'export const PhoneFriends = () => null; export const Face = () => null', shortCircuit: true };
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

const { QueryClientProvider } = await import('@tanstack/react-query');
const { Provider } = await import('jotai');
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { MemoryRouter } = await import('react-router-dom');
const { ASKS_KEY } = await import('../src/contracts/ask.ts');
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { searchQueryAtom } = await import('../src/infra/atoms/follow-atoms.ts');
const { queryClient } = await import('../src/infra/query-client.ts');
const { store } = await import('../src/infra/store.ts');
const { PhoneAccount } = await import('../src/shared-components/PhoneAccount.tsx');

function draw(me: string | null, waiting: number) {
  store.set(meAtom, me);
  const requests = Array.from({ length: waiting }, (_, i) => ({ id: `q${i}`, board: 'random', slug: 'abc', postId: i, status: 'pending', incoming: true, from: null }));
  queryClient.setQueryData([...ASKS_KEY, me ?? ''], { requests: [...requests, { id: 'out', board: 'random', slug: 'abc', postId: 99, status: 'pending', incoming: false }] });
  const page = createElement(PhoneAccount, { shown: true, me, page: null, avatar: null, onClose: () => undefined });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, page))));
}

const row = (html: string) => /<button id="friends-manage".*?<\/button>/.exec(html)?.[0].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

beforeEach(() => store.set(searchQueryAtom, ''));

test('signed out, the account page shows how many friend requests wait', () => {
  assert.equal(row(draw(null, 1)), '1 friend request');
  assert.equal(row(draw(null, 8)), '8 friend requests');
});

test('signed out with none waiting, the account page has no request row', () => {
  assert.equal(row(draw(null, 0)), undefined);
});

test('the guest row sits under the scrolling page, so its arrival moves nothing above it', () => {
  const html = draw(null, 1);
  const without = draw(null, 0);
  const at = html.indexOf('<div class="shrink-0 border-t border-primaryStroke group-data-[finding]/account:hidden"><button id="friends-manage"');
  assert.ok(at > html.indexOf('id="friends-search"'));
  assert.equal(html.slice(0, at), without.slice(0, at));
  assert.ok(without.slice(at).startsWith('<div id="user-drawer-tools"'));
});

test('the guest row steps aside for search results', () => {
  store.set(searchQueryAtom, 'bob');
  assert.equal(row(draw(null, 1)), undefined);
});

test('the page steps aside only while something is searched for', () => {
  assert.doesNotMatch(draw('ann', 1), /data-finding/);
  store.set(searchQueryAtom, 'bob');
  assert.match(draw('ann', 1), /data-finding="true"/);
  store.set(searchQueryAtom, '');
  assert.doesNotMatch(draw('ann', 1), /data-finding/);
});

test('signed in, the count stays in its one place', () => {
  assert.equal(draw('ann', 2).match(/id="friends-manage"/g)?.length, 1);
});
