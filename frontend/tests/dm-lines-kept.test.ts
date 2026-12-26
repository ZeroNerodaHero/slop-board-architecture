import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>

const ALL = 1120
const HOLDS = 200
const MOST = 300
const KEPT = 50
let mail: number[] = []
let theirs = (n: number) => n % 2 === 0
let gate: Promise<void> | null = null
let onPage: () => void = () => undefined
let refuses = false
let newestGate: Promise<void> | null = null
let deletes: Promise<void> | null = null
let asked: string[] = []
let reads: string[] = []

class Socket {
  static live: Socket | null = null
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  constructor() {
    Socket.live = this
    setTimeout(() => {
      this.readyState = 1
      this.onopen?.()
    }, 1)
  }
  hear(frame: Frame) {
    this.onmessage?.({ data: JSON.stringify(frame) })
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

const page = Object.assign(new EventTarget(), {
  visibilityState: 'visible',
  documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} }
})
Object.assign(globalThis, {
  __BUILD__: 'test',
  WebSocket: Socket,
  window: Object.assign(new EventTarget(), {
    location: new URL('http://localhost/'),
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  }),
  location: new URL('http://localhost/'),
  document: page
})

const lineAt = (n: number, peer = 'bob') => ({ id: n, from: theirs(n) ? peer : 'ann', to: theirs(n) ? 'ann' : peer, text: `line ${n}`, at: n * 1000, images: [], reply: null })

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(String(input), 'http://localhost')
  const path = decodeURIComponent(url.pathname)
  if (path.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path === '/api/me') return Response.json({ name: store.get(meAtom) })
  const read = /^\/api\/dm\/(\w+)\/read$/.exec(path)
  if (read) {
    reads.push(`${read[1]} ${(JSON.parse(String(init.body)) as { id: number }).id}`)
    return new Response(null, { status: 204 })
  }
  if (path.endsWith('/delete')) {
    await deletes
    return Response.json({ error: 'no' }, { status: 503 })
  }
  const thread = /^\/api\/dm\/(\w+)(\/after)?$/.exec(path)
  if (!thread) return Response.json([])
  const before = url.searchParams.get('before')
  const after = thread[2] ? Number(url.searchParams.get('id')) : null
  asked.push(`${thread[1]} ${after === null ? (before ?? 'newest') : `after ${after}`}`)
  const all = thread[1] === 'bob' ? mail : [1, 2, 3]
  const lines = after === null ? all.filter((n) => n < Number(before ?? Infinity)).slice(-50) : all.filter((n) => n > after).slice(0, 50)
  const fails = refuses
  onPage()
  if (before || after !== null) await gate
  else await newestGate
  if (fails) return Response.json({ error: 'no' }, { status: 503 })
  return Response.json({ name: thread[1], friends: true, lines: lines.map((n) => lineAt(n, thread[1])) })
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { shieldLocksAtom } = await import('../src/infra/atoms/shield-state.ts')
const { append, closeAllDms, deleteDm, dmJumpAtom, dmNoticeAtom, dmOpenAtom, dmReadingAtom, dmsAtom, dmsShown, dmThreadsAtom, hideDms, latestDm, loadNewerDm, loadOlderDm, openChats, openDm, openDmLine, pickDm, removeDm, selectDm, settleDm, showDms } = await import(
  '../src/infra/atoms/dm-atoms.ts'
)
const { startEvents } = await import('../src/infra/events.ts')

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const settle = (ms = 5) => new Promise((done) => setTimeout(done, ms))
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await settle()
  assert.ok(ok(), 'waited too long')
}
const person = (name: string) => ({ id: name, name, avatar: null, verified: true, bio: '', presence: 'online' as const })
const thread = (name = 'bob') => store.get(dmThreadsAtom)[name]!
const ids = (name = 'bob') => thread(name).lines.map((l) => l.id)
const unread = () => store.get(dmsAtom).find((d) => d.name === 'bob')?.unread
const arrives = (n: number) => {
  mail.push(n)
  Socket.live!.hear({ type: 'dm', from_id: theirs(n) ? 'bob' : 'ann', ...lineAt(n) })
}

function held() {
  let free: () => void = () => undefined
  gate = new Promise((done) => (free = done))
  return async () => {
    gate = null
    free()
    await settle(20)
  }
}

