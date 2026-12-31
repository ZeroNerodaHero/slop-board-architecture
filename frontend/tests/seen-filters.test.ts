import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

await import('./alias.ts')

const texts = new Map<string, string>()
const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  location: new URL('http://local/people'),
  localStorage: { getItem: (key: string) => texts.get(key) ?? null, setItem: (key: string, text: string) => void texts.set(key, text), removeItem: (key: string) => void texts.delete(key) },
  addEventListener: () => undefined,
  removeEventListener: () => undefined
})
let me = () => new Response('{}')
globalThis.fetch = (async () => me()) as typeof fetch
const says = (name: string | null) => () => new Response(JSON.stringify({ id: name, name, held: [] }), { headers: { 'content-type': 'application/json' } })

const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { readSeenFilters, writeSeenFilters } = await import('../src/contracts/board-filters.ts')
const { store } = await import('../src/infra/store.ts')
await import('../src/app/board/seen-filters.ts')

const ann = async () => {
  me = says('ann')
  await auth.reloadMe()
  writeSeenFilters({ me: 'ann', words: ['spoiler'], hiddenBoards: ['tech'] })
}
const GONE = { me: null, words: [] }

afterEach(() => auth.forgetMe())

const LEAVES: Record<string, () => Promise<unknown>> = {
  'a log out': auth.logout,
  'an ended session': async () => auth.forgetMe(),
  'a log out in another tab': auth.askWhoAfresh,
  'another account': auth.reloadMe
}
for (const [how, leave] of Object.entries(LEAVES))
  test(`the seen filters go after ${how}, on any page`, async () => {
    await ann()
    me = says(how === 'another account' ? 'bob' : null)
    await leave()
    assert.deepEqual(readSeenFilters(), GONE)
  })

test('a page opened after the session ended lets the seen filters go', async () => {
  await ann()
  store.set(auth.meAtom, undefined)
  writeSeenFilters({ me: 'ann', words: ['spoiler'] })
  me = says(null)
  await auth.reloadMe()
  assert.deepEqual(readSeenFilters(), GONE)
})

test('the same account and a page without an answer keep the seen filters', async () => {
  await ann()
  await auth.reloadMe()
  assert.deepEqual(readSeenFilters()?.words, ['spoiler'])
  store.set(auth.meAtom, undefined)
  writeSeenFilters({ me: 'ann', words: ['spoiler'] })
  me = () => new Response('{"error":"down"}', { status: 502 })
  await auth.reloadMe()
  assert.deepEqual(readSeenFilters()?.words, ['spoiler'])
})
