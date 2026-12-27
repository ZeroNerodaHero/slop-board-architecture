import assert from 'node:assert/strict'
import { after, beforeEach, mock, test } from 'node:test'

await import('./alias.ts')

type Frame = Record<string, unknown>

const ALL = 1120
let mail: number[] = []
let worn = new Map<number, string>()
let sealed = new Set<number>()
let asked: string[] = []
let refuses: (page: string) => boolean = () => false
let gate: Promise<void> | null = null
let first: Promise<void> | null = null
let deletes: Promise<void> | null = null
let up = true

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
      if (!up) return this.close()
      this.readyState = 1
      this.onopen?.()
    }, 1)
    setInterval(() => this.readyState === 1 && this.hear({ type: 'beat' }), 10_000)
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

const theirs = (n: number) => n % 2 === 0
const lineAt = (n: number, peer = 'bob') => ({ id: n, from: theirs(n) ? peer : 'ann', to: theirs(n) ? 'ann' : peer, text: sealed.has(n) ? '' : `line ${n}`, at: n * 1000, images: [], reply: null, reactions: [] as unknown[], ...(sealed.has(n) ? { sealed: { v: 1 } } : {}) })
const facesOf = (n: number) => (worn.has(n) ? [{ emoji: worn.get(n), count: 1, mine: false, who: ['bob'] }] : [])

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input), 'http://localhost')
  const path = decodeURIComponent(url.pathname)
  if (path.includes('/rt/ticket')) return Response.json({ ticket: 'a'.repeat(32), ttl: 30 })
  if (path === '/api/me') return Response.json({ name: store.get(meAtom) })
  if (path.endsWith('/delete') && deletes) {
    await deletes
    return Response.json({ error: 'no' }, { status: 503 })
  }
  if (path.endsWith('/read') || path.endsWith('/delete')) return new Response(null, { status: 204 })
  const thread = /^\/api\/dm\/(\w+)(\/after)?$/.exec(path)
  if (!thread) return Response.json([])
  if (init?.method === 'POST') {
    mail.push(mail.at(-1)! + 1)
    return Response.json(lineAt(mail.at(-1)!, thread[1]))
  }
  const before = url.searchParams.get('before')
  const from = thread[2] ? Number(url.searchParams.get('id')) : null
  const what = from === null ? (before ?? 'newest') : `after ${from}`
  asked.push(what)
  const lines = (from === null ? mail.filter((n) => n < Number(before ?? Infinity)).slice(-50) : mail.filter((n) => n > from).slice(0, 50)).map((n) => ({ ...lineAt(n, thread[1]), reactions: facesOf(n) }))
  const fails = refuses(what)
  if (what === 'newest') await first
  else await gate
  if (fails) return Response.json({ error: 'no' }, { status: 503 })
  return Response.json({ name: thread[1], friends: true, lines })
}) as typeof fetch

const immediate = setImmediate
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_700_000_000_000 })

const { store } = await import('../src/infra/store.ts')
const { accountAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { askAhead, closeAllDms, deleteDm, dmNoticeAtom, dmReadingAtom, dmsAtom, dmsShown, dmThreadsAtom, hideDms, latestDm, loadNewerDm, loadOlderDm, openDm, openDmLine, sendDm } = await import('../src/infra/atoms/dm-atoms.ts')
const { eventsPhaseAtom, onEvents, startEvents } = await import('../src/infra/events.ts')

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const rest = async () => {
  for (let i = 0; i < 12; i++) await new Promise((done) => immediate(done))
}
const pass = async (ms: number) => {
  for (let left = ms; left > 0; left -= 50) {
    mock.timers.tick(Math.min(50, left))
    await rest()
  }
}
const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 400 && !ok(); i++) await pass(50)
  assert.ok(ok(), what)
}
const person = (name: string) => ({ id: name, name, avatar: null, verified: true, bio: '', presence: 'online' as const })
const thread = () => store.get(dmThreadsAtom).bob!
const ids = () => thread().lines.map((l) => l.id)
const line = (id: number) => thread().lines.find((l) => l.id === id)
const face = (id: number) => line(id)?.reactions?.[0]?.emoji
const whole = () => assert.deepEqual(ids(), mail.filter((n) => n >= ids()[0]! && n <= ids().at(-1)!), 'no line is missing, there twice, or there after its deletion')
const pages = () => asked.filter((one) => one !== 'newest')
const linkOpen = () => store.get(eventsPhaseAtom) === 'open'
let opens = 0
onEvents((event) => {
  if (event.type === 'link' && event.phase === 'open') opens++
})