function heldNewest() {
  let free: () => void = () => undefined
  newestGate = new Promise((done) => (free = done))
  return async () => {
    newestGate = null
    free()
    await settle(20)
  }
}

const looksAt = (seen: number[]) => {
  const rows = thread().lines.map(({ id }) => {
    const top = seen.includes(id) ? 1 : id < seen[0]! ? -10 : 100
    return { dataset: { id: String(id) }, offsetHeight: 1, getBoundingClientRect: () => ({ top, bottom: top + 1, left: 0, right: 1 }) }
  })
  return { clientHeight: 10, querySelectorAll: () => rows, getBoundingClientRect: () => ({ top: 0, bottom: 10, left: 0, right: 1 }) } as unknown as HTMLElement
}

const whole = (lines = ids()) => assert.deepEqual(lines, mail.filter((n) => n >= lines[0]! && n <= lines.at(-1)!), 'no line is missing or there twice')

async function opened() {
  openDm(person('bob'))
  await until(() => !!thread()?.loaded)
}

async function readBack(pages: number) {
  await opened()
  store.set(dmReadingAtom, 'bob')
  for (let i = 0; i < pages; i++) {
    assert.ok(await loadOlderDm('bob'))
    whole()
    assert.ok(ids().length <= MOST, `${ids().length} lines are held`)
  }
  assert.equal(ids()[0], ALL - 50 * (pages + 1) + 1)
}

async function toTheStart() {
  store.set(dmReadingAtom, 'bob')
  while (await loadOlderDm('bob')) {
    whole()
    assert.ok(ids().length <= MOST)
  }
  assert.equal(ids()[0], mail[0])
  assert.equal(thread().start, true)
}

async function toTheEnd() {
  while (thread().missed) {
    assert.ok(await loadNewerDm('bob'))
    whole()
    assert.ok(ids().length <= MOST)
  }
  assert.equal(ids().at(-1), mail.at(-1))
}

async function leftFor(leave: () => void) {
  leave()
  store.set(dmReadingAtom, null)
  await until(() => !!thread()?.loaded)
}

const NEWEST = range(ALL - KEPT + 1, ALL)

const WAYS: Record<string, () => void> = {
  'closing the window': hideDms,
  'going back to the list': pickDm,
  'picking another friend': () => selectDm('cat'),
  'opening another friend from the page': () => openDm(person('cat')),
  'opening the list from the page': openChats,
  'closing the chat': () => removeDm('bob')
}

dmsShown()
store.set(meAtom, 'ann')
startEvents()
await until(() => Socket.live?.readyState === 1)
await settle(40)

beforeEach(async () => {
  closeAllDms()
  store.set(dmReadingAtom, null)
  page.visibilityState = 'visible'
  mail = range(1, ALL)
  theirs = (n) => n % 2 === 0
  gate = null
  newestGate = null
  deletes = null
  refuses = false
  onPage = () => undefined
  store.set(dmsAtom, [
    { ...person('bob'), unread: 0 },
    { ...person('cat'), unread: 0 }
  ])
  await settle()
  asked = []
  reads = []
})

after(() => setTimeout(() => process.exit(), 100))

for (const [way, leave] of Object.entries(WAYS)) {
  test(`${way} keeps the newest 50 lines, and reading back again misses none`, async () => {
    await readBack(2)
    leave()
    assert.deepEqual(ids(), NEWEST)
    assert.equal(thread().start, false)
    asked = []
    openDm(person('bob'))
    assert.deepEqual(ids(), NEWEST)
    assert.ok(!asked.includes('bob newest'))
    await toTheStart()
  })

  test(`${way} far back lets the old lines go and gets the newest 50`, async () => {
    await readBack(12)
    assert.ok(thread().missed)
    asked = []
    leave()
    assert.deepEqual(ids(), [])
    if (leave === WAYS['closing the chat']) openDm(person('bob'))
    await until(() => thread().loaded)
    assert.deepEqual(ids(), NEWEST)
    assert.equal(thread().missed, undefined)
    assert.deepEqual(asked.filter((one) => one.startsWith('bob')), ['bob newest'])
    openDm(person('bob'))
    await toTheStart()
  })

  test(`a page of older lines still on its way after ${way} is dropped`, async () => {
    await readBack(2)
    const land = held()
    const older = loadOlderDm('bob')
    leave()
    await land()
    assert.equal(await older, false)
    assert.deepEqual(ids(), NEWEST)
    openDm(person('bob'))
    await toTheStart()
  })
}

