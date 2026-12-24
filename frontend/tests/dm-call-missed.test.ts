import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, beforeEach, mock, test } from 'node:test'

const VOICE = `data:text/javascript,${encodeURIComponent('export const TAB = "t1"; export const joinVoice = (...room) => globalThis.voiceJoins(...room); export const leaveVoice = () => globalThis.voiceLeaves();')}`
registerHooks({
  resolve: (specifier, context, next) => {
    if (specifier.endsWith('/atoms/voice-atoms.ts')) return { url: VOICE, shortCircuit: true }
    if (specifier.endsWith('/infra/sounds.ts')) return { url: 'data:text/javascript,export const playSound = () => undefined', shortCircuit: true }
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  }
})
await import('./alias.ts')

const nothing = () => undefined
const mine = () => `mine${round}`
const theirs = () => `theirs${round}`
const ROOM = `dm--${'0a'.repeat(14)}`
const ANN = { id: 'id-ann', name: 'ann' }
const DAN = { id: 'id-dan', name: 'dan' }
const NOBODY = { id: null, name: null }
type Login = { id: string | null; name: string | null }
let cookie: Login = NOBODY
let me: 'works' | 'fails' | 'hangs' = 'works'
let who: Promise<void> | null = null
let round = 0
const hung: (() => void)[] = []
let state = 'ringing'
let held: Promise<void> | null = null
let refused = false
let onOpen: object[] = []
let asked: string[] = []
let joined: string[] = []
let kept = new Map<string, string>()
const page = new EventTarget()
const sockets: Socket[] = []

class Socket {
  readyState = 0
  onopen = nothing as () => void
  onmessage = nothing as (e: { data: string }) => void
  onclose = nothing as (e: { code: number }) => void
  constructor() {
    sockets.push(this)
    setImmediate(() => {
      if (this.readyState !== 0) return
      this.readyState = 1
      this.onopen?.()
    })
  }
  hear(frame: object) {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(frame) })
  }
  tell() {
    this.hear({ type: 'me', name: cookie.name, presence: 'online', status: 'online' })
    for (const frame of onOpen) this.hear(frame)
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Record<string, unknown>
    if (frame.type === 'hello') {
      this.hear({ type: 'ready', v: 1, beat: 25_000 })
      this.tell()
    }
    if (frame.type === 'sub') this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
    if (frame.type === 'auth') {
      this.tell()
      this.hear({ type: 'authed', ok: true, name: cookie.name })
    }
  }
  close() {
    this.readyState = 3
  }
}

Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', onLine: true } })
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: globalThis,
  location: new URL('http://localhost/'),
  localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => true, documentElement: { style: { setProperty: nothing, removeProperty: nothing }, dataset: {}, classList: { toggle: nothing, add: nothing, remove: nothing } } }),
  addEventListener: page.addEventListener.bind(page),
  removeEventListener: page.removeEventListener.bind(page),
  dispatchEvent: page.dispatchEvent.bind(page),
  matchMedia: () => ({ matches: false, addEventListener: nothing, removeEventListener: nothing }),
  WebSocket: Socket,
  Audio: class {
    volume = 1
    addEventListener = nothing
    play = async () => undefined
    pause = nothing
  }
})

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/').pathname
  asked.push(`${init.method ?? 'GET'} ${path}`)
  if (path === '/api/me') {
    if (me === 'fails') throw new TypeError('Failed to fetch')
    if (me === 'hangs') return new Promise((_, no) => hung.push(() => no(new TypeError('Failed to fetch'))))
    await who
    return Response.json({ ...cookie, held: [] })
  }
  if (path === '/api/logout') {
    cookie = NOBODY
    return Response.json({})
  }
  if (path === '/rt/ticket') return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path.endsWith('/call') || path.endsWith('/call/accept')) {
    const answer = { id: mine(), server: ROOM, channel: 'call', state: path.endsWith('/accept') ? 'accepted' : state, peer: 'bob', ring: 30 }
    await held
    return refused ? Response.json({ error: 'slow down' }, { status: 429 }) : Response.json(answer)
  }
  return Response.json(/^\/api\/(friends|following|groups|dms)/.test(path) ? [] : {})
}) as typeof fetch

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 })
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const calls = await import('../src/infra/atoms/dm-call-atoms.ts')
const { dmNoticeAtom } = await import('../src/infra/atoms/dm-atoms.ts')
const { followLogin, identityChanged } = await import('../src/infra/atoms/profile-atoms.ts')
const { eventsSteady, startEvents } = await import('../src/infra/events.ts')
const { IDLE, voiceCallAtom } = await import('../src/infra/atoms/voice-state.ts')
const { store } = await import('../src/infra/store.ts')
Object.assign(globalThis, {
  voiceJoins: async (server: string, channel: string, who: string) => {
    joined.push(who)
    store.set(voiceCallAtom, { ...IDLE, phase: 'connected', server, channel })
  },
  voiceLeaves: () => store.set(voiceCallAtom, IDLE)
})

