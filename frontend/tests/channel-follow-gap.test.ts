import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>
type Line = { id: string; from: string; text: string; [key: string]: unknown }
type Made = { name: string; uid: string; kind: string; lines: Line[] }

const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
const localStorage = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }
Object.assign(globalThis, { window: globalThis, document: page, localStorage, innerHeight: 800, __BUILD__: 'b1', location: new URL('http://local/groups/club') })
Object.assign(globalThis, { addEventListener: () => undefined, removeEventListener: () => undefined })

let topics: string[] = []
let rev = 0
let follows = 0
let says: { rid: string; ask: Frame }[] = []
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: { kind: string; topics?: string[]; rid?: string; ask?: Frame }) {
    if (msg.kind === 'set') topics = msg.topics ?? []
    if (msg.kind === 'fresh') follows++
    if (msg.kind === 'ask') says.push({ rid: msg.rid!, ask: msg.ask! })
  }
}
Object.assign(globalThis, { SharedWorker: class { port = port } })

const PERMS = { appearance: false, roles: false, channels: true, kick: false, ban: false }
let made = 0
let channels: Made[] = []
let who: string | null = 'ann'
let down = false
let asked = 0
let gates: { url: string; go: () => void }[] | null = null

const lineOf = (text: string, from = 'bob'): Line => ({ id: `${++made}-0`, from, text, at: made, verified: true, groups: [], avatar: null, images: [] })
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function reply(path: string): Response {
  if (path === '/api/me') return who ? respond({ name: who }) : respond({ error: 'not logged in' }, 401)
  if (path.endsWith('/messages')) return down ? respond({ error: 'down' }, 503) : respond(Object.fromEntries(channels.filter((one) => one.kind === 'text').map((one) => [one.name, one.lines])))
  if (path.startsWith('/chat/')) return respond({ lines: [] })
  if (/^\/api\/groups\/\w+$/.test(path))
    return respond({
      name: 'club', badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name', perms: PERMS, roles: [],
      channels: channels.map(({ name, uid, kind }) => ({ name, uid, kind, about: '', home: name === 'general', can_delete: name !== 'general' })), roster: [], roster_next: null, holders: {}
    })
  return respond({})
}

globalThis.fetch = (async (input: string | URL) => {
  const path = decodeURIComponent(new URL(String(input), 'http://local').pathname)
  if (path.endsWith('/messages')) asked++
  const said = reply(path)
  if (gates && path.startsWith('/api/groups/club')) await new Promise<void>((go) => gates!.push({ url: path, go }))
  return said
}) as typeof fetch

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 })
const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom, reloadRoom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { reconnectChat, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done))
}
const wait = async (ms: number) => {
  mock.timers.tick(ms)
  await settle()
}
const hear = async (frame: object) => {
  port.onmessage?.({ data: { kind: 'frame', frame } })
  await settle()
}
const subbed = () => hear({ type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] })
const link = async (on: boolean) => {
  port.onmessage?.({ data: { kind: 'phase', phase: on ? 'open' : 'closed' } })
  if (on) await subbed()
}
const tell = (fact: Frame) => hear({ type: 'group', group: 'club', ...fact })
const chat = () => serverChat('club')
const texts = () => store.get(chat().visibleLinesAtom).map((line) => line.text)
const find = (name: string) => channels.find((one) => one.name === name)!
const add = (name: string, texts: string[] = [], kind = 'text') => channels.push({ name, uid: `u${++made}`, kind, lines: texts.map((text) => lineOf(text)) })
const unheard = (name: string, text: string, from = 'bob') => {
  const line = lineOf(text, from)
  find(name).lines.push(line)
  return line
}
const say = async (name: string, text: string) => {
  const line = unheard(name, text)
  await hear({ type: 'message', topic: `chat:club/${name}`, ...line })
}
const rename = (from = 'plans', to = 'calm') => {
  find(from).name = to
  return tell({ what: 'channel_renamed', channel: from, name: to })
}
const make = (name: string, kind = 'text') => {
  add(name, [], kind)
  return tell({ what: 'channel', channel: { name, uid: find(name).uid, about: '', home: false, made_by: 'ann', cooldown: 0, kind } })
}
const release = async () => {
  const open = gates ?? []
  gates = null
  for (const one of open) one.go()
  await settle()
}

