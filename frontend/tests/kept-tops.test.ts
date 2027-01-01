import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

const local = new Map<string, string>()
const session = new Map<string, string>()
const leaves: (() => void)[] = []
Object.assign(globalThis, {
  localStorage: { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => void local.set(key, value), removeItem: (key: string) => void local.delete(key) },
  sessionStorage: { getItem: (key: string) => session.get(key) ?? null, setItem: (key: string, value: string) => void session.set(key, value) },
  window: { addEventListener: (name: string, run: () => void) => void (name === 'pagehide' && leaves.push(run)) }
})
const { keptTops } = await import('../src/infra/kept-tops.ts')
const { meAtom, reloadMe } = await import('../src/infra/atoms/auth-atoms.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { store } = await import('../src/infra/store.ts')
const stored = (name: string) => (JSON.parse(session.get(name) ?? '{}') as { list?: unknown[] }).list
const pageLeaves = () => leaves.forEach((run) => run())

test('scroll places are there after a reload', () => {
  const tops = keptTops('one')
  tops.set('a', 40)
  tops.set('b', 0)
  for (const run of leaves) run()
  const again = keptTops('one')
  assert.deepEqual([again.get('a'), again.get('b'), again.get('c')], [40, 0, undefined])
  assert.equal(keptTops('two').get('a'), undefined)
})

test('the oldest places go first', () => {
  const tops = keptTops('many')
  for (let i = 0; i < 50; i++) tops.set(`p${i}`, i)
  tops.set('p0', 7)
  tops.set('p50', 50)
  assert.deepEqual([tops.get('p0'), tops.get('p1'), tops.get('p2'), tops.get('p50')], [7, undefined, 2, 50])
})

test('the places go when the account leaves, and new ones are kept', () => {
  for (const [name, next] of [['out', null], ['unsure', undefined], ['another', 'bob']] as const) {
    store.set(meAtom, 'ann')
    const tops = keptTops(name)
    tops.set('a', 40)
    pageLeaves()
    assert.equal(stored(name)?.length, 1)
    store.set(meAtom, next)
    assert.deepEqual([tops.get('a'), stored(name)], [undefined, []])
    pageLeaves()
    assert.deepEqual(stored(name), [])
    tops.set('b', 8)
    pageLeaves()
    assert.deepEqual([keptTops(name).get('a'), keptTops(name).get('b')], [undefined, 8])
  }
})

test('a visitor who logs in keeps the places', () => {
  store.set(meAtom, null)
  const tops = keptTops('visitor')
  tops.set('a', 40)
  store.set(meAtom, 'ann')
  pageLeaves()
  assert.deepEqual([tops.get('a'), keptTops('visitor').get('a')], [40, 40])
})

test('places from before a log out in another tab are not read', () => {
  for (const before of [true, false]) {
    const name = `elsewhere ${before}`
    store.set(meAtom, 'ann')
    const tops = keptTops(name)
    tops.set('a', 40)
    if (before) pageLeaves()
    tellLogin('out')
    if (!before) pageLeaves()
    assert.equal(keptTops(name).get('a'), undefined)
    assert.deepEqual(stored(name), [])
    store.set(meAtom, null)
  }
})

test('the place on the screen stays when the account leaves, the others go', () => {
  for (const [name, next] of [['screen out', null], ['screen unsure', undefined], ['screen another', 'bob']] as const) {
    store.set(meAtom, 'ann')
    const tops = keptTops(name)
    tops.set('a', 40)
    tops.set('b', 50)
    const gone = tops.stays('b', () => 60)
    store.set(meAtom, next)
    assert.deepEqual([tops.get('a'), tops.get('b'), stored(name)], [undefined, 60, [['b', 60]]])
    assert.equal(keptTops(name).get('b'), 60)
    gone()
  }
})

test('a page that is gone or has no place yet does not stay', () => {
  store.set(meAtom, 'ann')
  const tops = keptTops('gone')
  tops.set('a', 40)
  tops.set('b', 50)
  tops.stays('a', () => 40)()
  const here = tops.stays('b', () => undefined)
  store.set(meAtom, null)
  assert.deepEqual([tops.get('a'), tops.get('b'), stored('gone')], [undefined, undefined, []])
  here()
})

const answers = (me: { id: string | null; name: string | null } | null) => {
  globalThis.fetch = (async () => (me ? Response.json(me) : Promise.reject(new TypeError('offline')))) as typeof fetch
}

test('a visitor keeps the places when somebody else logs in and out in another tab', async () => {
  answers({ id: null, name: null })
  store.set(meAtom, undefined)
  const tops = keptTops('guest')
  await reloadMe()
  assert.equal(store.get(meAtom), null)
  tops.set('a', 40)
  tellLogin('in')
  tellLogin('out')
  await reloadMe()
  pageLeaves()
  assert.equal(keptTops('guest').get('a'), 40)
})

test('an account whose session ended in another tab keeps no place', async () => {
  for (const unheard of [false, true]) {
    const name = `ended ${unheard}`
    store.set(meAtom, unheard ? undefined : 'ann')
    const before = keptTops(name)
    before.set('a', 40)
    if (unheard) {
      answers(null)
      await reloadMe()
      assert.equal(store.get(meAtom), null)
    }
    tellLogin('out')
    answers({ id: null, name: null })
    await reloadMe()
    pageLeaves()
    assert.deepEqual([store.get(meAtom), keptTops(name).get('a')], [null, undefined])
  }
})
