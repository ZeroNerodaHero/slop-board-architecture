import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, beforeEach, mock, test } from 'node:test'

registerHooks({
  resolve: (specifier, context, next) => next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
})
await import('./alias.ts')

const nothing = () => undefined
const ROOM = `dm--${'0a'.repeat(14)}`
const NOBODY = { id: null, name: null }
let cookie: { id: string | null; name: string | null } = NOBODY
let bob = 'bob'
let me: 'works' | 'fails' | 'hangs' = 'works'
let ending: 'works' | 'fails' | 'hangs' = 'works'
let leavingWorks = true
let answered: Promise<void> | null = null
let started: Promise<void> | null = null
let bodies: { path: string; id?: string }[] = []
let asked: string[] = []
let kept = new Map<string, string>()
const page = new EventTarget()
const sockets: Socket[] = []
const tracks: { live: boolean }[] = []

class Socket {
  readyState = 0
  onopen = nothing as () => void
  onmessage = nothing as (e: { data: string }) => void
  onclose = nothing as (e: { code: number }) => void
  addEventListener = nothing
  url: string
  constructor(url: string) {
    this.url = url
    sockets.push(this)
    setImmediate(() => {
      if (this.readyState !== 0) return
      this.readyState = 1
      this.onopen()
    })
  }
  hear(frame: object) {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(frame) })
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Record<string, unknown>
    if (frame.grant) setImmediate(() => this.hear({ sdp: 'answer' }))
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'sub') this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
    if (frame.type === 'auth') this.hear({ type: 'authed', ok: true, name: cookie.name })
  }
  close() {
    this.readyState = 3
  }
  static OPEN = 1
}

class Peer {
  iceGatheringState = 'complete'
  connectionState = 'new'
  localDescription = { sdp: 'offer' }
  onconnectionstatechange: (() => void) | null = null
  sender = { track: null, replaceTrack: async () => undefined }
  addTransceiver = () => ({ sender: this.sender, receiver: { track: { id: '' } } })
  getTransceivers = () => []
  getStats = async () => new Map()
  createOffer = async () => ({})
  setLocalDescription = async () => undefined
  async setRemoteDescription() {
    this.connectionState = 'connected'
    this.onconnectionstatechange?.()
  }
  close = nothing
}

Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    userAgent: 'test',
    onLine: true,
    mediaDevices: {
      enumerateDevices: async () => [],
      addEventListener: nothing,
      getUserMedia: async () => {
        const track = { live: true, enabled: true, addEventListener: nothing, stop: () => void (track.live = false), getSettings: () => ({}), get readyState() { return track.live ? 'live' : 'ended' } }
        tracks.push(track)
        return { getTracks: () => [track], getAudioTracks: () => [track] }
      }
    }
  }
})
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
  RTCPeerConnection: Peer,
  MediaStream: class {
    getAudioTracks = () => []
  },
  Audio: class {
    volume = 1
    addEventListener = nothing
    play = async () => undefined
    pause = nothing
  }
})

