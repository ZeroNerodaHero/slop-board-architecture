import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>

const FILL = 100
const rooms = new Map<string, number[]>()
let mail: number[] = []
let down = false
let broken = false
let asks = 0
let held: Promise<void> | null = null
let first: Frame | null = null
const sockets: Socket[] = []

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const lineOf = (n: number) => ({ id: `${n}-0`, from: 'ann', text: `line ${n}`, at: n, verified: true, groups: [], avatar: null, image: null, images: [] })
const dmOf = (n: number) => ({ id: n, from: 'bob', to: 'ann', text: `line ${n}`, at: n, images: [], reply: null })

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
    if (frame.type !== 'sub') return
    if (first) this.hear(first)
    first = null
    for (const [topic, id] of Object.entries((frame.since ?? {}) as Record<string, string>)) {
      const missed = (rooms.get(topic.slice(5)) ?? []).filter((n) => n > parseInt(id)).slice(0, FILL)
      for (const n of missed) this.hear({ type: 'message', topic, ...lineOf(n) })
      if (missed.length === FILL) this.hear({ type: 'gap', topic })
    }
    this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ code: 1006 })
  }
}

Object.assign(globalThis, {
  __BUILD__: 'test',
  WebSocket: Socket,
  window: Object.assign(new EventTarget(), {
    location: new URL('http://localhost/'),
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} }
  })
})

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input), 'http://localhost')
  const path = decodeURIComponent(url.pathname)
  if (path.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (init.method === 'POST') return Response.json({ ...dmOf(mail.at(-1) ?? 0), from: 'ann', to: 'bob' }, { status: 201 })
  if (path === '/api/me') return Response.json({ name: store.get(meAtom) })
  const older = /^\/chat\/(.+)\/before$/.exec(path)
  if (older) {
    const [ms, seq] = (url.searchParams.get('id') ?? 'Infinity-0').split('-').map(Number)
    return Response.json({ lines: (rooms.get(older[1]!) ?? []).filter((n) => n < ms! || (n === ms && seq! > 0)).slice(-50).map(lineOf), kept_from: '0-0' })
  }
  const group = /^\/api\/groups\/([^/]+)\/messages$/.exec(path)
  const thread = /^\/api\/dm\/bob$/.test(path)
  if (!group && !thread) return Response.json([])
  const before = Number(url.searchParams.get('before') ?? Infinity)
  const answer = group
    ? Object.fromEntries([...rooms].filter(([room]) => room.startsWith(`${group[1]}/`)).map(([room, lines]) => [room.split('/')[1], lines.slice(-FILL).map(lineOf)]))
    : { name: 'bob', friends: true, lines: mail.filter((n) => n < before).slice(-50).map(dmOf) }
  asks += 1
  await held
  if (broken) throw new TypeError('Failed to fetch')
  return Response.json(answer)
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { closeAllDms, dmReadingAtom, dmThreadsAtom, loadOlderDm, openDmWith, sendDm } = await import('../src/infra/atoms/dm-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { eventsPhaseAtom, startEvents } = await import('../src/infra/events.ts')

store.set(meAtom, 'ann')
startEvents()

const settle = (ms = 30) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 450 && !ok(); i++) await settle(10)
  assert.ok(ok(), 'waited too long')
}

async function hold(run: () => Promise<void>) {
  let free: () => void = () => undefined
  held = new Promise((done) => (free = done))
  await run()
  held = null
  free()
  await settle()
}

type Drop = 'short' | 'long' | 'page cache'

async function cut(meanwhile: () => void, drop: Drop = 'short') {
  const links = sockets.length
  const asked = asks
  if (drop === 'page cache') {
    sockets.at(-1)!.onmessage = null
    meanwhile()
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  } else {
    down = true
    sockets.at(-1)!.close()
    meanwhile()
    if (drop === 'long') await until(() => store.get(eventsPhaseAtom) !== 'open')
    down = false
  }
  await until(() => sockets.length > links && sockets.at(-1)!.readyState === 1 && asks > asked)
  await settle()
}

