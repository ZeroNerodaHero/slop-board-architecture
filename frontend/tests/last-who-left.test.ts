import assert from 'node:assert/strict'
import { after, test } from 'node:test'

await import('./alias.ts')

const texts = new Map<string, string>()
const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible' })
const localStorage = { getItem: (key: string) => texts.get(key) ?? null, setItem: (key: string, text: string) => void texts.set(key, text), removeItem: (key: string) => void texts.delete(key) }
Object.assign(globalThis, { localStorage, window: globalThis, document: page, __BUILD__: 'b1', location: new URL('http://local/') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

const who = (id: string | null, name: string | null, joined: string[]) => `1 ${Date.now() - 1000} ${JSON.stringify({ login: '0 0', id, name, avatar: null, joined })}`
const nobody = async () => {
  globalThis.fetch = (async () => new Response(JSON.stringify({ id: null, name: null, held: [] }), { status: 200 })) as typeof fetch
  store.set(meAtom, undefined)
  await reloadMe()
}

texts.set('last:who', who('id-1', 'ann', ['g1']))
const { meAtom, reloadMe } = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { lastWho } = await import('../src/infra/last-who.ts')
after(() => queryClient.clear())

test('a page opened after the session ended drops the kept account with the answer', async () => {
  assert.equal(lastWho()?.name, 'ann')
  await nobody()
  assert.deepEqual([store.get(meAtom), texts.has('last:who'), lastWho()], [null, false, undefined])
})

test('what a visitor left stays for the visitor', async () => {
  const kept = who(null, null, ['g2'])
  texts.set('last:who', kept)
  const again: typeof import('../src/infra/last-who.ts') = await import(`../src/infra/last-who.ts?${'visitor'}`)
  assert.deepEqual(again.lastWho()?.joined, ['g2'])
  await nobody()
  assert.equal(texts.get('last:who'), kept)
})
