import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, afterEach, beforeEach, test } from 'node:test'

registerHooks({
  load: (url, context, next) => (url.endsWith('/ChatEmbeds.tsx') ? { format: 'module', source: 'export const embedOf = () => null', shortCircuit: true } : next(url, context))
})
await import('./alias.ts')

type Frame = Record<string, unknown>
type Row = { id: number; reactions?: Frame[]; embed?: Frame | null; reply?: number; gone?: boolean }

const rooms = new Map<string, Row[]>()
let mail: Row[] = []
let broken = false
let asks: string[] = []
let gate: Promise<void> | null = null
const sockets: Socket[] = []

const range = (from: number, to: number): Row[] => Array.from({ length: to - from + 1 }, (_, i) => ({ id: from + i }))
const card = { url: 'https://a.test/', title: 'a page', description: '', site: 'a', image: null }
const lineOf = ({ id, reply, gone, ...rest }: Row) => ({
  id: `${id}-0`,
  from: 'ann',
  text: `line ${id}`,
  at: id,
  verified: true,
  groups: [],
  avatar: null,
  image: null,
  images: [],
  reactions: [],
  ...(reply ? { reply: gone ? { id: `${reply}-0`, gone } : { id: `${reply}-0`, from: 'ann', text: 'said' } } : {}),
  ...rest
})
const dmOf = ({ id, reply, ...rest }: Row) => ({ id, from: 'bob', to: 'ann', text: `line ${id}`, at: id, images: [], reactions: [], reply: reply ? { id: reply, from: 'bob', text: 'said' } : null, ...rest })
const sealedOf = (id: number) => ({ id: `s${id}`, from: 'bob', from_id: 'b', at: id, channel: 'talk', reactions: [], sealed: { mid: `m${id}` } })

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
    innerHeight: 900,
    location: new URL('http://localhost/'),
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} }
  })
})

