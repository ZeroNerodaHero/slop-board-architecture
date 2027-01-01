import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>
const nothing = () => undefined
const sockets: Socket[] = []

class Socket {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    sockets.push(this)
    setTimeout(() => {
      this.readyState = 1
      this.onopen?.()
    }, 1)
  }
  hear(frame: Frame) {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(frame) })
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Frame
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'sub') this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
  }
  close() {
    this.readyState = 3
  }
}

const kept = new Map<string, string>()
const heard = new EventTarget()
Object.assign(globalThis, {
  WebSocket: Socket,
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  window: Object.assign(heard, { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: nothing, remove: nothing, toggle: nothing }, style: { setProperty: nothing }, dataset: {} } })
})

type Answer = () => Response
const json = (body: unknown, status = 200): Answer => () => Response.json(body, { status })
const NOBODY = json({ id: null, name: null, renamed_at: null, has_password: null, oauth_verified: null, held: [] })
const who = (name: string) => json({ id: `id-${name}`, name, renamed_at: null, has_password: true, oauth_verified: false, held: [] })
const down: Answer = () => {
  throw new TypeError('failed to fetch')
}

let answer = who('ann')
let held: (() => void)[] | null = null
let asks = 0
let dm = json({ error: 'not logged in' }, 401)
let leaving: (() => Promise<Response>)[] = []
let refuses: (() => Promise<Response>) | null = null
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/').pathname
  if (path === '/rt/ticket') return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path === '/api/logout') return (leaving.shift() ?? (async () => new Response(null, { status: 204 })))()
  if (path === '/api/login') {
    if (refuses) return refuses()
    answer = who('bob')
    return Response.json({ name: 'bob' })
  }
  if (path.startsWith('/api/dm/')) return init?.method === 'POST' ? dm() : Response.json({ lines: [] })
  if (path === '/api/shield/config') return Response.json({ enabled: { keys: false, passkeys: false, link: false, dms: false, optin: false }, allowed: false })
  if (path !== '/api/me') return Response.json([])
  asks++
  const said = answer
  const line = held
  if (line) await new Promise<void>((go) => line.push(go))
  return said()
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { authErrorAtom, login, logout, meAtom, myIdAtom, reloadMe } = await import('../src/infra/atoms/auth-atoms.ts')
const { followLogin } = await import('../src/infra/atoms/profile-atoms.ts')
const { sendDm } = await import('../src/infra/atoms/dm-atoms.ts')
const { startEvents } = await import('../src/infra/events.ts')
followLogin()
startEvents()

const settle = (ms = 30) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 300 && !ok(); i++) await settle(10)
  assert.ok(ok(), 'waited too long')
}
const names = () => [store.get(meAtom), store.get(myIdAtom)]
const ANN = ['ann', 'id-ann']
const BOB = ['bob', 'id-bob']
const GONE = [null, null]
const nameless = () => sockets.at(-1)!.hear({ type: 'me', name: null, presence: 'offline', status: 'online' })
const named = (name: string) => sockets.at(-1)!.hear({ type: 'me', name, presence: 'online', status: 'online' })
const signedInElsewhere = () => {
  kept.set('login-mark', `${Date.now()}.other 0`)
  heard.dispatchEvent(new Event('storage'))
}

await until(() => sockets.at(-1)?.readyState === 1)

beforeEach(async () => {
  held = null
  leaving = []
  answer = who('ann')
  dm = json({ error: 'not logged in' }, 401)
  await reloadMe()
  await settle()
  assert.deepEqual(names(), ANN)
  asks = 0
})

afterEach(async () => {
  held = null
  answer = NOBODY
  await reloadMe()
  await settle()
})

test('a tab told by the server that its login ended signs out', async () => {
  answer = NOBODY
  nameless()
  await settle()
  assert.deepEqual(names(), GONE)
  assert.equal(asks, 1)
})

test('a login that is fine stays, and is asked about once', async () => {
  nameless()
  await settle(700)
  assert.deepEqual(names(), ANN)
  assert.equal(asks, 1)
})

test('a frame with the name asks nothing', async () => {
  named('ann')
  await settle()
  assert.deepEqual([names(), asks], [ANN, 0])
})

test('a signed-out tab asks nothing', async () => {
  answer = NOBODY
  await reloadMe()
  asks = 0
  nameless()
  await settle()
  assert.deepEqual([names(), asks], [GONE, 0])
})

for (const [what, said] of [
  ['the network is down', down],
  ['the server is down', json({ error: 'down' }, 503)],
  ['the server says slow down', json({ error: 'slow down' }, 429)]
] as const) {
  test(`while ${what} nobody is signed out, and the tab asks again`, async () => {
    answer = said
    nameless()
    await until(() => asks >= 2)
    assert.deepEqual(names(), ANN)
    answer = NOBODY
    await until(() => store.get(meAtom) === null)
    assert.deepEqual(names(), GONE)
  })
}

