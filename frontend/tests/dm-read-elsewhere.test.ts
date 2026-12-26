import assert from 'node:assert/strict'
import { after, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')
mock.timers.enable({ apis: ['Date'], now: Date.now() })

type Frame = Record<string, unknown>
type Ask = { who: string | null; answer: (rows?: Frame[]) => Promise<void>; fail: () => Promise<void> }

const sockets: Socket[] = []
const boxes = new Map<string, { lines: Frame[]; read: Map<string, number> }>()
let cookie: string | null = 'ann'
let holding = false
let asks: Ask[] = []
let puts: { path: string; id: number }[] = []
let putGate: Promise<void> | null = null
let putFails = false
let threadGate: Promise<void> | null = null
let threadFails = false
let said: Frame[] = []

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
    if (frame.type === 'auth') this.hear({ type: 'authed', ok: true, name: cookie })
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

const box = (who: string) => {
  if (!boxes.has(who)) boxes.set(who, { lines: [], read: new Map() })
  return boxes.get(who)!
}
const peerOf = (line: Frame, who: string) => String(line.from === who ? line.to : line.from)
const rowsOf = (who: string): Frame[] => {
  const { lines, read } = box(who)
  return [...new Set(lines.map((l) => peerOf(l, who)))].map((name) => ({
    id: `id-${name}`,
    name,
    avatar: null,
    verified: true,
    bio: '',
    presence: 'online',
    last: lines.filter((l) => peerOf(l, who) === name).at(-1),
    unread: lines.filter((l) => l.from === name && Number(l.id) > (read.get(name) ?? 0)).length
  }))
}

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input), 'http://localhost')
  const path = decodeURIComponent(url.pathname)
  const who = cookie
  if (path.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path === '/api/me') return Response.json({ name: who })
  if (path === '/api/notifications') return Response.json({ settings: {}, items: [] })
  if (path === '/api/dms') {
    if (!holding) return Response.json(rowsOf(who!))
    return new Promise<Response>((done, refuse) =>
      asks.push({
        who,
        answer: (rows = rowsOf(who!)) => (done(Response.json(rows)), settle()),
        fail: () => (refuse(new TypeError('Failed to fetch')), settle())
      })
    )
  }
  const read = /^\/api\/dm\/([^/]+)\/read$/.exec(path)
  if (read) {
    const { id } = JSON.parse(String(init.body)) as { id: number }
    puts.push({ path, id })
    await putGate
    if (putFails) return Response.json({ error: 'no' }, { status: 503 })
    box(who!).read.set(read[1]!, Math.max(id, box(who!).read.get(read[1]!) ?? 0))
    return new Response(null, { status: 204 })
  }
  const nudged = /^\/api\/dm\/([^/]+)\/shield\/nudge$/.exec(path)
  if (nudged) {
    said.push(JSON.parse(String(init.body)) as Frame)
    return Response.json(lineOf(50, who!, nudged[1]!), { status: 201 })
  }
  const thread = /^\/api\/dm\/([^/]+)$/.exec(path)
  if (thread && init.method === 'POST') {
    said.push(JSON.parse(String(init.body)) as Frame)
    return Response.json(lineOf(50, who!, thread[1]!), { status: 201 })
  }
  if (thread) {
    const fails = threadFails
    const lines = box(who!).lines.filter((l) => peerOf(l, who!) === thread[1]).slice(-50)
    await threadGate
    if (fails) return Response.json({ error: 'down' }, { status: 503 })
    return Response.json({ name: thread[1], friends: true, lines })
  }
  return Response.json([])
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { accountAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { closeAllDms, dmsAtom, dmsShown, dmThreadsAtom, hideDms, loadDms, nudgeShield, openDmWith, sendMascot } = await import('../src/infra/atoms/dm-atoms.ts')
const { loadNotifications, notificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { startEvents } = await import('../src/infra/events.ts')

const settle = (ms = 15) => new Promise<void>((done) => setTimeout(done, ms))
const later = () => mock.timers.tick(2_000)
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 450 && !ok(); i++) await settle(10)
  assert.ok(ok(), 'waited too long')
}
const unread = (name = 'bob') => store.get(dmsAtom).find((d) => d.name === name)?.unread
const lineOf = (id: number, from = 'bob', to = 'ann') => ({ id, from, to, text: `line ${id}`, at: id, images: [], reply: null })
const send = (id: number, from = 'bob', to = 'ann') => void box(to).lines.push(lineOf(id, from, to))
const hear = (id: number, from = 'bob', to = 'ann') => sockets.at(-1)!.hear({ type: 'dm', ...lineOf(id, from, to) })
const readAway = (id: number, tell: boolean, peer = 'bob', who = 'ann') => {
  box(who).read.set(peer, id)
  if (tell) sockets.at(-1)!.hear({ type: 'dm_read', name: who, peer, id })
}
const gate = () => {
  let open: () => void = () => undefined
  return { wait: new Promise<void>((done) => (open = done)), open: () => (open(), settle()) }
}
const be = (who: string | null) => {
  cookie = who
  store.set(meAtom, who)
  closeAllDms()
}
const ask = async () => {
  const had = asks.length
  void loadDms()
  await until(() => asks.length > had)
  return asks.at(-1)!
}
async function drop(meanwhile: () => void) {
  const links = sockets.length
  sockets.at(-1)!.close()
  meanwhile()
  await until(() => sockets.length > links && sockets.at(-1)!.readyState === 1)
  await settle(40)
}
async function openAndRead() {
  dmsShown()
  openDmWith('bob')
  await until(() => store.get(dmThreadsAtom).bob?.loaded === true)
  await settle()
}

