import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>
type Kept = { id: string; key: unknown; from: string; text: unknown; images: unknown; topic: unknown }

const said: Frame[] = []
const kept: Kept[] = []
let mode: 'ok' | 'cut' | 'cut-saved' | 'mute' | 'refuse' = 'ok'
let ids = 0
let known = 'ann'
const sockets: Socket[] = []

const lineOf = (one: Kept) => ({ id: one.id, from: one.from, text: one.text, at: 1, verified: true, groups: [], avatar: null, images: one.images ?? [] })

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
  line(one: Kept) {
    this.hear({ type: 'message', topic: one.topic, ...lineOf(one) })
  }
  answer(frame: Frame) {
    const had = kept.find((one) => one.key === frame.key)
    const one = had ?? { id: `${++ids}-0`, key: frame.key, from: store.get(meAtom) ?? '', text: frame.text, images: frame.images, topic: frame.topic }
    if (!had) kept.push(one)
    return () => {
      this.hear({ type: 'ack', rid: frame.rid, id: one.id, ...(had ? { again: true } : {}) })
      if (!had) this.line(one)
    }
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Frame
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'sub') {
      this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
      for (const one of kept) this.line(one)
    }
    if (frame.type !== 'say') return
    said.push(frame)
    if (mode === 'mute') return
    if (mode === 'refuse') return this.hear({ type: 'nack', rid: frame.rid, error: 'chat is busy, try again' })
    if (mode === 'cut') return this.close()
    const tell = this.answer(frame)
    if (mode === 'cut-saved') return this.close()
    tell()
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
const { renameFailed, takeFailed } = await import('../src/infra/failed-lines.ts')
await import('../src/infra/atoms/profile-atoms.ts')

store.set(meAtom, 'ann')
startEvents()

const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms))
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

beforeEach(() => {
  mode = 'ok'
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

test('nothing comes back while a cleared message is still being sent', async () => {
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
  await settle(50)
  assert.equal(kept.length, 0)
  await until(() => store.get(room.draftAtom) === 'failed one')
  assert.equal(kept.length, 0)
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
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})