let made = 0
async function enter(lines: number[]) {
  const server = `g${++made}`
  const name = `${server}/talk`
  rooms.set(name, lines)
  rooms.set(`${server}/side`, [...lines])
  const room = serverChat(server)
  const leave = room.join()
  room.showChannel('talk')
  await until(() => store.get(room.phaseAtom) === 'open')
  room.seedChannels(Object.fromEntries(['talk', 'side'].map((one) => [one, rooms.get(`${server}/${one}`)!.slice(-FILL).map(lineOf)])))
  const shown = () => store.get(room.linesAtom).map((line) => parseInt(line.id))
  const say = (n: number) => {
    rooms.get(name)!.push(n)
    sockets.at(-1)!.hear({ type: 'message', topic: `chat:${name}`, ...lineOf(n) })
  }
  const unsay = (...gone: number[]) => {
    for (const one of [name, `${server}/side`]) rooms.set(one, rooms.get(one)!.filter((n) => !gone.includes(n)))
  }
  const top = async () => {
    room.setFollowing(false)
    const all = new Set(shown())
    for (let had = -1; had !== shown()[0]; ) {
      had = shown()[0]!
      await room.loadOlder()
      for (const n of shown()) all.add(n)
    }
    return [...all].sort((one, other) => one - other)
  }
  return { room, server, name, shown, say, unsay, top, leave }
}

async function write(lines: number[]) {
  closeAllDms()
  mail = lines
  openDmWith('bob')
  await until(() => store.get(dmThreadsAtom).bob?.loaded === true)
}
const dms = () => (store.get(dmThreadsAtom).bob?.lines ?? []).map((line) => line.id)
const sayDm = (n: number) => {
  mail.push(n)
  sockets.at(-1)!.hear({ type: 'dm', ...dmOf(n) })
}
const topDm = async () => {
  while (await loadOlderDm('bob')) continue
}

beforeEach(() => {
  down = false
  broken = false
  held = null
})

after(() => setTimeout(() => process.exit(), 500))

for (const drop of ['short', 'long', 'page cache'] as const) {
  test(`group: lines deleted during a ${drop} drop are gone, in the open channel and the others`, async () => {
    const { room, shown, unsay, leave } = await enter([1, 2, 3, 4])
    await cut(() => unsay(2, 4), drop)
    assert.deepEqual(shown(), [1, 3])
    room.showChannel('side')
    assert.deepEqual(shown(), [1, 3])
    leave()
  })

  test(`direct message: lines deleted during a ${drop} drop are gone`, async () => {
    await write([1, 2, 3, 4])
    await cut(() => (mail = [1, 3]), drop)
    assert.deepEqual(dms(), [1, 3])
  })

  test(`group: no line is missing after a ${drop} drop with 260 missed`, async () => {
    const { name, shown, say, top, leave } = await enter(range(1, 10))
    await cut(() => rooms.get(name)!.push(...range(11, 270)), drop)
    say(271)
    assert.equal(shown().at(-1), 271)
    assert.deepEqual(await top(), range(1, 271))
    leave()
  })

  test(`direct message: no line is missing after a ${drop} drop with 70 missed`, async () => {
    await write(range(1, 10))
    await cut(() => mail.push(...range(11, 80)), drop)
    sayDm(81)
    assert.equal(dms().at(-1), 81)
    await topDm()
    assert.deepEqual(dms(), range(1, 81))
  })
}

test('group: a live line heard before the missed ones does not hide the hole', async () => {
  const { name, shown, top, leave } = await enter(range(1, 10))
  await cut(() => {
    rooms.get(name)!.push(...range(11, 270))
    first = { type: 'message', topic: `chat:${name}`, ...lineOf(270) }
  }, 'page cache')
  assert.equal(shown().at(-1), 270)
  assert.deepEqual(await top(), range(1, 270))
  leave()
})

test('group: someone reading old lines keeps all but the deleted one, and gets the newest on the way back', async () => {
  const { room, name, shown, unsay, say, top, leave } = await enter(range(1, 60))
  room.setFollowing(false)
  await cut(() => {
    unsay(7)
    rooms.get(name)!.push(...range(61, 400))
  })
  say(401)
  const left = shown()
  assert.ok(left.length >= 59)
  assert.deepEqual(left, range(1, left.length + 1).filter((n) => n !== 7))
  assert.equal(store.get(room.pinnedAtom), true)
  room.resume(false)
  await until(() => shown().at(-1) === 401)
  assert.deepEqual(await top(), range(1, 401).filter((n) => n !== 7))
  leave()
})

