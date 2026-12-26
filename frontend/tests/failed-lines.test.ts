import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')
const { pass, passSeconds, passUntil, startClock } = await import('./clock.ts')

type Frame = Record<string, unknown>
type Kept = { id: string; key: unknown; from: string; text: unknown; images: unknown; topic: unknown }

const said: Frame[] = []
const kept: Kept[] = []
let mode: 'ok' | 'cut' | 'cut-saved' | 'mute' | 'refuse' = 'ok'
let ids = 0
let known: string | null = 'ann'
let refusal = 'chat is busy, try again'
let behind = false
let down = false
let later: 'ack first' | 'line first' | null = null
const sockets: Socket[] = []

const lineOf = (one: Kept) => ({ id: one.id, from: one.from, text: one.text, at: 1, verified: true, groups: [], avatar: null, images: one.images ?? [] })

class Socket {
  readyState = 0
  topics: string[] = []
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
  line(one: Kept) {
    this.hear({ type: 'message', topic: one.topic, ...lineOf(one) })
  }
  answer(frame: Frame) {
    const had = kept.find((one) => one.key === frame.key)
    const one = had ?? { id: `${++ids}-0`, key: frame.key, from: store.get(meAtom) ?? '', text: frame.text, images: frame.images, topic: frame.topic }
    if (!had) kept.push(one)
    return () => {
      if (later === 'line first' && !had) this.line(one)
      this.hear({ type: 'ack', rid: frame.rid, id: one.id, ...(had ? { again: true } : {}) })
      if (later !== 'line first' && !had) this.line(one)
    }
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Frame
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'sub') {
      this.topics = frame.topics as string[]
      this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
      if (!behind) for (const one of kept) this.line(one)
    }
    if (frame.type !== 'say') return
    if (!this.topics.includes(`${String(frame.topic).split('/')[0]}/*`)) return this.hear({ type: 'nack', rid: frame.rid, error: 'no such channel' })
    said.push(frame)
    if (mode === 'mute') return
    if (mode === 'refuse') return this.hear({ type: 'nack', rid: frame.rid, error: refusal })
    if (mode === 'cut') return this.close()
    const tell = this.answer(frame)
    if (mode === 'cut-saved') return this.close()
    if (later) setTimeout(tell, 1)
    else tell()
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.({ code: 1006 })
  }
}

const uploads: Upload[] = []
class Upload {
  upload: { onprogress?: (e: unknown) => void } = {}
  status = 0
  responseText = ''
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  open() {}
  setRequestHeader() {}
  getResponseHeader() {
    return null
  }
  abort() {}
  send() {
    uploads.push(this)
  }
  finish(id: string) {
    this.status = 201
    this.responseText = JSON.stringify({ id, duration_ms: 1000 })
    this.onload?.()
  }
  fail() {
    this.status = 500
    this.responseText = JSON.stringify({ error: 'upload broke' })
    this.onload?.()
  }
}

const target = new EventTarget()
Object.assign(globalThis, {
  __BUILD__: 'test',
  WebSocket: Socket,
  XMLHttpRequest: Upload,
  window: Object.assign(target, { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} } })
})
globalThis.fetch = (async (input: string | URL | Request) => {
  if (String(input).includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (String(input).endsWith('/api/me')) return Response.json({ id: '1', name: known, held: [] })
  if (/\/groups\/[^/]+\/messages/.test(String(input))) return Response.json({})
  return Response.json([])
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { startRt } = await import('../src/infra/rt/client.ts')
const { startEvents } = await import('../src/infra/events.ts')
const { leaveVoice, renameFailed, takeFailed, takeSeat, takeVoice } = await import('../src/infra/failed-lines.ts')
await import('../src/infra/atoms/profile-atoms.ts')

startClock()
store.set(meAtom, 'ann')
startEvents()

const settle = (ms = 20) => pass(ms)
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await settle(10)
  assert.ok(ok(), 'waited too long')
}
type Room = ReturnType<typeof serverChat>

let rooms = 0
async function enter(channel = 'general') {
  startRt()
  const room = serverChat(`room-${++rooms}`)
  const leave = room.join()
  room.showChannel(channel)
  await until(() => store.get(room.phaseAtom) === 'open')
  room.seedChannels({ [channel]: [] })
  return { room, leave }
}
const ready = (room: Room) => until(() => store.get(room.phaseAtom) === 'open')
const box = (room: Room) => ({ text: store.get(room.draftAtom), pictures: store.get(room.readyIdsAtom), reply: store.get(room.replyAtom)?.id ?? null })
const EMPTY = { text: '', pictures: [] as string[], reply: null }
const picture = (id: string) => ({ key: `key-${id}`, file: new File(['x'], 'x.png'), previewUrl: `blob:${id}`, status: 'ready' as const, id })
const attach = (room: Room, id: string) => store.set(room.picturesAtom, [picture(id)])
const say = (room: Room, text: string) => {
  room.setDraft(text)
  return room.send()
}
const saved = (channel: string) => kept.filter((one) => String(one.topic).endsWith(`/${channel}`)).map((one) => one.text)

const speak = async (room: Room) => {
  const before = uploads.length
  room.attach.addVoice(new Blob(['voice']), 1000)
  await until(() => uploads.length === before + 1)
  return uploads.at(-1)!
}
const heard = () => said.map((frame) => ({ to: String(frame.topic).split('/').at(-1), text: frame.text, audio: frame.audio ?? null }))
const voiceIn = (room: Room) => store.get(room.voiceAtom)?.audio?.id ?? null

beforeEach(() => {
  mode = 'ok'
  refusal = 'chat is busy, try again'
  behind = false
  down = false
  later = null
  said.length = 0
  kept.length = 0
})

test('a line that failed while the next one was being typed comes back once the box is empty', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'AAA important')
  room.setDraft('typing the next')
  sockets.at(-1)!.close()
  await ready(room)
  assert.equal(store.get(room.draftAtom), 'typing the next')
  mode = 'ok'
  await room.send()
  await until(() => store.get(room.draftAtom) === 'AAA important')
  await settle(50)
  assert.deepEqual(saved('general'), ['typing the next'], 'nothing goes out by itself')
  leave()
})

test('several failed lines come back one by one in the order they were written', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'one')
  await say(room, 'two')
  await say(room, 'three')
  sockets.at(-1)!.close()
  await ready(room)
  mode = 'ok'
  for (const text of ['one', 'two', 'three']) {
    await until(() => store.get(room.draftAtom) === text)
    room.setDraft('')
  }
  await settle(900)
  assert.deepEqual(box(room), EMPTY)
  leave()
})

