import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerHeight: 800, __BUILD__: 'b1', location: new URL('http://local/groups/club') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })
URL.revokeObjectURL = () => undefined

type Say = { type: string; topic: string; text: string; key: string; as: string; uid?: string; [more: string]: unknown }
type Channel = { name: string; uid?: string; home: boolean; about: string }

const PERMS = { appearance: false, roles: false, channels: true, kick: false, ban: false }
const channel = (name: string, uid?: string): Channel => ({ name, about: '', home: name === 'general', ...(uid && { uid }) })
const clubWith = (...channels: Channel[]) => ({
  name: 'club', badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
  perms: PERMS, roles: [], channels: [channel('general', 'c-0'), ...channels], roster: [], roster_next: null, holders: {}, muted: [] as string[]
})
const row = (id: number, uid: string, kind = 'chat') => ({ id, kind, name: 'bob', actor: 'u-bob', verified: true, avatar: null, at: id, read: false, text: 'hi', session: null, uid })

let topics: string[] = []
let rev = 0
let club = clubWith()
let checks = true
let mute = false
let beforeAnswer: (() => void) | null = null
let asks: Say[] = []
let posted: { uid?: string; text: string; key: string; more: unknown[] }[] = []
let rows: ReturnType<typeof row>[] = []
let went: string[] = []
let lines = 0
let shut = false
let down = false
let held: (() => void)[] = []
let asked: string[] = []

const at = (name: string) => club.channels.find((c) => c.name === name)
const nameOf = (uid?: string) => club.channels.find((c) => c.uid === uid)?.name
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: { kind: string; topics?: string[]; rid?: string; ask?: Say }) {
    if (msg.kind === 'set') topics = msg.topics ?? []
    if (msg.kind === 'ask') say(msg.rid!, msg.ask!)
  }
}
Object.assign(globalThis, { SharedWorker: class { port = port } })
const post = (data: object) => port.onmessage?.({ data })
const frame = (one: object) => post({ kind: 'frame', frame: one })

function say(rid: string, ask: Say) {
  asks.push(ask)
  if (mute) return
  setTimeout(() => {
    beforeAnswer?.()
    const there = at(ask.topic.split('/')[1]!)
    const no = (error: string) => post({ kind: 'answer', rid, answer: { type: 'nack', rid, error, ...(checks && { code: 'channel_changed' }) } })
    if (!there) return no('subscribe to the topic first')
    if (checks && ask.uid && ask.uid !== there.uid) return no('that channel has changed')
    const id = `${++lines}-0`
    posted.push({ uid: there.uid, text: ask.text, key: ask.key, more: [ask.images, ask.video, ask.audio, ask.reply] })
    post({ kind: 'answer', rid, answer: { type: 'ack', rid, id } })
    frame({ type: 'message', topic: `chat:club/${there.name}`, id, from: ask.as, text: ask.text, at: lines, verified: true, groups: [], avatar: null, images: ask.images ?? [] })
  }, 1)
}

globalThis.fetch = (async (path: string, init?: RequestInit) => {
  const [, name = '', uid] = /\/channels\/([^/?]+)(?:\?uid=(.*))?/.exec(path) ?? []
  asked.push(`${init?.method ?? 'GET'} ${path.split('?')[0]}`)
  if (path.startsWith('/api/groups/club?')) {
    if (shut) await new Promise<void>((go) => held.push(go))
    return down ? Response.json({ error: 'down' }, { status: 503 }) : Response.json(club)
  }
  if (path === '/api/notifications') return Response.json({ settings: { follow: true, dm: true, chat: true, mention: true }, items: rows.filter((n) => nameOf(n.uid)).map(({ uid: of, ...n }) => ({ ...n, channel: `club/${nameOf(of)}` })) })
  if (path.startsWith('/api/groups/club/messages')) return Response.json({})
  if (path.endsWith('/read')) {
    const body = JSON.parse(String(init!.body)) as { id: number; uid?: string }
    const meant = checks && body.uid ? body.uid : at(name)?.uid
    rows = rows.map((n) => (n.uid === meant && n.id <= body.id ? { ...n, read: true } : n))
    return new Response(null, { status: 204 })
  }
  if (init?.method === 'DELETE' && name) {
    const there = at(name)
    if (checks && uid && uid !== there?.uid) return Response.json({ error: 'that channel has changed', code: 'channel_changed' }, { status: 409 })
    went.push(there?.uid ?? 'none')
    return new Response(null, { status: 204 })
  }
  if (path === '/api/explore') return Response.json({ yours: [], discover: [] })
  return Response.json(path === '/api/dms' || path === '/api/groups' ? [] : {})
}) as typeof fetch

