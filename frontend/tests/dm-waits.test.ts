import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'

registerHooks({
  load(url, context, next) {
    const source = url.endsWith('/shield/dm-crypto.ts')
      ? 'export const sendSealed = (...asked) => globalThis.sealed(...asked); export const forgetKeys = () => undefined; export const checkPeerKey = async () => undefined; export const openThread = async () => undefined; export const openLast = async () => undefined'
      : url.endsWith('/shield/media.ts')
        ? 'const seal = (what) => async () => { globalThis.sealedMedia.push(what); return { what } }; export const sealPicture = seal("picture"); export const sealVideo = seal("video"); export const sealVoice = seal("voice")'
        : null
    return source ? { format: 'module', source, shortCircuit: true } : next(url, context)
  }
})
await import('./alias.ts')

type Frame = Record<string, unknown>
type Sealed = { name: string; text: string; reply: number | null; parts: { images: unknown[]; video: unknown; audio: unknown } | null }

const sockets: Socket[] = []
const posts: { path: string; body: Frame }[] = []
const sealed: Sealed[] = []
const sealedMedia: string[] = []
const uploads: string[] = []
let viewer = 'ann'
let asks = 0
let down = false
let broken: Response | 'net' | null = null
let gate: Promise<void> | null = null
let shield: { on: boolean; by: string | null; at: number | null } = { on: false, by: null, at: null }

class Socket {
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    sockets.push(this)
    setTimeout(() => {
      if (down) return this.close()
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
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ code: 1006 })
  }
}

const kept = new Map<string, string>()
Object.assign(globalThis, {
  __BUILD__: 'test',
  WebSocket: Socket,
  sealedMedia,
  sealed: async (name: string, text: string, reply: number | null, parts: Sealed['parts']) => {
    sealed.push({ name, text, reply, parts })
    return null
  },
  localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
  window: Object.assign(new EventTarget(), { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} } }),
  XMLHttpRequest: class {
    upload = {}
    status = 0
    responseText = ''
    onload: () => void = () => undefined
    path = ''
    open(_: string, path: string) {
      this.path = path
    }
    setRequestHeader() {}
    getResponseHeader() {
      return null
    }
    send() {
      uploads.push(this.path)
      setTimeout(() => {
        this.status = 201
        this.responseText = JSON.stringify({ id: 'up', duration_ms: 1000 })
        this.onload()
      }, 1)
    }
  }
})

const KEY = { user_id: 'id', kid: 'kid' }
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = new URL(String(input), 'http://localhost').pathname
  if (path === '/rt/ticket') return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path === '/api/me') return Response.json({ id: viewer, name: viewer })
  const dm = /^\/api\/dm\/([^/]+)$/.exec(path)
  if (dm && init.method === 'POST') {
    posts.push({ path, body: JSON.parse(String(init.body)) as Frame })
    return Response.json({ id: 100 + posts.length, from: viewer, to: dm[1], text: 'said', at: 1, images: [], reply: null }, { status: 201 })
  }
  if (!dm) return Response.json([])
  asks += 1
  const answer = { name: dm[1], friends: true, lines: [{ id: 1, from: 'bob', to: viewer, text: 'hi', at: 1, images: [], reply: null }], shield: { ...shield }, keys: { me: KEY, them: null } }
  const bad = broken
  await gate
  if (bad === 'net') throw new TypeError('Failed to fetch')
  return bad ?? Response.json(answer)
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const dms = await import('../src/infra/atoms/dm-atoms.ts')
const shields = await import('../src/infra/atoms/shield-state.ts')
const { eventsPhaseAtom, startEvents } = await import('../src/infra/events.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { closeAllDms, dmAttach, dmNoticeAtom, dmPromptAtom, dmThreadsAtom, openDmWith, sendDm } = dms

const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 450 && !ok(); i++) await settle(10)
  assert.ok(ok(), 'waited too long')
}
const loaded = () => !!store.get(dmThreadsAtom).bob?.loaded
const said = () => posts.map((p) => p.body.text)
const config = (media: boolean) => ({ enabled: { keys: true, dms: true, media }, allowed: true }) as never
const PRIVATE = { on: true, by: 'bob', at: 50 }

function shut() {
  let open!: () => void
  gate = new Promise((done) => (open = done))
  return async () => {
    gate = null
    open()
    await settle()
  }
}

function enter(name: string | null) {
  viewer = name ?? ''
  tellLogin(name ? 'in' : 'out')
  store.set(meAtom, name)
  closeAllDms()
}

async function ready() {
  openDmWith('bob')
  await until(loaded)
  dms.askAhead?.('bob')
  await settle()
}

const drop = async (meanwhile: () => void) => {
  const links = sockets.length
  down = true
  sockets.at(-1)!.close()
  meanwhile()
  await settle()
  down = false
  await until(() => sockets.length > links && sockets.at(-1)!.readyState === 1)
}

store.set(meAtom, 'ann')
startEvents()
after(() => void setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref())