const SPREAD_MS = 2_500

startEvents()
after(() => {
  leaveRoom()
  setImmediate(() => process.exit())
})

beforeEach(async () => {
  who = 'ann'
  channels = []
  add('general', ['hello'])
  add('plans', ['one', 'two'])
  store.set(meAtom, 'ann')
  enterRoom('club')
  chat().showChannel('plans')
  await settle()
  await link(true)
  await wait(SPREAD_MS)
  assert.deepEqual(texts(), ['one', 'two'])
  asked = 0
  follows = 0
  says = []
})
afterEach(async () => {
  down = false
  await release()
  leaveRoom()
  await wait(1_000)
})

test('a line written while the page follows a renamed channel shows', async () => {
  await rename()
  unheard('calm', 'in the gap')
  await subbed()
  await say('calm', 'after it')
  await wait(SPREAD_MS)
  assert.deepEqual(texts(), ['one', 'two', 'in the gap', 'after it'])
  assert.equal(asked, 1)
})

test('a line deleted while the page follows a renamed channel goes', async () => {
  await rename()
  find('calm').lines.pop()
  await subbed()
  await wait(SPREAD_MS)
  assert.deepEqual(texts(), ['one'])
  assert.equal(asked, 1)
})

test('the first line of a new channel shows', async () => {
  await make('fresh')
  unheard('fresh', 'first')
  await subbed()
  await wait(SPREAD_MS)
  chat().showChannel('fresh')
  assert.deepEqual(texts(), ['first'])
  assert.equal(asked, 1)
})

test('a rename heard before the group is loaded is followed too', async () => {
  leaveRoom()
  await wait(1_000)
  gates = []
  enterRoom('club')
  chat().showChannel('plans')
  await subbed()
  follows = 0
  await rename()
  await release()
  chat().showChannel('calm')
  unheard('calm', 'in the gap')
  await subbed()
  await wait(SPREAD_MS)
  assert.ok(follows > 0, 'the server is asked for the new name')
  assert.deepEqual(texts(), ['one', 'two', 'in the gap'])
})

test('a rename the group already knows when it is heard is followed too', async () => {
  find('plans').name = 'calm'
  await reloadRoom()
  await settle()
  chat().showChannel('calm')
  await subbed()
  await wait(SPREAD_MS)
  follows = 0
  await tell({ what: 'channel_renamed', channel: 'plans', name: 'calm' })
  unheard('calm', 'in the gap')
  await subbed()
  await wait(SPREAD_MS)
  assert.ok(follows > 0, 'the server is asked for the new name')
  assert.deepEqual(texts(), ['one', 'two', 'in the gap'])
})

test('nothing is asked before the server follows, and pages do not ask at once', async () => {
  const at: number[] = []
  for (const [i, random] of [0, 0.5, 0.999].entries()) {
    const rolled = mock.method(Math, 'random', () => random)
    asked = 0
    await rename(['plans', 'a', 'b'][i], ['a', 'b', 'c'][i])
    await wait(5_000)
    assert.equal(asked, 0)
    await subbed()
    let ms = 0
    for (; asked === 0 && ms < 5_000; ms += 100) await wait(100)
    at.push(ms)
    rolled.mock.restore()
  }
  assert.deepEqual(at, [500, 1500, 2500])
})

test('renames in a row ask once, and a set with no rename asks nothing', async () => {
  await rename('plans', 'a')
  await subbed()
  await rename('a', 'b')
  await subbed()
  await rename('b', 'calm')
  await subbed()
  await wait(60_000)
  assert.equal(asked, 1)
  await subbed()
  await wait(60_000)
  assert.equal(asked, 1)
})

test('a voice channel made or renamed asks nothing', async () => {
  await make('talk', 'voice')
  await rename('talk', 'lounge')
  await subbed()
  await wait(60_000)
  assert.equal(asked, 0)
})