test('a failed photo message comes back with its words, and never goes with the next message', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  attach(room, 'photo')
  await say(room, 'photo words')
  room.setDraft('next words')
  sockets.at(-1)!.close()
  await ready(room)
  assert.deepEqual(box(room), { text: 'next words', pictures: [], reply: null })
  mode = 'ok'
  await room.send()
  await until(() => kept.length === 1)
  assert.equal(kept[0]!.images, undefined)
  await until(() => store.get(room.draftAtom) === 'photo words')
  assert.deepEqual(box(room), { text: 'photo words', pictures: ['photo'], reply: null })
  leave()
})

test('words wait too when only a photo is in the box', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  attach(room, 'old')
  await say(room, 'old words')
  attach(room, 'new')
  sockets.at(-1)!.close()
  await ready(room)
  assert.deepEqual(box(room), { text: '', pictures: ['new'], reply: null })
  room.removePicture('key-new')
  await until(() => store.get(room.draftAtom) === 'old words')
  assert.deepEqual(box(room).pictures, ['old'])
  leave()
})

test('a failed line only goes back into the channel it was written in', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  attach(room, 'secret')
  await say(room, 'for general only')
  room.showChannel('side')
  sockets.at(-1)!.close()
  await ready(room)
  assert.deepEqual(box(room), EMPTY)
  mode = 'ok'
  await room.send()
  assert.equal(kept.length, 0)
  room.showChannel('general')
  assert.deepEqual(box(room), { text: 'for general only', pictures: ['secret'], reply: null })
  leave()
})

test('a line already back in the box stays with its channel, also after an edit', async () => {
  const { room, leave } = await enter()
  mode = 'cut'
  await say(room, 'for general only')
  await until(() => store.get(room.draftAtom) === 'for general only')
  mode = 'ok'
  await ready(room)
  room.showChannel('side')
  assert.deepEqual(box(room), EMPTY)
  room.showChannel('general')
  assert.equal(store.get(room.draftAtom), 'for general only')
  room.setDraft('for general only, edited')
  room.showChannel('side')
  assert.deepEqual(box(room), EMPTY)
  room.showChannel('general')
  assert.equal(store.get(room.draftAtom), 'for general only, edited')
  leave()
})

test('a failed line follows its channel when that is renamed', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'hello')
  room.showChannel('side')
  sockets.at(-1)!.close()
  await ready(room)
  room.moveChannelLines('general', 'lobby')
  room.showChannel('lobby')
  assert.equal(store.get(room.draftAtom), 'hello')
  leave()
})

test('a failed reply comes back as a reply, and never takes over the next one', async () => {
  const { room, leave } = await enter()
  const quote = (id: string) => ({ id, from: 'bob', text: 'q', groups: [], at: 1, images: [] }) as never
  mode = 'mute'
  room.setReply(quote('7-0'))
  await say(room, 'answer to seven')
  room.setReply(quote('8-0'))
  sockets.at(-1)!.close()
  await ready(room)
  assert.deepEqual(box(room), { text: '', pictures: [], reply: '8-0' })
  room.setReply(null)
  await until(() => store.get(room.draftAtom) === 'answer to seven')
  assert.equal(box(room).reply, '7-0')
  leave()
})

test('leaving the group and coming back still finds the failed line', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  attach(room, 'kept')
  await say(room, 'still sending')
  leave()
  await settle(150)
  mode = 'ok'
  const back = serverChat(room.server)
  assert.notEqual(back, room)
  const out = back.join()
  back.showChannel('general')
  await until(() => store.get(back.draftAtom) === 'still sending')
  assert.deepEqual(box(back).pictures, ['kept'])
  assert.equal(kept.length, 0)
  out()
})

test('a line whose answer comes after leaving the group did go out, and is not given back', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'made it')
  leave()
  await settle(150)
  sockets.at(-1)!.answer(said[0]!)()
  await settle()
  mode = 'ok'
  const back = serverChat(room.server)
  const out = back.join()
  back.showChannel('general')
  await settle(50)
  assert.deepEqual(box(back), EMPTY)
  out()
})

test('a waiting line the server turns out to have is not given back', async () => {
  const { room, leave } = await enter()
  mode = 'cut-saved'
  await say(room, 'saved after all')
  room.setDraft('typing')
  mode = 'ok'
  await ready(room)
  await until(() => store.get(room.linesAtom).length === 1)
  room.setDraft('')
  await settle(900)
  assert.deepEqual(box(room), EMPTY)
  assert.deepEqual(saved('general'), ['saved after all'])
  leave()
})

test('the same words sent again on purpose do not eat the failed ones', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'lol')
  room.setDraft('lol')
  sockets.at(-1)!.close()
  await ready(room)
  mode = 'ok'
  await room.send()
  await until(() => store.get(room.linesAtom).length === 1)
  await until(() => store.get(room.draftAtom) === 'lol')
  await room.send()
  await until(() => kept.length === 2)
  assert.equal(said[2]!.key, said[0]!.key, 'the first one keeps its key while it waits')
  assert.notEqual(said[1]!.key, said[0]!.key)
  leave()
})

test('a second press right after a send does not send what came back', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'failed one')
  room.setDraft('next')
  sockets.at(-1)!.close()
  await ready(room)
  mode = 'ok'
  await Promise.all([room.send(), room.send()])
  await room.send()
  await until(() => kept.length > 0)
  await settle(100)
  assert.deepEqual(saved('general'), ['next'])
  leave()
})

test('a line that comes back never joins a voice message being recorded', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'words')
  room.setRecording(true)
  sockets.at(-1)!.close()
  await ready(room)
  assert.deepEqual(box(room), EMPTY)
  room.setRecording(false)
  await until(() => store.get(room.draftAtom) === 'words')
  leave()
})

test('a waiting line leaves the box to a recording of its own account and channel only', async () => {
  const { room, leave } = await enter()
  const place = (channel: string) => `chat:${room.server}/${channel}`
  const recorded = (who: string, channel: string) => leaveVoice(takeSeat(who, place(channel)))({ blob: new Blob(['voice']), durationMs: 1000 })
  mode = 'mute'
  await say(room, 'words')
  room.showChannel('side')
  sockets.at(-1)!.close()
  await ready(room)
  recorded('ann', 'general')
  room.showChannel('general')
  room.join()()
  await settle(900)
  assert.deepEqual(box(room), EMPTY)
  assert.ok(takeVoice('ann', place('general')))
  await until(() => store.get(room.draftAtom) === 'words')
  room.showChannel('side')
  recorded('cat', 'general')
  recorded('ann', 'side')
  room.showChannel('general')
  assert.equal(store.get(room.draftAtom), 'words')
  assert.ok(takeVoice('cat', place('general')) && takeVoice('ann', place('side')))
  leave()
})

