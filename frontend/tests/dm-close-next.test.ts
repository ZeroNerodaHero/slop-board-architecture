import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), {
  visibilityState: 'visible',
  documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} }
})
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: Object.assign(new EventTarget(), {
    location: new URL('http://localhost/'),
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  }),
  location: new URL('http://localhost/'),
  document: page
})

let who = 'ann'
let broken = false
let held: Promise<void> | null = null
let asked: string[] = []
let read: string[] = []

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = decodeURIComponent(new URL(String(input), 'http://localhost').pathname)
  const peer = /^\/api\/dm\/([^/]+)(\/read)?$/.exec(path)
  if (!peer) return Response.json([])
  const name = peer[1]!
  if (peer[2]) {
    read.push(`${name} ${(JSON.parse(String(init.body)) as { id: number }).id}`)
    return new Response(null, { status: 204 })
  }
  asked.push(name)
  const said = `${name} to ${who}`
  const to = who
  const fails = broken
  await held
  if (fails) throw new TypeError('Failed to fetch')
  return Response.json({ name, friends: true, lines: [{ id: 7, from: name, to, text: said, at: 7, images: [], reply: null }] })
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { closeAllDms, dmActiveAtom, dmOpenAtom, dmsAtom, dmsShown, dmThreadsAtom, hideDms, loadThread, removeDm, selectDm } = await import('../src/infra/atoms/dm-atoms.ts')

const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms))
const person = (name: string, unread = 0) => ({ id: name, name, avatar: null, verified: true, bio: '', presence: 'online' as const, unread })
const words = (name: string) => store.get(dmThreadsAtom)[name]?.lines.map((line) => line.text)
const unread = (name: string) => store.get(dmsAtom).find((d) => d.name === name)?.unread

function signIn(name: string) {
  closeAllDms()
  who = name
  store.set(meAtom, name)
}

async function chats(active: string, ...list: ReturnType<typeof person>[]) {
  store.set(dmsAtom, list)
  store.set(dmOpenAtom, true)
  selectDm(active)
  await settle()
  asked = []
  read = []
}

dmsShown()

beforeEach(() => {
  broken = false
  held = null
  page.visibilityState = 'visible'
  signIn('ann')
})

after(() => setTimeout(() => process.exit(), 100))

test('closing the open chat loads the next one and marks it read', async () => {
  await chats('bob', person('bob'), person('cat', 2), person('dan', 1))
  removeDm('bob')
  assert.equal(store.get(dmActiveAtom), 'cat')
  await settle()
  assert.deepEqual(asked, ['cat'])
  assert.deepEqual(words('cat'), ['cat to ann'])
  assert.deepEqual(read, ['cat 7'])
  assert.equal(unread('cat'), 0)
  assert.equal(unread('dan'), 1)
})

test('closing the bottom chat loads the one above it', async () => {
  await chats('cat', person('bob'), person('cat'))
  removeDm('cat')
  await settle()
  assert.equal(store.get(dmActiveAtom), 'bob')
  assert.deepEqual(asked, ['bob'])
})

test('a next chat that is loaded already is not asked for again, and is marked read', async () => {
  await chats('bob', person('bob'), person('cat', 2))
  await loadThread('cat')
  asked = []
  removeDm('bob')
  await settle()
  assert.deepEqual(asked, [])
  assert.deepEqual(read, ['cat 7'])
  assert.equal(unread('cat'), 0)
})

for (const loaded of [false, true])
  for (const [how, hide] of [
    ['the browser tab is hidden', () => void (page.visibilityState = 'hidden')],
    ['the chat window is hidden', hideDms]
  ] as const)
    test(`the next chat stays unread while ${how}${loaded ? ', also when it is loaded' : ''}`, async () => {
      await chats('bob', person('bob'), person('cat', 2))
      if (loaded) await loadThread('cat')
      hide()
      removeDm('bob')
      await settle()
      assert.equal(store.get(dmActiveAtom), 'cat')
      assert.deepEqual(words('cat'), ['cat to ann'])
      assert.deepEqual(read, [])
      assert.equal(unread('cat'), 2)
    })

test('closing the last chat asks for nothing', async () => {
  await chats('bob', person('bob'))
  removeDm('bob')
  await settle()
  assert.equal(store.get(dmActiveAtom), null)
  assert.equal(store.get(dmOpenAtom), true)
  assert.deepEqual([asked, read], [[], []])
})

test('closing a chat that is not open leaves the open one alone', async () => {
  await chats('bob', person('bob'), person('cat', 2))
  removeDm('cat')
  await settle()
  assert.equal(store.get(dmActiveAtom), 'bob')
  assert.deepEqual([asked, read], [[], []])
})

test('a next chat that fails to load says so and can be asked for again', async () => {
  await chats('bob', person('bob'), person('cat', 2))
  broken = true
  removeDm('bob')
  await settle()
  assert.equal(store.get(dmThreadsAtom).cat?.failed, true)
  assert.equal(unread('cat'), 2)
  broken = false
  await loadThread('cat')
  assert.deepEqual(words('cat'), ['cat to ann'])
})

for (const fails of [false, true])
  test(`a next chat still loading ${fails ? 'and then failing ' : ''}when the account changes shows nothing to the other account`, async () => {
    await chats('bob', person('bob'), person('cat', 2))
    let free: () => void = () => undefined
    held = new Promise((done) => (free = done))
    broken = fails
    removeDm('bob')
    assert.deepEqual(asked, ['cat'])
    signIn('eve')
    held = null
    broken = false
    free()
    await settle()
    assert.deepEqual(store.get(dmThreadsAtom), {})
    await chats('fay', person('fay'), person('cat', 1))
    removeDm('fay')
    await settle()
    assert.deepEqual(words('cat'), ['cat to eve'])
  })