let view: [number, number] | null = null
const looking = () => {
  if (!view) return null
  const [first, last] = view
  const rows = thread().lines.map(({ id }) => {
    const top = id < first ? -10 : id > last ? 100 : 1
    return { dataset: { id: String(id) }, offsetHeight: 1, getBoundingClientRect: () => ({ top, bottom: top + 1, left: 0, right: 1 }) }
  })
  return { clientHeight: 10, querySelectorAll: () => rows, getBoundingClientRect: () => ({ top: 0, bottom: 10, left: 0, right: 1 }) } as unknown as HTMLElement
}

function held() {
  let free: () => void = () => undefined
  gate = new Promise((done) => (free = done))
  return async () => {
    gate = null
    free()
    await rest()
  }
}

function heldPage() {
  const land = held()
  return { land, others: () => (gate = null) }
}

async function firstHeld() {
  let free: () => void = () => undefined
  first = new Promise((done) => (free = done))
  openDm(person('bob'))
  await rest()
  assert.deepEqual(asked, ['newest'])
  return async () => {
    first = null
    free()
    await rest()
  }
}

const deletedMeanwhile = () => {
  gone(ALL - 48)
  mail.push(...range(ALL + 1, ALL + 5))
}

function deleting(id: number) {
  let refuse: () => void = () => undefined
  deletes = new Promise((done) => (refuse = done))
  const answer = deleteDm('bob', line(id)!)
  return async () => {
    refuse()
    await answer
  }
}

const gone = (id: number) => (mail = mail.filter((n) => n !== id))

async function linkDown() {
  up = false
  Socket.live!.close()
  await pass(300)
}

async function linkUp() {
  up = true
  const was = opens
  await until(() => opens > was && linkOpen(), 'the link comes back')
  await rest()
}

async function linkLost(meanwhile: () => void = () => undefined) {
  await linkDown()
  meanwhile()
  await linkUp()
}

async function opened(more: number, seen: [number, number]) {
  openDm(person('bob'))
  await until(() => !!thread()?.loaded, 'the chat opens')
  store.set(dmReadingAtom, 'bob')
  view = seen
  for (let i = 0; i < more; i++) assert.ok(await loadOlderDm('bob'))
  asked = []
}

async function toTheEnd() {
  for (let i = 0; i < 40 && thread().missed; i++) {
    view = [ids().at(-6)!, ids().at(-1)!]
    assert.ok(await loadNewerDm('bob'))
    whole()
  }
  assert.equal(ids().at(-1), mail.at(-1))
}

async function atTheEnd() {
  await opened(3, [ALL - 200, ALL - 190])
  assert.equal(ids().length, 200)
  store.set(dmReadingAtom, null)
  view = [ALL - 9, ALL]
}

startEvents()
store.set(meAtom, 'ann')
await until(linkOpen, 'the link opens')
await pass(200)

beforeEach(async () => {
  closeAllDms()
  store.set(meAtom, 'ann')
  store.set(dmReadingAtom, null)
  page.visibilityState = 'visible'
  view = null
  mail = range(1, ALL)
  worn = new Map()
  sealed = new Set()
  gate = null
  first = null
  deletes = null
  refuses = () => false
  up = true
  dmsShown(looking)
  store.set(dmsAtom, [{ ...person('bob'), unread: 0 }])
  await until(linkOpen, 'the link is open')
  await pass(20_000)
  asked = []
})

after(() => setImmediate(() => process.exit()))

test('at the end: a reaction and a deletion on old lines while the link was down are not shown wrong', async () => {
  await atTheEnd()
  await linkLost(() => {
    worn.set(ALL - 99, '🔥')
    gone(ALL - 120)
  })
  assert.ok(!line(ALL - 120), 'the deleted message is gone')
  assert.equal(face(ALL - 99), '🔥')
  assert.deepEqual([ids()[0], ids().at(-1), ids().length], [ALL - 199, ALL, 199], 'nothing else is let go')
  whole()
  assert.deepEqual(asked, ['newest', ...[49, 99, 150].map((n) => String(ALL - n))])
})

