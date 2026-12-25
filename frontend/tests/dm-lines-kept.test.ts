import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>

const ALL = 1120
const KEPT = 500
let mail: number[] = []
let theirs = (n: number) => n % 2 === 0
let gate: Promise<void> | null = null
let refuses = false
let deletes: Promise<void> | null = null
let asked: string[] = []
let reads: string[] = []
let heldAtRead: number[] = []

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
    heldAtRead.push(store.get(dmThreadsAtom)[read[1]!]?.lines.length ?? 0)
    reads.push(`${read[1]} ${(JSON.parse(String(init.body)) as { id: number }).id}`)
    return new Response(null, { status: 204 })
  }
  if (path.endsWith('/delete')) {
    await deletes
    return Response.json({ error: 'no' }, { status: 503 })
  }
  const thread = /^\/api\/dm\/(\w+)$/.exec(path)
  if (!thread) return Response.json([])
  const before = url.searchParams.get('before')
  asked.push(`${thread[1]} ${before ?? 'newest'}`)
  const lines = (thread[1] === 'bob' ? mail : [1, 2, 3]).filter((n) => n < Number(before ?? Infinity)).slice(-50)
  const fails = refuses
  if (before) await gate
  if (fails) return Response.json({ error: 'no' }, { status: 503 })
  return Response.json({ name: thread[1], friends: true, lines: lines.map((n) => lineAt(n, thread[1])) })
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { closeAllDms, deleteDm, dmJumpAtom, dmNoticeAtom, dmOpenAtom, dmReadingAtom, dmsAtom, dmsShown, dmThreadsAtom, hideDms, loadOlderDm, openChats, openDm, openDmLine, pickDm, removeDm, selectDm, showDms } = await import(
  '../src/infra/atoms/dm-atoms.ts'
)
const { startEvents } = await import('../src/infra/events.ts')
const { cutUnseen, thumbTop } = await import('../src/infra/keep-place.ts')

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

async function readBack(pages: number) {
  openDm(person('bob'))
  await until(() => !!thread()?.loaded)
  for (let i = 0; i < pages; i++) assert.ok(await loadOlderDm('bob'))
  assert.deepEqual(ids(), range(ALL - 50 * (pages + 1) + 1, ALL))
}

async function toTheStart() {
  while (await loadOlderDm('bob')) continue
  assert.deepEqual(ids(), mail)
  assert.equal(thread().start, true)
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
  page.visibilityState = 'visible'
  mail = range(1, ALL)
  theirs = (n) => n % 2 === 0
  gate = null
  deletes = null
  refuses = false
  store.set(dmsAtom, [
    { ...person('bob'), unread: 0 },
    { ...person('cat'), unread: 0 }
  ])
  await settle()
  asked = []
  reads = []
  heldAtRead = []
})

after(() => setTimeout(() => process.exit(), 100))