const answerTo = (url: URL): unknown => {
  const path = decodeURIComponent(url.pathname)
  const before = Number.parseInt(url.searchParams.get('before') ?? url.searchParams.get('id') ?? '') || Infinity
  const chat = /^\/chat\/(.+)\/(before|around|search)/.exec(path)
  if (chat) return { lines: (rooms.get(chat[1]!) ?? []).filter((row) => row.id < before).slice(-50).map((row) => ({ ...lineOf(row), channel: chat[1]!.split('/')[1] })) }
  const group = /^\/api\/groups\/([^/]+)\/messages$/.exec(path)
  if (group) return Object.fromEntries([...rooms].filter(([room]) => room.startsWith(`${group[1]}/`)).map(([room, rows]) => [room.split('/')[1], rows.slice(-100).map(lineOf)]))
  if (path.endsWith('/sealed')) return { lines: [1, 2, 3].map(sealedOf), next: null }
  if (path === '/api/dms') return mail.length ? [{ id: 'b', name: 'bob', avatar: null, verified: true, bio: '', presence: 'online', unread: 1, last: dmOf(mail.at(-1)!) }] : []
  if (path === '/api/dm/bob/search') return { lines: [...mail].reverse().map(dmOf) }
  if (path === '/api/dm/bob') return { name: 'bob', friends: true, lines: mail.filter((row) => row.id < before).slice(-50).map(dmOf) }
  return undefined
}

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input), 'http://localhost')
  if (url.pathname.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (url.pathname === '/api/me') return Response.json({ name: store.get(meAtom) })
  if (init.method === 'DELETE') return Response.json({ error: 'database error' }, { status: 500 })
  const answer = structuredClone(answerTo(url))
  if (answer === undefined) return Response.json([])
  asks.push(url.pathname)
  await gate
  if (broken) throw new TypeError('Failed to fetch')
  return Response.json(answer)
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { closeAllDms, dmResultsAtom, dmsAtom, dmThreadsAtom, hideDms, loadDms, loadOlderDm, openDmWith, pickDm, searchDm } = await import('../src/infra/atoms/dm-atoms.ts')
const { lineKey, serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
type ChatLine = import('../src/infra/atoms/chat-atoms.ts').ChatLine
const { enterRoom, leaveRoom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
await import('../src/infra/atoms/shield-group-atoms.ts')
const { startEvents } = await import('../src/infra/events.ts')
const { LateChanges } = (await import('../src/infra/late-changes.ts').catch(() => ({}))) as Partial<typeof import('../src/infra/late-changes.ts')>

let running = 0
if (LateChanges) {
  const open = LateChanges.prototype.open
  LateChanges.prototype.open = function (this: never) {
    const late = open.call(this) as ReturnType<typeof open>
    running += 1
    return {
      ...late,
      close: () => {
        running -= 1
        late.close()
      }
    }
  } as typeof open
}

store.set(meAtom, 'ann')
startEvents()

const settle = (ms = 30) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 450 && !ok(); i++) await settle(10)
  assert.ok(ok(), 'waited too long')
}
const hear = (frame: Frame) => sockets.at(-1)!.hear(frame)

async function during(load: () => unknown, meanwhile: () => void) {
  let free: () => void = () => undefined
  gate = new Promise((done) => (free = done))
  const asked = asks.length
  const loaded = load()
  await until(() => asks.length > asked)
  meanwhile()
  gate = null
  free()
  await loaded
  await settle()
}

let made = 0
let landed: ChatLine[] = []
async function enter(rows: Row[], start?: () => void) {
  const server = `late${++made}`
  const talk = `${server}/talk`
  rooms.set(talk, rows)
  rooms.set(`${server}/side`, [...rows])
  const chat = serverChat(server)
  landed = []
  const stop = store.sub(chat.linesAtom, () => {
    if (landed.length === 0) landed = store.get(chat.linesAtom)
  })
  const go = () => {
    enterRoom(server)
    chat.showChannel('talk')
  }
  if (start) {
    await until(() => sockets.at(-1)?.readyState === 1)
    await during(go, () => start())
  } else go()
  await until(() => store.get(chat.phaseAtom) === 'open' && store.get(chat.loadedAtom))
  await settle()
  stop()
  return chat
}
type Chat = Awaited<ReturnType<typeof enter>>
const shown = (chat: Chat) => store.get(chat.linesAtom).map((line) => Number.parseInt(line.id))
const lineIn = (chat: Chat, id: number) => store.get(chat.linesAtom).find((line) => line.id === `${id}-0`)
const topic = (channel: string) => `chat:late${made}/${channel}`
const unsay = (id: number, channel = 'talk') => hear({ type: 'delete', topic: topic(channel), id: `${id}-0` })
const rowsNow = (change: (rows: Row[]) => Row[], channel = 'talk') => rooms.set(`late${made}/${channel}`, change(rooms.get(`late${made}/${channel}`)!))
const react = (id: number, who: string, on = true) => hear({ type: 'react', topic: topic('talk'), id: `${id}-0`, emoji: '🔥', who, on })
const gap = () => hear({ type: 'gap', topic: topic('talk') })
const ids = (from: number, to: number) => range(from, to).map((row) => row.id)

async function write(rows: Row[]) {
  mail = rows
  openDmWith('bob')
  await until(() => store.get(dmThreadsAtom).bob?.loaded === true)
  await settle()
}
const thread = () => store.get(dmThreadsAtom).bob?.lines ?? []
const dms = () => thread().map((line) => line.id)
const unsayDm = (id: number) => hear({ type: 'dm_delete', id, from: 'bob', to: 'ann' })
const reactDm = (id: number, on = true) => hear({ type: 'dm_react', id, from: 'bob', to: 'ann', emoji: '🔥', on })
const relink = async () => {
  const links = sockets.length
  sockets.at(-1)!.close()
  await until(() => sockets.length > links && sockets.at(-1)!.readyState === 1)
}

beforeEach(async () => {
  await until(() => sockets.at(-1)?.readyState === 1)
  broken = false
  gate = null
  asks = []
  mail = []
})

afterEach(async () => {
  leaveRoom()
  hideDms()
  pickDm()
  closeAllDms()
  await settle(150)
  assert.equal(running, 0)
})

after(() => setTimeout(() => process.exit(), 500))

test('group: a line deleted while the first lines load is not shown', async () => {
  const chat = await enter(range(1, 5), () => {
    unsay(3)
    unsay(5)
    unsay(2, 'side')
    rowsNow((rows) => rows.filter((row) => row.id !== 3 && row.id !== 5))
    rowsNow((rows) => rows.filter((row) => row.id !== 2), 'side')
  })
  assert.deepEqual(landed.map((line) => line.id), ['1-0', '2-0', '4-0'])
  assert.deepEqual(shown(chat), [1, 2, 4])
  chat.showChannel('side')
  assert.deepEqual(shown(chat), [1, 3, 4, 5])
})

test('group: a reaction and a link card heard while the first lines load are shown', async () => {
  const chat = await enter([{ id: 1 }, { id: 2, embed: card }], () => {
    react(1, 'cat')
    react(1, 'dan')
    react(1, 'dan', false)
    hear({ type: 'embed', topic: topic('talk'), id: '1-0', embed: card })
    hear({ type: 'embed', topic: topic('talk'), id: '2-0', embed: null })
    rowsNow(() => [{ id: 1, reactions: [{ emoji: '🔥', count: 1, who: ['cat'] }], embed: card }, { id: 2, embed: null }])
  })
  assert.deepEqual(landed.map((line) => [line.reactions?.length, line.embed?.title ?? null]), [[1, 'a page'], [0, null]])
  assert.deepEqual(lineIn(chat, 1)?.reactions, [{ emoji: '🔥', count: 1, who: ['cat'] }])
  assert.equal(lineIn(chat, 1)?.embed?.title, 'a page')
  assert.equal(lineIn(chat, 2)?.embed, null)
})

test('group: a reaction the answer already holds is not counted twice', async () => {
  const who = Array.from({ length: 25 }, (_, i) => `n${i}`)
  const chat = await enter([{ id: 1, reactions: [{ emoji: '🔥', count: 1, who: ['cat'] }] }, { id: 2, reactions: [{ emoji: '🔥', count: 30, who }] }], () => {
    react(1, 'cat')
    react(2, 'zed')
    react(2, 'n3')
  })
  assert.equal(lineIn(chat, 1)?.reactions?.[0]?.count, 1)
  assert.equal(lineIn(chat, 2)?.reactions?.[0]?.count, 30)
})

test('group: a line deleted while a hole is filled does not come back, and a reaction stays', async () => {
  const chat = await enter(range(1, 5))
  await during(gap, () => {
    unsay(3)
    react(4, 'cat')
  })
  assert.deepEqual(shown(chat), [1, 2, 4, 5])
  assert.equal(lineIn(chat, 4)?.reactions?.length, 1)
})

test('group: a reaction heard while the lines are checked after a reconnect stays', async () => {
  const chat = await enter(range(1, 5))
  await during(relink, () => undefined)
  await during(relink, () => {
    react(4, 'cat')
    unsay(2)
  })
  assert.deepEqual(shown(chat), [1, 3, 4, 5])
  assert.equal(lineIn(chat, 4)?.reactions?.length, 1)
})

test('group: a line deleted while older lines load is not shown', async () => {
  const chat = await enter(range(1, 140))
  await during(
    () => chat.loadOlder(),
    () => unsay(20)
  )
  assert.deepEqual(shown(chat), ids(1, 140).filter((id) => id !== 20))
})

test('group: a full page of older lines with one deleted is not taken for the start', async () => {
  const chat = await enter(range(1, 180))
  await during(
    () => chat.loadOlder(),
    () => unsay(60)
  )
  await chat.loadOlder()
  assert.deepEqual(shown(chat), ids(1, 180).filter((id) => id !== 60))
})

test('group: a jump leaves out the lines deleted on the way', async () => {
  const chat = await enter(range(1, 180))
  const around = rooms.get(`late${made}/talk`)!
  const shortly = () => rooms.set(`late${made}/talk`, around.slice(0, 40))
  shortly()
  let opened: boolean | undefined
  await during(
    async () => (opened = await chat.openLine('20-0')),
    () => unsay(21)
  )
  assert.equal(opened, true)
  assert.deepEqual(shown(chat), ids(1, 40).filter((id) => id !== 21))
  rooms.set(`late${made}/talk`, around)
  chat.backToLatest()
  await until(() => shown(chat).at(-1) === 180)
  shortly()
  await during(
    async () => (opened = await chat.openLine('22-0', undefined, 'that line is not here any more')),
    () => unsay(22)
  )
  assert.equal(opened, false)
  assert.equal(store.get(chat.noticeAtom)?.words, 'that line is not here any more')
  assert.deepEqual(shown(chat), ids(131, 180))
})

test('group: a line deleted while a search runs is not among the hits', async () => {
  const chat = await enter(range(1, 5))
  await during(
    () => chat.search('line'),
    () => unsay(3)
  )
  assert.deepEqual(store.get(chat.resultsAtom)?.map((line) => line.id), ['1-0', '2-0', '4-0', '5-0'])
})

test('group: a line whose delete is refused is still shown', async () => {
  const chat = await enter(range(1, 5))
  const line = lineIn(chat, 3)!
  await during(gap, () => chat.deleteOwn(line))
  assert.deepEqual(shown(chat), [1, 2, 3, 4, 5])
})

const quoteGone = (chat: Chat, id: number, channel = 'talk') => store.get(chat.deletedAtom).has(lineKey(channel, `${id}-0`))

test('group: a quote is of a deleted line once the delete is heard, in that channel only', async () => {
  const chat = await enter([...range(1, 5), { id: 6, reply: 3 }])
  assert.equal(quoteGone(chat, 3), false)
  unsay(3)
  assert.equal(quoteGone(chat, 3), true)
  assert.equal(quoteGone(chat, 3, 'side'), false)
  unsay(2, 'side')
  assert.deepEqual([quoteGone(chat, 2), quoteGone(chat, 2, 'side')], [false, true])
  chat.moveChannelLines('talk', 'chatter')
  assert.deepEqual([quoteGone(chat, 3), quoteGone(chat, 3, 'chatter')], [false, true])
})

test('group: a quote is of a deleted line while the delete is on its way, and again whole when it is refused', async () => {
  const chat = await enter([...range(1, 5), { id: 6, reply: 3 }])
  const line = lineIn(chat, 3)!
  chat.deleteOwn(line)
  assert.equal(quoteGone(chat, 3), true)
  await until(() => shown(chat).includes(3))
  assert.equal(quoteGone(chat, 3), false)
  assert.equal(lineIn(chat, 6)?.reply?.text, 'said')
  chat.deleteOwn(line)
  unsay(3)
  await settle()
  assert.equal(quoteGone(chat, 3), true)
})

test('group: a line only missing from the answer is not called deleted, one the answer calls deleted is', async () => {
  const chat = await enter([...range(1, 5), { id: 6, reply: 3 }, { id: 7, reply: 2 }])
  rowsNow((rows) => rows.filter((row) => row.id !== 2 && row.id !== 3).map((row) => (row.id === 6 ? { ...row, gone: true } : row)))
  await during(relink, () => undefined)
  await until(() => !shown(chat).includes(3))
  assert.deepEqual([quoteGone(chat, 3), quoteGone(chat, 2)], [true, false])
})

test('group: the first page tells which quotes are of deleted lines', async () => {
  const chat = await enter([{ id: 4 }, { id: 5, reply: 3, gone: true }, { id: 6, reply: 4 }])
  assert.deepEqual(lineIn(chat, 5)?.reply, { id: '3-0', gone: true })
  assert.equal(lineIn(chat, 6)?.reply?.text, 'said')
})

test('group: a shielded line deleted while the first shielded lines load is not shown', async () => {
  const chat = await enter([])
  const group = `late${made}`
  const fact = (change: Frame) => hear({ type: 'group', group, channel: 'talk', ...change })
  await during(
    () => store.set(roomAtom, { name: group, mine: true, channels: [{ name: 'talk' }], shield: { id: 'x', epoch: 1, rotate_since: null, keeper: false, keepers: [], pending_count: 0 } } as never),
    () => {
      fact({ what: 'sealed_delete', id: 's2' })
      fact({ what: 'sealed_react', id: 's3', emoji: '🔥', who: 'cat', on: true })
      fact({ what: 'sealed_embed', id: 's3', hidden: true })
    }
  )
  const lines = store.get(chat.linesAtom)
  assert.deepEqual(lines.map((line) => line.id), ['s1', 's3'])
  assert.equal(lines[1]?.reactions?.length, 1)
  assert.equal(lines[1]?.embedHidden, true)
})

test('group: older shielded lines leave out one deleted on the way', async () => {
  const chat = await enter([])
  const line = (id: number) => ({ ...lineOf({ id }), id: `s${id}`, sealed: {} }) as never
  chat.seal = {
    older: async () => {
      asks.push('older')
      await gate
      return { lines: [line(1), line(2), line(3)], next: null }
    },
    open: () => undefined
  } as never
  chat.putSealed('talk', [line(4), line(5)], 's4')
  await during(
    () => chat.loadOlder(),
    () => chat.removeLine('s2', 'talk')
  )
  assert.deepEqual(store.get(chat.linesAtom).map((one) => one.id), ['s1', 's3', 's4', 's5'])
})

test('group: a load that fails forgets what it heard', async () => {
  const chat = await enter(range(1, 5))
  broken = true
  await during(gap, () => unsay(3))
  broken = false
  assert.equal(running, 0)
  await during(gap, () => undefined)
  assert.ok(shown(chat).includes(4))
})

test('direct message: a line deleted while the first lines load is not shown', async () => {
  mail = [...range(1, 5), { id: 6, reply: 3 }]
  await during(
    () => openDmWith('bob'),
    () => {
      unsayDm(3)
      hear({ type: 'dm_delete_many', ids: [1, 5], from: 'bob', to: 'ann' })
    }
  )
  assert.deepEqual(dms(), [2, 4, 6])
  assert.deepEqual(thread().at(-1)?.reply, { id: 3, gone: true })
})

test('direct message: a reaction and a link card heard while the first lines load are shown', async () => {
  mail = [{ id: 1 }, { id: 2, embed: card }]
  await during(
    () => openDmWith('bob'),
    () => {
      reactDm(1)
      hear({ type: 'dm_embed', id: 1, from: 'bob', to: 'ann', embed: card })
      hear({ type: 'dm_embed', id: 2, from: 'bob', to: 'ann', embed: null })
    }
  )
  assert.deepEqual(thread()[0]?.reactions, [{ emoji: '🔥', count: 1, who: ['bob'] }])
  assert.equal(thread()[0]?.embed?.title, 'a page')
  assert.equal(thread()[1]?.embed, null)
})

test('direct message: a line deleted after a reconnect, while the lines load, does not come back', async () => {
  await write(range(1, 5))
  await during(relink, () => {
    unsayDm(3)
    reactDm(4)
  })
  assert.deepEqual(dms(), [1, 2, 4, 5])
  assert.equal(thread().find((line) => line.id === 4)?.reactions?.length, 1)
})

test('direct message: a line deleted while older lines load is not shown', async () => {
  await write(range(1, 120))
  await during(
    () => loadOlderDm('bob'),
    () => unsayDm(40)
  )
  await loadOlderDm('bob')
  assert.deepEqual(dms(), ids(1, 120).filter((id) => id !== 40))
})

test('direct message: a line deleted while a search runs is not among the hits', async () => {
  await write(range(1, 5))
  await during(
    () => searchDm('bob', 'line'),
    () => unsayDm(3)
  )
  assert.deepEqual(store.get(dmResultsAtom)?.lines.map((line) => line.id), [5, 4, 2, 1])
})

test('direct message: the list does not show the words of a line deleted while it loads', async () => {
  mail = range(1, 5)
  await during(loadDms, () => {
    mail = range(1, 4)
    unsayDm(5)
  })
  assert.equal(store.get(dmsAtom)[0]?.last?.id, 4)
  assert.equal(store.get(dmsAtom)[0]?.unread, 1)
})

for (const [what, next] of [
  ['switching accounts', 'cat'],
  ['signing out', null]
] as const) {
  test(`an answer asked for before ${what} shows nothing, whether it comes or fails`, async () => {
    for (const fails of [false, true]) {
      mail = range(1, 5)
      await during(
        () => openDmWith('bob'),
        () => {
          unsayDm(3)
          broken = fails
          closeAllDms()
          store.set(meAtom, next)
        }
      )
      assert.deepEqual(dms(), [])
      assert.equal(running, 0)
      broken = false
      store.set(meAtom, 'ann')
      await write(range(1, 5))
      assert.deepEqual(dms(), [1, 2, 3, 4, 5])
      closeAllDms()
    }
  })
}