test('reading back: the reaction is there and the deleted message is gone, the lines on screen stay', async () => {
  const seen: [number, number] = [ALL - 125, ALL - 115]
  await opened(3, seen)
  await linkLost(() => {
    worn.set(ALL - 119, '🔥')
    worn.set(ALL - 180, '🔥')
    gone(ALL - 120)
    gone(ALL - 60)
  })
  assert.ok(!line(ALL - 120))
  assert.equal(face(ALL - 119), '🔥')
  assert.ok(!line(ALL - 60) && (!line(ALL - 180) || face(ALL - 180) === '🔥'), 'no line off the screen stays wrong either')
  for (const n of range(...seen)) if (n !== ALL - 120) assert.ok(line(n), `${n} stays`)
  whole()
  assert.deepEqual(asked, ['newest', ...[49, 100, 151].map((n) => String(ALL - n))])
  assert.deepEqual([ids()[0], thread().missed], [ALL - 199, undefined], 'nothing else is let go, so nothing moves')
  await toTheEnd()
  whole()
  assert.equal(ids().at(-1), ALL)
})

test('a chat read back by one page asks for that page only', async () => {
  await opened(1, [ALL - 55, ALL - 45])
  await linkLost(() => {
    worn.set(ALL - 54, '🔥')
    gone(ALL - 53)
  })
  assert.deepEqual(asked, ['newest', String(ALL - 49)])
  assert.equal(face(ALL - 54), '🔥')
  assert.deepEqual([ids()[0], ids().at(-1), thread().missed], [ALL - 99, ALL, undefined])
  whole()
})

test('far back: the lines on screen are put right and the way down misses no line', async () => {
  await opened(12, [ALL - 640, ALL - 630])
  assert.ok(thread().missed)
  await linkLost(() => {
    worn.set(ALL - 633, '🔥')
    gone(ALL - 634)
    mail.push(ALL + 1, ALL + 2)
  })
  assert.equal(face(ALL - 633), '🔥')
  assert.ok(!line(ALL - 634))
  assert.ok(pages().length <= 6, `${pages().length} pages`)
  assert.equal(new Set(pages()).size, pages().length, 'no page twice')
  assert.deepEqual(thread().missed!.map((l) => l.id), [ALL + 1, ALL + 2])
  whole()
  await toTheEnd()
  whole()
  assert.equal(ids().at(-1), ALL + 2)
})

test('a chat that holds the newest page only asks for nothing more', async () => {
  await opened(0, [ALL - 9, ALL])
  store.set(dmReadingAtom, null)
  await linkLost()
  await pass(30_000)
  assert.deepEqual(asked, ['newest'])
  assert.deepEqual(ids(), range(ALL - 49, ALL))
})

test('a first answer asked for before the link was lost keeps no message deleted meanwhile', async () => {
  const land = await firstHeld()
  await linkLost(deletedMeanwhile)
  await land()
  await pass(10_000)
  assert.ok(!line(ALL - 48), 'the deleted message is gone')
  assert.deepEqual(ids(), mail.filter((n) => n >= ALL - 49))
  assert.deepEqual(asked, ['newest', 'newest', String(ALL - 44)])
})

for (const [what, lost, asks] of [
  ['after a lost link with nothing new', true, ['newest', 'newest']],
  ['with no link lost', false, ['newest']]
] as const)
  test(`a first answer that comes late ${what} asks for no older lines`, async () => {
    const land = await firstHeld()
    if (lost) await linkLost()
    await land()
    await pass(30_000)
    assert.deepEqual(ids(), range(ALL - 49, ALL))
    assert.deepEqual(asked, asks)
  })

for (const [what, checks, fails] of [
  ['a first answer from before a lost link', false, false],
  ['the check after a late first answer', true, false],
  ['the failing check after a late first answer', true, true]
] as const)
  for (const next of ['eve', 'ann', null])
    test(`${what} never reaches ${next === null ? 'a page signed out' : next === 'ann' ? 'the same account signed in again' : 'the next account'}`, async () => {
      const landFirst = await firstHeld()
      const landCheck = held()
      refuses = (one) => fails && one !== 'newest'
      await linkLost(deletedMeanwhile)
      if (checks) await landFirst()
      assert.deepEqual(pages(), checks ? [String(ALL - 44)] : [])
      closeAllDms()
      store.set(accountAtom, store.get(accountAtom) + 1)
      store.set(meAtom, null)
      if (next) store.set(meAtom, next)
      await landFirst()
      await landCheck()
      await pass(60_000)
      assert.deepEqual(store.get(dmThreadsAtom), {})
      assert.equal(pages().length, checks ? 1 : 0)
      assert.equal(store.get(dmNoticeAtom), null)
    })

