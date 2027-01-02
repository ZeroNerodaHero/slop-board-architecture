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
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', activeElement: null, documentElement: node, body: node, head: node, createElement: () => ({ ...node }), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }),
  location: new URL('http://local/groups/tea'),
  localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing },
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing
})
globalThis.fetch = (async () => new Response('null', { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch

const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { MemoryRouter } = await import('react-router-dom')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { peeksAtom } = await import('../src/infra/atoms/follow-atoms.ts')
const { notePage, profilePopupAtom, seenPagesAtom } = await import('../src/infra/atoms/profile-popup-atoms.ts')
const { roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { knownPage } = await import('../src/infra/known-page.ts')
const { store } = await import('../src/infra/store.ts')
const { ProfilePopup } = await import('../src/shared-components/ProfilePopup.tsx')

const card = (more = {}) => ({ name: 'fred', bio: 'a line about me', avatar: null, verified: true, presence: 'online' as const, followers: 41, following: false, follows_you: false, joined_at: '2024-02-01T00:00:00Z', badge: null, ...more })
const target = { name: 'fred', verified: true, avatar: null }

function popup({ at = '/groups/tea', person = target as object, loaded = card() as object | null, me = 'ann' as string | null } = {}) {
  store.set(meAtom, me)
  store.set(peeksAtom, loaded ? ({ fred: { card: loaded, at: 1 } } as never) : {})
  store.set(profilePopupAtom, person as never)
  return renderToStaticMarkup(createElement(Provider, { store }, createElement(MemoryRouter, { initialEntries: [at] }, createElement(ProfilePopup))))
}
const room = { name: 'tea', badge: 'TEA', color: '#f5cd5a', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, perms: {}, roles: [], channels: [] }
const sizeOf = (html: string) => /data-size="(\w+)"/.exec(html)?.[1]
const boxOf = (html: string) => /<dialog[^>]*class="([^"]*)"/.exec(html)?.[1]

beforeEach(() => {
  store.set(seenPagesAtom, {})
  store.set(roomAtom, null)
})

test('no follower count, tabs, joined date, status line or links row', () => {
  const html = popup()
  assert.doesNotMatch(html, /follower|role="tab|joined|socials|a line about me/)
  assert.doesNotMatch(html, />go to their page</)
})

const linksOf = (html: string) => [...html.matchAll(/<a [^>]*href="\/profile\/fred"[^>]*>/g)].map((m) => m[0])

test('the name and the picture lead to their page, and only the name is met by the keyboard and a screen reader', () => {
  const links = linksOf(popup())
  assert.equal(links.length, 2)
  const [face, name] = links
  assert.match(face, /id="profile-popup-face"/)
  assert.match(face, /tabindex="-1"/i)
  assert.match(face, /aria-hidden="true"/)
  assert.match(name, /aria-label="fred, go to their page"/)
  assert.doesNotMatch(name, /tabindex|aria-hidden/i)
  assert.match(popup({ me: 'fred' }), /aria-label="fred, go to your page"/)
})

test('no arrow is drawn beside the name', () => {
  const html = popup()
  assert.doesNotMatch(html.slice(html.indexOf('id="profile-popup-page"'), html.indexOf('id="profile-popup-meta"')), /<svg/)
})

test('on their own page the name is plain text and the picture no link', () => {
  const html = popup({ at: '/profile/fred' })
  assert.equal(linksOf(html).length, 0)
  assert.match(html, /<span id="profile-popup-title"[^>]*>fred<\/span>/)
})

test('the window is short only when no page is known, and full when nothing says', () => {
  assert.equal(sizeOf(popup({ loaded: null })), 'full')
  assert.equal(sizeOf(popup({ loaded: null, person: { ...target, has_page: true } })), 'full')
  assert.equal(sizeOf(popup({ loaded: null, person: { ...target, has_page: false } })), 'short')
  assert.equal(sizeOf(popup({ loaded: card() })), 'full')
  assert.equal(sizeOf(popup({ loaded: card({ has_page: false }) })), 'short')
})

test('the window has one box before and after the card loads', () => {
  for (const has_page of [undefined, true, false]) {
    const person = { ...target, has_page }
    assert.equal(boxOf(popup({ loaded: null, person })), boxOf(popup({ loaded: card({ has_page }), person })))
  }
  assert.match(readFileSync(new URL('../src/shared-components/ProfilePopup.tsx', import.meta.url), 'utf8'), /const \[short\] = useState\(\(\) => knownPage\(target\) === false\)/)
})

test('a page just read is trusted over an older flag, and a newer card over it', () => {
  store.set(peeksAtom, { fred: { card: card({ has_page: false }), at: Date.now() - 1000 } } as never)
  notePage('fred', true)
  assert.equal(knownPage({ name: 'fred', has_page: false }), true)
  store.set(peeksAtom, { fred: { card: card({ has_page: false }), at: Date.now() + 1000 } } as never)
  assert.equal(knownPage({ name: 'fred' }), false)
})

test('a mention finds the flag in the room, and an old api leaves it unknown', () => {
  store.set(peeksAtom, {})
  assert.equal(knownPage({ name: 'fred' }), undefined)
  store.set(roomAtom, { ...room, roster: [{ name: 'fred', owner: false, roles: [], has_page: false }] } as never)
  assert.equal(knownPage({ name: 'fred' }), false)
  store.set(roomAtom, { ...room, roster: [{ name: 'fred', owner: false, roles: [] }], voice: { lounge: [{ name: 'fred', uid: 'u', since: 1, has_page: true }] } } as never)
  assert.equal(knownPage({ name: 'fred' }), true)
})