store.set(meAtom, 'ann')
startEvents()
await until(() => sockets.at(-1)?.readyState === 1)
await settle(40)

beforeEach(async () => {
  holding = false
  putFails = false
  putGate = null
  threadGate = null
  threadFails = false
  said = []
  asks = []
  hideDms()
  await settle()
  boxes.clear()
  be('ann')
  for (const id of [1, 2, 3, 4]) send(id)
  await loadDms()
  assert.equal(unread(), 4)
  puts = []
  later()
})

after(() => setTimeout(() => process.exit(), 500))

test('lines read on another device while the link was down are read here too', async () => {
  await drop(() => readAway(4, false))
  assert.equal(unread(), 0)
  send(5)
  hear(5)
  assert.equal(unread(), 1)
})

test('lines missed while the link was down are counted', async () => {
  await drop(() => (readAway(3, false), send(5), send(6)))
  assert.equal(unread(), 3)
})

test('a line that arrives while the list is read is counted once, whether the answer knows it or not', async () => {
  holding = true
  const without = await ask()
  const rows = rowsOf('ann')
  send(5)
  hear(5)
  await without.answer(rows)
  assert.equal(unread(), 5)
  const knows = await ask()
  send(6)
  hear(6)
  await knows.answer()
  assert.equal(unread(), 6)
})

test('a line the list already counted is not counted again when it is heard late', async () => {
  holding = true
  const list = await ask()
  send(5)
  await list.answer()
  assert.equal(unread(), 5)
  hear(5)
  assert.equal(unread(), 5)
  send(6)
  hear(6)
  assert.equal(unread(), 6)
})

test('the first line of someone new is counted once', async () => {
  holding = true
  send(9, 'eve')
  hear(9, 'eve')
  await until(() => asks.length === 1)
  assert.equal(unread('eve'), 1)
  await asks[0]!.answer()
  assert.equal(unread('eve'), 1)
})

test('two lists that answer out of order do not bring the old number back', async () => {
  holding = true
  const old = await ask()
  const rows = rowsOf('ann')
  readAway(4, false)
  const fresh = await ask()
  await fresh.answer()
  assert.equal(unread(), 0)
  await old.answer(rows)
  assert.equal(unread(), 0)
})