const settle = async () => {
  for (let i = 0; i < 40; i += 1) await new Promise((next) => setImmediate(next))
}
const until = async (what: () => boolean, why: string) => {
  for (let i = 0; i < 60 && !what(); i += 1) {
    mock.timers.tick(500)
    await settle()
  }
  assert.ok(what(), why)
}
const link = () => sockets.findLast((socket) => socket.readyState === 1)
const linked = () => until(() => !!link() && eventsSteady(), 'the event link is down')
const cut = () => {
  const socket = link()!
  socket.readyState = 3
  socket.onclose({ code: 1006 })
}
const news = (what: string, more = {}) => ({ type: 'call', what, id: mine(), caller: 'ann', callee: 'bob', server: ROOM, channel: 'call', ...more })
const incoming = (what: string, more = {}) => news(what, { id: theirs(), caller: 'cat', callee: 'ann', ...more })
const ringing = (more = {}) => incoming('ringing', { avatar: null, ring: 20, ...more })
const hear = async (frame: object) => {
  link()!.hear(frame)
  await settle()
}
const call = () => store.get(calls.dmCallAtom)
const ring = () => store.get(calls.dmRingAtom)
const later = (): [Promise<void>, () => Promise<void>] => {
  let letGo = nothing as () => void
  const wait = new Promise<void>((done) => (letGo = done))
  return [wait, async () => {
    letGo()
    await settle()
  }]
}
const hold = () => {
  const [wait, letGo] = later()
  held = wait
  return letGo
}
const reopened = async (frames: object[]) => {
  cut()
  onOpen = frames
  await linked()
  await settle()
}

let marks = 0
let signedOut = '0'
const elsewhere = (next: Login) => {
  cookie = next
  marks += 1
  kept.set('login-mark', next.name ? `${marks}.b ${signedOut}` : `0 ${(signedOut = `${marks}.b`)}`)
  page.dispatchEvent(new Event('storage'))
}

startEvents()
followLogin()
after(() => {
  setImmediate(() => process.exit(process.exitCode ?? 0))
})

beforeEach(async () => {
  round += 1
  me = 'works'
  who = null
  state = 'ringing'
  held = null
  refused = false
  onOpen = []
  kept = new Map()
  page.dispatchEvent(new Event('storage'))
  auth.forgetMe()
  store.set(voiceCallAtom, IDLE)
  await settle()
  cookie = ANN
  await auth.reloadMe()
  await linked()
  asked = []
  joined = []
})

test('an answer heard before the reply to the call starts the clock at the answer', async () => {
  const reply = hold()
  void calls.startDmCall('bob')
  await settle()
  await hear(news('accepted'))
  const answered = Date.now()
  mock.timers.tick(4_000)
  await reply()
  assert.deepEqual([call()?.phase, call()?.since, joined], ['live', answered, ['ann']])
})

for (const [what, phase] of [
  ['declined', 'declined'],
  ['missed', 'no answer'],
  ['ended', undefined]
] as const) {
  test(`a call that was ${what} before the reply is not joined`, async () => {
    const reply = hold()
    void calls.startDmCall('bob')
    await settle()
    await hear(news(what, { secs: null }))
    await reply()
    assert.deepEqual([call()?.phase, joined], [phase, []])
    mock.timers.tick(3_000)
    assert.equal(call(), null)
  })
}

