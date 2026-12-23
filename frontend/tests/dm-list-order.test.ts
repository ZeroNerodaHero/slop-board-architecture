import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), {
  visibilityState: 'visible',
  documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} }
})
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: Object.assign(new EventTarget(), {
    location: new URL('http://localhost/'),
    matchMedia: () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined })
  }),
  location: new URL('http://localhost/'),
  document: page
})
globalThis.fetch = (async () => Response.json({ name: 'bob', friends: true, lines: [] })) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { chatsFirstAtom, closeAllDms, hideDms, openChats, openDmList, openDmWith, pickDm } = await import('../src/infra/atoms/dm-atoms.ts')

const chatsFirst = () => store.get(chatsFirstAtom)

beforeEach(() => closeAllDms())

test('unread dms opens the list with chats first, and that holds until the sheet closes', () => {
  openDmList()
  assert.equal(chatsFirst(), true)
  openDmWith('bob')
  pickDm()
  assert.equal(chatsFirst(), true)
  hideDms()
  assert.equal(chatsFirst(), false)
})

test('the list reached from a friend is requests first, even after unread dms was used', () => {
  openDmList()
  hideDms()
  openDmWith('bob')
  pickDm()
  assert.equal(chatsFirst(), false)
})

test('friend requests opens the list with requests first', () => {
  openDmList()
  openChats()
  assert.equal(chatsFirst(), false)
  openDmList()
  closeAllDms()
  assert.equal(chatsFirst(), false)
})