beforeEach(async () => {
  gate = null
  broken = null
  down = false
  shield = { on: false, by: null, at: null }
  enter('ann')
  store.set(shields.shieldConfigAtom, config(true))
  store.set(shields.shieldStateAtom, 'ready')
  await until(() => store.get(eventsPhaseAtom) === 'open' && sockets.at(-1)?.readyState === 1)
  await settle()
  asks = 0
  for (const list of [posts, sealed, sealedMedia, uploads]) list.length = 0
})

test('a message waits until its conversation has loaded', async () => {
  shield = PRIVATE
  const open = shut()
  openDmWith('bob')
  const sent = sendDm('bob', 'one', [], 1)
  await settle()
  assert.deepEqual([said(), sealed], [[], []])
  await open()
  assert.equal(await sent, null)
  assert.deepEqual(said(), [])
  assert.deepEqual(sealed.map((s) => [s.text, s.reply]), [['one', 1]])
})

test('a message to a conversation nobody opened yet loads it first', async () => {
  shield = PRIVATE
  assert.equal(await sendDm('bob', 'one'), null)
  assert.deepEqual([said(), sealed.length, asks], [[], 1, 1])
})

test('an ordinary conversation sends what waited once, with one load', async () => {
  const open = shut()
  openDmWith('bob')
  const sent = sendDm('bob', 'one')
  await settle()
  assert.deepEqual(said(), [])
  await open()
  assert.equal(await sent, null)
  assert.deepEqual([said(), asks], [['one'], 1])
})

test('an ordinary conversation that has loaded sends at once and asks nothing', async () => {
  await ready()
  const before = asks
  const sent = sendDm('bob', 'one')
  assert.deepEqual(said(), ['one'])
  assert.equal(await sent, null)
  for (const text of ['two', 'three']) await sendDm('bob', text)
  assert.deepEqual([said(), asks], [['one', 'two', 'three'], before])
})

const picture = () => dmAttach('bob').addPictures([new File(['x'], 'x.png', { type: 'image/png' })])
const voice = () => dmAttach('bob').addVoice(new Blob(['x']), 1000)
const video = () => dmAttach('bob').addVideo(new File(['x'], 'x.mp4', { type: 'video/mp4' }))
const items = () => {
  const { pictures, video: clip, voice: said } = dmAttach('bob').now()
  return [...pictures, ...(clip ? [clip] : []), ...(said ? [said] : [])]
}

for (const [what, add] of [['picture', picture], ['voice', voice], ['video', video]] as const) {
  test(`a ${what} waits until its conversation has loaded`, async () => {
    shield = PRIVATE
    const open = shut()
    openDmWith('bob')
    add()
    await settle()
    assert.deepEqual([uploads, sealedMedia, items()[0]!.status], [[], [], 'uploading'])
    await open()
    await until(() => items()[0]!.status === 'ready')
    assert.deepEqual([uploads, sealedMedia], [[], [what]])
  })
}

test('a voice in an ordinary conversation goes up once it has loaded', async () => {
  const open = shut()
  openDmWith('bob')
  voice()
  await settle()
  assert.deepEqual(uploads, [])
  await open()
  await until(() => items()[0]!.status === 'ready')
  assert.equal(uploads.length, 1)
})

test('a picture where none can go is told so and stays here', async () => {
  shield = PRIVATE
  store.set(shields.shieldConfigAtom, config(false))
  openDmWith('bob')
  picture()
  await until(() => items()[0]!.status === 'error')
  assert.deepEqual([uploads, sealedMedia, items()[0]!.error], [[], [], 'no media in private chats yet'])
  assert.equal(dmAttach('bob').dropRefused('no media in private chats yet'), true)
  assert.deepEqual(items(), [])
})

test('a removed picture does not go up when its conversation has loaded', async () => {
  const open = shut()
  openDmWith('bob')
  voice()
  dmAttach('bob').removeVoice()
  await open()
  assert.deepEqual(uploads, [])
})

test('a message whose conversation did not load is not sent, and goes when it does', async () => {
  shield = PRIVATE
  broken = 'net'
  assert.equal(await sendDm('bob', 'one'), 'could not reach the server')
  picture()
  await until(() => items()[0]!.status === 'error')
  assert.deepEqual([said(), sealed, uploads], [[], [], []])
  assert.ok(store.get(dmNoticeAtom))
  broken = null
  assert.equal(await sendDm('bob', 'one'), null)
  dmAttach('bob').retryPicture(items()[0]!.key)
  await until(() => items()[0]!.status === 'ready')
  assert.deepEqual([said(), sealed.length, uploads, sealedMedia], [[], 1, [], ['picture']])
})