const { startEvents } = await import('../src/infra/events.ts')
const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const rooms = await import('../src/infra/atoms/room-atoms.ts')
const { chatChannelAtom, chatShown, chatShownAtom, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { forgetNotifications, loadNotifications } = await import('../src/infra/atoms/notification-atoms.ts')
const { failedLinesAtom } = await import('../src/infra/failed-lines.ts')
const { api } = await import('../src/infra/api.ts')

const settle = (ms = 15) => new Promise((done) => setTimeout(done, ms))
const link = (on: boolean) => {
  post({ kind: 'phase', phase: on ? 'open' : 'closed' })
  if (on) frame({ type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] })
}
const land = async () => {
  shut = false
  for (const go of held.splice(0)) go()
  await settle(40)
}
const chat = () => serverChat('club')
const open = async (name: string) => {
  chat().showChannel(name)
  chatShown('club')
  await settle()
}
const TAKEN = () => clubWith(channel('fresh', 'c-1'), channel('old', 'c-2'))
const gap = async (then: ReturnType<typeof clubWith>) => {
  shut = true
  link(false)
  club = then
  link(true)
  await settle()
}
const write = async (text: string) => {
  chat().setDraft(text)
  await chat().send()
  await settle()
}
const reached = () => posted.map(({ uid, text }) => [uid, text])
const pending = () => store.get(chat().pendingAtom).map((line) => [line.text, line.channel, line.pending])
const reads = () => rows.map((n) => [n.uid, n.id, n.read])
const roomAsks = () => asked.filter((one) => one === 'GET /api/groups/club').length

mock.timers.enable({ apis: ['setInterval'] })
startEvents()
after(rooms.leaveRoom)

beforeEach(async () => {
  club = clubWith(channel('old', 'c-1'), channel('side', 'c-2'))
  checks = true
  mute = false
  down = false
  beforeAnswer = null
  asks = []
  posted = []
  rows = []
  went = []
  store.set(meAtom, 'ann')
  link(true)
  await loadNotifications()
  rooms.enterRoom('club')
  await settle()
  await open('old')
  link(true)
  await settle(40)
  asked = []
})

afterEach(async () => {
  await land()
  store.set(chatChannelAtom, '')
  store.set(chatShownAtom, '')
  chat().setDraft('')
  store.set(failedLinesAtom, [])
  rooms.leaveRoom()
  await settle(130)
  store.set(meAtom, null)
  forgetNotifications()
  await settle()
})

test('a message sent before the page knows of the renames reaches the channel it was written for', async () => {
  await gap(TAKEN())
  await write('for c-1')
  assert.deepEqual(reached(), [], 'nothing in the channel that has the name now')
  await land()
  assert.deepEqual(reached(), [['c-1', 'for c-1']])
  assert.deepEqual(asks.map((ask) => [ask.topic, ask.uid]), [['chat:club/old', 'c-1'], ['chat:club/fresh', 'c-1']])
  assert.equal(asks[0]!.key, asks[1]!.key)
  assert.equal(store.get(chatChannelAtom), 'fresh')
  assert.deepEqual([pending(), store.get(chat().draftAtom), store.get(chat().noticeAtom)], [[], '', null])
  assert.deepEqual(store.get(chat().linesAtom).map((line) => line.text), ['for c-1'])
})