test('a link that comes and goes does not ask for the same pages over and over', async () => {
  await opened(3, [ALL - 125, ALL - 115])
  const start = Date.now()
  refuses = (what) => what !== 'newest' && pages().length % 3 > 0
  for (let i = 0; i < 24; i++) {
    await linkLost()
    await pass(300)
  }
  refuses = () => false
  const rounds = Math.ceil((Date.now() - start) / 10_000)
  assert.ok(pages().length <= rounds * 3, `${pages().length} pages in ${rounds} rounds`)
  worn.set(ALL - 119, '🔥')
  await linkLost()
  await pass(10_000)
  assert.equal(face(ALL - 119), '🔥', 'the last loss is caught up with')
  const before = pages().length
  await pass(60_000)
  assert.equal(pages().length, before, 'and then it is quiet')
})

test('a link lost again while a page is on its way asks for no more pages from before', async () => {
  await opened(3, [ALL - 125, ALL - 115])
  const land = held()
  await linkLost()
  assert.equal(pages().length, 1)
  await linkLost(() => gone(ALL - 120))
  await land()
  assert.equal(pages().length, 1)
  await pass(10_000)
  assert.equal(pages().length, 4)
  assert.ok(!line(ALL - 120))
  whole()
})

test('a hidden tab asks for the lines it holds once, when it is shown', async () => {
  await atTheEnd()
  page.visibilityState = 'hidden'
  for (let i = 0; i < 4; i++) {
    await linkLost(() => worn.set(ALL - 119, '🔥'))
    await pass(15_000)
  }
  assert.deepEqual(pages(), [])
  page.visibilityState = 'visible'
  page.dispatchEvent(new Event('visibilitychange'))
  await rest()
  assert.equal(pages().length, 3)
  assert.equal(face(ALL - 119), '🔥')
  page.dispatchEvent(new Event('visibilitychange'))
  await pass(30_000)
  assert.equal(pages().length, 3)
})

test('while the server is away the lines stay readable, and are put right once it is back', async () => {
  await opened(3, [ALL - 125, ALL - 115])
  const was = ids()
  refuses = (what) => what !== 'newest'
  await linkLost(() => {
    worn.set(ALL - 119, '🔥')
    gone(ALL - 120)
  })
  await pass(20_000)
  assert.deepEqual(ids(), was)
  assert.equal(store.get(dmNoticeAtom), null)
  assert.ok(pages().length <= 6, `${pages().length} pages asked in 20 s`)
  refuses = () => false
  await pass(60_000)
  assert.equal(face(ALL - 119), '🔥')
  assert.ok(!line(ALL - 120))
  whole()
})

test('a page that fails halfway is asked for again, the ones before it are not', async () => {
  await opened(3, [ALL - 125, ALL - 115])
  refuses = (what) => what === String(ALL - 99) && pages().length === 2
  await linkLost(() => gone(ALL - 120))
  assert.ok(line(ALL - 120))
  await pass(20_000)
  assert.ok(!line(ALL - 120))
  assert.deepEqual(pages(), [49, 99, 99, 150].map((n) => String(ALL - n)))
})

test('at the end the lines stay readable while the server is away, and nothing is asked while the link is down', async () => {
  await atTheEnd()
  const was = ids()
  refuses = (what) => what !== 'newest'
  await linkLost(() => gone(ALL - 120))
  assert.deepEqual(ids(), was)
  const before = pages().length
  await linkDown()
  await pass(60_000)
  assert.equal(pages().length, before)
  assert.deepEqual(ids(), was)
  refuses = () => false
  await linkUp()
  await pass(10_000)
  assert.ok(!line(ALL - 120))
  whole()
})

