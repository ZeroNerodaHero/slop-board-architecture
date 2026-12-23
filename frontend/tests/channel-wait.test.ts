import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>

const said: { from: string; to: string; text: string }[] = []
const refused: Frame[] = []
const slow = new Map<string, number>()
const spent = new Map<string, number>()
const quiet = new Map<string, number>()
let roleSlow = 0
let ids = 0
let deaf = false
let holdAnswers: (() => void)[] | null = null
let holdRoom: Promise<void> | null = null
let roomDown = false
let ahead = 0
let dated = true
let crew: string[] = []
const sockets: Socket[] = []

const serverSecond = (at: number) => Math.round((at - ahead) / 1000)
const PERMS = { appearance: false, roles: false, channels: false, kick: false, ban: false }
const crewRole = () => ({ id: 'r1', name: 'crew', color: '#ffffff', perms: PERMS, channels: [], cooldown: Math.round(roleSlow / 1000) })
let channels = ['general', 'slow', 'side']
const member = (name: string) => ({ name, owner: false, avatar: null, joined: 1, roles: crew.includes(name) ? [{ id: 'r1', name: 'crew', color: '#ffffff' }] : [], ...(quiet.has(name) ? { timeout: serverSecond(quiet.get(name)!) } : {}) })
const roomNow = () => ({
  name: 'club', badge: 'clb', color: '#f2cc60', about: '', members: 2, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
  perms: PERMS, roles: [crewRole()], channels: channels.map((name) => ({ name, about: '', home: name === 'general', cooldown: slow.get(name) ?? 0, kind: 'text' })),
  roster: [member('ann'), member('cat')], roster_next: null, holders: crew.length ? { r1: crew } : {}
})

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
  answer(frame: Frame) {
    const from = store.get(meAtom) ?? ''
    const to = String(frame.topic).split('/').at(-1)!
    const now = Date.now()
    const nack = (error: string, wait: number) => {
      const answer = { type: 'nack', rid: frame.rid, error, wait }
      refused.push(answer)
      return () => this.hear(answer)
    }
    const out = (quiet.get(from) ?? 0) - now
    if (out > 0) return nack('timed out', out)
    const gates = [
      { key: `cd:${from}`, ms: roleSlow, words: 'cooldown' },
      { key: `cdc:${to}:${from}`, ms: slow.get(to) ?? 0, words: 'channel cooldown' }
    ].filter((gate) => gate.ms > 0)
    const [longest] = gates.map((gate) => ({ ...gate, left: (spent.get(gate.key) ?? 0) - now })).filter((gate) => gate.left > 0).sort((a, b) => b.left - a.left)
    if (longest) return nack(longest.words, longest.left)
    for (const gate of gates) spent.set(gate.key, now + gate.ms)
    const id = `${++ids}-0`
    said.push({ from, to, text: String(frame.text) })
    return () => {
      this.hear({ type: 'ack', rid: frame.rid, id })
      this.hear({ type: 'message', topic: frame.topic, id, from, text: frame.text, at: 1, verified: true, groups: [], avatar: null, images: [] })
    }
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as Frame
    if (frame.type === 'hello') this.hear({ type: 'ready', v: 1, beat: 25_000 })
    if (frame.type === 'sub') this.hear({ type: 'subbed', rev: frame.rev, topics: frame.topics, refused: [], evicted: [] })
    if (frame.type !== 'say') return
    const tell = this.answer(frame)
    if (holdAnswers) holdAnswers.push(tell)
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
  send() {
    uploads.push(this)
  }
  finish(id: string) {
    this.status = 201
    this.responseText = JSON.stringify({ id, duration_ms: 1000 })
    this.onload?.()
  }
}

const target = new EventTarget()
Object.assign(globalThis, {
  __BUILD__: 'test',
  WebSocket: Socket,
  XMLHttpRequest: Upload,
  innerHeight: 800,
  window: Object.assign(target, { innerHeight: 800, location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} } })
})