test('pictures, video, voice and the reply go along', async () => {
  const line = { id: '7-0', from: 'bob', text: 'before', at: 1, verified: true, groups: [], avatar: null, images: [] }
  await gap(TAKEN())
  chat().attach.put({
    pictures: [{ key: 'p', file: new File(['x'], 'x.png'), previewUrl: 'blob:p', status: 'ready', id: 'pic' }],
    video: { key: 'v', previewUrl: 'blob:v', status: 'ready', video: { id: 'clip', poster: 'poster', duration_ms: 1 } },
    voice: { key: 'a', previewUrl: 'blob:a', status: 'ready', audio: { id: 'voice', duration_ms: 1 } }
  } as never)
  chat().setReply(line as never)
  await write('all of it')
  await land()
  assert.deepEqual(posted.map(({ uid, more }) => [uid, more]), [['c-1', [['pic'], 'clip', 'voice', '7-0']]])
})

test('several messages in the gap keep their order', async () => {
  await gap(TAKEN())
  for (const text of ['one', 'two', 'three']) await write(text)
  const before = roomAsks()
  await land()
  assert.deepEqual(reached(), [['c-1', 'one'], ['c-1', 'two'], ['c-1', 'three']])
  assert.ok(roomAsks() <= before, 'one read for all of them')
})

test('a channel deleted in the same gap does not stop the message', async () => {
  club = clubWith(channel('old', 'c-1'), channel('side', 'c-2'), channel('third', 'c-3'))
  await rooms.reloadRoom()
  await gap(TAKEN())
  await write('still goes')
  await land()
  assert.deepEqual([reached(), pending(), store.get(chat().draftAtom)], [[['c-1', 'still goes']], [], ''])
})

test('a new name nobody else took is followed too', async () => {
  await gap(clubWith(channel('fresh', 'c-1'), channel('side', 'c-2')))
  await write('follows')
  await land()
  assert.deepEqual([reached(), store.get(chat().draftAtom)], [[['c-1', 'follows']], ''])
})

for (const [what, then] of [['gone', clubWith(channel('old', 'c-2'))], ['gone with its name', clubWith(channel('side', 'c-2'))]] as const)
  test(`the words come back when the channel is ${what}`, async () => {
    await gap(then)
    await write('keep me')
    await land()
    assert.deepEqual([reached(), pending(), store.get(chat().draftAtom), asks.length], [[], [], 'keep me', 1])
    assert.equal(store.get(chat().noticeAtom)?.kind, 'error')
  })

test('a channel that keeps moving is followed once', async () => {
  await gap(TAKEN())
  await write('not for ever')
  beforeAnswer = () => void (club = clubWith(channel('old', 'c-2'), channel('fresh', 'c-3'), channel('far', 'c-1')))
  await land()
  await settle(60)
  assert.deepEqual([reached(), asks.length, pending(), store.get(chat().draftAtom)], [[], 2, [], 'not for ever'])
  beforeAnswer = null
  await rooms.reloadRoom()
  await chat().send()
  await settle()
  assert.deepEqual([reached(), asks[2]!.key === asks[0]!.key], [[['c-1', 'not for ever']], true])
})

test('the words come back when the group cannot be read', async () => {
  await gap(TAKEN())
  await write('no answer')
  down = true
  await land()
  assert.deepEqual([reached(), pending(), store.get(chat().draftAtom)], [[], [], 'no answer'])
})

test('someone who left the group page meanwhile still reaches the channel', async () => {
  await gap(TAKEN())
  await write('on my way out')
  rooms.leaveRoom()
  await settle(130)
  await land()
  await settle(60)
  assert.deepEqual([reached(), store.get(failedLinesAtom)], [[['c-1', 'on my way out']], []])
})

const leaveAnd = async (then: ReturnType<typeof clubWith>) => {
  rooms.leaveRoom()
  await settle(200)
  club = then
  link(true)
  rooms.enterRoom('club')
  await settle(40)
  link(true)
  await settle(40)
}
const unanswered = async (text: string) => {
  mute = true
  await write(text)
  link(false)
  await settle()
  mute = false
}
const boxIn = async (name: string) => {
  await open(name)
  await settle(750)
  return store.get(chat().draftAtom)
}