test('a message gives up on a load that never answers, and the next try asks again', async (t) => {
  shield = PRIVATE
  const open = shut()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sent = sendDm('bob', 'one')
  await new Promise((done) => setImmediate(done))
  t.mock.timers.tick(20_000)
  assert.equal(await sent, 'could not load the chat')
  t.mock.timers.reset()
  assert.deepEqual([said(), sealed, asks], [[], [], 1])
  gate = null
  assert.equal(await sendDm('bob', 'one'), null)
  assert.deepEqual([said(), sealed.length, asks], [[], 1, 2])
  await open()
})

test('a message after the link came back waits for the conversation to load again', async () => {
  await ready()
  let open!: () => Promise<void>
  await drop(() => {
    shield = PRIVATE
    open = shut()
  })
  const sent = sendDm('bob', 'one')
  voice()
  await settle()
  assert.deepEqual([said(), uploads], [[], []])
  await open()
  assert.equal(await sent, null)
  assert.deepEqual([said(), sealed.length, uploads], [[], 1, []])
})

test('a message while the link is away loads the conversation first', async () => {
  await ready()
  down = true
  sockets.at(-1)!.close()
  shield = PRIVATE
  assert.equal(await sendDm('bob', 'one'), null)
  assert.deepEqual([said(), sealed.length], [[], 1])
})

test('a message sent while unlocking waits for the unlock', async () => {
  shield = PRIVATE
  await ready()
  store.set(shields.shieldStateAtom, 'locked')
  let opened!: () => void
  void shields.shieldTurns?.(new Promise<void>((done) => (opened = done)))
  const sent = sendDm('bob', 'one')
  await settle()
  assert.deepEqual([said(), sealed], [[], []])
  store.set(shields.shieldStateAtom, 'ready')
  assert.equal(await sent, null)
  opened()
  assert.deepEqual([said(), sealed.length], [[], 1])
})

test('a message that waited for an unlock that did not happen stays unsent', async () => {
  shield = PRIVATE
  store.set(shields.shieldStateAtom, 'locked')
  assert.equal(await sendDm('bob', 'one'), 'unlock private messages first')
  assert.deepEqual([said(), sealed, store.get(dmPromptAtom).bob], [[], [], 'unlock'])
  assert.equal(await sendDm('bob', 'one'), null)
  assert.deepEqual([said(), posts[0]!.body.kind], [['one'], 'plain'])
})

test('a message keeps to how it was pressed', async () => {
  shield = PRIVATE
  await ready()
  const way = dms.dmPress('bob', false)
  store.set(shields.shieldStateAtom, 'locked')
  const send = () => sendDm('bob', 'one', [], null, null, null, null, undefined, way)
  for (let i = 0; i < 2; i += 1) assert.equal(await send(), 'unlock private messages first')
  assert.deepEqual([said(), sealed, store.get(dmPromptAtom).bob], [[], [], 'unlock'])
  store.set(shields.shieldStateAtom, 'ready')
  assert.equal(await send(), null)
  assert.deepEqual([said(), sealed.length], [[], 1])
})

test('a message goes out as it was pressed', async () => {
  shield = PRIVATE
  await ready()
  store.set(shields.shieldStateAtom, 'locked')
  assert.equal(await sendDm('bob', 'one'), null)
  assert.deepEqual([said(), posts[0]!.body.kind], [['one'], 'plain'])
})

test('a newer change is kept over an older answer', async () => {
  const open = shut()
  openDmWith('bob')
  const sent = sendDm('bob', 'one')
  await settle()
  sockets.at(-1)!.hear({ type: 'dm', id: 9, from: 'bob', to: 'ann', text: '', at: 60, images: [], reply: null, notice: 'shield_on' })
  await open()
  assert.equal(await sent, null)
  assert.deepEqual([said(), sealed.length], [[], 1])
})

test('a message waiting when the account changes is not sent by anyone', async () => {
  const open = shut()
  openDmWith('bob')
  const sent = sendDm('bob', 'one')
  voice()
  await settle()
  enter('cat')
  assert.equal(await sent, 'could not load the chat')
  await open()
  assert.deepEqual([said(), sealed, uploads], [[], [], []])
  assert.equal(store.get(dmThreadsAtom).bob, undefined)
})

test('the next account loads the conversation for itself', async () => {
  await ready()
  const old = shut()
  await drop(() => undefined)
  enter('cat')
  const theirs = shut()
  shield = PRIVATE
  const sent = sendDm('bob', 'one')
  await settle()
  await old()
  assert.deepEqual([said(), sealed], [[], []])
  await theirs()
  assert.equal(await sent, null)
  assert.deepEqual([said(), sealed.length], [[], 1])
})

for (const back of ['ann', 'cat']) {
  test(`signing out and in as ${back} asks again, also when that load fails`, async () => {
    await ready()
    const before = asks
    enter(null)
    enter(back)
    broken = 'net'
    shield = PRIVATE
    assert.equal(await sendDm('bob', 'one'), 'could not reach the server')
    assert.deepEqual([said(), sealed, asks], [[], [], before + 1])
    broken = null
    assert.equal(await sendDm('bob', 'one'), null)
    assert.deepEqual([said(), sealed.length], [[], 1])
  })
}