test('nothing comes back while a message is still being sent, and clearing the box does not stop it', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'failed one')
  room.setDraft('next')
  sockets.at(-1)!.close()
  await ready(room)
  await until(() => store.get(room.pendingAtom).some((line) => line.pending === 'failed'))
  mode = 'ok'
  const going = room.send()
  room.setDraft('')
  await going
  await until(() => saved('general').length > 0)
  assert.deepEqual(saved('general'), ['next'])
  await until(() => store.get(room.draftAtom) === 'failed one')
  assert.deepEqual(saved('general'), ['next'])
  leave()
})

for (const [what, next] of [
  ['switching accounts', 'cat'],
  ['signing out', null]
] as const) {
  for (const when of ['while it is sending', 'while it waits', 'while it is in the box'] as const) {
    test(`a failed line stays with its account after ${what} ${when}`, async () => {
      const { room, leave } = await enter()
      mode = 'mute'
      attach(room, 'mine')
      await say(room, 'from ann')
      if (when === 'while it waits') {
        room.setDraft('x')
        sockets.at(-1)!.close()
        await ready(room)
        room.setDraft('')
      }
      if (when === 'while it is in the box') {
        sockets.at(-1)!.close()
        await until(() => store.get(room.draftAtom) === 'from ann')
        await ready(room)
      }
      store.set(meAtom, next)
      const again = room.join()
      room.showChannel('general')
      sockets.at(-1)!.close()
      await settle(900)
      assert.deepEqual(box(room), EMPTY)
      store.set(meAtom, 'ann')
      const home = room.join()
      await until(() => store.get(room.draftAtom) === 'from ann')
      assert.deepEqual(box(room).pictures, ['mine'])
      assert.equal(kept.length, 0)
      home()
      again()
      leave()
    })
  }
}

for (const [what, next] of [
  ['switching accounts', 'cat'],
  ['signing out', null]
] as const) {
  for (const stays of [true, false]) {
    test(`words in the box follow their account after ${what}, the room ${stays ? 'still open' : 'closed'}`, async () => {
      const { room, leave } = await enter()
      attach(room, 'mine')
      room.setDraft('from ann')
      store.set(room.replyAtom, { id: '5-0' } as never)
      store.set(meAtom, next)
      if (!stays) {
        leave()
        await settle(150)
      }
      const again = room.join()
      room.showChannel('general')
      assert.deepEqual(box(room), EMPTY)
      await settle(900)
      assert.deepEqual(box(room), EMPTY)
      store.set(meAtom, 'ann')
      const home = room.join()
      await until(() => store.get(room.draftAtom) === 'from ann')
      assert.deepEqual(box(room), { text: 'from ann', pictures: ['mine'], reply: '5-0' })
      assert.equal(kept.length, 0)
      home()
      again()
      if (stays) leave()
    })
  }
}

test('a login ended elsewhere signs the room out and keeps the words for their account', async () => {
  const { room, leave } = await enter()
  mode = 'refuse'
  refusal = 'log in to talk'
  known = null
  try {
    await say(room, 'from ann')
    await until(() => store.get(meAtom) === null)
  } finally {
    known = 'ann'
  }
  const out = room.join()
  await settle(900)
  assert.deepEqual(box(room), EMPTY)
  store.set(meAtom, 'cat')
  const cat = room.join()
  await settle(900)
  assert.deepEqual(box(room), EMPTY)
  store.set(meAtom, 'ann')
  const home = room.join()
  await until(() => store.get(room.draftAtom) === 'from ann')
  assert.equal(kept.length, 0)
  home()
  cat()
  out()
  leave()
})

test('words in the box follow their account through a rename', async () => {
  const { room, leave } = await enter()
  room.setDraft('from ann')
  renameFailed('ann', 'anna')
  store.set(meAtom, 'anna')
  const again = room.join()
  await until(() => store.get(room.draftAtom) === 'from ann')
  store.set(meAtom, 'ann')
  again()
  leave()
})

test('words typed before signing in stay in the box', async () => {
  store.set(meAtom, null)
  const { room, leave } = await enter()
  room.setDraft('not signed in yet')
  store.set(meAtom, 'ann')
  const again = room.join()
  assert.equal(store.get(room.draftAtom), 'not signed in yet')
  again()
  leave()
})

test('a message still waiting for its photo is not sent by the next account', async () => {
  const { room, leave } = await enter()
  let up: () => void = () => undefined
  room.attach.settle = () => new Promise<void>((done) => (up = done))
  room.setDraft('from ann')
  const sending = room.send()
  store.set(meAtom, 'cat')
  const again = room.join()
  await ready(room)
  room.setDraft('cat is typing')
  up()
  await sending
  await settle(50)
  assert.equal(said.length, 0)
  assert.equal(store.get(room.draftAtom), 'cat is typing')
  store.set(meAtom, 'ann')
  again()
  leave()
  await settle(150)
})

test('an encrypted line goes back whole, into its own channel', async () => {
  const { room, leave } = await enter()
  let fail: (error: string | null) => void = () => undefined
  room.seal = {
    send: () => new Promise((done) => (fail = done)),
    older: async () => ({ lines: [], next: null }),
    react: () => undefined,
    sealing: () => null
  }
  attach(room, 'sealed')
  const going = say(room, 'secret')
  await settle()
  room.showChannel('side')
  room.setDraft('for side')
  fail('lost')
  await going
  assert.deepEqual(box(room), { text: 'for side', pictures: [], reply: null })
  room.setDraft('')
  room.showChannel('general')
  assert.deepEqual(box(room), { text: 'secret', pictures: ['sealed'], reply: null })
  leave()
})

test('a failed line follows a name changed in another tab', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'old name')
  room.setDraft('next')
  sockets.at(-1)!.close()
  await ready(room)
  await until(() => sockets.at(-1)!.readyState === 1)
  await settle()
  known = 'anna'
  sockets.at(-1)!.hear({ type: 'renamed', name: 'ann', to: 'anna' })
  await until(() => store.get(meAtom) === 'anna')
  const again = room.join()
  leave()
  room.setDraft('')
  await until(() => store.get(room.draftAtom) === 'old name')
  again()
  known = 'ann'
  store.set(meAtom, 'ann')
})

test('a line sent under a name someone else had before stays with the one who sent it', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'before the rename')
  renameFailed('ann', 'anna')
  room.setDraft('next')
  sockets.at(-1)!.close()
  await ready(room)
  assert.equal(takeFailed((line) => line.text === 'before the rename')?.who, 'anna')
  await say(room, 'from the new ann')
  await until(() => sockets.at(-1)!.readyState === 1)
  sockets.at(-1)!.close()
  await until(() => store.get(room.draftAtom) === 'from the new ann')
  leave()
})