test('an older list still counts when the newer one failed', async () => {
  readAway(4, false)
  holding = true
  const old = await ask()
  const fresh = await ask()
  await fresh.fail()
  assert.equal(unread(), 4)
  await old.answer()
  assert.equal(unread(), 0)
})

test('a chat read here while the list is read stays read', async () => {
  holding = true
  const slow = gate()
  putGate = slow.wait
  const first = await ask()
  const rows = rowsOf('ann')
  await openAndRead()
  hideDms()
  assert.equal(unread(), 0)
  await first.answer(rows)
  assert.equal(unread(), 0)
  const second = await ask()
  await slow.open()
  await second.answer(rows)
  assert.equal(unread(), 0)
  send(5)
  const third = await ask()
  await third.answer()
  assert.equal(unread(), 1)
})

test('a chat read on another device while the list is read stays read, and later lines count', async () => {
  holding = true
  const list = await ask()
  const rows = rowsOf('ann')
  readAway(4, true)
  assert.equal(unread(), 0)
  send(5)
  hear(5)
  await list.answer(rows)
  assert.equal(unread(), 1)
})

test('an open chat stays read when the list still counts its lines', async () => {
  putFails = true
  await openAndRead()
  assert.equal(unread(), 0)
  putFails = false
  puts = []
  later()
  await loadDms()
  await settle()
  assert.equal(unread(), 0)
  assert.deepEqual(puts, [{ path: '/api/dm/bob/read', id: 4 }])
  assert.equal(rowsOf('ann')[0]!.unread, 0)
})

test('an open chat that comes back from a drop is read once its lines are here', async () => {
  await openAndRead()
  const slow = gate()
  threadGate = slow.wait
  await drop(() => send(5))
  await slow.open()
  assert.equal(unread(), 0)
  assert.deepEqual(store.get(dmThreadsAtom).bob?.lines.map((l) => l.id), [1, 2, 3, 4, 5])
})

test('a read the server refused does not hide its number', async () => {
  putFails = true
  await openAndRead()
  hideDms()
  assert.equal(unread(), 0)
  await loadDms()
  assert.equal(unread(), 4)
})

test('a list that fails keeps the number, and the next one corrects it', async () => {
  readAway(4, false)
  holding = true
  await (await ask()).fail()
  assert.equal(unread(), 4)
  await (await ask()).answer()
  assert.equal(unread(), 0)
})

test('signing out with a list on its way shows nothing of it', async () => {
  holding = true
  const list = await ask()
  be(null)
  await list.answer()
  assert.deepEqual(store.get(dmsAtom), [])
})

test('switching accounts with a list and a read on their way never mixes the numbers of a shared friend', async () => {
  for (const id of [2, 3]) send(id, 'bob', 'cat')
  holding = true
  const slow = gate()
  putGate = slow.wait
  await openAndRead()
  const anns = await ask()
  be('cat')
  const cats = await ask()
  await slow.open()
  await anns.answer()
  assert.deepEqual(store.get(dmsAtom), [])
  await cats.answer()
  assert.equal(unread(), 2)
  await (await ask()).fail()
  assert.equal(unread(), 2)
})

test('signing back in does not take the list of the first visit', async () => {
  holding = true
  const first = await ask()
  const rows = rowsOf('ann')
  be('cat')
  be('ann')
  readAway(4, false)
  await (await ask()).answer()
  assert.equal(unread(), 0)
  await first.answer(rows)
  assert.equal(unread(), 0)
})

test('a chat that is not drawn yet stays unread, and is read once when it is', async () => {
  const away = dmsShown()
  away()
  puts = []
  openDmWith('bob')
  await until(() => store.get(dmThreadsAtom).bob?.loaded === true)
  await settle()
  send(5)
  hear(5)
  await loadDms()
  await settle()
  assert.equal(unread(), 5)
  openDmWith('bob')
  await settle()
  assert.deepEqual(puts, [])
  const hide = dmsShown()
  await settle()
  assert.equal(unread(), 0)
  assert.deepEqual(puts, [{ path: '/api/dm/bob/read', id: 5 }])
  hide()
})