test('reading back to the first line and down again holds a window that moves', async () => {
  await opened()
  await toTheStart()
  assert.equal(ids().length, HOLDS)
  asked = []
  await toTheEnd()
  assert.equal(ids().length, HOLDS)
  assert.deepEqual(asked, range(4, 22).map((n) => `bob after ${n * 50}`))
  store.set(dmReadingAtom, null)
  arrives(ALL + 1)
  assert.deepEqual(ids(), range(ALL + 2 - HOLDS, ALL + 1))
})

test('at the newest line every new line pushes the oldest out', async () => {
  await opened()
  asked = []
  for (let n = ALL + 1; n <= ALL + 400; n++) {
    arrives(n)
    assert.ok(ids().length <= HOLDS)
  }
  assert.deepEqual(ids(), range(ALL + 201, ALL + 400))
  assert.deepEqual(asked, [])
  assert.equal(unread(), 0)
})

test('lines that come in while reading back are counted, not held', async () => {
  theirs = () => true
  await readBack(12)
  const was = ids()
  const came = thread().came ?? 0
  for (let n = ALL + 1; n <= ALL + 230; n++) arrives(n)
  assert.deepEqual(ids(), was)
  assert.equal(thread().came! - came, 230)
  assert.equal(store.get(dmsAtom).find((d) => d.name === 'bob')?.last?.id, ALL + 230)
})

test('one press goes from far back to the newest lines with one request', async () => {
  await readBack(12)
  for (let n = ALL + 1; n <= ALL + 3; n++) arrives(n)
  asked = []
  assert.equal(await latestDm('bob'), true)
  assert.deepEqual(asked, ['bob newest'])
  assert.deepEqual(ids(), range(ALL - 46, ALL + 3))
  assert.equal(thread().missed, undefined)
  await toTheStart()
})

test('a press that fails leaves the place alone and says so', async () => {
  await readBack(12)
  const was = ids()
  refuses = true
  assert.equal(await latestDm('bob'), false)
  assert.deepEqual(ids(), was)
  assert.ok(store.get(dmNoticeAtom))
  refuses = false
  assert.equal(await latestDm('bob'), true)
  assert.deepEqual(ids(), NEWEST)
})

test('lines that come in as the newest page is on its way join without a hole', async () => {
  for (const way of ['down', 'press']) {
    await readBack(12)
    while (way === 'down' && ids().at(-1)! < ALL - 50) await loadNewerDm('bob')
    let next = mail.at(-1)!
    onPage = () => {
      onPage = () => undefined
      for (let i = 0; i < 3; i++) arrives(++next)
    }
    const land = held()
    const going = way === 'down' ? loadNewerDm('bob') : latestDm('bob')
    await settle()
    for (let i = 0; i < 3; i++) arrives(++next)
    await land()
    assert.equal(await going, true)
    await toTheEnd()
    whole()
    assert.equal(ids().at(-1), next, way)
    closeAllDms()
    mail = range(1, ALL)
    store.set(dmsAtom, [{ ...person('bob'), unread: 0 }])
  }
})

async function whileNewestIsFetched(refresh: () => void, meanwhile: () => void) {
  const answer = heldNewest()
  refresh()
  await until(() => asked.includes('bob newest'))
  meanwhile()
  hideDms()
  store.set(dmReadingAtom, null)
  await answer()
  await until(() => !!thread()?.loaded)
}

const REFRESH: Record<string, () => void> = {
  'a press for the newest': () => void latestDm('bob'),
  'a lost link': () => Socket.live!.close()
}

for (const [way, refresh] of Object.entries(REFRESH)) {
  test(`a line that comes in as ${way} fetches the newest page is there after the chat is closed`, async () => {
    theirs = () => true
    await readBack(12)
    asked = []
    const link = Socket.live
    await whileNewestIsFetched(refresh, () => arrives(ALL + 1))
    assert.equal(Socket.live !== link, way === 'a lost link')
    whole()
    assert.equal(ids().at(-1), ALL + 1)
    assert.equal(unread(), way === 'a lost link' ? 1 : 0)
    arrives(ALL + 2)
    whole()
    assert.equal(ids().at(-1), ALL + 2)
    showDms()
    assert.equal(unread(), 0)
    await toTheStart()
  })
}