test('a failed line waits out a moment when the page does not know who it is', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'still mine')
  room.setDraft('next')
  sockets.at(-1)!.close()
  await ready(room)
  store.set(meAtom, undefined)
  const unknown = room.join()
  leave()
  room.setDraft('')
  await settle(900)
  assert.equal(store.get(room.draftAtom), '')
  store.set(meAtom, 'ann')
  const again = room.join()
  unknown()
  assert.equal(store.get(room.draftAtom), 'still mine')
  again()
})

const cutSaved = async (room: Room, text: string) => {
  mode = 'mute'
  await say(room, text)
  sockets.at(-1)!.answer(said.at(-1)!)
  sockets.at(-1)!.close()
  await until(() => store.get(room.draftAtom) === text)
  mode = 'ok'
}
const shown = (room: Room, count: number) => until(() => store.get(room.linesAtom).length === count)

test('a line back in the box goes away once it turns out to be posted', async (t) => {
  const { room, leave } = await enter()
  const freed: string[] = []
  t.mock.method(URL, 'revokeObjectURL', (url: string) => void freed.push(url))
  attach(room, 'posted')
  await cutSaved(room, 'saved after all')
  assert.deepEqual(box(room).pictures, ['posted'])
  await shown(room, 1)
  assert.deepEqual(box(room), EMPTY)
  assert.ok(freed.includes('blob:posted'))
  await settle(900)
  assert.deepEqual(box(room), EMPTY)
  assert.deepEqual(saved('general'), ['saved after all'])
  leave()
})

test('a line back in the box goes away when a fresh page holds it', async () => {
  const { room, leave } = await enter()
  mode = 'refuse'
  await say(room, 'on the page')
  await until(() => store.get(room.draftAtom) === 'on the page')
  room.seedChannels({ general: [{ id: '9000-0', from: 'ann', text: 'on the page', at: 1, groups: [], images: [] } as never] })
  assert.deepEqual(box(room), EMPTY)
  leave()
})

test('a line changed in the box stays when the first one turns out to be posted', async () => {
  const { room, leave } = await enter()
  await cutSaved(room, 'first words')
  room.setDraft('first words, and more')
  await shown(room, 1)
  assert.equal(store.get(room.draftAtom), 'first words, and more')
  leave()
})

test('a line typed again in the box stays when the first one turns out to be posted', async () => {
  const { room, leave } = await enter()
  await cutSaved(room, 'lol')
  room.setDraft('')
  room.setDraft('lol')
  await shown(room, 1)
  assert.equal(store.get(room.draftAtom), 'lol')
  leave()
})

for (const [what, from, topic] of [
  ['someone else', 'bob', 'general'],
  ['the same person in another channel', 'ann', 'side']
] as const) {
  test(`a line in the box stays when ${what} says the same`, async () => {
    const { room, leave } = await enter()
    mode = 'cut'
    await say(room, 'hello')
    await until(() => store.get(room.draftAtom) === 'hello')
    kept.push({ id: '9000-0', key: 'other', from, text: 'hello', images: [], topic: `chat:${room.server}/${topic}` })
    mode = 'ok'
    await ready(room)
    await settle(50)
    assert.equal(store.get(room.draftAtom), 'hello')
    leave()
  })
}

test('the same words that did go out leave the failed ones in the box, also after coming back to the group', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'lol')
  await say(room, 'lol')
  const second = { id: '9000-0', key: said[1]!.key, from: 'ann', text: 'lol', images: [], topic: said[1]!.topic }
  kept.push(second)
  sockets.at(-1)!.hear({ type: 'ack', rid: said[1]!.rid, id: second.id })
  await settle()
  sockets.at(-1)!.line(second)
  await shown(room, 1)
  mode = 'ok'
  room.setDraft('x')
  sockets.at(-1)!.close()
  await ready(room)
  room.setDraft('')
  await until(() => store.get(room.draftAtom) === 'lol')
  room.seedChannels({ general: store.get(room.linesAtom) })
  assert.equal(store.get(room.draftAtom), 'lol')
  leave()
  await settle(150)
  const back = serverChat(room.server)
  const out = back.join()
  back.showChannel('general')
  back.seedChannels({ general: kept.map(lineOf) as never })
  await settle(900)
  assert.equal(store.get(back.draftAtom), 'lol')
  out()
})

test('one posted line takes only one of two failed ones with the same words', async () => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'lol')
  await say(room, 'lol')
  sockets.at(-1)!.answer(said[0]!)
  sockets.at(-1)!.close()
  await until(() => store.get(room.draftAtom) === 'lol')
  mode = 'ok'
  await shown(room, 1)
  assert.equal(store.get(room.draftAtom), '')
  await until(() => store.get(room.draftAtom) === 'lol')
  await room.send()
  await until(() => kept.length === 2)
  leave()
})

test('an untouched line that is posted while another channel is open does not come back', async () => {
  const { room, leave } = await enter()
  await cutSaved(room, 'saved after all')
  room.showChannel('side')
  assert.deepEqual(box(room), EMPTY)
  await ready(room)
  await settle(50)
  room.showChannel('general')
  await settle(900)
  assert.deepEqual(box(room), EMPTY)
  leave()
})

test('a changed line is given back after another channel, though the first one is posted', async () => {
  const { room, leave } = await enter()
  mode = 'cut'
  await say(room, 'lol')
  await until(() => store.get(room.draftAtom) === 'lol')
  room.setDraft('')
  room.setDraft('lol')
  mode = 'ok'
  await ready(room)
  mode = 'refuse'
  await room.send()
  await until(() => store.get(room.draftAtom) === 'lol')
  room.setDraft('lol!')
  room.showChannel('side')
  kept.push({ id: '9000-0', key: 'other', from: 'ann', text: 'lol!', images: [], topic: `chat:${room.server}/general` })
  sockets.at(-1)!.line(kept[0]!)
  room.showChannel('general')
  assert.equal(store.get(room.draftAtom), 'lol!')
  leave()
})

test('a message still uploading goes to the channel it was sent from, not the one open when the upload ends', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'for general')
  await settle()
  assert.equal(store.get(room.sendingAtom), true)
  room.showChannel('side')
  assert.deepEqual(box(room), EMPTY)
  assert.equal(store.get(room.voiceAtom), null)
  assert.equal(store.get(room.sendingAtom), false)
  await say(room, 'for side')
  assert.deepEqual(heard(), [{ to: 'side', text: 'for side', audio: null }])
  upload.finish('v1')
  await going
  await settle()
  assert.deepEqual(heard().slice(1), [{ to: 'general', text: 'for general', audio: 'v1' }])
  assert.deepEqual(box(room), EMPTY)
  leave()
})