test('an answer missed while the link was down is made up when it opens', async () => {
  await calls.startDmCall('bob')
  assert.equal(call()?.phase, 'calling')
  await reopened([news('accepted', { secs: 7 })])
  assert.equal(call()?.phase, 'live')
  const talked = Date.now() - call()!.since!
  assert.ok(talked >= 7_000 && talked < 9_000, `the clock says ${talked}`)
  assert.deepEqual(asked.filter((one) => one.includes('/call')), ['POST /api/dm/bob/call'], 'no request was added')
})

test('a ring missed while the link was down shows when it opens, for what is left of it', async () => {
  await reopened([ringing({ ring: 12 })])
  assert.equal(ring()?.from, 'cat')
  mock.timers.tick(9_000)
  assert.equal(ring()?.from, 'cat')
  mock.timers.tick(3_100)
  assert.equal(ring(), null)
})

test('a ring told again leaves the one on screen alone', async () => {
  await hear(ringing())
  const shown = ring()
  await reopened([ringing({ ring: 9 })])
  assert.equal(ring(), shown)
})

for (const [name, login, from] of [
  ['shows once it does', ANN, 'cat'],
  ['is not shown to another account', DAN, undefined],
  ['is not shown to nobody', NOBODY, undefined]
] as const) {
  test(`a ring told before the page knows who it is ${name}`, async () => {
    const [wait, known] = later()
    who = wait
    cookie = login
    void auth.askWhoAfresh()
    await hear(ringing())
    assert.equal(ring(), null)
    await known()
    assert.equal(store.get(auth.meAtom), login.name)
    assert.equal(ring()?.from, from)
  })
}

test('a ring that ended before the page knows who it is never shows', async () => {
  const [wait, known] = later()
  who = wait
  void auth.askWhoAfresh()
  await hear(ringing())
  await hear(incoming('missed', { secs: null }))
  await known()
  assert.equal(store.get(auth.meAtom), 'ann')
  assert.equal(ring(), null)
})

for (const what of ['accepted', 'declined', 'missed', 'ended']) {
  test(`a late ring does not come back after ${what}`, async () => {
    await hear(ringing())
    await hear(incoming(what, { secs: null }))
    assert.equal(ring(), null)
    await reopened([ringing()])
    assert.equal(ring(), null)
  })
}

test('a late answer does not bring back a call that has ended', async () => {
  await calls.startDmCall('bob')
  await hear(news('accepted'))
  await hear(news('ended', { secs: 3 }))
  assert.equal(call(), null)
  await reopened([news('accepted', { secs: 3 })])
  assert.equal(call(), null)
})

for (const [press, does] of [
  ['accept', () => calls.acceptDmCall()],
  ['decline', () => calls.declineDmCall()]
] as const) {
  test(`a ring told again while ${press} is on its way stays down`, async () => {
    await hear(ringing())
    hold()
    void does()
    await settle()
    await reopened([ringing()])
    assert.equal(ring(), null)
  })
}

const LEAVES: Record<string, () => unknown> = {
  'signing out': () => auth.logout(),
  'signing out in another tab': () => elsewhere(NOBODY),
  'switching account in another tab': () => elsewhere(DAN),
  'a session ended elsewhere': () => {
    cookie = NOBODY
    return hear({ type: 'me', name: null, presence: 'offline', status: null })
  }
}

