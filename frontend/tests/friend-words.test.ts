import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
await import('./alias.ts')

const nothing = () => undefined
const node = { style: { setProperty: nothing, removeProperty: nothing }, dataset: {}, classList: { toggle: nothing, add: nothing, remove: nothing }, setAttribute: nothing, removeAttribute: nothing, appendChild: nothing }
const kept = new Map<string, string>()
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', activeElement: null, documentElement: node, body: node, head: node, createElement: () => ({ ...node }), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }),
  __BUILD__: 'b1',
  location: new URL('http://local/groups/tea'),
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing
})

let list: object[] = []
globalThis.fetch = (async (input: string) => new Response(JSON.stringify(String(input) === '/api/following' ? list : {}), { headers: { 'content-type': 'application/json' } })) as typeof fetch

const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { MemoryRouter } = await import('react-router-dom')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { followingAtom, forgetFollowing, loadFollowing } = await import('../src/infra/atoms/follow-atoms.ts')
const { addedYouWords, FRIEND_WORDS, friendState } = await import('../src/infra/friend-words.ts')
const { store } = await import('../src/infra/store.ts')
const { FollowButton } = await import('../src/shared-components/FollowButton.tsx')
const { PhoneProfile } = await import('../src/app/profile/PhoneProfile.tsx')

const root = fileURLToPath(new URL('../src/', import.meta.url))
const file = (path: string) => readFileSync(root + path, 'utf8')
const drawn = (part: Parameters<typeof createElement>[0], props: object) => renderToStaticMarkup(createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(part, props))))
const button = (props: object) => drawn(FollowButton as never, { id: 'press', name: 'bob', ...props })
const HIDDEN = /<span aria-hidden="true"[^>]*invisible[^>]*>.*?<\/span>/g
const shown = (html: string) => html.replace(HIDDEN, '').replace(/<[^>]+>/g, '')
const label = (html: string) => html.match(/<button[^>]*aria-label="([^"]*)"/)?.[1]
const profile = (addedYou: boolean | undefined) =>
  drawn(PhoneProfile as never, { name: 'bob', mine: false, editing: false, peek: { card: addedYou === undefined ? undefined : { name: 'bob', follows_you: addedYou }, failed: false, gone: false, retry: nothing }, children: null })
    .match(/id="profile-friend"[^>]*>([^<]*)</)?.[1]

const YOURS = '2026-11-02T00:00:00.000Z'
const added = async (mutual: boolean) => {
  list = [{ name: 'bob', verified: true, avatar: null, bio: '', presence: 'online', followed_at: YOURS, mutual }]
  await loadFollowing()
  assert.equal(store.get(followingAtom)?.length, 1)
}

beforeEach(async () => {
  kept.clear()
  list = []
  store.set(meAtom, 'ann')
  forgetFollowing()
  await loadFollowing()
})

for (const { what, mine, addedYou, icon, popup, phone } of [
  { what: 'nobody added anybody', mine: false, addedYou: false, icon: 'send friend request', popup: 'send friend request', phone: 'send friend request' },
  { what: 'they added you', mine: false, addedYou: true, icon: 'accept request', popup: 'accept request', phone: 'accept request' },
  { what: 'you added them', mine: true, addedYou: false, icon: 'cancel request', popup: 'request sent', phone: 'request sent' },
  { what: 'both added each other', mine: true, addedYou: true, icon: 'unfriend', popup: 'friends', phone: 'friends ✓' },
  { what: 'their side is not known yet', mine: false, addedYou: undefined, icon: 'add friend', popup: 'add friend', phone: 'add friend' }
]) {
  test(`in a group, ${what}: "${icon}" on the card and "${popup}" in the popup`, async () => {
    if (mine) await added(!!addedYou)
    assert.equal(label(button({ icon: true, addedYou })), icon)
    assert.equal(shown(button({ asks: true, addedYou })), popup)
    assert.equal(profile(addedYou), phone)
  })
}

test('a list with no word on their side says add friend, and knows a friend from its own answer', async () => {
  assert.equal(shown(button({ small: true })), 'add friend')
  await added(false)
  assert.equal(shown(button({ small: true })), 'request sent')
  await added(true)
  assert.equal(shown(button({ small: true })), 'friends')
})

test('a friend in the list stays a friend when the card was read before they accepted', async () => {
  await added(true)
  assert.equal(label(button({ icon: true, addedYou: false })), 'unfriend')
  assert.equal(profile(false), 'friends ✓')
})

test('a visitor with no account keeps follow: nothing is sent for them', () => {
  store.set(meAtom, null)
  assert.equal(label(button({ icon: true, addedYou: false })), 'follow')
  assert.equal(shown(button({ asks: true, addedYou: false })), 'follow')
  kept.clear()
  assert.equal(friendState({ guest: true, added: true, addedYou: false }), 'following')
  assert.equal(FRIEND_WORDS.following.act, 'unfollow')
  assert.equal(profile(false), 'add friend')
})

test('the button keeps room for every word it can say', async () => {
  const words = (html: string) => (html.match(HIDDEN) ?? []).map((span) => span.replace(/<[^>]+>/g, ''))
  const before = words(button({ asks: true, addedYou: false }))
  await added(true)
  assert.deepEqual(words(button({ asks: true, addedYou: true })), before)
  for (const state of ['unknown', 'none', 'asked', 'sent', 'friends'] as const) assert.ok(before.includes(FRIEND_WORDS[state].word) && before.includes(FRIEND_WORDS[state].act), state)
})

test('every text is eight words or fewer', () => {
  for (const words of Object.values(FRIEND_WORDS)) for (const text of [words.word, words.act, words.about('bob')]) assert.ok(text.split(' ').length <= 8, text)
})

test('the group card and the popup are told whether they added you', () => {
  assert.match(file('shared-components/PersonCard.tsx'), /<FollowButton[^>]*addedYou=\{peek\?\.follows_you\} icon/)
  assert.match(file('shared-components/ProfilePopup.tsx'), /<FollowButton id="profile-popup-follow"[^>]*addedYou=\{card\?\.follows_you\} asks/)
})

test('a notification says who was first, and stays neutral when it cannot tell', () => {
  const at = Date.parse(YOURS)
  const yours = { followed_at: YOURS }
  assert.equal(addedYouWords(at, undefined, true), 'sent you a friend request')
  assert.equal(addedYouWords(at - 60_000, yours, true), 'sent you a friend request')
  assert.equal(addedYouWords(at + 60_000, yours, true), 'accepted your friend request')
  assert.equal(addedYouWords(at + 20, yours, true), 'added you as a friend')
  assert.equal(addedYouWords(at - 20, yours, true), 'added you as a friend')
  assert.equal(addedYouWords(at, undefined, false), 'added you as a friend')
})
