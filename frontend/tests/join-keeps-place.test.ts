import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const heard = new EventTarget()
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  innerHeight: 800,
  __BUILD__: 'b1',
  location: new URL('http://local/groups/club'),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
})
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', sendBeacon: () => true } })

type Asked = { kind: string; topics?: string[] }
let topics: string[] = []
let rev = 0
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: Asked) {
    if (msg.kind === 'set') topics = msg.topics ?? []
  }
}
Object.assign(globalThis, { SharedWorker: class { port = port } })
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}
const hear = (frame: object) => port.onmessage?.({ data: { kind: 'frame', frame } })
const subbed = async () => {
  await settle()
  hear({ type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] })
  await settle()
}
async function link(on: boolean) {
  port.onmessage?.({ data: { kind: 'phase', phase: on ? 'open' : 'closed' } })
  if (on) await subbed()
}

const line = (n: number) => ({ id: `${1000 + n}-0`, from: 'ann', text: `line ${n}`, at: 1000 + n, verified: true, groups: [], avatar: null, images: [] })
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => line(from + i))

let said = 0
let gate: Promise<void> | null = null
globalThis.fetch = (async (input: string) => {
  const url = new URL(String(input), 'http://local/')
  if (url.pathname.includes('/around/')) return Response.json({ lines: range(20, 70) })
  if (url.pathname.endsWith('/before')) {
    if (!url.searchParams.has('id')) return Response.json({ lines: range(Math.max(0, said - 50), said) })
    const [ms, seq] = url.searchParams.get('id')!.split('-').map(Number)
    const older = range(0, said).filter(({ at }) => at < ms! || (at === ms && seq! > 0))
    return Response.json({ lines: older.slice(-50) })
  }
  if (!url.pathname.endsWith('/messages')) return Response.json({ lines: [] })
  await gate
  return Response.json({ general: range(Math.max(0, said - 100), said) })
}) as typeof fetch

const { startRt } = await import('../src/infra/rt/client.ts')
const { reconnectChat, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

let rooms = 0
let server = ''
let leave = () => undefined as void
const chat = () => serverChat(server)
const count = () => store.get(chat().behindAtom)
const paused = () => store.get(chat().pausedAtom)
const shown = () => store.get(chat().linesAtom).map((one) => Number(one.text.slice(5)))
const deliver = (from: number, to: number) => {
  for (const one of range(from, to)) hear({ type: 'message', topic: `chat:${server}/general`, ...one })
}
const say = (lines: number) => {
  said += lines
  deliver(said - lines, said)
}

mock.timers.enable({ apis: ['setInterval'] })
startRt()
await link(true)

beforeEach(async () => {
  store.set(meAtom, 'ben')
  server = `club${++rooms}`
  said = 200
  gate = null
  leave = chat().join()
  chat().showChannel('general')
  await subbed()
  chat().seedChannels({ general: range(100, 200) as never })
  await settle()
  assert.equal(store.get(chat().phaseAtom), 'open')
})
afterEach(async () => {
  leave()
  await new Promise((done) => setTimeout(done, 120))
})

test('joining while reading back keeps the bar and counts the next line', async () => {
  chat().setFollowing(false)
  reconnectChat()
  await subbed()
  assert.equal(paused(), true)
  say(1)
  assert.equal(count(), 1)
})

test('joining while reading back keeps the lines counted before', async () => {
  chat().setFollowing(false)
  say(2)
  reconnectChat()
  await subbed()
  assert.equal(count(), 2)
  say(1)
  assert.equal(count(), 3)
})

test('joining after a jump to an old line stays at that line', async () => {
  await chat().openLine(line(40).id)
  say(2)
  reconnectChat()
  await subbed()
  assert.equal(store.get(chat().pinnedAtom), true)
  assert.deepEqual(shown(), Array.from({ length: 50 }, (_, i) => 20 + i))
  say(1)
  assert.equal(count(), 3)
  chat().resume(false)
  await settle()
  assert.deepEqual(shown(), Array.from({ length: 50 }, (_, i) => 153 + i))
  assert.equal(count(), 0)
})

test('joining at the bottom stays at the bottom', async () => {
  reconnectChat()
  await subbed()
  say(1)
  assert.equal(paused(), false)
  assert.equal(count(), 0)
})

test('another account starts at the bottom', async () => {
  chat().setFollowing(false)
  say(2)
  store.set(meAtom, 'cat')
  reconnectChat()
  await subbed()
  assert.equal(paused(), false)
  assert.equal(count(), 0)
})

for (const [missed, first] of [
  [3, 'lines'],
  [100, 'lines'],
  [100, 'page'],
  [150, 'lines'],
  [150, 'page']
] as const) {
  test(`a dropped connection that missed ${missed} lines keeps the place and counts them, the ${first} first`, async () => {
    chat().setFollowing(false)
    say(2)
    await link(false)
    assert.equal(count(), 2)
    said += missed
    let open = () => undefined as void
    if (first === 'lines') gate = new Promise((done) => (open = done))
    await link(true)
    const from = said - missed
    deliver(from, Math.min(said, from + 100))
    if (missed >= 100) hear({ type: 'gap', topic: `chat:${server}/general` })
    open()
    await settle()
    assert.equal(paused(), true)
    assert.equal(count(), 2 + missed)
    say(1)
    assert.equal(count(), 3 + missed)
  })
}

test('a line that comes with a fresh page while reading back is counted once', async () => {
  chat().setFollowing(false)
  said += 1
  chat().seedChannels({ general: range(101, 201) as never })
  assert.equal(count(), 1)
  deliver(200, 201)
  assert.equal(count(), 1)
})