const OVER: { what: string; more: number; ask: () => Promise<unknown>; wants: () => string[]; brings: () => number }[] = [
  { what: 'older lines', more: 3, ask: () => loadOlderDm('bob'), wants: () => [String(ids()[0])], brings: () => ids()[0]! - 50 },
  { what: 'newer lines', more: 12, ask: () => loadNewerDm('bob'), wants: () => [`after ${ids().at(-1)}`], brings: () => ids().at(-1)! + 50 },
  { what: 'a jump to a line', more: 3, ask: () => openDmLine('bob', 400), wants: () => ['401', 'after 400'], brings: () => 400 }
]
for (const { what, more, ask, wants, brings } of OVER)
  test(`${what}: asked for during a check they come at once, and its late answer changes nothing`, async () => {
    await opened(more, [ALL - 125, ALL - 115])
    if (more > 3) view = [ids().at(-10)!, ids().at(-5)!]
    const { land, others } = heldPage()
    await linkLost()
    assert.equal(pages().length, 1)
    others()
    const [wanted, brought] = [[...pages(), ...wants()], brings()]
    const read = ask()
    await rest()
    assert.deepEqual(pages(), wanted)
    assert.equal(await read, true)
    assert.ok(line(brought))
    const now = thread()
    await land()
    assert.equal(thread(), now)
    whole()
  })

test('a check that made way goes on after its pause and puts the lines right', async () => {
  await opened(3, [ALL - 125, ALL - 115])
  const { land, others } = heldPage()
  await linkLost(() => gone(ALL - 120))
  others()
  assert.equal(await loadOlderDm('bob'), true)
  Socket.live!.hear({ type: 'dm_delete', id: ALL - 55, from: 'bob', to: 'ann' })
  gone(ALL - 55)
  await land()
  assert.ok(line(ALL - 120) && !line(ALL - 55))
  assert.equal(pages().length, 2)
  await pass(9_000)
  assert.equal(pages().length, 2, 'not before the pause is over')
  await pass(2_000)
  assert.ok(!line(ALL - 120) && !line(ALL - 55))
  whole()
  const before = pages().length
  await pass(60_000)
  assert.equal(pages().length, before, 'and then it is quiet')
})

test('a check that made way asks for no page again that it had checked', async () => {
  await opened(3, [ALL - 125, ALL - 115])
  let land: () => Promise<void> = async () => undefined
  let others = () => null as null
  refuses = (what) => {
    if (what === String(ALL - 99) && pages().length === 2) ({ land, others } = heldPage())
    return false
  }
  await linkLost(() => gone(ALL - 120))
  assert.deepEqual(pages(), [49, 99].map((n) => String(ALL - n)))
  others()
  assert.equal(await loadOlderDm('bob'), true)
  await land()
  await pass(10_000)
  assert.ok(!line(ALL - 120))
  assert.equal(pages().filter((one) => one === String(ALL - 49)).length, 1)
  whole()
})

test('a page that is never answered does not hold back the newest lines after the next loss', async () => {
  await atTheEnd()
  const { land, others } = heldPage()
  await linkLost()
  assert.deepEqual(asked, ['newest', String(ALL - 49)])
  others()
  await linkLost(() => mail.push(ALL + 1, ALL + 2, ALL + 3))
  assert.deepEqual(asked, ['newest', String(ALL - 49), 'newest'])
  assert.equal(ids().at(-1), ALL + 3)
  gone(ALL - 120)
  await pass(10_000)
  assert.ok(!line(ALL - 120), 'the check goes on without the old answer')
  const now = ids()
  await land()
  assert.deepEqual(ids(), now)
  whole()
})

for (const [what, ask] of [
  ['the ask ahead of a message', () => askAhead('bob')],
  ['a message', () => void sendDm('bob', 'hi')]
] as [string, () => void][])
  test(`${what} does not wait for a check`, async () => {
    await atTheEnd()
    const { land, others } = heldPage()
    await linkLost()
    others()
    store.set(dmThreadsAtom, { bob: { ...thread(), asked: undefined } })
    asked = []
    ask()
    await rest()
    assert.deepEqual(asked, ['newest'])
    await land()
    whole()
  })

test('a line deleted here while its page is on its way does not come back', async () => {
  await atTheEnd()
  const land = held()
  await linkLost()
  void deleteDm('bob', line(ALL - 55)!)
  await rest()
  assert.ok(!line(ALL - 55))
  await land()
  assert.ok(!line(ALL - 55))
  assert.equal(ids()[0], ALL - 199)
})

test('a chat left before its old lines were checked keeps only the sure ones', async () => {
  await atTheEnd()
  refuses = (what) => what !== 'newest'
  await linkLost(() => gone(ALL - 30))
  hideDms()
  assert.deepEqual(ids(), mail.slice(-50))
  asked = []
  await pass(60_000)
  assert.deepEqual(asked, [])
})

