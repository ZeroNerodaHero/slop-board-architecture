import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context)
    const tab = context.parentURL?.match(/\?tab=\w+$/)?.[0]
    return tab && found.url.includes('/frontend/src/') && !found.url.includes('?') ? { ...found, url: found.url + tab } : found
  }
})
await import('./alias.ts')

const KEY = 'login-mark'
const kept = new Map<string, string>()
let asleep = false
let broken = false
let heard = new EventTarget()
let page = new EventTarget()
const tell = (type: string) => heard.dispatchEvent(new Event(type))
const localStorage = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => {
    if (broken) throw new Error('full')
    kept.set(key, value)
    if (!asleep) tell('storage')
  },
  removeItem: (key: string) => void kept.delete(key)
}
const window = { addEventListener: (type: string, run: () => void) => heard.addEventListener(type, run), location: { href: 'http://localhost/' } } as Record<string, unknown>
const document = { visibilityState: 'visible', addEventListener: (type: string, run: () => void) => page.addEventListener(type, run) }
Object.assign(globalThis, { window, document, localStorage, __BUILD__: 'test' })

type Me = { id: string | null; name: string | null }
const ANN: Me = { id: 'id-ann', name: 'ann' }
const BOB: Me = { id: 'id-bob', name: 'bob' }
const NOBODY: Me = { id: null, name: null }
let cookie = NOBODY
let failing = ''
let asks: string[] = []
let held: { url: string; go: () => void }[] | null = null
let script: ((url: string, reach: () => void) => Response | Promise<Response> | null) | null = null

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  asks.push(url)
  if (failing && url.startsWith(failing)) throw new TypeError('failed to fetch')
  if (url === '/api/login') cookie = (JSON.parse(String(init?.body)) as { name: string }).name === 'bob' ? BOB : ANN
  const reach = () => {
    if (url === '/api/logout' || url === '/api/logout-all' || url === '/api/logout/all') cookie = NOBODY
  }
  const scripted = script?.(url, reach)
  if (scripted) return scripted
  reach()
  const body = JSON.stringify(url === '/api/name' ? { name: 'anna', renamed_at: null } : cookie)
  const line = held
  if (line) await new Promise<void>((go) => line.push({ url, go }))
  return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}

let count = 0
async function open(who: Me) {
  cookie = who
  const tab = `?tab=t${count++}`
  const src = (file: string) => import(new URL(`../src/infra/${file}${tab}`, import.meta.url).href)
  const auth = (await src('atoms/auth-atoms.ts')) as typeof import('../src/infra/atoms/auth-atoms.ts')
  const profile = (await src('atoms/profile-atoms.ts')) as typeof import('../src/infra/atoms/profile-atoms.ts')
  const { store } = (await src('store.ts')) as typeof import('../src/infra/store.ts')
  profile.followLogin?.()
  const names: (string | null | undefined)[] = []
  store.sub(auth.meAtom, () => names.push(store.get(auth.meAtom)))
  const loaded = auth.loadMe()
  if (!held) await loaded
  await settle()
  return { auth, names, me: () => store.get(auth.meAtom), id: () => store.get(auth.myIdAtom) }
}

beforeEach(() => {
  kept.clear()
  heard = new EventTarget()
  page = new EventTarget()
  asleep = false
  broken = false
  cookie = NOBODY
  failing = ''
  asks = []
  held = null
  script = null
  delete window.__bootMe
})

for (const [name, leave] of [
  ['log out', 'logout'],
  ['log out all', 'logoutAll']
] as const) {
  test(`signing out reaches the other tabs of this browser: ${name}`, async () => {
    const one = await open(ANN)
    const two = await open(ANN)
    assert.deepEqual([one.me(), two.me()], ['ann', 'ann'])
    await one.auth[leave]()
    await settle()
    assert.deepEqual([one.me(), two.me(), two.id()], [null, null, null])
  })
}

const LEAVES = [
  ['log out', 'logout', '/api/logout'],
  ['log out all', 'logoutAll', '/api/logout-all']
] as const

const says = (status: number, body: unknown = { error: 'no' }) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const cut = () => Promise.reject(new TypeError('failed to fetch'))
const tries = (url: string) => asks.filter((ask) => ask === url).length

async function quickly<T>(run: (pauses: number[]) => Promise<T>, between?: () => unknown): Promise<T> {
  const real = globalThis.setTimeout
  const pauses: number[] = []
  globalThis.setTimeout = ((done: () => void, ms = 0) => {
    pauses.push(ms)
    return real(async () => {
      await between?.()
      done()
    }, 0)
  }) as typeof setTimeout
  try {
    return await run(pauses)
  } finally {
    globalThis.setTimeout = real
  }
}