const answerOf = (state: string) => ({ id: 'c1', server: ROOM, channel: 'call', state, peer: bob, ring: 30 })
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/').pathname
  asked.push(`${init.method ?? 'GET'} ${path}`)
  if (path.includes('/call')) bodies.push({ path, id: JSON.parse(String(init.body)).id })
  if (path === '/api/me') {
    if (me === 'fails') throw new TypeError('Failed to fetch')
    if (me === 'hangs') return new Promise((_, no) => init.signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))))
    return Response.json({ ...cookie, held: [] })
  }
  if (path === '/api/name') {
    cookie = { ...cookie, name: 'anna' }
    return Response.json({ name: 'anna', renamed_at: null })
  }
  if (path === '/api/logout') {
    if (!leavingWorks) return Response.json({ error: 'busy' }, { status: 503 })
    cookie = NOBODY
    return Response.json({})
  }
  if (path === '/api/rt/ticket') return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path === '/api/dms') return Response.json([{ id: 'id-bob', name: bob, avatar: 7, verified: false, bio: '', presence: 'online', unread: 0, last: null, shield_on: false }])
  if (path.endsWith('/call')) await started
  if (path.endsWith('/call')) return Response.json(answerOf('ringing'))
  if (path.endsWith('/call/end')) {
    if (ending === 'fails') throw new TypeError('Failed to fetch')
    if (ending === 'hangs') return new Promise(nothing)
  }
  if (path.endsWith('/call/accept')) await answered
  if (path.endsWith('/call/accept')) return Response.json(answerOf('accepted'))
  if (path.includes('voice') && init.method === 'POST') return Response.json({ url: '/voice', grant: 'grant' })
  return Response.json(/^\/api\/(friends|following|groups)/.test(path) ? [] : {})
}) as typeof fetch

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 })
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const calls = await import('../src/infra/atoms/dm-call-atoms.ts')
const dms = await import('../src/infra/atoms/dm-atoms.ts')
const { followLogin } = await import('../src/infra/atoms/profile-atoms.ts')
const { eventsSteady, startEvents } = await import('../src/infra/events.ts')
const { voiceCallAtom } = await import('../src/infra/atoms/voice-state.ts')
const { store } = await import('../src/infra/store.ts')

const links = () => sockets.filter((socket) => !socket.url.includes('/voice') && socket.readyState === 1)
const linked = async () => {
  for (let i = 0; i < 40 && !(links().length && eventsSteady()); i += 1) {
    mock.timers.tick(500)
    await settle()
  }
  assert.ok(links().length && eventsSteady(), 'the event link is down')
}
const settle = async () => {
  for (let i = 0; i < 60; i += 1) await new Promise((next) => setImmediate(next))
}
const hear = async (frame: object) => {
  await linked()
  for (const socket of links()) socket.hear(frame)
  await settle()
}
const event = (what: string, more = {}) => hear({ type: 'call', what, id: 'c1', caller: cookie.name, callee: bob, server: ROOM, channel: 'call', ...more })
const ringing = () => event('ringing', { id: 'c2', caller: 'cat', callee: cookie.name, avatar: null, ring: 30 })
const call = () => store.get(calls.dmCallAtom)
const ring = () => store.get(calls.dmRingAtom)
const now = () => ({ window: call()?.phase ?? null, voice: store.get(voiceCallAtom).phase, mics: tracks.filter((track) => track.live).length })
const TALKING = { window: 'live', voice: 'connected', mics: 1 }
const OVER = { window: null, voice: 'idle', mics: 0 }

startEvents()
followLogin()
after(() => {
  setImmediate(() => process.exit(process.exitCode ?? 0))
})

async function signIn(id: string, name: string) {
  cookie = { id, name }
  await auth.reloadMe()
  await dms.loadDms()
  await settle()
  await linked()
}

async function talk() {
  await calls.startDmCall('bob')
  await settle()
  await event('accepted')
  assert.deepEqual(now(), TALKING)
}

let marks = 0
let signedOut = '0'
function elsewhere(next: typeof cookie) {
  cookie = next
  marks += 1
  kept.set('login-mark', next.name ? `${marks}.b ${signedOut}` : `0 ${(signedOut = `${marks}.b`)}`)
  page.dispatchEvent(new Event('storage'))
}

beforeEach(async () => {
  me = 'works'
  ending = 'works'
  leavingWorks = true
  answered = null
  started = null
  bodies = []
  bob = 'bob'
  kept = new Map()
  page.dispatchEvent(new Event('storage'))
  auth.forgetMe()
  dms.closeAllDms()
  await settle()
  tracks.length = 0
  await signIn('id-ann', 'ann')
  asked = []
})

const RENAMES = {
  'in this tab': () => auth.renameMe('anna', 'secret'),
  'in another tab': () => {
    cookie = { id: 'id-ann', name: 'anna' }
    return hear({ type: 'renamed', name: 'ann', to: 'anna' })
  }
}