test('scrolling on while the pages are on their way leaves the new place right and in place', async () => {
  await opened(4, [ALL - 125, ALL - 115])
  const land = held()
  await linkLost(() => {
    gone(ALL - 120)
    gone(ALL - 230)
  })
  view = [ALL - 235, ALL - 225]
  await land()
  assert.ok(!line(ALL - 120) && !line(ALL - 230))
  for (const n of range(ALL - 235, ALL - 225)) if (n !== ALL - 230) assert.ok(line(n), `${n} stays`)
  whole()
})

test('changes and new lines heard while the pages are on their way are kept', async () => {
  await opened(3, [ALL - 125, ALL - 115])
  const land = held()
  await linkLost()
  const live = Socket.live!
  live.hear({ type: 'dm_delete', id: ALL - 118, from: 'bob', to: 'ann' })
  live.hear({ type: 'dm_react', id: ALL - 119, from: 'bob', to: 'ann', who: 'bob', emoji: '👍', on: true })
  mail.push(ALL + 1)
  live.hear({ type: 'dm', from_id: 'ann', ...lineAt(ALL + 1) })
  gone(ALL - 118)
  await land()
  assert.ok(!line(ALL - 118))
  assert.equal(face(ALL - 119), '👍')
  await toTheEnd()
  assert.equal(ids().at(-1), ALL + 1)
  whole()
})

test('a locked line that was opened stays opened', async () => {
  sealed = new Set(range(ALL - 130, ALL - 110))
  await opened(3, [ALL - 125, ALL - 115])
  store.set(dmThreadsAtom, { bob: { ...thread(), lines: thread().lines.map((l) => (l.sealed ? { ...l, text: `open ${l.id}`, lock: 'ok' as const } : l)) } })
  await linkLost(() => worn.set(ALL - 119, '🔥'))
  assert.equal(face(ALL - 119), '🔥')
  assert.equal(line(ALL - 119)?.text, `open ${ALL - 119}`)
})

for (const locked of [false, true])
  for (const [away, live] of [[400, 3], [320, 1]] as const)
    test(`${away} ${locked ? 'locked ' : ''}lines while the link was down, ${live} heard before the chat loads again: the way down misses none`, async () => {
      const seen: [number, number] = [ALL - 125, ALL - 115]
      if (locked) sealed = new Set(range(ALL - 200, ALL + away + live))
      await opened(3, seen)
      const open = (id: number) => `open ${id}`
      if (locked) store.set(dmThreadsAtom, { bob: { ...thread(), lines: thread().lines.map((l) => ({ ...l, text: open(l.id), lock: 'ok' as const })) } })
      const newest = ALL + away + live
      refuses = (what) => what === 'newest'
      await linkLost(() => mail.push(...range(ALL + 1, ALL + away)))
      for (const id of range(ALL + away + 1, newest)) {
        mail.push(id)
        Socket.live!.hear({ type: 'dm', ...lineAt(id) })
      }
      await rest()
      assert.equal(ids().at(-1), newest)
      refuses = () => false
      await until(() => thread().loaded, 'the chat loads again')
      whole()
      for (const id of range(...seen)) assert.equal(line(id)?.text, locked ? open(id) : `line ${id}`)
      assert.deepEqual(thread().missed!.map((l) => l.id), range(ALL + 1, newest))
      assert.equal(store.get(dmsAtom)[0]!.last?.id, newest)
      await toTheEnd()
      assert.equal(ids().at(-1), newest)
      if (locked) assert.ok(thread().lines.every((l) => l.sealed))
      store.set(dmReadingAtom, null)
      hideDms()
      openDm(person('bob'))
      await pass(500)
      assert.deepEqual(ids(), range(newest - 49, newest))
    })

test('one press goes from far back to the newest lines after a lost connection', async () => {
  await opened(12, [ALL - 640, ALL - 630])
  const land = held()
  await linkLost(() => gone(ALL - 634))
  asked = []
  const press = latestDm('bob')
  await rest()
  assert.equal(await press, true)
  await land()
  assert.deepEqual(asked, ['newest'])
  assert.deepEqual(ids(), range(ALL - 49, ALL))
})