test('a line deleted before the newest page lands does not come back', async () => {
  for (const leaves of [true, false]) {
    await readBack(12)
    asked = []
    const answer = heldNewest()
    const going = latestDm('bob')
    await until(() => asked.includes('bob newest'))
    for (const n of [ALL + 1, ALL + 2, ALL + 3]) arrives(n)
    mail = mail.filter((n) => n !== ALL + 2)
    Socket.live!.hear({ type: 'dm_delete', id: ALL + 2, from: 'bob', to: 'ann' })
    Socket.live!.hear({ type: 'dm_react', id: ALL + 3, from: 'bob', to: 'ann', emoji: '👍', on: true })
    if (leaves) hideDms()
    await answer()
    await going
    whole()
    assert.deepEqual(ids().slice(-2), [ALL + 1, ALL + 3])
    assert.deepEqual(thread().lines.at(-1)!.reactions?.map((r) => r.emoji), ['👍'])
    closeAllDms()
    mail = range(1, ALL)
    store.set(dmsAtom, [{ ...person('bob'), unread: 0 }])
  }
})

test('a line deleted before the last page of newer lines lands does not come back', async () => {
  await readBack(12)
  while (ids().at(-1)! < ALL - 50) await loadNewerDm('bob')
  mail = mail.filter((n) => n !== ALL - 10)
  Socket.live!.hear({ type: 'dm_delete', id: ALL - 10, from: 'bob', to: 'ann' })
  const land = held()
  const going = loadNewerDm('bob')
  await settle()
  arrives(ALL + 1)
  arrives(ALL + 2)
  mail = mail.filter((n) => n !== ALL + 1)
  Socket.live!.hear({ type: 'dm_delete', id: ALL + 1, from: 'ann', to: 'bob' })
  await land()
  await going
  assert.equal(thread().missed, undefined)
  whole()
  assert.equal(ids().at(-1), ALL + 2)
})

test('lines the window let go as the newest page was fetched are there after the chat is closed', async () => {
  const hide = dmsShown(() => looksAt(thread().lines.slice(0, 5).map((l) => l.id)))
  await readBack(3)
  for (let n = ALL + 1; n <= ALL + 99; n++) arrives(n)
  assert.equal(ids().length, MOST - 1)
  assert.equal(thread().missed, undefined)
  asked = []
  await whileNewestIsFetched(REFRESH['a lost link']!, () => {
    arrives(ALL + 100)
    assert.equal(thread().missed, undefined)
    arrives(ALL + 101)
    assert.ok(thread().missed)
  })
  whole()
  assert.equal(ids().at(-1), ALL + 101)
  hide()
  dmsShown()
})

test('a line of your own locked before the newest page lands stays locked', async () => {
  await readBack(12)
  asked = []
  const answer = heldNewest()
  const going = latestDm('bob')
  await until(() => asked.includes('bob newest'))
  mail.push(ALL + 1)
  append('bob', { id: ALL + 1, from: 'ann', text: 'a secret', at: ALL + 1, images: [], reply: null, sealed: { mid: 'm' }, lock: 'ok' }, ALL + 1)
  store.set(shieldLocksAtom, 1)
  hideDms()
  await answer()
  await going
  const last = thread().lines.at(-1)!
  assert.deepEqual([last.id, last.text, last.lock], [ALL + 1, '', 'locked'])
})

test('a line that came for one account as its newest page was fetched never reaches the next', async () => {
  await readBack(12)
  asked = []
  const answer = heldNewest()
  const going = latestDm('bob')
  await until(() => asked.includes('bob newest'))
  arrives(ALL + 1)
  closeAllDms()
  store.set(meAtom, 'eve')
  await answer()
  await going
  assert.deepEqual(store.get(dmThreadsAtom), {})
  store.set(meAtom, 'ann')
})

test('a page of newer lines that fails is not asked for again at once', async () => {
  await readBack(12)
  const was = ids()
  refuses = true
  assert.equal(await loadNewerDm('bob'), false)
  refuses = false
  asked = []
  assert.equal(await loadNewerDm('bob'), false)
  assert.deepEqual(asked, [])
  assert.deepEqual(ids(), was)
})