for (const [where, rename] of Object.entries(RENAMES)) {
  test(`a direct call keeps its window when you rename yourself ${where}`, async () => {
    await talk()
    const before = call()
    await rename()
    await settle()
    assert.equal(store.get(auth.meAtom), 'anna')
    assert.deepEqual(now(), TALKING)
    assert.deepEqual(call(), before)
    calls.endDmCall()
    await settle()
    assert.deepEqual(now(), OVER)
    assert.ok(asked.includes('POST /api/dm/bob/call/end'))
  })

  test(`a call that is still ringing the friend goes on when you rename yourself ${where}`, async () => {
    await calls.startDmCall('bob')
    await settle()
    await rename()
    await settle()
    assert.deepEqual(now(), { ...TALKING, window: 'calling' })
    await event('accepted')
    assert.deepEqual(now(), TALKING)
    await event('ended')
    assert.deepEqual(now(), OVER)
  })

  test(`an incoming ring stays and can be answered when you rename yourself ${where}`, async () => {
    await ringing()
    assert.equal(ring()?.from, 'cat')
    await rename()
    await settle()
    assert.equal(ring()?.from, 'cat')
    await calls.acceptDmCall()
    await settle()
    assert.equal(ring(), null)
    assert.deepEqual(now(), TALKING)
  })
}

const LEAVES: Record<string, () => unknown> = {
  'signing out': () => auth.logout(),
  'signing out in another tab': () => elsewhere(NOBODY),
  'switching account in another tab': () => elsewhere({ id: 'id-dan', name: 'dan' }),
  'a session ended elsewhere': () => {
    cookie = NOBODY
    return hear({ type: 'me', name: null, presence: 'offline', status: null })
  }
}

for (const [how, leave] of Object.entries(LEAVES)) {
  test(`${how} ends the call, the ring and the microphone`, async () => {
    await talk()
    await ringing()
    assert.ok(ring())
    await leave()
    await settle()
    assert.notEqual(store.get(auth.meAtom), 'ann')
    assert.deepEqual(now(), OVER)
    assert.equal(ring(), null)
  })

  test(`${how} right after a rename ends the call and the microphone`, async () => {
    await talk()
    await RENAMES['in another tab']()
    assert.deepEqual(now(), TALKING)
    await leave()
    await settle()
    assert.deepEqual(now(), OVER)
  })
}

for (const answer of ['fails', 'hangs'] as const) {
  test(`signing out in another tab ends the call while the question who you are ${answer}`, async () => {
    await talk()
    await ringing()
    me = answer
    elsewhere(NOBODY)
    await settle()
    assert.deepEqual(now(), OVER)
    assert.equal(ring(), null)
  })

  test(`a rename keeps the call while the question who you are ${answer}`, async () => {
    await talk()
    me = answer
    await RENAMES['in another tab']()
    mock.timers.tick(11_000)
    await settle()
    assert.deepEqual(now(), TALKING)
  })
}

test('switching account in another tab ends the call when the question who you are fails at first', async () => {
  await talk()
  await ringing()
  me = 'fails'
  elsewhere({ id: 'id-dan', name: 'dan' })
  await settle()
  me = 'works'
  for (let i = 0; i < 40 && store.get(auth.meAtom) !== 'dan'; i += 1) {
    mock.timers.tick(500)
    await settle()
  }
  assert.equal(store.get(auth.meAtom), 'dan')
  assert.deepEqual(now(), OVER)
  assert.equal(ring(), null)
})

const leaving = () => asked.filter((one) => /\/(call\/end|logout)$/.test(one))