for (const [what, start, left] of [
  ['one edit that replaces its words keeps the new ones whole', 0, 'okay sure'],
  ['words typed straight on stay without the sent ones', 2, 'ay sure']
] as const) {
  test(`while a message is still uploading, ${what}`, async () => {
    const { room, leave } = await enter()
    const upload = await speak(room)
    const going = say(room, 'ok')
    await settle()
    room.setDraft('okay sure', { took: { start, end: 2 } })
    upload.finish('v1')
    await going
    await settle()
    assert.deepEqual(heard(), [{ to: 'general', text: 'ok', audio: 'v1' }])
    assert.equal(store.get(room.draftAtom), left)
    leave()
  })
}

for (const other of ['okay sure', 'hello']) {
  test(`while a message is still uploading, undo and redo of "${other}" bring back what each text was`, async () => {
    for (const [last, left] of [['sent', ''], ['more', 'hi'], ['other', other]] as const) {
      const { room, leave } = await enter()
      const upload = await speak(room)
      const going = say(room, 'ok')
      await settle()
      const [sent, more, replaced] = [{}, {}, {}]
      room.setDraft('ok hi', { took: { start: 2, end: 2 }, left: sent, back: null })
      room.setDraft(other, { took: { start: 0, end: 5 }, left: more, back: null })
      room.setDraft('ok hi', { took: null, left: replaced, back: more })
      room.setDraft('ok', { took: null, left: more, back: sent })
      if (last !== 'sent') room.setDraft('ok hi', { took: null, left: sent, back: more })
      if (last === 'other') room.setDraft(other, { took: null, left: more, back: replaced })
      upload.finish('v1')
      await going
      await settle()
      assert.equal(store.get(room.draftAtom), left, last)
      room.setDraft('')
      leave()
    }
  })
}

test('coming back while it uploads shows the message again, and it goes out once', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'still here')
  room.showChannel('side')
  room.showChannel('general')
  assert.equal(store.get(room.draftAtom), 'still here')
  assert.equal(store.get(room.voiceAtom)?.status, 'uploading')
  assert.equal(store.get(room.sendingAtom), true)
  upload.finish('v2')
  await going
  await settle()
  assert.deepEqual(heard(), [{ to: 'general', text: 'still here', audio: 'v2' }])
  assert.deepEqual(box(room), EMPTY)
  assert.equal(store.get(room.voiceAtom), null)
  leave()
})

test('messages uploading in two channels each go to their own', async () => {
  const { room, leave } = await enter()
  const first = await speak(room)
  const one = say(room, 'one')
  room.showChannel('side')
  const second = await speak(room)
  const two = say(room, 'two')
  room.showChannel('third')
  second.finish('v-two')
  await two
  first.finish('v-one')
  await one
  await settle()
  assert.deepEqual(heard(), [
    { to: 'side', text: 'two', audio: 'v-two' },
    { to: 'general', text: 'one', audio: 'v-one' }
  ])
  leave()
})

test('a message still uploading goes out after leaving the group', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'left behind')
  leave()
  await settle(150)
  upload.finish('v3')
  await going
  await settle()
  assert.deepEqual(heard(), [{ to: 'general', text: 'left behind', audio: 'v3' }])
  const back = serverChat(room.server)
  const out = back.join()
  back.showChannel('general')
  await settle(50)
  assert.deepEqual(box(back), EMPTY)
  out()
})

test('leaving the group and coming back while it uploads shows the message again', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'back again')
  leave()
  await settle(150)
  const back = serverChat(room.server)
  const out = back.join()
  back.showChannel('general')
  assert.equal(store.get(back.draftAtom), 'back again')
  assert.equal(store.get(back.sendingAtom), true)
  await until(() => store.get(back.phaseAtom) === 'open')
  upload.finish('v4')
  await going
  await settle()
  assert.deepEqual(heard(), [{ to: 'general', text: 'back again', audio: 'v4' }])
  assert.deepEqual(box(back), EMPTY)
  out()
})

test('a message refused after leaving the group comes back whole', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'refused later')
  leave()
  await settle(150)
  mode = 'refuse'
  upload.finish('v5')
  await going
  await settle()
  const back = serverChat(room.server)
  const out = back.join()
  back.showChannel('general')
  assert.equal(store.get(back.draftAtom), 'refused later')
  assert.equal(voiceIn(back), 'v5')
  out()
})

for (const [what, next] of [
  ['switching accounts', 'cat'],
  ['signing out', null]
] as const) {
  test(`a message still uploading is never sent as someone else after ${what}`, async () => {
    const { room, leave } = await enter()
    const upload = await speak(room)
    const going = say(room, 'from ann')
    store.set(meAtom, next)
    const again = room.join()
    leave()
    assert.deepEqual(box(room), EMPTY)
    assert.equal(store.get(room.voiceAtom), null)
    assert.equal(store.get(room.sendingAtom), false)
    upload.finish('v6')
    await going
    await settle(900)
    assert.deepEqual(heard(), [])
    assert.deepEqual(box(room), EMPTY)
    store.set(meAtom, 'ann')
    const home = room.join()
    again()
    assert.equal(store.get(room.draftAtom), 'from ann')
    assert.equal(voiceIn(room), 'v6')
    home()
  })
}

for (const [how, change] of [
  ['the page signs in again', (room: Room) => room.join()],
  ['the room reconnects', (room: Room) => void room.reconnect()]
] as const) {
  test(`a message still uploading and the words typed since both follow their account when ${how}`, async () => {
    const { room, leave } = await enter()
    const upload = await speak(room)
    const going = say(room, 'from ann')
    room.setDraft('from ann and more')
    store.set(meAtom, 'cat')
    const again = change(room)
    assert.deepEqual(box(room), EMPTY)
    upload.finish('v6b')
    await going
    await settle(900)
    assert.deepEqual(heard(), [])
    assert.deepEqual(box(room), EMPTY)
    store.set(meAtom, 'ann')
    const home = room.join()
    await until(() => store.get(room.draftAtom) !== '')
    const first = store.get(room.draftAtom)
    room.setDraft('')
    room.attach.removeVoice()
    await until(() => store.get(room.draftAtom) !== '')
    assert.deepEqual([first, store.get(room.draftAtom)].sort(), ['and more', 'from ann'])
    room.setDraft('')
    room.attach.removeVoice()
    await settle(900)
    assert.deepEqual(box(room), EMPTY)
    again?.()
    leave()
    home()
  })
}

