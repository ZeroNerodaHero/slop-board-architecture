import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

registerHooks({
  load(url, context, next) {
    if (url.endsWith('/Face.tsx')) return { format: 'module', source: 'export const Face = () => null', shortCircuit: true };
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

const nothing = () => undefined;
const node = { style: { setProperty: nothing, removeProperty: nothing }, dataset: {}, classList: { toggle: nothing, add: nothing, remove: nothing }, setAttribute: nothing, removeAttribute: nothing, appendChild: nothing };
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', activeElement: null, documentElement: node, body: node, head: node, createElement: () => ({ ...node }), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }),
  __BUILD__: 'b1',
  location: new URL('http://local/'),
  localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  getComputedStyle: () => ({ fontSize: '16px' }),
  addEventListener: nothing,
  removeEventListener: nothing
});
const person = (name: string) => ({ name, bio: '', verified: true, avatar: null, presence: 'online' as const });
const following = ['bob', 'cat'].map((name) => ({ ...person(name), mutual: true, followed_at: '2026-12-01T00:00:00Z' }));
const ANSWERS: Record<string, unknown> = { '/api/following': following, '/api/me': { name: 'ann' }, '/api/anon-requests': { requests: [] } };
globalThis.fetch = (async (input: string) => new Response(JSON.stringify(ANSWERS[String(input)] ?? {}), { headers: { 'content-type': 'application/json' } })) as typeof fetch;

const { QueryClientProvider } = await import('@tanstack/react-query');
const { Provider } = await import('jotai');
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { MemoryRouter } = await import('react-router-dom');
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { dmsAtom, patchShield } = await import('../src/infra/atoms/dm-atoms.ts');
const { followingAtom, forgetFollowing, loadFollowing } = await import('../src/infra/atoms/follow-atoms.ts');
const { myServersAtom } = await import('../src/infra/atoms/groups-atoms.ts');
const { shieldConfigAtom, shieldMarkAtom, shieldMeAtom, shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts');
const { queryClient } = await import('../src/infra/query-client.ts');
const { store } = await import('../src/infra/store.ts');
const { PhoneAccount } = await import('../src/shared-components/PhoneAccount.tsx');
const { PhoneFriends } = await import('../src/shared-components/PhoneFriends.tsx');

type Config = NonNullable<ReturnType<typeof shieldConfigAtom.read>>;
type State = ReturnType<typeof shieldStateAtom.read>;

const config = (allowed = true, keys = true) => ({ enabled: { keys, dms: true }, allowed }) as unknown as Config;
const mine = { key: null, history: [], logins: 1 } as unknown as ReturnType<typeof shieldMeAtom.read>;
const wrap = (page: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, page))));
const account = () => wrap(createElement(PhoneAccount, { shown: true, me: store.get(meAtom) ?? null, page: null, avatar: null, onClose: () => undefined }));
const friends = () => wrap(createElement(PhoneFriends, { open: true, onPick: () => undefined }));
const button = (html: string, id: string) => new RegExp(`<button id="${id}".*?</button>`).exec(html)?.[0] ?? '';
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const said = (html: string) => /aria-label="([^"]*)"/.exec(html)?.[1];
const chat = (name: string, more: object) => ({ id: name, unread: 0, ...person(name), ...more });

function set(state: State, known = true, on: Config | null = config()) {
  store.set(shieldConfigAtom, on);
  store.set(shieldMeAtom, known ? mine : null);
  store.set(shieldStateAtom, state);
}

after(() => setTimeout(() => process.exit(process.exitCode ?? 0), 100).unref());

beforeEach(async () => {
  store.set(meAtom, 'ann');
  forgetFollowing();
  store.set(myServersAtom, []);
  store.set(dmsAtom, []);
  set('hidden', false, null);
  await loadFollowing();
  assert.equal(store.get(followingAtom)?.length, 2);
});

test('the shield cell is green and filled only when the shield is open on this device', () => {
  for (const [state, mark, word, label] of [
    ['ready', 'on', 'shielded', 'shielded'],
    ['locked', 'locked', 'locked', 'shield locked'],
    ['off', 'off', 'shield', 'shield off'],
    ['unsupported', 'off', 'shield', 'shield off']
  ] as const) {
    set(state);
    const cell = button(account(), 'account-shield');
    assert.match(cell, new RegExp(`data-shield="${mark}"`), state);
    assert.equal(words(cell), word, state);
    assert.equal(said(cell), label, state);
    assert.equal(cell.includes('text-increase'), state === 'ready', state);
    assert.equal(cell.match(/<svg/g)?.length, 1, state);
  }
});

test('while the state is not known the cell keeps its place and draws no shield and no word', () => {
  for (const put of [() => set('hidden', false, null), () => set('hidden', false), () => set('hidden'), () => set('ready', false)]) {
    put();
    const html = account();
    assert.equal(store.get(shieldMarkAtom), 'unknown');
    assert.equal(words(button(html, 'account-shield')), '');
    assert.doesNotMatch(button(html, 'account-shield'), /<svg/);
    assert.match(html, /grid-cols-\[71fr_60fr_90fr_70fr\]/);
  }
});

test('an account that cannot have a shield has three counts and no shield cell', () => {
  for (const on of [config(false), config(true, false)]) {
    set('hidden', false, on);
    const html = account();
    assert.equal(button(html, 'account-shield'), '');
    assert.match(html, /grid-cols-\[78fr_66fr_92fr\]/);
  }
});

test('somebody not signed in has no counts and no shield', () => {
  store.set(meAtom, null);
  assert.doesNotMatch(account(), /account-shield|dms-open|notifications-new/);
});

test('the counts are short to see and whole to hear', () => {
  store.set(dmsAtom, [chat('bob', { unread: 1200 })]);
  const cell = button(account(), 'dms-open');
  assert.equal(words(cell), '1.2k dms');
  assert.equal(said(cell), '1.2k unread dms');
});

test('a friend row has the bubble, and the shield once the chat list says so', () => {
  const row = () => button(friends(), 'friend-bob');
  assert.match(row(), /data-chat-mark="plain"/);
  assert.equal(said(row()), 'message bob · online');
  store.set(dmsAtom, [chat('bob', { shieldOn: true, unread: 2 }), chat('cat', {})]);
  assert.match(row(), /data-chat-mark="shielded"/);
  assert.equal(said(row()), 'message bob, shielded · online · 2 unread');
  assert.match(words(row()), /2 new$/);
  assert.match(button(friends(), 'friend-cat'), /data-chat-mark="plain"/);
  patchShield('bob', { on: false });
  assert.match(row(), /data-chat-mark="plain"/);
});