for (const how of ['works', 'fails', 'hangs'] as const) {
  test(`signing out hangs up while the login is still good, and goes on when the hang up ${how}`, async () => {
    await talk()
    ending = how
    assert.equal(await auth.logout(), true)
    await settle()
    assert.deepEqual(leaving(), ['POST /api/dm/bob/call/end', 'POST /api/logout'])
    assert.equal(store.get(auth.meAtom), null)
    assert.deepEqual(now(), OVER)
  })

  test(`signing out before the accept is answered hangs up and never joins when the hang up ${how}`, async () => {
    let answer = nothing as () => void
    answered = new Promise((done) => (answer = done))
    await ringing()
    const accepting = calls.acceptDmCall()
    await settle()
    ending = how
    const left = auth.logout()
    answer()
    assert.equal(await left, true)
    await accepting
    await settle()
    assert.deepEqual(leaving(), ['POST /api/dm/cat/call/end', 'POST /api/logout'])
    assert.ok(!asked.some((one) => one.includes('voice')), 'the room is not joined')
    assert.deepEqual(now(), OVER)
    await signIn('id-dan', 'dan')
    assert.deepEqual(now(), OVER)
    assert.equal(store.get(calls.dmCallBusyAtom), false)
  })
}

test('signing out in no call hangs nothing up, and a ring is left for another device', async () => {
  await ringing()
  assert.equal(await auth.logout(), true)
  await settle()
  assert.deepEqual(leaving(), ['POST /api/logout'])
})

test('a call can be taken again after a sign out that did not work', async () => {
  await talk()
  leavingWorks = false
  const left = auth.logout()
  for (let i = 0; i < 60; i += 1) {
    mock.timers.tick(1000)
    await settle()
  }
  assert.equal(await left, false)
  assert.equal(store.get(auth.meAtom), 'ann')
  assert.deepEqual(now(), OVER)
  await ringing()
  await calls.acceptDmCall()
  await settle()
  assert.deepEqual(now(), TALKING)
})

const PRESSES = {
  'answering a call': () => calls.acceptDmCall(),
  'starting a call': () => calls.startDmCall('bob')
}
const outcome = async (left: Promise<boolean>) => {
  for (let i = 0; i < 60; i += 1) {
    mock.timers.tick(1000)
    await settle()
  }
  return left
}

for (const [how, leave] of Object.entries({ 'signing out': auth.logout, 'signing out everywhere': auth.logoutAll })) {
  test(`${how} while the voice code loads for an answer hangs up at once and never accepts`, async () => {
    await ringing()
    const pressed = calls.acceptDmCall()
    const left = leave()
    const atOnce = asked.includes('POST /api/dm/cat/call/end')
    assert.equal(await left, true)
    assert.ok(atOnce, 'hung up at once')
    await pressed
    await settle()
    assert.deepEqual(bodies, [{ path: '/api/dm/cat/call/end', id: 'c2' }])
    assert.deepEqual(now(), OVER)
    assert.equal(store.get(calls.dmCallBusyAtom), false)
  })

  test(`${how} while the voice code loads for a start never rings anybody`, async () => {
    const pressed = calls.startDmCall('bob')
    assert.equal(await leave(), true)
    await pressed
    await settle()
    assert.deepEqual(bodies, [])
    assert.deepEqual(now(), OVER)
    assert.equal(store.get(calls.dmCallBusyAtom), false)
  })

  test(`${how} before the start is answered hangs up that start and never joins`, async () => {
    let answer = nothing as () => void
    started = new Promise((done) => (answer = done))
    const pressed = calls.startDmCall('bob')
    await settle()
    ending = 'hangs'
    const left = leave()
    const atOnce = [...bodies]
    assert.equal(await left, true)
    assert.equal(atOnce.length, 2, 'hung up at once')
    assert.match(atOnce[0].id ?? '', /^[0-9a-f]{16}$/)
    assert.deepEqual(atOnce[1], { path: '/api/dm/bob/call/end', id: atOnce[0].id })
    await signIn('id-dan', 'dan')
    answer()
    await pressed
    await settle()
    assert.equal(bodies.length, 2)
    assert.ok(!asked.some((one) => one.includes('voice')), 'the room is not joined')
    assert.deepEqual(now(), OVER)
    assert.equal(store.get(calls.dmCallBusyAtom), false)
  })
}