test('a message for a channel that is gone comes back whole and leaves the open channel alone', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'for general')
  room.showChannel('side')
  room.dropChannel('general')
  mode = 'refuse'
  refusal = 'no such channel'
  upload.finish('v7')
  await going
  await settle()
  assert.equal(store.get(room.phaseAtom), 'open')
  assert.deepEqual(box(room), EMPTY)
  mode = 'ok'
  await say(room, 'side still works')
  await settle()
  assert.deepEqual(saved('side'), ['side still works'])
  room.showChannel('general')
  assert.equal(store.get(room.draftAtom), 'for general')
  assert.equal(voiceIn(room), 'v7')
  leave()
})

test('an upload that breaks after a channel switch gives the message back to its own channel', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'broken')
  room.showChannel('side')
  room.setDraft('for side')
  upload.fail()
  await going
  await settle()
  assert.deepEqual(box(room), { text: 'for side', pictures: [], reply: null })
  room.setDraft('')
  room.showChannel('general')
  assert.equal(store.get(room.draftAtom), 'broken')
  assert.equal(store.get(room.voiceAtom)?.status, 'error')
  assert.deepEqual(heard(), [])
  leave()
})

test('a message still uploading follows its channel when that is renamed', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'for lobby')
  room.showChannel('side')
  room.moveChannelLines('general', 'lobby')
  upload.finish('v8')
  await going
  await settle()
  assert.deepEqual(heard(), [{ to: 'lobby', text: 'for lobby', audio: 'v8' }])
  leave()
})

test('words typed while a message uploads stay in the box', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'pressed')
  room.setDraft('pressed and more')
  upload.finish('v9')
  await going
  await settle()
  assert.deepEqual(heard(), [{ to: 'general', text: 'pressed', audio: 'v9' }])
  assert.deepEqual(box(room), { text: 'and more', pictures: [], reply: null })
  assert.equal(store.get(room.voiceAtom), null)
  leave()
})

test('a space typed last while a message uploads is still there when it is sent', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'pressed')
  room.setDraft('pressedgood ')
  upload.finish('v11')
  await going
  await settle()
  room.setDraft(`${store.get(room.draftAtom)}morning`)
  await say(room, store.get(room.draftAtom))
  assert.deepEqual(heard().map((one) => one.text), ['pressed', 'good morning'])
  leave()
})

const sentWhileTyping = async (room: Room, text: string, typed: string) => {
  const upload = await speak(room)
  const going = say(room, text)
  room.setDraft(typed, { took: { start: text.length, end: text.length }, was: text })
  upload.finish(`v-${text}`)
  await going
}
const key = (room: Room, was: string, now: string, start = was.length, end = start) => room.setDraft(now, { took: { start, end }, was })

test('a letter typed before the box is drawn again does not bring the sent words back', async () => {
  const { room, leave } = await enter()
  await sentWhileTyping(room, 'hello', 'hello goo')
  assert.equal(store.get(room.draftAtom), 'goo')
  key(room, 'hello goo', 'hello good')
  key(room, 'hello good', 'hello good ')
  assert.equal(store.get(room.draftAtom), 'good ')
  key(room, 'good ', 'good day')
  await room.send()
  assert.deepEqual(heard().map((one) => one.text), ['hello', 'good day'])
  assert.equal(store.get(room.draftAtom), '')
  leave()
})

test('words composed over many keys while the box still shows the sent ones stay alone', async () => {
  const { room, leave } = await enter()
  await sentWhileTyping(room, 'hello', 'hello')
  for (const [was, now] of [['hello', 'helloに'], ['helloに', 'helloにほ'], ['helloにほ', 'hello日本']]) key(room, was!, now!, 5)
  assert.equal(store.get(room.draftAtom), '日本')
  await room.send()
  assert.deepEqual(heard().map((one) => one.text), ['hello', '日本'])
  leave()
})

test('words written over the sent ones before the box is drawn again stay whole', async () => {
  const { room, leave } = await enter()
  await sentWhileTyping(room, 'ok', 'ok')
  key(room, 'ok', 'okay see you', 0, 2)
  assert.equal(store.get(room.draftAtom), 'okay see you')
  leave()
})

test('the sent words typed again by hand stay once the box is drawn', async () => {
  const { room, leave } = await enter()
  await sentWhileTyping(room, 'hello', 'hello good')
  key(room, 'hello good', 'hello goods')
  key(room, 'goods', 'hello goods', 0)
  assert.equal(store.get(room.draftAtom), 'hello goods')
  leave()
})

test('a message held up by three quick lines elsewhere still goes out', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'patient')
  room.showChannel('side')
  for (const text of ['1', '2', '3']) await say(room, text)
  upload.finish('v10')
  await until(() => heard().length === 4)
  await going
  assert.deepEqual(heard().at(-1), { to: 'general', text: 'patient', audio: 'v10' })
  leave()
})

const sealing = (made: ((sealed: unknown) => void)[], sent: unknown[][], answer: () => string | null) => ({
  send: async (channel: string, text: string, _: unknown, taken: { voice?: { sealed?: unknown } | null }) => {
    sent.push([channel, text, taken.voice?.sealed ?? null])
    return answer()
  },
  older: async () => ({ lines: [], next: null }),
  react: () => undefined,
  sealing: () => ({ picture: async () => null, video: async () => null, voice: () => new Promise((done) => made.push(done)) })
})

test('an encrypted message still uploading goes to its own channel', async () => {
  const { room, leave } = await enter()
  const made: ((sealed: unknown) => void)[] = []
  const sent: unknown[][] = []
  room.seal = sealing(made, sent, () => null)
  room.attach.addVoice(new Blob(['voice']), 1000)
  const going = say(room, 'secret')
  room.showChannel('side')
  made[0]!('sealed voice')
  await going
  assert.deepEqual(sent, [['general', 'secret', 'sealed voice']])
  assert.deepEqual(heard(), [])
  leave()
})

test('an encrypted message never goes out in plain words after leaving the group', async () => {
  const { room, leave } = await enter()
  const made: ((sealed: unknown) => void)[] = []
  const sent: unknown[][] = []
  room.seal = sealing(made, sent, () => 'loading keys…')
  room.attach.addVoice(new Blob(['voice']), 1000)
  const going = say(room, 'secret')
  room.seal = null
  leave()
  await settle(150)
  made[0]!('sealed voice')
  await going
  assert.deepEqual(heard(), [])
  const back = serverChat(room.server)
  const out = back.join()
  back.showChannel('general')
  assert.equal(store.get(back.draftAtom), 'secret')
  assert.equal(store.get(back.voiceAtom)?.sealed, 'sealed voice')
  out()
})