for (const fails of [false, true])
  test(`pages on their way for one account never reach the next${fails ? ', nor does their failing' : ''}`, async () => {
    await opened(3, [ALL - 125, ALL - 115])
    const land = held()
    refuses = (what) => fails && what !== 'newest'
    await linkLost(() => gone(ALL - 120))
    assert.equal(pages().length, 1)
    closeAllDms()
    store.set(accountAtom, store.get(accountAtom) + 1)
    store.set(meAtom, 'eve')
    await land()
    await pass(60_000)
    assert.deepEqual(store.get(dmThreadsAtom), {})
    assert.equal(pages().length, 1)
    assert.equal(store.get(dmNoticeAtom), null)
  })

for (const [what, heard, picked] of [
  ['the first line heard after a gap', 1, 1],
  ['the first of three lines heard after a gap', 3, 1],
  ['a later line heard after a gap', 3, 3]
] as const)
  for (const [how, hidden, reopens] of [
    ['', false, false],
    [', nor when the server hid it meanwhile', true, false],
    [' in the chat opened again', false, true]
  ] as const)
    test(`${what} that could not be deleted leaves no hole${how}`, async () => {
      await opened(3, [ALL - 125, ALL - 115])
      const [kept, newest] = [ALL + 400 + picked, ALL + 400 + heard]
      refuses = (what) => what === 'newest'
      await linkLost(() => mail.push(...range(ALL + 1, ALL + 400)))
      for (const id of range(ALL + 401, newest)) {
        mail.push(id)
        Socket.live!.hear({ type: 'dm', ...lineAt(id) })
      }
      await rest()
      const fails = deleting(kept)
      assert.ok(!line(kept))
      const all = mail
      if (hidden) gone(kept)
      refuses = () => false
      await until(() => thread().loaded, 'the chat loads again')
      assert.equal(ids().at(-1), ALL)
      if (reopens) {
        store.set(dmReadingAtom, null)
        hideDms()
        openDm(person('bob'))
        await until(() => thread().loaded, 'the chat opens again')
      }
      mail = all
      await fails()
      whole()
      if (!reopens) assert.deepEqual(thread().missed, range(ALL + 1, newest).map((id) => ({ id, from: lineAt(id).from })))
      await toTheEnd()
      whole()
      assert.ok(line(kept))
    })

for (const [what, id, read] of [
  ['inside the window', ALL - 640, false],
  ['at the end of the window', null, false],
  ['at the end of the window, in the chat opened again', null, true]
] as const)
  test(`far back: a line ${what} that could not be deleted leaves no hole`, async () => {
    await opened(12, [ALL - 640, ALL - 630])
    assert.ok(thread().missed)
    const kept = id ?? ids().at(-1)!
    const was = ids()
    const fails = deleting(kept)
    if (read) {
      store.set(dmReadingAtom, null)
      hideDms()
      openDm(person('bob'))
      await until(() => thread().loaded, 'the chat opens again')
    }
    await fails()
    whole()
    if (!read) assert.deepEqual(ids(), was)
    await toTheEnd()
    store.set(dmReadingAtom, 'bob')
    for (let i = 0; i < 20 && !line(kept); i++) {
      view = [ids()[0]!, ids()[5]!]
      assert.ok(await loadOlderDm('bob'))
      whole()
    }
    assert.ok(line(kept))
  })

test('a line that left the window while its deletion was failing is brought by the way down', async () => {
  await opened(3, [ALL - 125, ALL - 115])
  const kept = ALL - 1
  const fails = deleting(kept)
  view = [ids()[4]!, ids()[9]!]
  for (let i = 0; i < 9; i++) {
    assert.ok(await loadOlderDm('bob'))
    view = [ids()[4]!, ids()[9]!]
  }
  assert.ok(thread().missed && ids().at(-1)! < kept - 1)
  const was = ids()
  await fails()
  assert.deepEqual(ids(), was)
  whole()
  await toTheEnd()
  assert.ok(line(kept))
})

test('a found line outside the window that could not be deleted leaves no hole', async () => {
  await opened(12, [ALL - 640, ALL - 630])
  const was = ids()
  for (const id of [ALL - 100, 20]) {
    let refuse: () => void = () => undefined
    deletes = new Promise((done) => (refuse = done))
    const answer = deleteDm('bob', lineAt(id) as unknown as Parameters<typeof deleteDm>[1])
    refuse()
    await answer
    assert.deepEqual(ids(), was)
  }
  await toTheEnd()
  whole()
})