for (const [what, press] of Object.entries(PRESSES)) {
  test(`${what} before a sign out that did not work leaves a call button that works`, async () => {
    leavingWorks = false
    let answer = nothing as () => void
    started = answered = new Promise((done) => (answer = done))
    await ringing()
    const pressed = press()
    await settle()
    const left = auth.logout()
    const busy = store.get(calls.dmCallBusyAtom)
    assert.equal(await outcome(left), false)
    assert.equal(busy, false)
    answer()
    await pressed
    await settle()
    assert.equal(store.get(auth.meAtom), 'ann')
    assert.deepEqual(now(), OVER)
    assert.equal(store.get(calls.dmCallBusyAtom), false)
    await talk()
  })
}

test('a second sign out press hangs up once', async () => {
  started = new Promise(nothing)
  void calls.startDmCall('bob')
  await settle()
  await Promise.all([auth.logout(), auth.logout()])
  await settle()
  assert.deepEqual(leaving(), ['POST /api/dm/bob/call/end', 'POST /api/logout'])
})

test('signing out in a call hangs up that call and the start under way to another friend', async () => {
  await talk()
  started = new Promise(nothing)
  void calls.startDmCall('cat')
  await settle()
  await auth.logout()
  await settle()
  assert.deepEqual(leaving(), ['POST /api/dm/bob/call/end', 'POST /api/dm/cat/call/end', 'POST /api/logout'])
  assert.deepEqual(now(), OVER)
})

test('every start is its own press', async () => {
  await talk()
  calls.endDmCall()
  await settle()
  await talk()
  const ids = bodies.filter((one) => one.path.endsWith('/call')).map((one) => one.id)
  assert.equal(new Set(ids).size, 2)
})

const chat = () => store.get(dms.dmActiveAtom)
let lines = 9
const friendRenamed = (name = 'bobby') => {
  bob = name
  lines += 1
  return hear({ type: 'dm', id: lines, from: name, to: cookie.name, from_id: 'id-bob', text: 'new name', at: 1 })
}
const friendRows = () =>
  (calls.dmCallRoom(call()!, 'ann', null).roster ?? [])
    .filter((one) => one.name !== 'ann')
    .map((one) => [one.name, one.avatar])
    .sort()

test('the call stays with its chat when the friend is renamed and writes', async () => {
  dms.selectDm('bob')
  await talk()
  await friendRenamed()
  assert.equal(chat(), 'bobby')
  assert.equal(call()?.peer, 'bobby')
  assert.deepEqual(now(), TALKING)
  const roster = calls.dmCallRoom(call()!, 'ann', null).roster
  assert.deepEqual(['bob', 'bobby'].map((name) => roster?.find((one) => one.name === name)?.avatar), [7, 7])
  calls.endDmCall()
  await settle()
  assert.deepEqual(now(), OVER)
  assert.ok(asked.includes('POST /api/dm/bobby/call/end'))
})

test('an incoming ring stays with its chat when the friend is renamed and writes', async () => {
  await event('ringing', { caller: 'bob', callee: 'ann', avatar: 7, ring: 30 })
  await friendRenamed()
  assert.equal(ring()?.from, 'bobby')
})

test('every earlier name of the friend keeps the picture after two renames in a row', async () => {
  dms.selectDm('bob')
  await talk()
  await friendRenamed('bobby')
  await friendRenamed('bobbo')
  assert.equal(call()?.peer, 'bobbo')
  assert.deepEqual(friendRows(), [['bob', 7], ['bobbo', 7], ['bobby', 7]])
  assert.deepEqual(now(), TALKING)
})

test('a friend renamed back to an earlier name is in the roster once', async () => {
  dms.selectDm('bob')
  await talk()
  await friendRenamed('bobby')
  await friendRenamed('bob')
  assert.equal(call()?.peer, 'bob')
  assert.deepEqual(friendRows(), [['bob', 7], ['bobby', 7]])
  await friendRenamed('bobby')
  assert.deepEqual(friendRows(), [['bob', 7], ['bobby', 7]])
  await friendRenamed('bobbo')
  await friendRenamed('bob')
  assert.equal(call()?.peer, 'bob')
  assert.deepEqual(friendRows(), [['bob', 7], ['bobbo', 7], ['bobby', 7]])
  assert.deepEqual(now(), TALKING)
})