async function savedUnseen(room: Room, text: string) {
  behind = true
  mode = 'cut-saved'
  await say(room, text)
  await until(() => store.get(room.draftAtom) === text)
  mode = 'ok'
  await ready(room)
}
async function goingFromSide(room: Room) {
  room.showChannel('side')
  const upload = await speak(room)
  const going = say(room, 'for side')
  room.showChannel('general')
  return async () => {
    upload.finish('v-side')
    await going
    await until(() => saved('side').length === 1)
    await settle()
  }
}
async function sentOnce(room: Room, text: string) {
  await room.send()
  const tries = () => said.filter((frame) => frame.text === text)
  await until(() => tries().length === 2)
  await settle()
  assert.equal(tries()[1]!.key, tries()[0]!.key)
  assert.deepEqual(saved('general'), [text])
  assert.deepEqual(box(room), EMPTY)
}

test('a line back in the box is not posted twice when a message from another channel goes out first', async () => {
  const { room, leave } = await enter()
  await savedUnseen(room, 'only once')
  const land = await goingFromSide(room)
  await until(() => store.get(room.draftAtom) === 'only once')
  await land()
  assert.equal(store.get(room.draftAtom), 'only once')
  await sentOnce(room, 'only once')
  await settle(3500)
  await say(room, 'only once')
  await until(() => saved('general').length === 2)
  leave()
})

test('a line back in the box still goes away once posted, after a message from another channel went out', async () => {
  const { room, leave } = await enter()
  await savedUnseen(room, 'came late')
  const land = await goingFromSide(room)
  await until(() => store.get(room.draftAtom) === 'came late')
  await land()
  sockets.at(-1)!.line(kept[0]!)
  assert.deepEqual(box(room), EMPTY)
  leave()
})

test('a line pressed again, left and come back to is not posted twice either', async () => {
  const { room, leave } = await enter()
  await savedUnseen(room, 'only once')
  const land = await goingFromSide(room)
  await until(() => store.get(room.draftAtom) === 'only once')
  store.set(room.phaseAtom, 'closed')
  const again = room.send(true)
  room.showChannel('third')
  room.showChannel('general')
  await passUntil(again)
  assert.equal(store.get(room.draftAtom), 'only once')
  store.set(room.phaseAtom, 'open')
  await land()
  await sentOnce(room, 'only once')
  leave()
})

test('an encrypted line back in the box keeps its key when one from another channel goes out first', async () => {
  const { room, leave } = await enter()
  const made: ((sealed: unknown) => void)[] = []
  const sent: { channel: string; key: string }[] = []
  let failed: string | null = 'lost'
  room.seal = {
    ...sealing(made, [], () => null),
    send: async (channel, _text, _reply, _taken, key) => {
      sent.push({ channel, key })
      return channel === 'side' ? null : failed
    }
  }
  await say(room, 'secret')
  await until(() => store.get(room.draftAtom) === 'secret')
  room.showChannel('side')
  room.attach.addVoice(new Blob(['voice']), 1000)
  const going = say(room, 'side secret')
  room.showChannel('general')
  await until(() => store.get(room.draftAtom) === 'secret')
  made[0]!('sealed voice')
  await going
  failed = null
  await room.send()
  assert.deepEqual(sent.map((one) => one.channel), ['general', 'side', 'general'])
  assert.equal(sent[2]!.key, sent[0]!.key)
  leave()
})

async function sameWordsHeld(room: Room, first: 'cut' | 'cut-saved') {
  await say(room, 'a')
  await say(room, 'b')
  await settle(800)
  behind = true
  down = true
  mode = first
  await say(room, 'lol')
  mode = 'ok'
  room.setDraft('c')
  await settle(2650)
  await room.send()
  room.setDraft('lol')
  await until(() => store.get(room.phaseAtom) !== 'open')
  await room.send()
  store.get(room.noticeAtom)!.retry!()
  room.showChannel('side')
  down = false
  window.dispatchEvent(new Event('online'))
  await ready(room)
  room.showChannel('general')
  assert.equal(store.get(room.draftAtom), 'lol')
  assert.equal(said.length, 3, 'the second one is still held')
  await until(() => said.length === 4)
  await settle()
  assert.notEqual(said[3]!.key, said[2]!.key)
}

for (const order of ['ack first', 'line first'] as const) {
  test(`a held up line goes out next to the same words back in the box, which turn out to be posted (${order})`, async () => {
    const { room, leave } = await enter()
    later = order
    await sameWordsHeld(room, 'cut-saved')
    assert.deepEqual(saved('general'), ['a', 'b', 'lol', 'lol'])
    sockets.at(-1)!.line(kept[2]!)
    assert.equal(store.get(room.draftAtom), '')
    leave()
  })

  test(`a held up line leaves the same words back in the box alone, with their key (${order})`, async () => {
    const { room, leave } = await enter()
    later = order
    await sameWordsHeld(room, 'cut')
    assert.deepEqual(saved('general'), ['a', 'b', 'lol'])
    assert.equal(store.get(room.draftAtom), 'lol')
    await settle(3500)
    await room.send()
    await until(() => saved('general').length === 4)
    assert.equal(said[4]!.key, said[2]!.key)
    leave()
  })
}

async function tryAgain(room: Room, text: string) {
  store.set(room.phaseAtom, 'closed')
  await say(room, text)
  const { retry } = store.get(room.noticeAtom)!
  assert.ok(retry)
  retry()
}

test('try again sends what was in the box at the press, to the channel it was pressed in', async () => {
  const { room, leave } = await enter()
  await tryAgain(room, 'for general')
  room.showChannel('side')
  assert.deepEqual(box(room), EMPTY)
  room.setDraft('for side')
  await settle()
  assert.deepEqual(heard(), [])
  store.set(room.phaseAtom, 'open')
  await until(() => heard().length > 0)
  assert.deepEqual(heard(), [{ to: 'general', text: 'for general', audio: null }])
  assert.equal(store.get(room.draftAtom), 'for side')
  leave()
})

test('try again leaves the words typed since then in the box', async () => {
  const { room, leave } = await enter()
  await tryAgain(room, 'pressed')
  room.setDraft('other words')
  store.set(room.phaseAtom, 'open')
  await until(() => heard().length > 0)
  await settle(800)
  assert.deepEqual(heard(), [{ to: 'general', text: 'pressed', audio: null }])
  assert.equal(store.get(room.draftAtom), 'other words')
  leave()
})