test('a dropped page that lands beside the next one leaves no hole', async () => {
  await readBack(2)
  const land = held()
  const first = loadOlderDm('bob')
  hideDms()
  showDms()
  const second = loadOlderDm('bob')
  await land()
  assert.deepEqual([await first, await second], [false, true])
  assert.deepEqual(ids(), range(ALL - KEPT - 49, ALL))
  await toTheStart()
})

const unsaid = (n: number) => {
  mail = mail.filter((one) => one !== n)
  Socket.live!.hear({ type: 'dm_delete', id: n, from: theirs(n) ? 'bob' : 'ann', to: theirs(n) ? 'ann' : 'bob' })
}

const CUTS: Record<string, () => void> = {
  'going to the end': () => {
    store.set(dmReadingAtom, null)
    settleDm('bob')
  },
  'lines coming in at the end': () => {
    store.set(dmReadingAtom, null)
    for (let n = ALL + 13; n <= ALL + 40; n++) arrives(n)
  },
  'the oldest line deleted and then going to the end': () => {
    unsaid(ids()[0]!)
    store.set(dmReadingAtom, null)
    settleDm('bob')
  }
}

for (const [way, cut] of Object.entries(CUTS)) {
  test(`older lines that land after ${way} let the oldest lines go leave no hole`, async () => {
    await readBack(3)
    for (let n = ALL + 1; n <= ALL + 12; n++) arrives(n)
    assert.equal(ids().length, HOLDS + 12)
    const land = held()
    const older = loadOlderDm('bob')
    cut()
    assert.equal(ids().length, HOLDS)
    await land()
    whole()
    assert.equal(ids().at(-1), mail.at(-1))
    assert.equal(await older, null)
    await toTheStart()
  })
}

test('older lines still land when the oldest line held is deleted meanwhile', async () => {
  await readBack(3)
  const land = held()
  const older = loadOlderDm('bob')
  unsaid(ids()[0]!)
  unsaid(ids()[0]!)
  await land()
  assert.equal(await older, true)
  whole()
  assert.equal(ids()[0], ALL - 249)
  await toTheStart()
})

test('newer lines still land when the newest line held is deleted and more come in meanwhile', async () => {
  await readBack(12)
  const land = held()
  const newer = loadNewerDm('bob')
  unsaid(ids().at(-1)!)
  unsaid(ids().at(-1)!)
  for (let n = ALL + 1; n <= ALL + 120; n++) arrives(n)
  settleDm('bob')
  await land()
  assert.equal(await newer, true)
  whole()
  await toTheEnd()
})

test('a page that fails after its chat was left says nothing', async () => {
  await readBack(1)
  refuses = true
  const land = held()
  const older = loadOlderDm('bob')
  selectDm('cat')
  await land()
  assert.equal(await older, false)
  assert.equal(store.get(dmNoticeAtom), null)
})

test('a chat of 50 lines or fewer is kept whole', async () => {
  mail = range(1, 48)
  await opened()
  hideDms()
  assert.deepEqual(ids(), mail)
  assert.equal(thread().start, true)
})

test('a jump to an old line holds the lines around it, and down goes on to the newest', async () => {
  await opened()
  store.set(dmReadingAtom, 'bob')
  assert.equal(await openDmLine('bob', 100), true)
  assert.equal(store.get(dmJumpAtom)?.id, 100)
  assert.deepEqual(ids(), range(51, 150))
  assert.ok(thread().missed)
  await toTheEnd()
  assert.equal(await openDmLine('bob', 5000), false)
})

test('a chat left during a jump stops there, and the jump works once it is back', async () => {
  await readBack(12)
  const land = held()
  const jump = openDmLine('bob', 100)
  await settle()
  await leftFor(() => selectDm('cat'))
  await land()
  assert.equal(await jump, null)
  assert.deepEqual(ids(), NEWEST)
  assert.equal(store.get(dmJumpAtom), null)
  assert.equal(store.get(dmNoticeAtom), null)
  selectDm('bob')
  assert.equal(await openDmLine('bob', 100), true)
  assert.equal(store.get(dmJumpAtom)?.id, 100)
  whole()
})