for (const [how, leave] of Object.entries(LEAVES)) {
  for (const answer of ['a yes', 'a no'] as const) {
    test(`${how} while a call is asked for: ${answer} that comes later shows nothing`, async () => {
      const reply = hold()
      refused = answer === 'a no'
      void calls.startDmCall('bob')
      await settle()
      assert.ok(asked.includes('POST /api/dm/bob/call'))
      await leave()
      await until(() => store.get(auth.meAtom) !== 'ann' && store.get(auth.meAtom) !== undefined, 'still signed in')
      assert.equal(store.get(calls.dmCallBusyAtom), false)
      await reply()
      assert.deepEqual([call(), joined, store.get(dmNoticeAtom), store.get(calls.dmCallBusyAtom)], [null, [], null, false])
    })
  }

  test(`${how} while a ring is being answered shows nothing later`, async () => {
    await hear(ringing())
    const reply = hold()
    void calls.acceptDmCall()
    await settle()
    await leave()
    await until(() => store.get(auth.meAtom) !== 'ann' && store.get(auth.meAtom) !== undefined, 'still signed in')
    await reply()
    assert.deepEqual([call(), joined, store.get(dmNoticeAtom)], [null, [], null])
  })
}

test('an old reply does not free the button for the next account while its own call is asked for', async () => {
  const old = hold()
  void calls.startDmCall('bob')
  await settle()
  elsewhere(DAN)
  await until(() => store.get(auth.meAtom) === 'dan', 'not switched')
  const next = hold()
  void calls.startDmCall('bob')
  await settle()
  await old()
  assert.deepEqual([store.get(calls.dmCallBusyAtom), call()], [true, null])
  await next()
  assert.deepEqual([store.get(calls.dmCallBusyAtom), call()?.phase, joined], [false, 'calling', ['dan']])
})

for (const answer of ['works', 'fails', 'hangs'] as const) {
  test(`the call of the account before is not shown after a switch when the question who you are ${answer}`, async () => {
    me = answer
    elsewhere(DAN)
    await settle()
    await hear(ringing())
    await hear(news('accepted'))
    assert.deepEqual([ring(), call()], [null, null])
    await hear(ringing())
    assert.equal(ring(), null)
    me = 'works'
    for (const give of hung.splice(0)) give()
    await until(() => store.get(auth.meAtom) === 'dan', 'not switched')
    assert.deepEqual([ring(), call()], [null, null])
    await hear(ringing())
    assert.equal(ring(), null)
    await hear(ringing({ id: `dan${round}`, callee: 'dan' }))
    assert.equal(ring()?.from, 'cat')
  })
}

test('a ring heard while the page is unsure who looks at it waits, and shows for what is left', async () => {
  me = 'fails'
  elsewhere(ANN)
  await settle()
  await hear(ringing({ ring: 25 }))
  assert.equal(ring(), null)
  const rang = Date.now()
  me = 'works'
  await until(() => ring() !== null, 'no ring')
  assert.equal(ring()?.from, 'cat')
  mock.timers.tick(25_000 - (Date.now() - rang) - 1)
  assert.equal(ring()?.from, 'cat')
  mock.timers.tick(1)
  assert.equal(ring(), null)
})

test('a ring that rang out while the page was unsure never shows', async () => {
  me = 'fails'
  elsewhere(ANN)
  await settle()
  await hear(ringing({ ring: 2 }))
  mock.timers.tick(2_000)
  me = 'works'
  await until(() => !store.get(auth.viewerUnsureAtom), 'still unsure')
  assert.equal(ring(), null)
})

for (const [then, login, phase] of [
  ['shows its window once it is the same account', ANN, 'calling'],
  ['shows nothing once it is another account', DAN, undefined]
] as const) {
  test(`a reply that comes while the page is unsure who looks at it ${then}`, async () => {
    const reply = hold()
    void calls.startDmCall('bob')
    await settle()
    me = 'fails'
    elsewhere(login)
    await settle()
    await reply()
    assert.deepEqual([call(), joined], [null, []])
    me = 'works'
    await until(() => store.get(auth.meAtom) === login.name && !store.get(auth.viewerUnsureAtom), 'still unsure')
    assert.deepEqual([call()?.phase, store.get(dmNoticeAtom)], [phase, null])
  })
}

test('signing back in while it still rings shows the ring again', async () => {
  await hear(ringing())
  elsewhere(NOBODY)
  await until(() => store.get(auth.meAtom) === null, 'still signed in')
  assert.equal(ring(), null)
  onOpen = [ringing({ ring: 9 })]
  cookie = ANN
  await auth.newLogin()
  identityChanged()
  await settle()
  assert.equal(ring()?.from, 'cat')
})