test('direct message: someone reading old lines keeps them and gets every missed one', async () => {
  await write(range(1, 10))
  store.set(dmReadingAtom, 'bob')
  await cut(() => mail.push(...range(11, 180)))
  assert.deepEqual(dms(), range(1, 180))
  store.set(dmReadingAtom, null)
})

test('group: nothing is dropped when the answer fails, and the next one still closes the hole', async () => {
  const { name, shown, unsay, top, leave } = await enter(range(1, 10))
  broken = true
  await cut(() => {
    unsay(2)
    rooms.get(name)!.push(...range(11, 270))
  })
  assert.deepEqual(shown().slice(0, 10), range(1, 10))
  broken = false
  await cut(() => undefined)
  assert.deepEqual(await top(), range(1, 270).filter((n) => n !== 2))
  leave()
})

test('direct message: nothing is dropped when the answer fails, and the next one still closes the hole', async () => {
  await write(range(1, 10))
  broken = true
  await cut(() => mail.push(...range(11, 80)))
  sayDm(81)
  assert.deepEqual(dms(), [...range(1, 10), 81])
  broken = false
  await cut(() => undefined)
  await topDm()
  assert.deepEqual(dms(), range(1, 81))
})

test('group: lines that came after the question, on their way, or shielded stay, and an emptied channel keeps only the shielded', async () => {
  const { room, shown, say, server, leave } = await enter([1, 2, 3])
  room.addSealed('talk', { ...lineOf(9), id: '9', at: 2, sealed: {} } as never)
  store.set(room.pendingAtom, [{ ...lineOf(8), id: 'pending-1', channel: 'talk', pending: 'sending' }, { ...lineOf(8), id: 'pending-2', channel: 'talk', pending: 'failed' }])
  await hold(async () => {
    await cut(() => undefined)
    say(4)
  })
  assert.deepEqual(shown(), [1, 2, 3, 9, 4])
  assert.equal(store.get(room.pendingAtom).length, 2)
  rooms.set(`${server}/talk`, [])
  await cut(() => undefined)
  assert.deepEqual(shown(), [9])
  assert.equal(store.get(room.pendingAtom).length, 2)
  leave()
})

test('direct message: lines that came or were sent after the question stay', async () => {
  await write([1, 2, 3])
  await hold(async () => {
    await cut(() => undefined)
    sayDm(4)
    mail.push(5)
    void sendDm('bob', 'mine')
  })
  await until(() => dms().length === 5)
  assert.deepEqual(dms(), [1, 2, 3, 4, 5])
})

test('direct message: an own line sent while the link was down does not hide the hole', async () => {
  await write(range(1, 10))
  await cut(() => {
    mail.push(...range(11, 90))
    void sendDm('bob', 'mine')
    mail.push(...range(91, 150))
  })
  await topDm()
  assert.deepEqual(dms(), range(1, 150))
})

test('direct message: an answer asked for before the drop does not count as caught up', async () => {
  closeAllDms()
  mail = [1, 2, 3]
  await hold(async () => {
    openDmWith('bob')
    await settle()
    const links = sockets.length
    sockets.at(-1)!.close()
    mail = [1, 3, 4]
    await until(() => sockets.length > links && sockets.at(-1)!.readyState === 1)
    await settle()
  })
  assert.deepEqual(dms(), [1, 3, 4])
})

for (const [what, next] of [
  ['switching accounts', 'cat'],
  ['signing out', null]
] as const) {
  test(`an answer the last account asked for changes nothing after ${what}`, async () => {
    const { shown, unsay, leave } = await enter([1, 2, 3])
    await write([1, 2, 3])
    await hold(async () => {
      await cut(() => {
        unsay(2)
        mail = [1, 3, 4]
      })
      closeAllDms()
      store.set(meAtom, next)
    })
    assert.deepEqual(shown(), [1, 2, 3])
    assert.deepEqual(dms(), [])
    store.set(meAtom, 'ann')
    leave()
  })
}