test('more unread lines than are held still count, and open at the newest', async () => {
  theirs = () => true
  await readBack(2)
  await settle()
  page.visibilityState = 'hidden'
  reads = []
  for (let n = ALL + 1; n <= ALL + 620; n++) arrives(n)
  assert.equal(unread(), 620)
  hideDms()
  store.set(dmReadingAtom, null)
  await until(() => thread().loaded)
  assert.deepEqual(ids(), range(ALL + 571, ALL + 620))
  assert.equal(unread(), 620)
  assert.deepEqual(reads, [])
  page.visibilityState = 'visible'
  showDms()
  assert.equal(unread(), 0)
  assert.deepEqual(reads, [`bob ${ALL + 620}`])
  hideDms()
  assert.deepEqual(ids(), range(ALL + 571, ALL + 620))
  assert.equal(unread(), 0)
})

test('a read mark held back names the newest line', async () => {
  theirs = () => true
  await opened()
  await settle()
  reads = []
  for (let n = ALL + 1; n <= ALL + 4; n++) arrives(n)
  assert.deepEqual(reads, [])
  hideDms()
  assert.deepEqual(reads, [`bob ${ALL + 4}`])
  assert.deepEqual(ids(), range(ALL + 4 - KEPT + 1, ALL + 4))
  assert.equal(unread(), 0)
})

test('lines that come after the chat was left push out the oldest kept', async () => {
  await readBack(2)
  hideDms()
  store.set(dmReadingAtom, null)
  for (let n = ALL + 1; n <= ALL + 4; n++) arrives(n)
  assert.deepEqual(ids(), range(ALL - 45, ALL + 4))
  assert.equal(unread(), 2)
  showDms()
  assert.equal(unread(), 0)
  await toTheStart()
})

test('an old line that could not be deleted does not come back alone over the ones kept', async () => {
  await readBack(2)
  let free: () => void = () => undefined
  deletes = new Promise((done) => (free = done))
  const [old, late] = [thread().lines[5]!, thread().lines.at(-5)!]
  const going = [deleteDm('bob', old), deleteDm('bob', late)]
  hideDms()
  free()
  await Promise.all(going)
  assert.deepEqual(ids().slice(-49), range(ALL - 48, ALL))
  whole()
  showDms()
  await toTheStart()
})

test('a line deleted or answered with a face while it is not held leaves the lines held alone', async () => {
  theirs = () => true
  await readBack(12)
  arrives(ALL + 1)
  arrives(ALL + 2)
  const was = ids()
  mail = mail.filter((n) => n !== ALL + 1)
  Socket.live!.hear({ type: 'dm_delete', id: ALL + 1, from: 'bob', to: 'ann' })
  Socket.live!.hear({ type: 'dm_react', id: ALL + 2, from: 'bob', to: 'ann', who: 'bob', emoji: '👍', on: true })
  assert.deepEqual(ids(), was)
  assert.equal(await latestDm('bob'), true)
  whole()
  assert.equal(ids().at(-1), ALL + 2)
})

test('lines missed while the link was down are counted while reading back, and one press shows them', async () => {
  await readBack(12)
  const was = ids()
  mail = range(1, ALL + 700)
  const link = Socket.live
  link!.close()
  await until(() => Socket.live !== link && thread().loaded && (thread().missed?.at(-1)?.id ?? 0) === ALL + 700)
  assert.deepEqual(ids(), was)
  assert.equal(await latestDm('bob'), true)
  assert.deepEqual(ids(), range(ALL + 651, ALL + 700))
  await toTheStart()
})

test('a chat left while the lines missed are fetched holds the newest once they are in', async () => {
  await readBack(2)
  const land = held()
  const newest = ALL + 700
  mail = range(1, newest)
  const link = Socket.live
  link!.close()
  await until(() => Socket.live !== link && asked.at(-1) === `bob ${newest - 49}`)
  hideDms()
  store.set(dmReadingAtom, null)
  await land()
  await until(() => thread().loaded)
  assert.ok(ids().length <= HOLDS)
  assert.deepEqual(ids(), range(ids()[0]!, newest))
  showDms()
  await toTheStart()
})

test('a page on its way for one account never reaches the next', async () => {
  await readBack(2)
  const land = held()
  const older = loadOlderDm('bob')
  closeAllDms()
  store.set(meAtom, 'eve')
  await land()
  assert.equal(await older, false)
  assert.deepEqual(store.get(dmThreadsAtom), {})
  assert.equal(store.get(dmOpenAtom), false)
  store.set(meAtom, 'ann')
})