for (const [way, leave] of Object.entries(WAYS)) {
  test(`${way} keeps the newest 500 of 1,050 lines, and reading back again misses none`, async () => {
    await readBack(20)
    leave()
    assert.deepEqual(ids(), NEWEST)
    assert.equal(thread().start, false)
    openDm(person('bob'))
    assert.deepEqual(ids(), NEWEST)
    assert.ok(!asked.includes('bob newest', 1))
    await toTheStart()
  })

  test(`a page of older lines still on its way after ${way} is dropped`, async () => {
    await readBack(20)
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

test('a dropped page that lands beside the next one leaves no hole', async () => {
  await readBack(20)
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

test('a chat read back to its first line knows there is more once it is cut', async () => {
  await readBack(0)
  await toTheStart()
  hideDms()
  assert.deepEqual(ids(), NEWEST)
  assert.equal(thread().start, false)
  showDms()
  await toTheStart()
})

test('a chat of 500 lines or fewer is kept whole', async () => {
  mail = range(1, 480)
  openDm(person('bob'))
  await until(() => !!thread()?.loaded)
  await toTheStart()
  hideDms()
  assert.deepEqual(ids(), mail)
  assert.equal(thread().start, true)
})

test('a chat left during a jump stops there, and the jump works once it is back', async () => {
  await readBack(12)
  const land = held()
  const jump = openDmLine('bob', 100)
  await settle()
  selectDm('cat')
  await land()
  assert.equal(await jump, null)
  assert.deepEqual(ids(), NEWEST)
  assert.equal(store.get(dmJumpAtom), null)
  assert.equal(store.get(dmNoticeAtom), null)
  selectDm('bob')
  assert.equal(await openDmLine('bob', 100), true)
  assert.equal(store.get(dmJumpAtom)?.id, 100)
  assert.deepEqual(ids(), mail.slice(mail.indexOf(ids()[0]!)))
})

test('leaving marks nothing read, and every line not seen yet stays', async () => {
  theirs = () => true
  await readBack(20)
  await settle()
  page.visibilityState = 'hidden'
  reads = []
  for (let n = ALL + 1; n <= ALL + 620; n++) arrives(n)
  assert.equal(unread(), 620)
  hideDms()
  assert.deepEqual(ids(), range(ALL + 1, ALL + 620))
  assert.equal(unread(), 620)
  assert.deepEqual(reads, [])
  Socket.live!.hear({ type: 'dm_read', name: 'ann', peer: 'bob', id: ALL + 10 })
  assert.equal(unread(), 610)
  page.visibilityState = 'visible'
  showDms()
  assert.equal(unread(), 0)
  assert.deepEqual(reads, [`bob ${ALL + 620}`])
  hideDms()
  assert.deepEqual(ids(), range(ALL + 121, ALL + 620))
  assert.equal(unread(), 0)
  Socket.live!.hear({ type: 'dm_read', name: 'ann', peer: 'bob', id: ALL + 5 })
  assert.equal(unread(), 0)
})

test('a read mark held back names the newest line and goes out before the cut', async () => {
  theirs = () => true
  await readBack(20)
  await settle()
  reads = []
  heldAtRead = []
  for (let n = ALL + 1; n <= ALL + 4; n++) arrives(n)
  assert.deepEqual(reads, [])
  hideDms()
  assert.deepEqual(reads, [`bob ${ALL + 4}`])
  assert.deepEqual(heldAtRead, [1054])
  assert.deepEqual(ids(), range(ALL + 4 - KEPT + 1, ALL + 4))
  assert.equal(unread(), 0)
})

test('lines that come after the chat was left join the ones kept', async () => {
  await readBack(20)
  hideDms()
  for (let n = ALL + 1; n <= ALL + 4; n++) arrives(n)
  assert.deepEqual(ids(), [...NEWEST, ...range(ALL + 1, ALL + 4)])
  assert.equal(unread(), 2)
  showDms()
  assert.equal(unread(), 0)
  await toTheStart()
})

test('an old line that could not be deleted does not come back alone over the ones kept', async () => {
  await readBack(20)
  let free: () => void = () => undefined
  deletes = new Promise((done) => (free = done))
  const [old, late] = [thread().lines[5]!, thread().lines.at(-5)!]
  const going = [deleteDm('bob', old), deleteDm('bob', late)]
  hideDms()
  free()
  await Promise.all(going)
  assert.deepEqual(ids(), range(ALL - KEPT, ALL))
  showDms()
  await toTheStart()
})

test('a chat left while the lines missed are fetched is cut once they are in', async () => {
  await readBack(20)
  store.set(dmReadingAtom, 'bob')
  const land = held()
  const newest = ALL + 700
  mail = range(1, newest)
  const link = Socket.live
  link!.close()
  await until(() => Socket.live !== link && asked.at(-1) === `bob ${newest - 49}`)
  hideDms()
  await land()
  await until(() => thread().loaded)
  store.set(dmReadingAtom, null)
  assert.ok(ids().length <= KEPT)
  assert.deepEqual(ids(), range(ids()[0]!, newest))
  showDms()
  await toTheStart()
})

test('a page on its way for one account never reaches the next', async () => {
  await readBack(20)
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

const drawnAt = (high: number, tall: (n: number) => number) =>
  dmsShown(
    () =>
      ({
        clientHeight: high,
        scrollHeight: Math.round(thread().lines.reduce((sum, l) => sum + tall(l.id), 20)),
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0 }),
        querySelectorAll: () => {
          let y = -9000
          return thread().lines.map((l) => {
            const top = y
            y += tall(l.id)
            return { dataset: { id: String(l.id) }, getBoundingClientRect: () => ({ top, bottom: top + tall(l.id) }) }
          })
        }
      }) as unknown as HTMLElement
  )

const landing = async (high: number, tall: (n: number) => number) => {
  Object.assign(window, { innerWidth: 0, innerHeight: 0 })
  const gone = drawnAt(high, tall)
  await readBack(20)
  const before = ids()
  hideDms()
  gone()
  dmsShown()
  return { kept: ids(), off: before.slice(0, before.indexOf(ids()[0]!)).reduce((sum, n) => sum + tall(n), 0) }
}

test('the cut falls where the newest lines land on the same half pixel, at a line that opens a turn', async () => {
  theirs = (n) => n % 6 < 3
  const { kept, off } = await landing(300, (n) => (n % 7 === 0 ? 41.5 : 24))
  assert.ok(kept.length >= KEPT && kept.length < KEPT + 50)
  assert.equal(off % 1, 0)
  assert.notEqual(theirs(kept[0]!), theirs(kept[0]! - 1))
  assert.deepEqual(kept, range(kept[0]!, ALL))
  showDms()
  await toTheStart()
})

test('a chat with no such line near the cut still loses the lines above it', async () => {
  theirs = () => true
  assert.deepEqual((await landing(300, () => 24.3)).kept, NEWEST)
})

test('a chat whose lines take no room when it is left is still cut', async () => {
  assert.deepEqual((await landing(0, () => 0)).kept, NEWEST)
})

test('a tall window keeps enough lines for the scrollbar to look the same', async () => {
  const { kept } = await landing(500, () => 20)
  assert.ok(kept.length * 20 >= 500 ** 2 / 17)
  assert.ok(kept.length < 800)
})

test('a window too tall for its scrollbar to be at its shortest keeps every line', async () => {
  assert.deepEqual((await landing(700, () => 20)).kept, range(ALL - 1049, ALL))
})

const UP: [number, number, number[]][] = [
  [17, 338, [54079, 58067, 62055, 110908]],
  [17, 626, [28435, 28823, 29211, 29507, 29599, 29987, 30375, 30763, 31095, 31151, 31159, 31539, 31927, 32315, 32683, 56900]],
  [17, 800, [44102, 47278, 50454, 53630]],
  [26, 800, [44499, 46087, 47675, 49263]]
]
const DOWN: [number, number, number[]][] = [
  [17, 626, [23100, 23197, 24145, 28532, 31248]],
  [26, 626, [29507, 31095, 32683, 56900]],
  [26, 338, [54079, 58067, 62055, 110908]]
]

test('the place of the scrollbar thumb at the end is the one measured in safari and chrome', () => {
  for (const [thumb, view, heights] of UP) for (const tall of heights) assert.equal(thumbTop(view, tall, thumb), view - thumb - 1, `${thumb} ${view} ${tall}`)
  for (const [thumb, view, heights] of DOWN) for (const tall of heights) assert.equal(thumbTop(view, tall, thumb), view - thumb, `${thumb} ${view} ${tall}`)
})

test('the cut leaves the scrollbar thumb on the same pixel', () => {
  for (const [, view, heights] of [...UP, ...DOWN])
    for (const tall of heights) {
      const tops: number[] = []
      for (let y = 10; y < tall - 10; y += tops.length % 7 === 0 ? 41.5 : 24) tops.push(y)
      const rows = tops.map((top, i) => ({ dataset: { id: String(i + 1) }, getBoundingClientRect: () => ({ top, bottom: tops[i + 1] ?? tall - 10 }) }))
      const el = { clientHeight: view, scrollHeight: tall, querySelectorAll: () => rows } as unknown as HTMLElement
      const from = rows.length - KEPT
      const cut = cutUnseen(el, range(1, rows.length), from, () => true)
      assert.ok(cut > 0 && cut <= from, `${view} ${tall}: older lines go, and nothing newer than asked`)
      const left = Math.round(tall - (tops[cut]! - tops[0]!))
      for (const thumb of [17, 26]) assert.equal(thumbTop(view, left, thumb), thumbTop(view, tall, thumb), `${view} ${tall}`)
    }
})
