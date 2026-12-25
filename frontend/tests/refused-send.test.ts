import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')
const { pass, startClock } = await import('./clock.ts')

type Frame = Record<string, unknown>

const said: Frame[] = []
let refusal: Frame | null = null
let answerMs = 5
let mute = false
let ids = 0
let dmStatus = 201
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
    if (frame.type !== 'say') return
    said.push(frame)
    if (mute) return
    const no = refusal
    setTimeout(() => {
      if (no) return this.hear({ type: 'nack', rid: frame.rid, ...no })
      const id = `${++ids}-0`
      this.hear({ type: 'ack', rid: frame.rid, id })
      this.hear({ type: 'message', topic: frame.topic, id, from: 'ann', text: frame.text, at: 1, verified: true, groups: [], avatar: null, images: frame.images ?? [], audio: frame.audio ? { id: frame.audio, duration_ms: 1000 } : undefined })
    }, answerMs)
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ code: 1006 })
  }
}

const target = new EventTarget()
Object.assign(globalThis, {
  __BUILD__: 'test',
  WebSocket: Socket,
  window: Object.assign(target, { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} } })
})
globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const path = String(input)
  if (path.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path.endsWith('/api/me')) return Response.json({ id: '1', name: 'ann', held: [] })
  if (/\/groups\/[^/]+\/messages/.test(path)) return Response.json({})
  if (path.startsWith('/api/dm/')) return init.method === 'POST' ? Response.json({ error: 'you cannot message them' }, { status: dmStatus }) : Response.json({ lines: [] })
  return Response.json([])
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { dmNoticeAtom, dmThreadsAtom, sendDm } = await import('../src/infra/atoms/dm-atoms.ts')
const { startRt } = await import('../src/infra/rt/client.ts')

startClock()
store.set(meAtom, 'ann')

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await pass(10)
  assert.ok(ok(), 'waited too long')
}
type Room = ReturnType<typeof serverChat>
const old = { id: '0-1', from: 'bob', text: 'old', at: 1, verified: true, groups: [], avatar: null, images: [] as string[] }
let rooms = 0
async function enter() {
  startRt()
  const room = serverChat(`refused-${++rooms}`)
  const leave = room.join()
  room.showChannel('general')
  await until(() => store.get(room.phaseAtom) === 'open')
  room.seedChannels({ general: [old] })
  await pass(20)
  const drawn = new Set<string>()
  const off = store.sub(room.visibleLinesAtom, () => store.get(room.visibleLinesAtom).forEach((line) => drawn.add(line.pending === 'failed' ? `${line.text} (not sent)` : line.text)))
  return { room, drawn, scrolls: store.get(room.scrollAtom), leave: () => (off(), leave()) }
}
const words = (room: Room) => {
  const notice = store.get(room.noticeAtom)
  return notice?.kind === 'error' ? notice.words : null
}
const picture = { key: 'key-photo', file: new File(['x'], 'x.png'), previewUrl: 'blob:photo', status: 'ready' as const, id: 'photo' }
const video = { key: 'key-clip', previewUrl: 'blob:clip', status: 'ready', video: { id: 'clip', poster: 'poster', duration_ms: 1000 } }
const voice = { key: 'key-voice', previewUrl: 'blob:voice', status: 'ready', audio: { id: 'voice', duration_ms: 1000 } }

beforeEach(() => {
  refusal = null
  answerMs = 5
  mute = false
  dmStatus = 201
  said.length = 0
})

const REFUSALS: [Frame, string][] = [
  [{ error: 'join the group first' }, 'join the group first'],
  [{ error: 'subscribe to the topic first' }, 'join the group first'],
  [{ error: 'timed out', wait: 60_000 }, 'you are timed out here'],
  [{ error: 'you are banned from this chat' }, 'you are banned from this chat'],
  [{ error: 'slow down', wait: 3000 }, 'slow down'],
  [{ error: 'cooldown', wait: 3000 }, 'your role has a cooldown between lines'],
  [{ error: 'channel cooldown', wait: 3000 }, 'this channel has a cooldown between lines'],
  [{ error: 'too long' }, 'too long'],
  [{ error: 'not allowed here' }, 'not allowed here'],
  [{ error: 'no such line' }, 'that line is gone, reply not sent'],
  [{ error: 'chat is busy, try again' }, 'chat is busy, try again']
]

for (const [frame, shown] of REFUSALS)
  test(`refused with "${frame.error}": no line, no scroll, the words are back and the button says why`, async () => {
    const { room, drawn, scrolls, leave } = await enter()
    refusal = frame
    answerMs = 300
    room.setDraft('test')
    await room.send()
    await until(() => said.length === 1 && store.get(room.draftAtom) === 'test')
    assert.equal(words(room), shown)
    await pass(1000)
    assert.deepEqual([...drawn], [])
    assert.equal(store.get(room.scrollAtom), scrolls)
    assert.deepEqual(store.get(room.pendingAtom), [])
    leave()
  })