test('a dropped link asks once for both', async () => {
  await rename()
  await subbed()
  await link(false)
  unheard('calm', 'in the gap')
  await link(true)
  await wait(60_000)
  assert.deepEqual(texts(), ['one', 'two', 'in the gap'])
  assert.equal(asked, 1)
})

test('a link dropped before the server follows asks once for both', async () => {
  await rename()
  await link(false)
  unheard('calm', 'in the gap')
  await link(true)
  await wait(60_000)
  assert.deepEqual(texts(), ['one', 'two', 'in the gap'])
  assert.equal(asked, 1)
})

test('a page that left the group asks nothing', async () => {
  await rename()
  await subbed()
  leaveRoom()
  await wait(200)
  await wait(60_000)
  assert.equal(asked, 0)
})

test('a check that fails is asked again', async () => {
  await rename()
  unheard('calm', 'in the gap')
  await subbed()
  down = true
  await wait(SPREAD_MS)
  assert.deepEqual(texts(), ['one', 'two'])
  down = false
  await wait(60_000)
  assert.deepEqual(texts(), ['one', 'two', 'in the gap'])
})

test('someone reading further up stays there and counts each missed line once', async () => {
  chat().setFollowing(false)
  chat().takeScrollPlan()
  await rename()
  unheard('calm', 'in the gap')
  await subbed()
  await say('calm', 'after it')
  assert.equal(store.get(chat().behindAtom), 1)
  await wait(SPREAD_MS)
  assert.deepEqual(texts(), ['one', 'two', 'in the gap', 'after it'])
  assert.equal(store.get(chat().behindAtom), 2)
  assert.equal(chat().takeScrollPlan(), null)
  assert.equal(store.get(chat().pausedAtom), true)
})

const send = async (text: string) => {
  chat().setDraft(text)
  void chat().send()
  await settle()
  return says.at(-1)!
}
const answer = async (rid: string, said: Frame) => {
  port.onmessage?.({ data: { kind: 'answer', rid, answer: { rid, ...said } } })
  await settle()
}
const pending = () => store.get(chat().pendingAtom).map((line) => line.text)

test('an own line whose echo was lost in the gap shows once and is not sending any more', async () => {
  const { rid } = await send('mine')
  const line = unheard('plans', 'mine', 'ann')
  await answer(rid, { type: 'ack', id: line.id })
  assert.deepEqual(pending(), ['mine'])
  await rename()
  await subbed()
  await wait(SPREAD_MS)
  assert.deepEqual(texts(), ['one', 'two', 'mine'])
  assert.deepEqual(pending(), [])
})

test('an own line still on its way stays, and a late echo takes no other line of the same words', async () => {
  const first = await send('mine')
  const line = unheard('plans', 'mine', 'ann')
  await answer(first.rid, { type: 'ack', id: line.id })
  await rename()
  await subbed()
  const second = await send('mine')
  await wait(SPREAD_MS)
  assert.deepEqual(texts(), ['one', 'two', 'mine', 'mine'])
  await hear({ type: 'message', topic: 'chat:club/calm', ...line })
  assert.deepEqual(pending(), ['mine'])
  await answer(second.rid, { type: 'nack', error: 'chat is busy, try again' })
  assert.equal(store.get(chat().draftAtom), 'mine')
})

const HIDDEN = 'only for ann'
for (const [what, next] of [
  ['signing out', null],
  ['switching to another account', 'cat']
] as const)
  for (const when of ['before the check', 'with the check running', 'with the check failing'])
    test(`${what} ${when} shows nothing of the old account`, async () => {
      await rename()
      await subbed()
      const kept = find('calm').lines
      find('calm').lines = [...kept, lineOf(HIDDEN)]
      if (when !== 'before the check') {
        if (when === 'with the check failing') down = true
        else gates = []
        await wait(SPREAD_MS)
        assert.equal(asked, 1)
      }
      const old = gates ?? []
      gates = null
      find('calm').lines = kept
      who = next
      store.set(meAtom, next)
      reconnectChat()
      down = false
      await settle()
      for (const one of old) one.go()
      await settle()
      await wait(60_000)
      assert.ok(!texts().includes(HIDDEN))
      assert.deepEqual(texts(), ['one', 'two'])
      assert.ok(store.get(roomAtom))
    })
