import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

Object.assign(globalThis, { location: new URL('https://nodentity.test/') })

const answers: Record<string, { status: number; body: unknown }> = {}

globalThis.fetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input), 'https://nodentity.test/')
  const reply = answers[url.pathname] ?? { status: 404, body: { error: 'no such user' } }
  return new Response(JSON.stringify(reply.body), { status: reply.status })
}) as typeof fetch

const { goneNamesAtom, loadPeek, peeksAtom } = await import('../src/infra/atoms/follow-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const words = (tsx: string) => [...tsx.matchAll(/>\s*([a-z][^<>{}]*?)\s*</g)].map((m) => m[1].trim())

test('a 404 card marks the name gone, not failed', async () => {
  await loadPeek('zzznotarealuser123')
  assert.equal(store.get(goneNamesAtom).zzznotarealuser123, true)
  assert.equal(store.get(peeksAtom).zzznotarealuser123, undefined)
})

test('a server error is not a missing user', async () => {
  answers['/api/users/flaky'] = { status: 500, body: { error: 'boom' } }
  await loadPeek('flaky')
  assert.equal(store.get(goneNamesAtom).flaky, undefined)
})

test('a name that answers again is no longer gone', async () => {
  store.set(goneNamesAtom, { back: true })
  answers['/api/users/back'] = { status: 200, body: { name: 'back', bio: '', avatar: null, verified: true, presence: 'offline', followers: 0, following: false } }
  await loadPeek('back')
  assert.equal(store.get(goneNamesAtom).back, undefined)
  assert.equal(store.get(peeksAtom).back?.card.name, 'back')
})

test('the no such user page is short and links home', () => {
  const page = read('shared-components/NoSuchUser.tsx')
  assert.ok(page.includes('to="/"'))
  for (const w of words(page)) assert.ok(w.split(/\s+/).length <= 8, w)
  assert.deepEqual(words(page), ['no such user', 'go home'])
})

test('a missing profile shows no such user, never the empty shell', () => {
  const profile = read('app/profile/ProfilePage.tsx')
  assert.ok(profile.includes('const missing = isMissingPage(err)'))
  assert.ok(profile.includes("missing ? { kind: 'gone' }"))
  assert.ok(profile.includes("load.kind === 'gone' && <NoSuchUser"))
  assert.ok(!profile.includes("load.kind === 'none'"))
  const about = read('app/about-me/AboutMePage.tsx')
  assert.ok(about.includes("isMissingPage(err) ? { kind: 'gone' }"))
  assert.ok(about.includes("load.kind === 'gone' && <NoSuchUser"))
})

test('the popup for a missing name has no follow button', () => {
  const popup = read('shared-components/ProfilePopup.tsx')
  const gone = popup.slice(popup.indexOf('if (peek.gone) {'), popup.indexOf('  return (\n    <>\n      <header'))
  assert.ok(gone.includes('<NoSuchUser'))
  for (const word of ['FollowButton', 'profile-popup-message', 'profile-popup-page', '<Face', 'profile-popup-tabs']) assert.ok(!gone.includes(word), word)
})