test('try again never sends as the next account', async () => {
  const { room, leave } = await enter()
  await tryAgain(room, 'from ann')
  store.set(meAtom, 'cat')
  const again = room.join()
  leave()
  assert.deepEqual(box(room), EMPTY)
  await ready(room)
  await settle(900)
  assert.deepEqual(heard(), [])
  store.set(meAtom, 'ann')
  const home = room.join()
  again()
  assert.equal(store.get(room.draftAtom), 'from ann')
  home()
})

test('the not sent line shows as long as before', async (t) => {
  const { room, leave } = await enter()
  mode = 'mute'
  await say(room, 'AAA')
  room.setDraft('next')
  sockets.at(-1)!.close()
  await until(() => store.get(room.pendingAtom).some((line) => line.pending === 'failed'))
  const from = Date.now()
  await until(() => store.get(room.pendingAtom).length === 0 || Date.now() - from > 3900)
  await until(() => store.get(room.pendingAtom).length === 0)
  const shown = Date.now() - from
  assert.ok(shown > 5500 && shown < 7500, `shown for ${shown} ms`)
  t.diagnostic(`shown for ${shown} ms`)
  leave()
})

after(() => {
  for (const socket of sockets) socket.close()
})

test('an unsent photo and its words stay with the channel they were put in', async () => {
  const { room, leave } = await enter()
  attach(room, 'secret')
  room.setDraft('for general only')
  room.showChannel('side')
  assert.deepEqual(box(room), EMPTY)
  await say(room, 'hello side')
  await settle()
  assert.deepEqual(heard(), [{ to: 'side', text: 'hello side', audio: null }])
  assert.equal(kept[0]!.images, undefined)
  room.showChannel('general')
  assert.deepEqual(box(room), { text: 'for general only', pictures: ['secret'], reply: null })
  await room.send()
  await until(() => kept.length === 2)
  assert.deepEqual([saved('general'), kept[1]!.images], [['for general only'], ['secret']])
  leave()
})

test('an unsent file goes on uploading while another channel is open', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  room.showChannel('side')
  assert.equal(store.get(room.voiceAtom), null)
  upload.finish('v9')
  await settle()
  room.showChannel('general')
  assert.equal(store.get(room.voiceAtom)?.status, 'ready')
  assert.equal(voiceIn(room), 'v9')
  assert.equal(uploads.at(-1), upload)
  leave()
})

test('an unsent reply keeps its words and its line, and follows a renamed channel', async () => {
  const { room, leave } = await enter()
  room.setReply({ id: '7-0', from: 'bob', text: 'q', groups: [], at: 1, images: [] } as never)
  room.setDraft('my answer')
  room.showChannel('side')
  assert.deepEqual(box(room), EMPTY)
  room.moveChannelLines('general', 'lobby')
  room.showChannel('lobby')
  assert.deepEqual(box(room), { text: 'my answer', pictures: [], reply: '7-0' })
  leave()
})

test('words typed while a message uploads stay with its channel too', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'first')
  room.setDraft('first and more')
  room.showChannel('side')
  assert.deepEqual(box(room), EMPTY)
  upload.finish('v10')
  await going
  await settle()
  assert.deepEqual(heard(), [{ to: 'general', text: 'first', audio: 'v10' }])
  room.showChannel('general')
  assert.equal(store.get(room.draftAtom), 'and more')
  leave()
})

test('an unsent photo waiting in another channel stays with its account, also after a new name', async () => {
  const { room, leave } = await enter()
  attach(room, 'secret')
  room.setDraft('from ann')
  room.showChannel('side')
  store.set(meAtom, 'cat')
  const again = room.join()
  room.showChannel('general')
  await settle(900)
  assert.deepEqual(box(room), EMPTY)
  room.showChannel('side')
  renameFailed('ann', 'anna')
  store.set(meAtom, 'anna')
  const home = room.join()
  room.showChannel('general')
  assert.deepEqual(box(room), { text: 'from ann', pictures: ['secret'], reply: null })
  store.set(meAtom, 'ann')
  again()
  home()
  leave()
})

test('a voice message that never gets an answer frees send, stays in the box and goes out once when send is pressed', async () => {
  const { room, leave } = await enter()
  uploads.length = 0
  const upload = await speak(room)
  const going = say(room, 'with a voice')
  upload.upload.onprogress!({ lengthComputable: true, loaded: 5, total: 5 })
  await passSeconds(170)
  assert.equal(store.get(room.sendingAtom), true)
  await passSeconds(11)
  assert.equal(store.get(room.sendingAtom), false)
  await going
  assert.equal(store.get(room.noticeAtom)?.words, 'could not send the voice message')
  assert.deepEqual([store.get(room.draftAtom), store.get(room.voiceAtom)?.status], ['with a voice', 'error'])
  upload.finish('late')
  await settle()
  assert.deepEqual([heard(), uploads.length], [[], 1])
  room.attach.retryVoice()
  await until(() => uploads.length === 2)
  uploads[1]!.finish('v1')
  await until(() => voiceIn(room) === 'v1')
  await ready(room)
  await room.send()
  assert.deepEqual(heard(), [{ to: 'general', text: 'with a voice', audio: 'v1' }])
  assert.deepEqual(box(room), EMPTY)
  leave()
})

test('taking out a file that never gets an answer sends the words at once and frees the box', async () => {
  const { room, leave } = await enter()
  const upload = await speak(room)
  const going = say(room, 'only words')
  await settle(1000)
  assert.deepEqual([store.get(room.sendingAtom), heard()], [true, []])
  room.attach.removeVoice()
  await settle()
  assert.equal(store.get(room.sendingAtom), false)
  await going
  await say(room, 'more')
  upload.finish('late')
  await settle()
  assert.deepEqual(heard(), [
    { to: 'general', text: 'only words', audio: null },
    { to: 'general', text: 'more', audio: null }
  ])
  assert.equal(store.get(room.voiceAtom), null)
  leave()
})

test('taking out an encrypted voice message sent alone that never gets an answer sends nothing and says nothing', async () => {
  const { room, leave } = await enter()
  const made: ((sealed: unknown) => void)[] = []
  const sent: unknown[][] = []
  room.seal = sealing(made, sent, () => null)
  room.attach.addVoice(new Blob(['voice']), 1000)
  const going = room.send()
  await settle(1000)
  assert.equal(store.get(room.sendingAtom), true)
  room.attach.removeVoice()
  await settle()
  assert.equal(store.get(room.sendingAtom), false)
  await going
  made[0]!('sealed voice')
  await settle()
  assert.deepEqual([sent, heard(), store.get(room.noticeAtom)], [[], [], null])
  leave()
})
