import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

await import('./alias.ts')
setFlagsFromString('--expose-gc')
const gc = runInNewContext('gc') as () => void

const texts = new Map<string, string>()
const events = new EventTarget()
const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null, visibilityState: 'visible' })
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  location: new URL('http://local/groups'),
  localStorage: { getItem: (key: string) => texts.get(key) ?? null, setItem: (key: string, text: string) => void texts.set(key, text), removeItem: (key: string) => void texts.delete(key) },
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events)
})

let cookie: string | null = 'ann'
const group = { name: 'den', slug: 'den', title: 'den', badge: 'AB', color: '#112233', about: '', members: 1, mine: true, public: false, channels: [], muted: [] }
const answers: Record<string, () => unknown> = {
  '/api/me': () => ({ id: cookie, name: cookie, held: [] }),
  '/api/explore': () => ({ yours: cookie ? [group] : [], discover: [], groups_per_owner: 2 })
}
globalThis.fetch = (async (input: string | URL | Request) => {
  const { pathname } = new URL(String(input instanceof Request ? input.url : input), 'http://local')
  return new Response(JSON.stringify(answers[pathname]?.() ?? []), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { exploreQuery } = await import('../src/infra/atoms/groups-atoms.ts')
await import('../src/infra/atoms/home-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
after(() => queryClient.clear())

const pause = (ms = 5) => new Promise((done) => setTimeout(done, ms))

async function seen(): Promise<WeakRef<object>> {
  await queryClient.fetchQuery(exploreQuery)
  const { yours } = queryClient.getQueryData<{ yours: object[] }>(['explore'])!
  return new WeakRef(yours[0]!)
}

const LEAVES: Record<string, () => Promise<unknown>> = {
  'a log out': auth.logout,
  'an ended session': async () => auth.forgetMe(),
  'a log out in another tab': auth.askWhoAfresh
}

for (const [how, leave] of Object.entries(LEAVES))
  test(`the groups of an account are let go after ${how}`, async () => {
    cookie = 'ann'
    await auth.reloadMe()
    assert.equal(store.get(auth.meAtom), 'ann')
    const den = await seen()
    events.dispatchEvent(new Event('pagehide'))
    assert.match(texts.get('last:who') ?? '', /"den"/)
    cookie = null
    await leave()
    await pause()
    assert.equal(store.get(auth.meAtom), null)
    for (let i = 0; i < 5; i++) {
      gc()
      await pause()
    }
    assert.equal(den.deref() === undefined, true)
    assert.doesNotMatch(texts.get('last:who') ?? '', /"den"/)
  })
