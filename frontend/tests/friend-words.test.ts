import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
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
let me: string | null = 'ann'
let broken = false
let line: (() => void)[] | null = null
const says = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (input: string) => {
  const path = String(input)
  const waiting = line
  if (waiting) await new Promise<void>((go) => waiting.push(go))
  if (path === '/api/me') return me ? says({ name: me }) : says(null)
  if (path !== '/api/following') return says({})
  return broken ? says({ error: 'broke' }, 400) : says(list)
}) as typeof fetch
const release = async () => {
  const held = line ?? []
  line = null
  for (const go of held) go()
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done))
}

const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { MemoryRouter } = await import('react-router-dom')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { follow, followingAtom, followingFailedAtom, forgetFollowing, loadFollowing, peeksAtom, unfollow } = await import('../src/infra/atoms/follow-atoms.ts')
const { addedYouWords, FRIEND_WORDS, friendState } = await import('../src/infra/friend-words.ts')
const { store } = await import('../src/infra/store.ts')
const { FollowButton } = await import('../src/shared-components/FollowButton.tsx')
const { PhoneProfileActions } = await import('../src/app/profile/PhoneProfileActions.tsx')

const root = fileURLToPath(new URL('../src/', import.meta.url))
const file = (path: string) => readFileSync(root + path, 'utf8')
const drawn = (part: Parameters<typeof createElement>[0], props: object) => renderToStaticMarkup(createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(part, props))))
const button = (props: object) => drawn(FollowButton as never, { id: 'press', name: 'bob', ...props })
const HIDDEN = /<span aria-hidden="true"[^>]*invisible[^>]*>.*?<\/span>/g
const shown = (html: string) => html.replace(HIDDEN, '').replace(/<[^>]+>/g, '')
const label = (html: string) => html.match(/<button[^>]*aria-label="([^"]*)"/)?.[1]
const profile = (addedYou: boolean | undefined) =>
  drawn(PhoneProfileActions as never, { name: 'bob', ready: true, peek: { card: addedYou === undefined ? undefined : { name: 'bob', follows_you: addedYou }, failed: false, gone: false, retry: nothing } })
    .match(/id="profile-friend"[^>]*aria-label="([^"]*)"/)?.[1]
    ?.replace('&#x27;', "'")

const YOURS = '2026-11-02T00:00:00.000Z'
const added = async (mutual: boolean) => {
  list = [{ name: 'bob', verified: true, avatar: null, bio: '', presence: 'online', followed_at: YOURS, mutual }]
  await loadFollowing()
  assert.equal(store.get(followingAtom)?.length, 1)
}

beforeEach(async () => {
  kept.clear()
  list = []
  me = 'ann'
  broken = false
  store.set(meAtom, 'ann')
  forgetFollowing()
  await loadFollowing()
})
afterEach(async () => {
  await release()
  forgetFollowing()
})

const become = (name: string | null) => {
  me = name
  store.set(meAtom, name)
  forgetFollowing()
}
const small = () => shown(button({ small: true }))
const read = (part: object) => store.set(peeksAtom, { bob: { card: { name: 'bob', bio: '', verified: true, avatar: null, presence: 'online', followers: 1, ...part }, at: Date.now() } })
const popup = () => {
  const card = store.get(peeksAtom).bob?.card
  return button({ asks: true, added: card?.following, addedYou: card?.follows_you })
}

for (const { what, ends } of [
  { what: 'the list comes back', ends: 'friends' },
  { what: 'the list fails', ends: 'added' },
  { what: 'signing out', ends: 'follow' },
  { what: 'an account switch', ends: 'add friend' }
]) {
  test(`adding from a list never claims a request is waiting before the list is back: ${what}`, async () => {
    broken = what === 'the list fails'
    list = [{ name: 'bob', verified: true, avatar: null, bio: '', presence: 'online', followed_at: YOURS, mutual: true }]
    const pressed = follow('bob')
    await pressed
    assert.equal(small(), 'added')
    line = []
    void loadFollowing()
    assert.equal(small(), 'added')
    if (what === 'signing out') become(null)
    if (what === 'an account switch') become('dan')
    await release()
    assert.equal(store.get(followingFailedAtom), broken)
    assert.equal(small(), ends)
  })
}

test('a request the list has seen unanswered still says request sent', async () => {
  list = [{ name: 'bob', verified: true, avatar: null, bio: '', presence: 'online', followed_at: YOURS, mutual: false }]
  await follow('bob')
  await release()
  assert.equal(small(), 'request sent')
})

test('the popup knows their side from its own card while the list is away', async () => {
  read({ following: false, follows_you: false })
  broken = true
  await follow('bob')
  await release()
  assert.equal(shown(popup()), 'request sent')
})

for (const way of ['has not loaded', 'failed to load']) {
  test(`the popup takes the card's word for a friend while your list ${way}`, async () => {
    forgetFollowing()
    if (way === 'failed to load') {
      broken = true
      await loadFollowing()
      assert.equal(store.get(followingFailedAtom), true)
    }
    assert.equal(store.get(followingAtom), undefined)
    read({ following: true, follows_you: true })
    assert.equal(shown(popup()), 'friends')
    assert.match(popup(), /data-following="true"/)
    read({ following: true, follows_you: false })
    assert.equal(shown(popup()), 'request sent')
    read({ following: true, follows_you: true })
    assert.equal(await unfollow('bob'), true)
    assert.equal(shown(popup()), 'accept request')

    read({ following: true, follows_you: true })
    store.set(meAtom, undefined)
    assert.doesNotMatch(popup(), /data-following="true"/)
    store.set(meAtom, null)
    assert.equal(shown(popup()), 'follow')
    become('dan')
    assert.equal(shown(popup()), 'add friend')
  })
}

test('once your list is there it is the one that counts', () => {
  read({ following: true, follows_you: true })
  assert.equal(shown(popup()), 'accept request')
})

for (const { what, mine, addedYou, icon, popup, phone } of [
  { what: 'nobody added anybody', mine: false, addedYou: false, icon: 'send friend request', popup: 'send friend request', phone: 'send bob a friend request' },
  { what: 'they added you', mine: false, addedYou: true, icon: 'accept request', popup: 'accept request', phone: "accept bob's friend request" },
  { what: 'you added them', mine: true, addedYou: false, icon: 'cancel request', popup: 'request sent', phone: 'cancel friend request to bob' },
  { what: 'both added each other', mine: true, addedYou: true, icon: 'unfriend', popup: 'friends', phone: 'unfriend bob' },
  { what: 'their side is not known yet', mine: false, addedYou: undefined, icon: 'add friend', popup: 'add friend', phone: 'add bob as a friend' }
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
  assert.equal(profile(false), 'unfriend bob')
})

test('a visitor with no account keeps follow: nothing is sent for them', () => {
  store.set(meAtom, null)
  assert.equal(label(button({ icon: true, addedYou: false })), 'follow')
  assert.equal(shown(button({ asks: true, addedYou: false })), 'follow')
  kept.clear()
  assert.equal(friendState({ guest: true, added: true, addedYou: false }), 'following')
  assert.equal(FRIEND_WORDS.following.act, 'unfollow')
  assert.equal(profile(false), 'follow bob')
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
  assert.match(file('shared-components/PersonCard.tsx'), /<FollowButton[^>]*added=\{peek\?\.following\} addedYou=\{peek\?\.follows_you\} icon/)
  assert.match(file('shared-components/ProfilePopup.tsx'), /<FollowButton id="profile-popup-follow"[^>]*added=\{card\?\.following\} addedYou=\{card\?\.follows_you\} asks/)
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