test('the page knows you are not in the group: the server is not asked and nothing leaves the box', async () => {
  const { room, drawn, scrolls, leave } = await enter()
  room.maySay(false)
  room.setDraft('test')
  store.set(room.picturesAtom, [picture])
  room.setReply(old)
  const drafts: string[] = []
  const off = store.sub(room.draftAtom, () => drafts.push(store.get(room.draftAtom)))
  await room.send()
  assert.equal(words(room), 'join the group first')
  await pass(1000)
  assert.deepEqual([said.length, drafts, [...drawn]], [0, [], []])
  assert.deepEqual([store.get(room.draftAtom), store.get(room.readyIdsAtom), store.get(room.replyAtom)?.id], ['test', ['photo'], '0-1'])
  assert.equal(store.get(room.scrollAtom), scrolls)
  room.maySay(true)
  await room.send()
  await until(() => drawn.has('test'))
  off()
  leave()
})

test('what the page knew about one account does not stop the next one', async () => {
  const { room, leave } = await enter()
  room.maySay(false)
  store.set(meAtom, 'cat')
  room.open()
  await until(() => store.get(room.phaseAtom) === 'open')
  room.setDraft('from cat')
  await room.send()
  await until(() => said.length === 1)
  store.set(meAtom, 'ann')
  leave()
})

for (const [what, put, held] of [
  ['a picture', (room: Room) => store.set(room.picturesAtom, [picture]), (room: Room) => store.get(room.readyIdsAtom)[0] === 'photo'],
  ['a video', (room: Room) => store.set(room.videoAtom, video as never), (room: Room) => store.get(room.videoAtom)?.video?.id === 'clip'],
  ['a voice note', (room: Room) => store.set(room.voiceAtom, voice as never), (room: Room) => store.get(room.voiceAtom)?.audio?.id === 'voice'],
  ['a reply', (room: Room) => room.setReply(old), (room: Room) => store.get(room.replyAtom)?.id === '0-1']
] as const)
  test(`${what} that is refused draws no line and is in the box again`, async () => {
    const { room, drawn, scrolls, leave } = await enter()
    refusal = { error: 'join the group first' }
    room.setDraft('test')
    put(room)
    await room.send()
    await until(() => said.length === 1 && store.get(room.draftAtom) === 'test')
    assert.ok(held(room))
    await pass(1000)
    assert.deepEqual([...drawn], [])
    assert.equal(store.get(room.scrollAtom), scrolls)
    leave()
  })

test('a message that is taken shows with the answer, once, at the bottom', async () => {
  const { room, drawn, scrolls, leave } = await enter()
  answerMs = 50
  room.setDraft('hello')
  await room.send()
  assert.deepEqual([...drawn], [])
  await pass(70)
  assert.deepEqual([...drawn], ['old', 'hello'])
  assert.deepEqual(store.get(room.visibleLinesAtom).map((line) => line.text), ['old', 'hello'])
  assert.ok(store.get(room.scrollAtom) > scrolls)
  await pass(1000)
  assert.deepEqual(store.get(room.visibleLinesAtom).map((line) => line.text), ['old', 'hello'])
  leave()
})

test('a message the server is slow to answer shows as sending within half a second', async () => {
  const { room, leave } = await enter()
  answerMs = 3000
  room.setDraft('slow')
  await room.send()
  await pass(520)
  assert.deepEqual(store.get(room.visibleLinesAtom).map((line) => [line.text, line.pending]), [['old', undefined], ['slow', 'sending']])
  await pass(3000)
  assert.deepEqual(store.get(room.visibleLinesAtom).map((line) => [line.text, line.pending]), [['old', undefined], ['slow', undefined]])
  leave()
})

for (const [when, ms] of [['at once', 50], ['later', 2000]] as const)
  test(`a connection lost ${when} still shows the not sent line, with the words in the box`, async () => {
    const { room, drawn, leave } = await enter()
    mute = true
    room.setDraft('lost')
    await room.send()
    await pass(ms)
    sockets.at(-1)!.close()
    await until(() => drawn.has('lost (not sent)'))
    assert.equal(store.get(room.draftAtom), 'lost')
    await until(() => store.get(room.phaseAtom) === 'open')
    mute = false
    await room.send()
    await until(() => said.length === 2 && store.get(room.draftAtom) === '')
    assert.equal(said[1]!.key, said[0]!.key)
    leave()
  })

test('no answer at all still shows the not sent line', async () => {
  const { room, drawn, leave } = await enter()
  mute = true
  room.setDraft('unheard')
  await room.send()
  await pass(10_100)
  assert.ok(drawn.has('unheard (not sent)'))
  leave()
})

test('a direct message that is refused adds no line and says why', async () => {
  dmStatus = 403
  const lines = () => store.get(dmThreadsAtom)['bob']?.lines.length ?? 0
  let most = 0
  const off = store.sub(dmThreadsAtom, () => (most = Math.max(most, lines())))
  assert.equal(await sendDm('bob', 'hi'), 'you cannot message them')
  await pass(1000)
  assert.equal(most, 0)
  assert.ok(store.get(dmNoticeAtom) === null || store.get(dmNoticeAtom)?.words === 'you cannot message them')
  off()
})

after(() => {
  for (const socket of sockets) socket.close()
  setImmediate(() => process.exit(process.exitCode ?? 0))
})
