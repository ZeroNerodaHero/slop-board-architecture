import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, afterEach, beforeEach, test } from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    const found = next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
    const tab = context.parentURL?.match(/\?tab=\w+$/)?.[0]
    return tab && found.url.includes('/frontend/src/') && !found.url.includes('?') ? { ...found, url: found.url + tab } : found
  },
  load(url, context, next) {
    if (/\/ChatEmbeds\.tsx/.test(url)) return { format: 'module', source: 'export const embedOf = () => null', shortCircuit: true }
    return next(url, context)
  }
})

await import('./alias.ts')

type Frame = Record<string, unknown>
type Made = { name: string; uid: string; lines: Frame[] }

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

let topics: string[] = []
let rev = 0
const port = {
  onmessage: null as ((e: { data: object }) => void) | null,
  start() {},
  close() {},
  postMessage(msg: { kind: string; topics?: string[] }) {
    if (msg.kind === 'set') topics = msg.topics ?? []
  }
}
Object.assign(globalThis, { SharedWorker: class { port = port } })
const hear = (frame: object) => port.onmessage?.({ data: { kind: 'frame', frame } })
function link(on: boolean) {
  port.onmessage?.({ data: { kind: 'phase', phase: on ? 'open' : 'closed' } })
  if (on) hear({ type: 'subbed', rev: ++rev, topics, refused: [], evicted: [] })
}

const PERMS = { appearance: false, roles: false, channels: true, kick: false, ban: false }
const lineOf = (n: number, text: string) => ({ id: `${n}-0`, from: 'bob', text, at: n, verified: true, groups: [], avatar: null, images: [] })

let made = 0
let channels: Made[] = []
let hidden = new Set<string>()
let shield: Frame | null = null
let gate: Promise<void> | null = null
const seen = () => channels.filter((one) => !hidden.has(one.name))
const respond = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

globalThis.fetch = (async (input: string | URL) => {
  const said = reply(new URL(String(input), 'http://local'))
  if (!/^\/api\/groups\/\w+\?/.test(String(input))) await gate
  return said
}) as typeof fetch

function reply(url: URL): Response {
  const path = decodeURIComponent(url.pathname)
  if (path === '/api/me') return respond({ name: 'ann' })
  if (/^\/api\/groups\/\w+$/.test(path))
    return respond({
      name: path.split('/')[3], badge: 'clb', color: '#f2cc60', about: '', members: 1, mine: true, owner: false, icon: null, banner: null, member_order: 'name',
      perms: PERMS, roles: [], channels: seen().map(({ name, uid }) => ({ name, uid, about: '', home: name === 'general', can_delete: name !== 'general' })), roster: [], roster_next: null, holders: {}, shield
    })
  if (path.endsWith('/sealed')) return respond({ lines: channels.find((one) => one.name === path.split('/')[5])?.lines ?? [], next: null })
  if (path.endsWith('/messages')) {
    return respond(Object.fromEntries(seen().map((one) => [one.name, one.lines.filter((line) => !line.sealed)])))
  }
  const found = /^\/chat\/\w+\/(\w+)\/(around|search|before)/.exec(path)
  const lines = channels.find((one) => one.name === found?.[1])?.lines ?? []
  if (found?.[2] === 'around') return respond({ lines: lines.slice(0, 2) })
  if (found?.[2] === 'search') return respond({ lines })
  return respond({ lines: [] })
}