test('a chat dropped before it is drawn stays unread, also when another one is drawn later', async () => {
  dmsShown()()
  puts = []
  openDmWith('bob')
  await until(() => store.get(dmThreadsAtom).bob?.loaded === true)
  hideDms()
  dmsShown()
  await loadDms()
  await settle()
  assert.equal(unread(), 4)
  assert.deepEqual(puts, [])
})

test('a window drawn again reads nothing by itself, also for another login', async () => {
  const away = dmsShown()
  openDmWith('bob')
  await until(() => store.get(dmThreadsAtom).bob?.loaded === true)
  await settle()
  away()
  send(5)
  hear(5)
  puts = []
  dmsShown()()
  assert.deepEqual(puts, [])
  hideDms()
  openDmWith('bob')
  store.set(accountAtom, store.get(accountAtom) + 1)
  dmsShown()
  assert.deepEqual(puts, [])
})

const five = [{ path: '/api/dm/bob/read', id: 5 }]
const loaded = () => store.get(dmThreadsAtom).bob?.loaded === true
const heardFive = () => {
  dmsShown()
  send(5)
  hear(5)
  assert.equal(unread(), 5)
}

test('a live line in a chat still loading marks nothing, and the chat is read once when its lines are here', async () => {
  heardFive()
  const slow = gate()
  threadGate = slow.wait
  openDmWith('bob')
  await settle()
  assert.deepEqual(store.get(dmThreadsAtom).bob?.lines.map((l) => l.id), [5])
  assert.deepEqual(puts, [])
  assert.equal(unread(), 5)
  await slow.open()
  assert.deepEqual(store.get(dmThreadsAtom).bob?.lines.map((l) => l.id), [1, 2, 3, 4, 5])
  assert.deepEqual(puts, five)
  assert.equal(unread(), 0)
})

test('a chat closed before its lines are here stays unread', async () => {
  heardFive()
  const slow = gate()
  threadGate = slow.wait
  openDmWith('bob')
  await settle()
  hideDms()
  await slow.open()
  await until(loaded)
  await loadDms()
  assert.deepEqual(puts, [])
  assert.equal(unread(), 5)
  assert.equal(rowsOf('ann')[0]!.unread, 5)
})

test('a line that comes while the open chat loads is new until the chat is here', async () => {
  dmsShown()
  const slow = gate()
  threadGate = slow.wait
  openDmWith('bob')
  send(5)
  hear(5)
  await settle()
  assert.deepEqual(puts, [])
  assert.equal(unread(), 5)
  await slow.open()
  assert.deepEqual(puts, five)
  assert.equal(unread(), 0)
})

test('a chat that fails to load marks nothing, and is read once when a later load brings it', async () => {
  heardFive()
  threadFails = true
  openDmWith('bob')
  await until(() => store.get(dmThreadsAtom).bob?.failed === true)
  await loadDms()
  await settle()
  assert.deepEqual(puts, [])
  assert.equal(unread(), 5)
  send(6)
  hear(6)
  assert.equal(unread(), 6)
  threadFails = false
  openDmWith('bob')
  await until(loaded)
  await settle()
  assert.deepEqual(puts, [{ path: '/api/dm/bob/read', id: 6 }])
  assert.equal(unread(), 0)
})

test('a mood sent into a chat that did not load does not say it is on screen', async () => {
  heardFive()
  threadFails = true
  openDmWith('bob')
  await until(() => store.get(dmThreadsAtom).bob?.failed === true)
  await sendMascot('bob', 'wave')
  threadFails = false
  openDmWith('bob')
  await until(loaded)
  await sendMascot('bob', 'wave')
  assert.deepEqual(said.map((body) => body.viewing), [false, true])
})