for (const [name, leave, path] of LEAVES) {
  for (const [why, answer] of [
    ['cut off', cut],
    ['503', () => says(503)],
    ['429', () => says(429)]
  ] as const) {
    test(`${name} that never works leaves every tab signed in: ${why}`, async () => {
      const one = await open(ANN)
      const two = await open(ANN)
      script = (url) => (url === path ? answer() : null)
      const [left, pauses] = await quickly(async (waits) => [await one.auth[leave](), waits])
      await settle()
      assert.deepEqual([one.me(), one.id(), one.names], ['ann', 'id-ann', ['ann']])
      assert.deepEqual([two.me(), two.id(), two.names], ['ann', 'id-ann', ['ann']])
      assert.equal(kept.get(KEY), undefined)
      assert.deepEqual([left, tries(path), pauses.length], [false, 4, 3])
      assert.ok(pauses.reduce((sum, ms) => sum + ms, 0) < 3000, String(pauses))
    })

    test(`${name} works on a later try: ${why}`, async () => {
      const one = await open(ANN)
      const two = await open(ANN)
      script = (url) => (url === path && tries(path) < 3 ? answer() : null)
      const seen: unknown[] = []
      await quickly(
        async () => assert.equal(await one.auth[leave](), true),
        () => void seen.push(one.me(), two.me(), kept.get(KEY))
      )
      await settle()
      assert.deepEqual(seen, ['ann', 'ann', undefined, 'ann', 'ann', undefined])
      assert.deepEqual([one.me(), one.id(), two.me(), two.id()], [null, null, null, null])
      assert.deepEqual(one.names, ['ann', null])
    })
  }

  test(`${name} works at once with one request`, async () => {
    const one = await open(ANN)
    asks = []
    await quickly(async (pauses) => {
      assert.equal(await one.auth[leave](), true)
      assert.deepEqual(pauses, [])
    })
    assert.deepEqual(asks, [path])
    assert.equal(one.me(), null)
  })

  test(`${name} counts a login that is already gone`, async () => {
    const one = await open(ANN)
    const two = await open(ANN)
    script = (url) => (url === path ? says(401) : null)
    cookie = NOBODY
    assert.equal(await one.auth[leave](), true)
    await settle()
    assert.deepEqual([tries(path), one.me(), two.me()], [1, null, null])
  })

  test(`${name} that got there but never answered counts`, async () => {
    const one = await open(ANN)
    const two = await open(ANN)
    script = (url, reach) => {
      if (url !== path) return null
      reach()
      return cut()
    }
    await quickly(async () => assert.equal(await one.auth[leave](), true))
    await settle()
    assert.deepEqual([one.me(), two.me()], [null, null])
  })

  test(`${name} pressed twice asks once and tells once`, async () => {
    const one = await open(ANN)
    let told = 0
    let mark = localStorage.getItem('login-mark')
    heard.addEventListener('storage', () => {
      const now = localStorage.getItem('login-mark')
      if (now !== mark) told++
      mark = now
    })
    script = (url) => (url === path && tries(path) < 2 ? cut() : null)
    await quickly(async () => assert.deepEqual(await Promise.all([one.auth[leave](), one.auth[leave]()]), [true, true]))
    assert.deepEqual([tries(path), told, one.me()], [2, 1, null])
  })

  test(`${name} can be pressed again after it failed`, async () => {
    const one = await open(ANN)
    script = (url) => (url === path ? cut() : null)
    await quickly(async () => assert.equal(await one.auth[leave](), false))
    script = null
    assert.equal(await one.auth[leave](), true)
    assert.equal(one.me(), null)
  })

  test(`${name} stops trying once another tab signs in as someone else`, async () => {
    const one = await open(ANN)
    const two = await open(NOBODY)
    cookie = ANN
    script = (url) => (url === path ? cut() : null)
    await quickly(
      async () => assert.equal(await one.auth[leave](), false),
      async () => {
        script = null
        if (cookie === ANN) await two.auth.login('bob', 'password')
      }
    )
    await settle()
    assert.deepEqual([tries(path), cookie.name, one.me(), two.me()], [1, 'bob', 'bob', 'bob'])
  })

  test(`${name} stops trying once another tab signed out`, async () => {
    const one = await open(ANN)
    const two = await open(ANN)
    script = (url) => (url === path ? cut() : null)
    await quickly(
      async () => assert.equal(await one.auth[leave](), false),
      async () => {
        script = null
        await two.auth[leave]()
      }
    )
    await settle()
    assert.deepEqual([tries(path), one.me(), two.me()], [2, null, null])
  })
}

test('log out all takes over from a log out that is still trying', async () => {
  const one = await open(ANN)
  script = (url) => (url === '/api/logout' ? cut() : null)
  await quickly(async () => assert.deepEqual(await Promise.all([one.auth.logout(), one.auth.logoutAll(), one.auth.logout()]), [false, true, true]))
  assert.deepEqual([tries('/api/logout'), tries('/api/logout-all'), one.me()], [1, 1, null])
})