let known: string | null = 'ann'
let meDown = false
globalThis.fetch = (async (input: string | URL | Request) => {
  const path = String(input)
  if (path.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path.endsWith('/api/me')) {
    if (meDown) throw new TypeError('Failed to fetch')
    return Response.json({ id: '1', name: known, held: [] })
  }
  if (/\/groups\/[^/]+\/messages/.test(path)) return Response.json({})
  if (path.includes('/api/groups/club?')) {
    const answer = roomNow()
    const headers: Record<string, string> = dated ? { date: new Date(Date.now() - ahead).toUTCString() } : {}
    await holdRoom
    if (roomDown) throw new TypeError('Failed to fetch')
    return Response.json(answer, { headers })
  }
  return Response.json([])
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom, reloadMe } = await import('../src/infra/atoms/auth-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { enterRoom, leaveRoom, reloadRoom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { startEvents } = await import('../src/infra/events.ts')
await import('../src/infra/atoms/profile-atoms.ts')

store.set(meAtom, 'ann')
startEvents()

type Room = ReturnType<typeof serverChat>

const settle = (ms = 20) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await settle(10)
  assert.ok(ok(), 'waited too long')
}
const waits = (room: Room) => Math.ceil(Math.max(0, store.get(room.waitAtom) - Date.now()) / 1000)
const lines = () => said.map((one) => `${one.to}: ${one.text}`)
const hear = async (change: Frame) => {
  sockets.at(-1)!.hear({ type: 'group', group: 'club', ...change })
  await settle()
}
const lift = async (who: string) => {
  quiet.delete(who)
  if (!deaf) await hear({ what: 'timeout', who, until: null })
}
const say = async (room: Room, text: string) => {
  room.setDraft('')
  room.setDraft(text)
  await room.send()
  await settle()
}
const now = () => serverSecond(Date.now())
const near = (room: Room, seconds: number) => {
  const left = waits(room)
  assert.ok(Math.abs(left - seconds) <= 1, `counts ${left} s, not ${seconds} s`)
}
const timeoutNow = (who: string, seconds: number) => {
  quiet.set(who, Date.now() + seconds * 1000)
  return hear({ what: 'timeout', who, until: now() + seconds })
}
const cooldownNow = (channel: string, seconds: number) => {
  slow.set(channel, seconds * 1000)
  return hear({ what: 'channel_cooldown', channel, cooldown: seconds })
}
const heldRoom = () => {
  let give = () => {}
  holdRoom = new Promise((done) => (give = done))
  return give
}
const noticed = (room: Room) => store.get(room.noticeAtom)?.words ?? ''
const speak = async (room: Room, text: string) => {
  const before = uploads.length
  room.attach.addVoice(new Blob(['voice']), 1000)
  await until(() => uploads.length === before + 1)
  room.setDraft(text)
  return { upload: uploads.at(-1)!, going: room.send() }
}

async function enter(channel = 'general') {
  enterRoom('club')
  const room = serverChat('club')
  room.showChannel(channel)
  await until(() => store.get(room.phaseAtom) === 'open' && store.get(roomAtom) !== null)
  await settle()
  return room
}

beforeEach(async () => {
  leaveRoom()
  await settle(150)
  for (const map of [slow, spent, quiet]) map.clear()
  roleSlow = 0
  deaf = false
  holdAnswers = null
  holdRoom = null
  roomDown = false
  ahead = 0
  dated = true
  crew = []
  meDown = false
  channels = ['general', 'slow', 'side']
  known = 'ann'
  store.set(meAtom, 'ann')
  said.length = 0
  refused.length = 0
})
after(() => {
  leaveRoom()
  for (const socket of sockets) socket.close()
  setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref()
})

const slowedDown = async () => {
  slow.set('slow', 60_000)
  const room = await enter('slow')
  await say(room, 'one')
  await say(room, 'two')
  assert.equal(refused.at(-1)?.error, 'channel cooldown')
  assert.equal(waits(room), 60)
  return room
}
const timedOut = async (ms = 3_600_000, channel = 'general') => {
  quiet.set('ann', Date.now() + ms)
  const room = await enter(channel)
  await say(room, 'hush')
  assert.equal(refused.at(-1)?.error, 'timed out')
  assert.equal(waits(room), Math.ceil(ms / 1000))
  room.setDraft('')
  return room
}

test('a cooldown in one channel leaves the others free', async () => {
  const room = await slowedDown()
  room.showChannel('general')
  assert.equal(waits(room), 0)
  await say(room, 'hello')
  assert.deepEqual(lines(), ['slow: one', 'general: hello'])
  assert.equal(store.get(room.draftAtom), '')
})

test('a cooldown still counts when its channel is opened again', async () => {
  const room = await slowedDown()
  room.showChannel('general')
  room.showChannel('slow')
  assert.equal(waits(room), 60)
  await say(room, 'too soon')
  assert.deepEqual(lines(), ['slow: one'])
  assert.equal(refused.length, 1, 'the page holds it without asking')
})

test('a cooldown answered after moving on stays with the channel the line was for', async () => {
  slow.set('slow', 60_000)
  const room = await enter('slow')
  await say(room, 'one')
  holdAnswers = []
  await say(room, 'two')
  room.showChannel('general')
  const shook = store.get(room.shakeAtom)
  for (const tell of holdAnswers.splice(0)) tell()
  holdAnswers = null
  await settle()
  assert.equal(waits(room), 0)
  assert.equal(store.get(room.shakeAtom), shook)
  await say(room, 'free')
  assert.deepEqual(lines(), ['slow: one', 'general: free'])
  room.showChannel('slow')
  assert.equal(waits(room), 60)
  assert.equal(store.get(room.draftAtom), 'two')
})

test('a renamed channel keeps its wait, and its old name is free', async () => {
  const room = await slowedDown()
  channels = ['general', 'calm', 'side']
  await hear({ what: 'channel_renamed', channel: 'slow', name: 'calm' })
  assert.equal(store.get(room.channelAtom), 'calm')
  assert.equal(waits(room), 60)
  room.showChannel('general')
  assert.equal(waits(room), 0)
  room.showChannel('calm')
  assert.equal(waits(room), 60)
  room.showChannel('slow')
  assert.equal(waits(room), 0)
})

test('a channel deleted and made again does not start with the old wait', async () => {
  const room = await slowedDown()
  room.showChannel('general')
  await hear({ what: 'unchannel', channel: 'slow' })
  room.showChannel('slow')
  assert.equal(waits(room), 0)
})

test('a role cooldown and a timeout hold every channel', async () => {
  roleSlow = 30_000
  const room = await enter()
  await say(room, 'one')
  await say(room, 'two')
  assert.equal(refused.at(-1)?.error, 'cooldown')
  room.showChannel('side')
  assert.equal(waits(room), 30)
  leaveRoom()
  await settle(150)
  roleSlow = 0
  const again = await timedOut()
  again.showChannel('side')
  assert.equal(waits(again), 3600)
})

test('three quick lines hold every channel, as before', async () => {
  const room = await enter()
  for (const text of ['1', '2', '3', '4']) await say(room, text)
  assert.equal(said.length, 3)
  room.showChannel('side')
  assert.ok(waits(room) > 0)
})

test('a lifted timeout stops counting and the next line goes out', async () => {
  const room = await timedOut()
  await lift('ann')
  assert.equal(waits(room), 0)
  await say(room, 'back')
  assert.deepEqual(lines(), ['general: back'])
})

test('a timeout lifted for someone else, or one just set, changes nothing here', async () => {
  const room = await timedOut()
  await hear({ what: 'timeout', who: 'cat', until: null })
  await hear({ what: 'timeout', who: 'ann', until: serverSecond(quiet.get('ann')!) })
  assert.equal(waits(room), 3600)
})

test('lifting a timeout leaves a cooldown running', async () => {
  const room = await slowedDown()
  quiet.set('ann', Date.now() + 3_600_000)
  room.showChannel('side')
  await say(room, 'hush')
  assert.equal(waits(room), 3600)
  room.showChannel('slow')
  await lift('ann')
  assert.equal(waits(room), 60)
  room.showChannel('general')
  assert.equal(waits(room), 0)
})

test('a timeout lifted while the page was cut off stops counting once the room is read again', async () => {
  const room = await timedOut()
  deaf = true
  await reloadRoom()
  assert.equal(waits(room), 3600, 'still timed out')
  await lift('ann')
  assert.equal(waits(room), 3600)
  await reloadRoom()
  assert.equal(waits(room), 0)
})

test('a room read before the timeout does not end it', async () => {
  const room = await enter()
  let give = () => {}
  holdRoom = new Promise((done) => (give = done))
  const reading = reloadRoom()
  await settle()
  quiet.set('ann', Date.now() + 3_600_000)
  await say(room, 'hush')
  assert.equal(waits(room), 3600)
  give()
  await reading
  assert.equal(waits(room), 3600)
})

test('the server still has the last word after a timeout is lifted', async () => {
  const room = await timedOut()
  await lift('ann')
  quiet.set('ann', Date.now() + 120_000)
  await until(() => store.get(room.draftAtom) === 'hush')
  await room.send()
  await settle()
  assert.ok(waits(room) > 115 && waits(room) <= 120)
  assert.deepEqual(lines(), [])
  await until(() => store.get(room.draftAtom) === 'hush')
})

test('lines held back by a timeout go out at once when it is lifted, in order and once', async () => {
  const room = await timedOut(9000)
  const first = await speak(room, 'first')
  room.showChannel('side')
  room.showChannel('general')
  room.showChannel('side')
  first.upload.finish('v1')
  await settle(50)
  assert.deepEqual(lines(), [])
  room.showChannel('general')
  const second = await speak(room, 'second')
  room.showChannel('side')
  second.upload.finish('v2')
  await settle(50)
  assert.deepEqual(lines(), [])
  await lift('ann')
  assert.deepEqual(lines(), ['general: first', 'general: second'])
  await Promise.all([first.going, second.going])
  await settle(100)
  assert.deepEqual(lines(), ['general: first', 'general: second'])
})

test('a line typed right after the lift goes out behind the one held back', async () => {
  const room = await timedOut(9000)
  const held = await speak(room, 'held')
  room.showChannel('side')
  held.upload.finish('v4')
  await settle(50)
  room.showChannel('general')
  room.setDraft('typed after')
  quiet.delete('ann')
  sockets.at(-1)!.hear({ type: 'group', group: 'club', what: 'timeout', who: 'ann', until: null })
  await room.send()
  await held.going
  await settle(50)
  assert.deepEqual(lines(), ['general: held', 'general: typed after'])
})

test('a held back line waits for its own channel only', async () => {
  const room = await enter('slow')
  slow.set('slow', 2000)
  await say(room, 'one')
  await say(room, 'two')
  assert.equal(waits(room), 2)
  room.setDraft('')
  const held = await speak(room, 'held')
  room.showChannel('general')
  held.upload.finish('v3')
  await settle()
  await say(room, 'free')
  assert.deepEqual(lines(), ['slow: one', 'general: free'])
  await held.going
  await settle()
  assert.deepEqual(lines(), ['slow: one', 'general: free', 'slow: held'])
})

for (const [what, next] of [
  ['switching accounts', 'cat'],
  ['signing out', null]
] as const) {
  test(`after ${what} nobody sees the last account's wait`, async () => {
    const room = await slowedDown()
    store.set(meAtom, next)
    const again = room.join()
    assert.equal(waits(room), 0)
    await settle(50)
    assert.equal(waits(room), 0)
    if (next) {
      await until(() => store.get(room.phaseAtom) === 'open')
      room.setDraft('')
      await say(room, 'from cat')
      assert.deepEqual(said.at(-1), { from: 'cat', to: 'slow', text: 'from cat' })
    }
    store.set(meAtom, 'ann')
    const home = room.join()
    again()
    await until(() => store.get(room.phaseAtom) === 'open')
    room.setDraft('')
    await say(room, 'ann again')
    assert.ok(waits(room) > 50, 'her own cooldown still runs')
    assert.deepEqual(said.filter((one) => one.text === 'ann again'), [])
    home()
  })

  test(`an answer still on its way at ${what} holds nobody else`, async () => {
    slow.set('slow', 60_000)
    const room = await enter('slow')
    await say(room, 'one')
    holdAnswers = []
    await say(room, 'two')
    store.set(meAtom, next)
    const again = room.join()
    for (const tell of holdAnswers.splice(0)) tell()
    holdAnswers = null
    await settle(50)
    assert.equal(waits(room), 0)
    again()
  })
}

test('the wait stays while the page asks who it is, and when that fails', async () => {
  const room = await slowedDown()
  store.set(meAtom, undefined)
  assert.equal(waits(room), 60)
  meDown = true
  await reloadMe().catch(() => undefined)
  await settle(50)
  if (store.get(meAtom) === null) assert.equal(waits(room), 0)
  meDown = false
  store.set(meAtom, 'ann')
  assert.equal(waits(room), 60)
})

test('the wait follows its account through a rename', async () => {
  const room = await slowedDown()
  await until(() => sockets.at(-1)!.readyState === 1)
  known = 'anna'
  sockets.at(-1)!.hear({ type: 'renamed', name: 'ann', to: 'anna' })
  await until(() => store.get(meAtom) === 'anna')
  assert.ok(waits(room) > 50)
})

test('a timeout made shorter counts the new time, and the next line goes out after it', async () => {
  const room = await timedOut()
  await timeoutNow('ann', 60)
  near(room, 60)
  await timeoutNow('ann', 1)
  await until(() => waits(room) === 0)
  await until(() => Date.now() > quiet.get('ann')!)
  await say(room, 'back')
  assert.deepEqual(lines(), ['general: back'])
  assert.equal(refused.length, 1)
})

test('a timeout made longer counts the new time', async () => {
  const room = await timedOut(60_000)
  await timeoutNow('ann', 600)
  near(room, 600)
})

test("someone else's shorter timeout changes nothing here", async () => {
  const room = await timedOut()
  await timeoutNow('cat', 60)
  assert.equal(waits(room), 3600)
})

test('a timeout made shorter while the page was cut off counts the new time once the room is read again', async () => {
  const room = await timedOut()
  quiet.set('ann', Date.now() + 60_000)
  await reloadRoom()
  near(room, 60)
})

test('a room read before the timeout was made shorter does not bring the old time back', async () => {
  const room = await timedOut()
  const give = heldRoom()
  const reading = reloadRoom()
  await settle()
  await timeoutNow('ann', 60)
  give()
  await reading
  near(room, 60)
})

test('a channel cooldown switched off stops counting, and the next line goes out', async () => {
  const room = await slowedDown()
  await cooldownNow('slow', 0)
  assert.equal(waits(room), 0)
  await say(room, 'now')
  assert.deepEqual(lines(), ['slow: one', 'slow: now'])
  assert.equal(refused.length, 1)
})

test('a channel cooldown switched off leaves another channel waiting', async () => {
  slow.set('side', 60_000)
  spent.set('cdc:side:ann', Date.now() + 60_000)
  const room = await slowedDown()
  room.showChannel('side')
  await say(room, 'three')
  assert.equal(waits(room), 60)
  await cooldownNow('slow', 0)
  assert.equal(waits(room), 60)
  room.showChannel('slow')
  assert.equal(waits(room), 0)
})

test('a channel cooldown made shorter is the longest wait left, and the server still has the last word', async () => {
  const room = await slowedDown()
  await cooldownNow('slow', 1)
  assert.equal(waits(room), 1)
  await until(() => waits(room) === 0)
  room.setDraft('')
  await say(room, 'now')
  assert.equal(refused.length, 2)
  assert.ok(waits(room) > 50, 'the wait the server gave')
})

test('a channel cooldown made longer leaves the running wait as it is', async () => {
  const room = await slowedDown()
  await cooldownNow('slow', 300)
  assert.equal(waits(room), 60)
  await reloadRoom()
  assert.equal(waits(room), 60)
})

test('a channel cooldown switched off while the page was cut off stops counting once the room is read again', async () => {
  const room = await slowedDown()
  await reloadRoom()
  assert.equal(waits(room), 60)
  slow.delete('slow')
  roomDown = true
  await reloadRoom()
  assert.equal(waits(room), 60, 'the room was not read')
  roomDown = false
  await reloadRoom()
  assert.equal(waits(room), 0)
})

test('a room read before the channel had a cooldown does not end its wait', async () => {
  const room = await enter('slow')
  const give = heldRoom()
  const reading = reloadRoom()
  await settle()
  await cooldownNow('slow', 60)
  await say(room, 'one')
  await say(room, 'two')
  assert.equal(waits(room), 60)
  give()
  await reading
  assert.equal(waits(room), 60)
})

test('a role cooldown switched off stops counting, a role cooldown still on does not', async () => {
  roleSlow = 60_000
  crew = ['ann']
  const room = await enter()
  await say(room, 'one')
  await say(room, 'two')
  assert.equal(refused.at(-1)?.error, 'cooldown')
  await reloadRoom()
  assert.equal(waits(room), 60)
  roleSlow = 0
  const { channels: _, ...role } = crewRole()
  await hear({ what: 'role', role, channels_changed: false })
  await settle(50)
  assert.equal(waits(room), 0)
  await say(room, 'now')
  assert.deepEqual(lines(), ['general: one', 'general: now'])
})

test('a role cooldown made shorter is the longest wait left', async () => {
  roleSlow = 60_000
  crew = ['ann']
  const room = await enter()
  await say(room, 'one')
  await say(room, 'two')
  assert.equal(waits(room), 60)
  roleSlow = 5000
  await reloadRoom()
  assert.equal(waits(room), 5)
})

test('three quick lines still hold when no cooldown is on', async () => {
  const room = await enter()
  for (const text of ['1', '2', '3', '4']) await say(room, text)
  assert.ok(waits(room) > 0)
  await cooldownNow('general', 0)
  await reloadRoom()
  assert.ok(waits(room) > 0)
})

test('a channel cooldown is told in its own channel only', async () => {
  slow.set('slow', 60_000)
  const room = await enter('slow')
  await say(room, 'one')
  holdAnswers = []
  await say(room, 'two')
  room.showChannel('general')
  for (const tell of holdAnswers.splice(0)) tell()
  holdAnswers = null
  await settle()
  assert.equal(noticed(room), '')
  room.showChannel('slow')
  assert.equal(noticed(room), '')
  assert.equal(waits(room), 60)
})

test('a channel cooldown told in its channel does not follow into the next one', async () => {
  const room = await slowedDown()
  assert.match(noticed(room), /channel has a cooldown/)
  room.showChannel('general')
  assert.equal(noticed(room), '')
})

test('a timeout is told wherever you are, it holds every channel', async () => {
  const room = await enter()
  quiet.set('ann', Date.now() + 3_600_000)
  holdAnswers = []
  await say(room, 'hush')
  room.showChannel('side')
  for (const tell of holdAnswers.splice(0)) tell()
  holdAnswers = null
  await settle()
  assert.match(noticed(room), /timed out/)
  room.showChannel('slow')
  assert.match(noticed(room), /timed out/)
})

for (const [what, next] of [
  ['switching accounts', 'cat'],
  ['signing out', null]
] as const) {
  test(`after ${what} a room read or a new timeout still on its way gives nobody else a wait`, async () => {
    const room = await timedOut()
    const give = heldRoom()
    quiet.set('ann', Date.now() + 60_000)
    const reading = reloadRoom()
    await settle()
    store.set(meAtom, next)
    const again = room.join()
    assert.equal(waits(room), 0)
    await timeoutNow('ann', 120)
    if (next) await hear({ what: 'timeout', who: next, until: now() + 300 })
    assert.equal(waits(room), 0)
    give()
    await reading
    assert.equal(waits(room), 0)
    again()
  })
}

test("another account's news leaves the last account's wait alone, also when the room cannot be read", async () => {
  const room = await timedOut()
  store.set(meAtom, 'cat')
  await hear({ what: 'timeout', who: 'cat', until: null })
  roomDown = true
  await reloadRoom()
  assert.equal(waits(room), 0)
  store.set(meAtom, 'ann')
  assert.equal(waits(room), 3600)
})

for (const [clock, ms] of [
  ['5 minutes ahead', 300_000],
  ['5 minutes behind', -300_000],
  ['3 seconds ahead', 3000],
  ['3 seconds behind', -3000],
  ['a day ahead', 86_400_000]
] as const) {
  test(`with the device clock ${clock}, an unchanged timeout keeps its wait`, async () => {
    ahead = ms
    const room = await timedOut(60_000)
    await reloadRoom()
    near(room, 60)
    await hear({ what: 'timeout', who: 'ann', until: serverSecond(quiet.get('ann')!) })
    near(room, 60)
    await reloadRoom()
    near(room, 60)
    assert.equal(refused.length, 1)
  })

  test(`with the device clock ${clock}, a timeout made shorter or longer counts the new time`, async () => {
    ahead = ms
    const room = await timedOut(600_000)
    await timeoutNow('ann', 60)
    near(room, 60)
    await timeoutNow('ann', 1200)
    near(room, 1200)
    await lift('ann')
    assert.equal(waits(room), 0)
  })

  test(`with the device clock ${clock}, a timeout changed while the page was cut off counts the new time once the room is read again`, async () => {
    ahead = ms
    const room = await timedOut(600_000)
    quiet.set('ann', Date.now() + 60_000)
    await reloadRoom()
    near(room, 60)
    quiet.set('ann', Date.now() + 1_200_000)
    await reloadRoom()
    near(room, 1200)
    quiet.delete('ann')
    await reloadRoom()
    assert.equal(waits(room), 0)
  })
}

test('two clocks that move apart while the page is open are measured again by the next room read', async () => {
  ahead = 300_000
  const room = await timedOut(600_000)
  ahead = 0
  await reloadRoom()
  near(room, 600)
  await timeoutNow('ann', 60)
  near(room, 60)
})

test('a slow room read keeps an unchanged timeout', async () => {
  ahead = 300_000
  const room = await timedOut(60_000)
  const give = heldRoom()
  const reading = reloadRoom()
  await settle(2500)
  give()
  await reading
  near(room, 58)
})

test('with no server time to go by, the page asks the server instead of holding a line too long', async () => {
  ahead = -300_000
  dated = false
  const room = await timedOut(60_000)
  await reloadRoom()
  assert.equal(waits(room), 0)
  await say(room, 'still out')
  assert.equal(refused.length, 2)
  near(room, 60)
  assert.deepEqual(lines(), [])
})