test('a login that turns out fine after a failed ask stays, and the asking stops', async () => {
  answer = down
  nameless()
  await until(() => asks === 1)
  answer = who('ann')
  await until(() => asks === 2)
  await settle(900)
  assert.deepEqual([names(), asks], [ANN, 2])
})

test('a slow answer signs nobody out before it comes', async () => {
  answer = NOBODY
  const line: (() => void)[] = []
  held = line
  nameless()
  await settle(200)
  assert.deepEqual(names(), ANN)
  line.forEach((go) => go())
  await settle()
  assert.deepEqual(names(), GONE)
})

for (const [what, change, then] of [
  ['signing in as someone else', () => login('bob', 'password'), BOB],
  [
    'another tab switching account',
    async () => {
      answer = who('bob')
      signedInElsewhere()
    },
    BOB
  ],
  [
    'another tab signing in again',
    async () => {
      answer = who('ann')
      signedInElsewhere()
    },
    ANN
  ]
] as const) {
  test(`an old answer signs nobody out after ${what}`, async () => {
    answer = NOBODY
    const line: (() => void)[] = []
    held = line
    nameless()
    await settle()
    held = null
    await change()
    await settle()
    assert.deepEqual(names(), then)
    line.forEach((go) => go())
    await settle()
    assert.deepEqual(names(), then)
  })
}

test('asking again ends when someone else signs in meanwhile', async () => {
  answer = down
  nameless()
  await until(() => asks === 1)
  await login('bob', 'password')
  await settle()
  asks = 0
  await settle(900)
  assert.deepEqual([names(), asks], [BOB, 0])
})

test('a log out on its way still ends as a log out', async () => {
  let cut = () => undefined as void
  leaving = [() => new Promise((_, no) => (cut = () => no(new TypeError('failed to fetch'))))]
  const left = logout()
  await settle()
  answer = NOBODY
  nameless()
  await settle()
  cut()
  assert.equal(await left, true)
  assert.deepEqual(names(), GONE)
})

const WEB_PAGE = async () => new Response('<!doctype html><title>log in</title>', { headers: { 'content-type': 'text/html' } })

test('a log out that gets a web page is no log out yet: it is sent again, and ends with the answer', async () => {
  let sent = 0
  const counted = () => {
    sent += 1
    return WEB_PAGE()
  }
  leaving = [counted]
  const left = logout()
  await settle(100)
  assert.deepEqual([names(), sent, leaving.length], [ANN, 1, 0])
  answer = NOBODY
  assert.equal(await left, true)
  assert.deepEqual(names(), GONE)
})

test('a log in that gets a web page keeps nobody signed in and says why', async () => {
  answer = NOBODY
  assert.equal(await logout(), true)
  refuses = WEB_PAGE
  assert.equal(await login('bob', 'password'), false)
  assert.deepEqual([names(), store.get(authErrorAtom)], [GONE, 'could not reach the server'])
  refuses = null
  assert.equal(await login('bob', 'password'), true)
  await settle()
  assert.deepEqual(names(), BOB)
})

for (const [what, change, then] of [
  ['signing out', () => logout(), GONE],
  ['signing in as somebody else', () => login('bob', 'password'), BOB]
] as const)
  test(`a web page in place of who is logged in changes nobody, and a late one is not heard after ${what}`, async () => {
    answer = () => new Response('<html></html>')
    nameless()
    await settle(100)
    assert.deepEqual(names(), ANN)
    const line: (() => void)[] = []
    held = line
    nameless()
    await settle()
    held = null
    if (then === GONE) answer = NOBODY
    await change()
    await settle()
    assert.deepEqual(names(), then)
    line.forEach((go) => go())
    await settle()
    assert.deepEqual(names(), then)
  })

test('a log out pressed while the tab is asking still ends as a log out', async () => {
  answer = NOBODY
  const line: (() => void)[] = []
  held = line
  nameless()
  await settle()
  held = null
  let cut = () => undefined as void
  leaving = [() => new Promise((_, no) => (cut = () => no(new TypeError('failed to fetch'))))]
  const left = logout()
  await settle()
  line.forEach((go) => go())
  await settle()
  cut()
  assert.equal(await left, true)
  assert.deepEqual(names(), GONE)
})

test('a direct message refused for a login that ended signs the tab out', async () => {
  answer = NOBODY
  assert.equal(await sendDm('cat', 'hello'), 'not logged in')
  await settle()
  assert.deepEqual(names(), GONE)
})

test('a direct message refused for a login that is fine signs nobody out', async () => {
  assert.equal(await sendDm('cat', 'hello'), 'not logged in')
  await settle()
  assert.deepEqual([names(), asks], [ANN, 1])
})

test('a direct message refused for another reason does not ask', async () => {
  dm = json({ error: 'slow down' }, 429)
  assert.equal(await sendDm('cat', 'hello'), 'slow down')
  await settle()
  assert.deepEqual([names(), asks], [ANN, 0])
})

after(() => {
  for (const socket of sockets) socket.close()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})