for (const [name, wake] of [
  ['shown again', () => page.dispatchEvent(new Event('visibilitychange'))],
  ['restored by the back button', () => tell('pageshow')]
] as const) {
  test(`signing out reaches the other tabs of this browser: ${name}`, async () => {
    const one = await open(ANN)
    const two = await open(ANN)
    asleep = true
    await one.auth.logout()
    await settle()
    assert.equal(two.me(), 'ann')
    wake()
    await settle()
    assert.equal(two.me(), null)
    wake()
    await settle()
    assert.deepEqual(two.names, ['ann', undefined, null])
  })
}

test('signing out reaches the other tabs of this browser: asleep, then another name', async () => {
  const one = await open(ANN)
  const two = await open(ANN)
  asleep = true
  await one.auth.logout()
  await one.auth.login('bob', 'password')
  tell('pageshow')
  await settle()
  assert.deepEqual(two.names, ['ann', undefined, 'bob'])
  assert.equal(two.id(), 'id-bob')
})

test('signing in leaves the other tabs of this browser signed in', async () => {
  const one = await open(NOBODY)
  const two = await open(ANN)
  await one.auth.login('ann', 'password')
  tell('pageshow')
  page.dispatchEvent(new Event('visibilitychange'))
  await settle()
  assert.deepEqual([one.me(), two.me(), two.names, two.auth.viewerIs('ann')], ['ann', 'ann', ['ann'], true])
})

for (const [name, asks] of [
  ['open', false],
  ['asleep', true]
] as const) {
  test(`signing out reaches the other tabs of this browser: another name, ${name}`, async () => {
    const one = await open(NOBODY)
    const two = await open(ANN)
    asleep = asks
    await one.auth.login('bob', 'password')
    if (asks) page.dispatchEvent(new Event('visibilitychange'))
    await settle()
    assert.deepEqual([two.me(), two.id()], ['bob', 'id-bob'])
    assert.deepEqual(two.names, ['ann', undefined, 'bob'])
  })
}

test('signing out reaches the other tabs of this browser: asks again until it knows the name', async () => {
  const one = await open(NOBODY)
  const two = await open(ANN)
  held = []
  const signing = one.auth.login('bob', 'password')
  failing = '/api/me'
  held.forEach((ask) => ask.go())
  held = null
  await signing
  await settle()
  assert.deepEqual([two.me(), two.auth.viewerIs('ann')], ['ann', false])
  failing = ''
  await new Promise((done) => setTimeout(done, 600))
  await settle()
  assert.deepEqual([two.me(), two.auth.viewerIs('bob')], ['bob', true])
})

test('signing in leaves a signed out tab as it is', async () => {
  const one = await open(NOBODY)
  const two = await open(NOBODY)
  await one.auth.login('ann', 'password')
  await settle()
  assert.deepEqual([one.me(), two.me(), two.names], ['ann', null, [null]])
})

test('a tab opened after signing out keeps its own sign-in', async () => {
  const one = await open(ANN)
  await one.auth.logout()
  const two = await open(ANN)
  tell('pageshow')
  await settle()
  assert.deepEqual(two.names, ['ann'])
})

test('signing out reaches the other tabs of this browser: while it asks for the name', async () => {
  const one = await open(ANN)
  const line: { url: string; go: () => void }[] = []
  held = line
  const two = await open(ANN)
  held = null
  assert.equal(two.me(), undefined)
  await one.auth.logout()
  line.forEach((ask) => ask.go())
  await settle()
  assert.deepEqual([two.me(), two.id()], [null, null])
})

test('signing out reaches the other tabs of this browser: while it renames', async () => {
  const one = await open(ANN)
  const two = await open(ANN)
  const line: { url: string; go: () => void }[] = []
  held = line
  const renamed = two.auth.renameMe('anna', 'password')
  held = null
  await one.auth.logout()
  line.forEach((ask) => ask.go())
  assert.equal(await renamed, false)
  await settle()
  assert.equal(two.me(), null)
})

test('signing out reaches the other tabs of this browser: while it signs in', async () => {
  const one = await open(ANN)
  const two = await open(ANN)
  asleep = true
  await one.auth.logout()
  const line: { url: string; go: () => void }[] = []
  held = line
  tell('pageshow')
  held = null
  await two.auth.login('bob', 'password')
  line.forEach((ask) => ask.go())
  await settle()
  assert.deepEqual([two.me(), two.id()], ['bob', 'id-bob'])
})

test('signing out reaches the other tabs of this browser: while it opens', async () => {
  const early = JSON.stringify(ANN)
  kept.set(KEY, `0 ${Date.now()}.x`)
  window.__bootMe = Promise.resolve(new Response(early, { status: 200, headers: { 'content-type': 'application/json' } }))
  const two = await open(NOBODY)
  assert.deepEqual(two.names, [null])
})

test('signing out works when the browser keeps nothing', async () => {
  const one = await open(ANN)
  broken = true
  await one.auth.logout()
  assert.equal(one.me(), null)
})

test('the mark has no name in it', async () => {
  const one = await open(ANN)
  await one.auth.logout()
  await one.auth.login('bob', 'password')
  assert.match(kept.get(KEY) ?? '', /^\d+\.[a-z0-9]+ \d+\.[a-z0-9]+$/)
})