test('a message that was not sent comes back in its own channel, not in the one that took the name', async () => {
  await unanswered('for c-1')
  await leaveAnd(TAKEN())
  assert.equal(await boxIn('old'), '')
  assert.equal(await boxIn('fresh'), 'for c-1')
  await chat().send()
  await settle()
  assert.deepEqual(reached(), [['c-1', 'for c-1']])
})

test('messages that were not sent follow channels that swapped names', async () => {
  await unanswered('for c-1')
  link(true)
  await settle(40)
  await open('side')
  await unanswered('for c-2')
  await leaveAnd(clubWith(channel('side', 'c-1'), channel('old', 'c-2')))
  assert.equal(await boxIn('old'), 'for c-2')
  assert.equal(await boxIn('side'), 'for c-1')
})

test('a message that was not sent still comes back when its channel is gone', async () => {
  await unanswered('keep me')
  await leaveAnd(clubWith(channel('old', 'c-2')))
  assert.equal(await boxIn('old'), 'keep me')
})

test('a voice clip left behind waits in its own channel', async () => {
  const { leaveVoice, takeSeat, takeVoice, voiceWaits } = await import('../src/infra/failed-lines.ts')
  const clip = { blob: new Blob(['x']), durationMs: 5 }
  const place = (name: string) => `chat:club/${name}`
  const done = leaveVoice(takeSeat('ann', place('old'), 'c-1'))
  await leaveAnd(TAKEN())
  assert.deepEqual([voiceWaits('ann', place('old')), voiceWaits('ann', place('fresh'))], [false, true])
  done(clip)
  assert.equal(takeVoice('ann', place('old')), null)
  assert.equal(takeVoice('ann', place('fresh'))?.durationMs, 5)
})

test('another account never says what the first one wrote', async () => {
  await gap(TAKEN())
  await write('from ann')
  store.set(meAtom, 'bob')
  await land()
  await settle(60)
  assert.ok(asks.every((ask) => ask.as === 'ann'))
  assert.equal(store.get(chat().draftAtom), '')
})

test('an ordinary message is one ask and no other request', async () => {
  await write('hello')
  assert.deepEqual([reached(), asks.length, asked], [[['c-1', 'hello']], 1, []])
})

test('a server from before and a channel without a uid work as they did', async () => {
  checks = false
  await write('hello')
  club = clubWith(channel('old'), channel('side'))
  await rooms.reloadRoom()
  checks = true
  await write('again')
  assert.deepEqual([posted.map(({ text }) => text), 'uid' in asks[1]!], [['hello', 'again'], false])
})

test('a read mark that waited counts for the channel it was made in', async () => {
  const hear = async (id: number) => {
    rows = [row(id, 'c-1'), ...rows]
    const { uid: _, ...words } = row(id, 'c-1')
    frame({ type: 'notification', ...words, channel: 'club/old' })
    await settle()
  }
  rows = [row(8, 'c-2')]
  await hear(9)
  await hear(10)
  await gap(TAKEN())
  await settle(2100)
  assert.deepEqual(asked.filter((one) => one.startsWith('PUT')), ['PUT /api/groups/club/channels/old/read', 'PUT /api/groups/club/channels/old/read'])
  assert.deepEqual(reads(), [['c-1', 10, true], ['c-1', 9, true], ['c-2', 8, false]])
})

test('deleting a channel never deletes the one that took its name', async () => {
  const remove = (rooms as { deleteChannel?: typeof api.deleteChannel }).deleteChannel ?? api.deleteChannel
  await gap(TAKEN())
  await remove('club', 'old', 'c-1').catch(() => undefined)
  assert.deepEqual(went, [])
  const before = asked.length
  await land()
  assert.ok(before > 0 && store.get(rooms.roomAtom)?.channels?.some((c) => c.name === 'fresh'), 'the group is read again')
  await remove('club', 'fresh', 'c-1')
  assert.deepEqual(went, ['c-1'])
})