test('a send says the last line it was told of, not the ones it never drew, and opening the chat again marks no further', async () => {
  await openAndRead()
  send(5)
  send(6)
  await sendMascot('bob', 'wave')
  await sendMascot('bob', 'wave')
  assert.deepEqual(said.map(({ viewing, seen }) => [viewing, seen]), [[true, 4], [true, 4]])
  puts = []
  hideDms()
  openDmWith('bob')
  await settle()
  assert.deepEqual(puts.filter((put) => put.id > 4), [])
  later()
  await drop(() => undefined)
  assert.deepEqual(puts.at(-1), { path: '/api/dm/bob/read', id: 6 })
  assert.equal(unread(), 0)
  send(7)
  hear(7)
  await sendMascot('bob', 'wave')
  hideDms()
  await sendMascot('bob', 'wave')
  assert.deepEqual(said.slice(2).map(({ viewing, seen }) => [viewing, seen]), [[true, 7], [false, undefined]])
})

test('a nudge says the last line it was told of, and nothing from a chat that is not on screen', async () => {
  await openAndRead()
  send(5)
  await nudgeShield('bob')
  hear(5)
  await nudgeShield('bob')
  hideDms()
  await nudgeShield('bob')
  assert.deepEqual(said, [{ as: 'ann', viewing: true, seen: 4 }, { as: 'ann', viewing: true, seen: 5 }, { as: 'ann', viewing: false }])
})

test('a line that was read on another device before it was heard here is not new', async () => {
  send(5)
  readAway(5, true)
  hear(5)
  assert.equal(unread(), 0)
  send(6)
  hear(6)
  assert.equal(unread(), 1)
})

test('a read of an older line heard late changes nothing, and the next line counts', async () => {
  await openAndRead()
  hideDms()
  assert.equal(unread(), 0)
  readAway(3, true)
  assert.equal(unread(), 0)
  hear(4)
  assert.equal(unread(), 0)
  send(5)
  hear(5)
  assert.equal(unread(), 1)
  readAway(5, true)
  readAway(4, true)
  assert.equal(unread(), 0)
  send(6)
  hear(6)
  assert.equal(unread(), 1)
})

test('lines drawn from an answer the link opened during are read, the ones after them are not', async () => {
  dmsShown()
  const [first, second] = [gate(), gate()]
  threadGate = first.wait
  openDmWith('bob')
  await settle()
  await drop(() => undefined)
  threadGate = second.wait
  send(5)
  hear(5)
  await first.open()
  assert.equal(loaded(), false)
  assert.equal(store.get(dmThreadsAtom).bob?.drawn, true)
  assert.deepEqual(puts.map((put) => put.id), [4])
  assert.equal(unread(), 1)
  later()
  await second.open()
  assert.deepEqual(puts.map((put) => put.id), [4, 5])
  assert.equal(unread(), 0)
})

for (const [what, leave] of [
  ['closed', () => hideDms()],
  ['left for another', () => openDmWith('eve')]
] as const)
  test(`a chat ${what} before an answer the link opened during is not marked by it`, async () => {
    dmsShown()
    const [first, second] = [gate(), gate()]
    threadGate = first.wait
    openDmWith('bob')
    await settle()
    await drop(() => undefined)
    threadGate = second.wait
    leave()
    await first.open()
    assert.deepEqual([puts, unread()], [[], 4])
    await second.open()
    assert.deepEqual([puts, unread(), rowsOf('ann')[0]!.unread], [[], 4, 4])
  })

test('lines from an answer the link opened during are not read while something covers them', async () => {
  Object.assign(globalThis, { innerWidth: 390, innerHeight: 844, getComputedStyle: () => ({ visibility: 'hidden' }) })
  Object.assign(globalThis.window, { innerWidth: 390, innerHeight: 844 })
  const log = { getBoundingClientRect: () => ({ left: 0, top: 60, right: 390, bottom: 760 }), querySelectorAll: () => [] }
  dmsShown(() => log as unknown as HTMLElement)
  const [first, second] = [gate(), gate()]
  threadGate = first.wait
  openDmWith('bob')
  await settle()
  await drop(() => undefined)
  threadGate = second.wait
  await first.open()
  assert.equal(store.get(dmThreadsAtom).bob?.drawn, true)
  assert.deepEqual(puts, [])
  await second.open()
  assert.deepEqual([puts, unread()], [[], 4])
})