const { startEvents } = await import('../src/infra/events.ts')
const { enterRoom, leaveRoom, reloadLines, reloadRoom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
await import('../src/infra/atoms/shield-group-atoms.ts')

const settle = (ms = 25) => new Promise((done) => setTimeout(done, ms))
let server = ''
let rooms = 0
const chat = () => serverChat(server)
const texts = () => store.get(chat().visibleLinesAtom).map((line) => line.text)
const tell = async (fact: Frame) => {
  hear({ type: 'group', group: server, ...fact })
  await settle()
}
const add = (name: string, ...lines: string[]) => {
  const one = { name, uid: `u${++made}`, lines: lines.map((text, i) => lineOf(made * 1000 + i, text)) }
  channels.push(one)
  return one
}
const remove = (name: string) => (channels = channels.filter((one) => one.name !== name))
const deleted = (name: string) => {
  remove(name)
  return tell({ what: 'unchannel', channel: name })
}
const told = (name: string, uid?: string) => tell({ what: 'channel', channel: { name, about: '', home: false, made_by: 'ann', cooldown: 0, kind: 'text', ...(uid ? { uid } : {}) } })
const remade = (name: string) => told(name, add(name).uid)
const say = async (name: string, text: string) => {
  const line = lineOf(++made * 1000, text)
  channels.find((one) => one.name === name)!.lines.push(line)
  hear({ type: 'message', topic: `chat:${server}/${name}`, ...line })
  await settle()
}
const cut = async (meanwhile: () => void) => {
  link(false)
  meanwhile()
  link(true)
  await settle()
}

const onTheWay = async (ask: () => unknown, meanwhile: () => Promise<void>) => {
  let free = () => {}
  gate = new Promise((done) => (free = done))
  const asked = ask()
  await settle()
  await meanwhile()
  gate = null
  free()
  await asked
  await settle()
}

store.set(meAtom, 'ann')
startEvents()
link(true)

beforeEach(async () => {
  hidden = new Set()
  shield = null
  channels = []
  add('general', 'hello')
  add('memes', 'old one', 'old two', 'old three')
  server = `club${++rooms}`
  enterRoom(server)
  chat().showChannel('memes')
  link(true)
  await settle()
  assert.deepEqual(texts(), ['old one', 'old two', 'old three'])
})
afterEach(async () => {
  leaveRoom()
  await settle(130)
})
after(() => setTimeout(() => process.exit(), 200))

test('a channel deleted and made again is empty for someone who has it open', async () => {
  await deleted('memes')
  assert.deepEqual(texts(), [])
  await remade('memes')
  assert.deepEqual(texts(), [])
  await say('memes', 'new one')
  assert.deepEqual(texts(), ['new one'])
  chat().showChannel('general')
  assert.deepEqual(texts(), ['hello'])
  chat().showChannel('memes')
  assert.deepEqual(texts(), ['new one'])
})

test('moving on after the delete does not store the old lines', async () => {
  await deleted('memes')
  chat().showChannel('general')
  assert.deepEqual(texts(), ['hello'])
  await remade('memes')
  chat().showChannel('memes')
  assert.deepEqual(texts(), [])
})

test('deleted while an old line is open: the way back to the newest ones brings nothing back', async () => {
  const first = store.get(chat().linesAtom)[0]!.id
  store.set(chat().linesAtom, store.get(chat().linesAtom).slice(1))
  assert.equal(await chat().openLine(first), true)
  assert.equal(store.get(chat().pinnedAtom), true)
  await deleted('memes')
  chat().backToLatest()
  assert.deepEqual(texts(), [])
  assert.equal(store.get(chat().pinnedAtom), false)
  assert.equal(store.get(chat().pausedAtom), false)
})

test('found lines and the quoted line of a deleted channel go too, the words in the box stay', async () => {
  await chat().search('old')
  chat().setReply(store.get(chat().linesAtom)[0]!)
  chat().setDraft('my words')
  await deleted('memes')
  assert.equal(store.get(chat().resultsAtom), null)
  assert.equal(store.get(chat().replyAtom), null)
  assert.equal(store.get(chat().draftAtom), 'my words')
  await remade('memes')
  assert.equal(store.get(chat().draftAtom), 'my words')
})

for (const [what, ask] of [
  ['the newest lines', () => reloadLines()],
  ['a found line', () => chat().openLine('1-0')],
  ['a search', () => chat().search('old')]
] as const)
  test(`${what} asked for before the delete and answered after it bring nothing back`, async () => {
    await onTheWay(ask, async () => {
      await deleted('memes')
      await remade('memes')
    })
    assert.deepEqual(texts(), [])
    assert.deepEqual(store.get(chat().resultsAtom) ?? [], [])
    await say('memes', 'new one')
    assert.deepEqual(texts(), ['new one'])
  })

test('another channel deleted leaves the open one alone', async () => {
  chat().showChannel('general')
  chat().setDraft('my words')
  await deleted('memes')
  assert.deepEqual(texts(), ['hello'])
  assert.equal(store.get(chat().draftAtom), 'my words')
})

test('deleted and made again while the link was down: the old lines go, the new ones show', async () => {
  await cut(() => {
    remove('memes')
    add('memes', 'new one')
  })
  assert.deepEqual(texts(), ['new one'])
})

test('deleted while the link was down and made again after it: no old lines', async () => {
  await cut(() => remove('memes'))
  await remade('memes')
  assert.deepEqual(texts(), [])
})

test('a closed channel deleted and made again while the link was down shows only the new lines', async () => {
  chat().showChannel('general')
  await cut(() => {
    remove('memes')
    add('memes', 'new one')
  })
  chat().showChannel('memes')
  assert.deepEqual(texts(), ['new one'])
})

test('the same channel keeps its lines through a dropped link, a rename and being hidden for a while', async () => {
  await cut(() => undefined)
  assert.deepEqual(texts(), ['old one', 'old two', 'old three'])
  channels[1]!.name = 'jokes'
  await tell({ what: 'channel_renamed', channel: 'memes', name: 'jokes' })
  await reloadRoom()
  assert.deepEqual(texts(), ['old one', 'old two', 'old three'])
  hidden.add('jokes')
  await reloadRoom()
  hidden.clear()
  await reloadRoom()
  await settle()
  assert.deepEqual(texts(), ['old one', 'old two', 'old three'])
})

test('an encrypted channel made again while the link was down shows its own lines, not the old ones', async () => {
  leaveRoom()
  await settle(130)
  const sealed = (n: number) => ({ id: `s${n}`, from: 'bob', from_id: null, at: n, channel: 'memes', sealed: { v: 1 } })
  const ids = () => store.get(chat().linesAtom).map((line) => line.id)
  shield = { id: 'g', epoch: 1, rotate_since: null, keeper: false, keepers: [], pending_count: 0 }
  channels = []
  add('general')
  add('memes').lines = [sealed(1), sealed(2)]
  server = `club${++rooms}`
  enterRoom(server)
  chat().showChannel('memes')
  link(true)
  await settle(60)
  assert.deepEqual(ids(), ['s1', 's2'])
  await cut(() => {
    remove('memes')
    add('memes').lines = [sealed(7)]
  })
  await settle(60)
  assert.deepEqual(ids(), ['s7'])
  await deleted('memes')
  assert.deepEqual(ids(), [])
})

test('a renamed channel and a new one under its old name keep their own lines', async () => {
  await cut(() => {
    channels[1]!.name = 'jokes'
    add('memes', 'new one')
  })
  assert.equal(store.get(chat().channelAtom), 'jokes')
  assert.deepEqual(texts(), ['old one', 'old two', 'old three'])
  chat().showChannel('memes')
  assert.deepEqual(texts(), ['new one'])
})

const madeLive = async (name: string, sendsUid = true) => {
  const { uid } = add(name)
  await told(name, sendsUid ? uid : undefined)
  chat().showChannel(name)
  await say(name, 'live one')
  assert.deepEqual(texts(), ['live one'])
}
const listed = (name: string) => store.get(roomAtom)?.channels?.find((one) => one.name === name)

test('made live, then deleted and made again while the link was down: only the new lines show', async () => {
  await madeLive('clips')
  assert.equal(listed('clips')?.uid, channels.at(-1)!.uid)
  await cut(() => {
    remove('clips')
    add('clips', 'new one')
  })
  assert.deepEqual(texts(), ['new one'])
})

test('made live, then made again with nothing said in it: empty after the dropped link', async () => {
  await madeLive('clips')
  await cut(() => {
    remove('clips')
    add('clips')
  })
  assert.deepEqual(texts(), [])
  await say('clips', 'new one')
  assert.deepEqual(texts(), ['new one'])
})

test('made live, then only a dropped link: the lines stay', async () => {
  await madeLive('clips')
  await cut(() => undefined)
  assert.deepEqual(texts(), ['live one'])
})

test('made live, then renamed: the lines stay through a dropped link', async () => {
  await madeLive('clips')
  channels.at(-1)!.name = 'films'
  await tell({ what: 'channel_renamed', channel: 'clips', name: 'films' })
  assert.equal(listed('films')?.uid, channels.at(-1)!.uid)
  await cut(() => undefined)
  assert.deepEqual(texts(), ['live one'])
})

test('made live, renamed, then made again under the new name while the link was down: only the new lines show', async () => {
  await madeLive('clips')
  channels.at(-1)!.name = 'films'
  await tell({ what: 'channel_renamed', channel: 'clips', name: 'films' })
  await cut(() => {
    remove('films')
    add('films', 'new one')
  })
  assert.deepEqual(texts(), ['new one'])
})

test('a live channel from a server that sends no uid keeps its lines, and is known from the next load on', async () => {
  await madeLive('clips', false)
  assert.ok(listed('clips'))
  assert.equal(listed('clips')?.uid, undefined)
  await cut(() => undefined)
  assert.deepEqual(texts(), ['live one'])
  assert.equal(listed('clips')?.uid, channels.at(-1)!.uid)
  await cut(() => {
    remove('clips')
    add('clips', 'new one')
  })
  assert.deepEqual(texts(), ['new one'])
})

test('a channel already listed when its event comes stays as it is', async () => {
  const before = listed('memes')
  await told('memes', 'another')
  assert.equal(listed('memes'), before)
  assert.deepEqual(texts(), ['old one', 'old two', 'old three'])
  await cut(() => undefined)
  assert.deepEqual(texts(), ['old one', 'old two', 'old three'])
})

test('a visit to a channel ends when it is left, deleted or made again, and goes on when it is renamed or gets a line', async () => {
  const visit = () => store.get(chat().visitAtom)
  const visits = [visit()]
  const ends = (what: string) => {
    assert.ok(!visits.includes(visit()), what)
    visits.push(visit())
  }
  const goesOn = (what: string) => assert.equal(visit(), visits.at(-1), what)
  await say('memes', 'new one')
  goesOn('a new line')
  await deleted('general')
  goesOn('another channel is deleted')
  channels.find((one) => one.name === 'memes')!.name = 'jokes'
  await tell({ what: 'channel_renamed', channel: 'memes', name: 'jokes' })
  assert.equal(store.get(chat().channelAtom), 'jokes')
  goesOn('it is renamed')
  add('side', 'hi')
  chat().showChannel('side')
  ends('another channel is opened')
  chat().showChannel('jokes')
  ends('it is opened again')
  chat().showChannel('jokes')
  goesOn('it is already open')
  await deleted('jokes')
  ends('it is deleted')
  await remade('jokes')
  ends('it is made again')
})

const renamed = async (from: string, to: string) => {
  channels.find((one) => one.name === from)!.name = to
  await tell({ what: 'channel_renamed', channel: from, name: to })
}
const encrypted = async () => {
  leaveRoom()
  await settle(130)
  const sealed = (n: number) => ({ id: `s${n}`, from: 'bob', from_id: null, at: n, channel: 'any', sealed: { v: 1 } })
  shield = { id: 'g', epoch: 1, rotate_since: null, keeper: false, keepers: [], pending_count: 0 }
  channels = []
  add('general')
  add('memes').lines = [sealed(1), sealed(2)]
  add('clips').lines = [sealed(7), sealed(8)]
  server = `club${++rooms}`
  enterRoom(server)
  link(true)
  await settle(60)
}
const ids = () => store.get(chat().linesAtom).map((line) => line.id)

test('an encrypted channel that takes the old name of another one shows its messages', async () => {
  await encrypted()
  chat().showChannel('memes')
  await settle()
  assert.deepEqual(ids(), ['s1', 's2'])
  await renamed('memes', 'jokes')
  await renamed('clips', 'memes')
  chat().showChannel('memes')
  await settle()
  assert.deepEqual(ids(), ['s7', 's8'])
  chat().showChannel('jokes')
  await settle()
  assert.deepEqual(ids(), ['s1', 's2'])
})

test('an encrypted channel renamed before its messages are there does not leave them to the next one with its name', async () => {
  await encrypted()
  await onTheWay(
    () => chat().showChannel('memes'),
    async () => {
      await renamed('memes', 'jokes')
      await renamed('clips', 'memes')
    }
  )
  chat().showChannel('memes')
  await settle()
  assert.deepEqual(ids(), ['s7', 's8'])
  chat().showChannel('jokes')
  await settle()
  assert.deepEqual(ids(), ['s1', 's2'])
})

test('an encrypted channel renamed there and back before its messages are there shows them', async () => {
  await encrypted()
  await onTheWay(
    () => chat().showChannel('memes'),
    async () => {
      await renamed('memes', 'jokes')
      await renamed('jokes', 'memes')
    }
  )
  assert.deepEqual(ids(), ['s1', 's2'])
})