test('a friend renamed while their chat loads has it loaded under the new name', async () => {
  dmsShown()
  const wait = gate()
  threadGate = wait.wait
  openDmWith('bob')
  await settle()
  threadGate = null
  box('ann').lines = box('ann').lines.map((l) => ({ ...l, from: l.from === 'bob' ? 'rob' : l.from, to: l.to === 'bob' ? 'rob' : l.to }))
  send(5, 'rob')
  sockets.at(-1)!.hear({ type: 'dm', ...lineOf(5, 'rob'), from_id: 'id-bob' })
  await settle()
  await wait.open()
  assert.equal(store.get(dmThreadsAtom).rob?.loaded, true)
})

const asRob = (line: Frame) => ({ ...line, from: line.from === 'bob' ? 'rob' : line.from, to: line.to === 'bob' ? 'rob' : line.to })
async function openUnderBothNames() {
  await openAndRead()
  box('ann').lines = box('ann').lines.map(asRob)
  openDmWith('rob')
  await until(() => store.get(dmThreadsAtom).rob?.loaded === true)
  await settle()
  puts = []
}
const hearRob = async (id: number) => {
  send(id, 'rob')
  sockets.at(-1)!.hear({ type: 'dm', ...lineOf(id, 'rob'), from_id: 'id-bob' })
  await settle()
}

test('an empty chat that waits for its missed messages still waits after a rename', async () => {
  box('ann').lines = []
  await openUnderBothNames()
  const wait = gate()
  holding = true
  threadGate = wait.wait
  for (const name of ['eve', 'ann']) sockets.at(-1)!.hear({ type: 'me', name })
  assert.equal(store.get(dmThreadsAtom).rob?.loaded, true)
  await hearRob(6)
  assert.deepEqual([store.get(dmThreadsAtom).bob, store.get(dmThreadsAtom).rob?.loaded, puts], [undefined, false, []])
  threadGate = null
  await wait.open()
})

test('a chat that missed many messages has no hole in it after a rename', async () => {
  await openUnderBothNames()
  const wait = gate()
  holding = true
  threadGate = wait.wait
  await drop(() => {
    for (let id = 5; id < 65; id++) send(id, 'rob')
  })
  await hearRob(65)
  assert.equal(store.get(dmThreadsAtom).bob, undefined)
  threadGate = null
  await wait.open()
  await until(() => store.get(dmThreadsAtom).rob?.loaded === true)
  const ids = store.get(dmThreadsAtom).rob!.lines.map((l) => l.id)
  assert.equal(ids.at(-1), 65)
  assert.equal(ids.at(-1)! - ids[0]! + 1, ids.length)
})

test('a message counts under the bell unless its chat is drawn, loaded and open', async () => {
  let id = 100
  const rowRead = () => {
    id += 1
    sockets.at(-1)!.hear({ type: 'notification', to: 'ann', id, kind: 'dm', name: 'bob', actor: 'id-bob', verified: true, avatar: null, at: id, text: 'words', session: null })
    const row = store.get(notificationsAtom)?.find((n) => n.id === id)
    assert.ok(row)
    return row.read
  }
  await loadNotifications()
  dmsShown()()
  assert.equal(rowRead(), false)
  openDmWith('bob')
  await until(loaded)
  assert.equal(rowRead(), false)
  const hide = dmsShown()
  assert.equal(rowRead(), true)
  hide()
  assert.equal(rowRead(), false)
  hideDms()
  dmsShown()
  assert.equal(rowRead(), false)
  be('ann')
  await loadDms()
  threadFails = true
  openDmWith('bob')
  await until(() => store.get(dmThreadsAtom).bob?.failed === true)
  assert.equal(rowRead(), false)
})
