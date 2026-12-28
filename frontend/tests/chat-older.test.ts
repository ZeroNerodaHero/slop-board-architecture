import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'

await import('./alias.ts')

const target = new EventTarget()
Object.assign(globalThis, {
  __BUILD__: 'test',
  window: Object.assign(target, { location: new URL('http://localhost/'), matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }),
  location: new URL('http://localhost/'),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', documentElement: { classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined }, style: { setProperty: () => undefined }, dataset: {} } })
})

const line = (n: number) => ({ id: `${1000 + n}-0`, from: 'ann', text: `line ${n}`, at: 1000 + n, verified: true, groups: [], avatar: null, image: null, images: [] })
const first = Array.from({ length: 900 }, (_, n) => line(n))
let all = first
const at = (id: string) => all.findIndex((one) => one.id === id)

const asked: string[] = []
let down5xx = false
let gate: Promise<void> | null = null

globalThis.fetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input), 'http://localhost/')
  const around = /\/around\/(.+)$/.exec(url.pathname)
  if (around) {
    const n = at(decodeURIComponent(around[1]!))
    return Response.json({ lines: all.slice(Math.max(0, n - 25), n + 25) })
  }
  const newer = url.pathname.endsWith('/after')
  if (!newer && !url.pathname.endsWith('/before')) return Response.json([])
  const id = url.searchParams.get('id')
  asked.push(newer ? `after ${id}` : (id ?? 'newest'))
  const end = id ? at(id) : all.length
  const lines = newer ? all.slice(end + 1, end + 51) : all.slice(Math.max(0, end - 50), end)
  await gate
  return down5xx ? Response.json({ error: 'database error' }, { status: 500 }) : Response.json({ lines })
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')

let rooms = 0
const enter = (from: number, to = all.length) => {
  const room = serverChat(`cats${++rooms}`)
  room.showChannel('general')
  room.seedChannels({ general: all.slice(from, to) as never })
  return room
}
type Room = ReturnType<typeof enter>
const shown = (room: Room) => store.get(room.linesAtom).map((one) => at(one.id))
const inOrder = (room: Room, from: number, to: number) => assert.deepEqual(shown(room), Array.from({ length: to - from }, (_, i) => from + i))

const rest = (ms = 130) => new Promise((done) => setTimeout(done, ms))
const fit = (room: Room) => (room as unknown as { fit: () => void }).fit()
let most = 0
const noHand = { handOn: () => false, held: () => false, glides: () => false, touch: false }
const reads = (room: Room, from: () => number, to = from, more: object = {}) =>
  room.watchList({ ...noHand, ...more, seen: () => ({ first: all[from()]!.id, last: all[to()]!.id }) })
const up = async (room: Room, pages: number) => {
  room.setFollowing(false)
  const leave = reads(room, () => shown(room)[0]!, () => shown(room)[0]! + 20)
  for (let i = 0; i < pages; i++) {
    await room.loadOlder()
    most = Math.max(most, shown(room).length)
    fit(room)
  }
  leave()
}
const down = async (room: Room, pages: number) => {
  const leave = reads(room, () => shown(room).at(-1)! - 20, () => shown(room).at(-1)!)
  for (let i = 0; i < pages; i++) {
    await room.loadNewer()
    most = Math.max(most, shown(room).length)
    fit(room)
  }
  leave()
}
const away = (room: Room) => store.get(room.pinnedAtom)
const behind = (room: Room) => store.get(room.behindAtom)

const now = Date.now
let later = 0
beforeEach(() => {
  asked.length = 0
  all = first
  most = 0
  down5xx = false
  gate = null
  later = 0
  Date.now = () => now() + later
})
afterEach(() => {
  Date.now = now
})

test('reading back holds two hundred lines, wherever it is', async () => {
  const room = enter(850)
  await up(room, 8)
  inOrder(room, 450, 650)
  assert.equal(away(room), true)
  assert.equal(store.get(room.pausedAtom), true)
  assert.equal(behind(room), 0)
  await up(room, 12)
  inOrder(room, 0, 200)
  assert.equal(most, 250)
  assert.equal(new Set(asked).size, asked.length)
  assert.equal(asked.length, 17 + 1)
})

test('scrolling down again brings every newer line, and the newest ones join in', async () => {
  const room = enter(850)
  await up(room, 10)
  const top = shown(room)[0]!
  asked.length = 0
  await down(room, 3)
  inOrder(room, top + 150, top + 350)
  assert.equal(away(room), true)
  await down(room, 20)
  inOrder(room, 700, 900)
  assert.equal(away(room), false)
  assert.equal(most, 250)
  assert.ok(asked.length <= 11 && asked.every((one) => one.startsWith('after ')), asked.join())
  room.setFollowing(true)
  assert.equal(store.get(room.pausedAtom), false)
  assert.equal(await room.loadNewer(), false)
})

test('lines said while the newest ones are not held are counted, not kept, and one press brings the newest', async () => {
  const room = enter(550, 600)
  all = first.slice(0, 600)
  await up(room, 8)
  assert.equal(away(room), true)
  const held = shown(room)
  all = first
  for (let n = 600; n < 900; n++) hear(room, all[n]!)
  assert.deepEqual(shown(room), held)
  assert.equal(behind(room), 300)
  asked.length = 0
  room.resume(false)
  room.resume(false)
  await rest()
  assert.deepEqual(asked, ['newest'])
  inOrder(room, 850, 900)
  assert.equal(room.takeScrollPlan(), 'bottom')
  assert.deepEqual([behind(room), away(room), store.get(room.pausedAtom)], [0, false, false])
})

test('a full newer page after a lost connection is not taken for the newest', async () => {
  all = first.slice(0, 600)
  const room = enter(550, 600)
  await up(room, 5)
  await down(room, 1)
  inOrder(room, 350, 550)
  ;(room as unknown as { seams: Map<string, object> }).seams.set('general', { last: all[599]!.id, after: 0 })
  all = first
  await room.loadNewer()
  assert.equal(away(room), true)
  assert.equal(shown(room).at(-1), 599)
  await down(room, 7)
  assert.equal(away(room), false)
  assert.equal(shown(room).at(-1), 899)
})

for (const way of ['the last newer page', 'the newest page'] as const)
  test(`lines said while ${way} is on its way join in with no hole and no double`, async () => {
    all = first.slice(0, 600)
    const room = enter(550, 600)
    await up(room, 5)
    await down(room, 1)
    inOrder(room, 350, 550)
    let open = () => undefined as void
    gate = new Promise((done) => (open = done))
    const came = way === 'the newest page' ? (room.backToLatest(), rest()) : room.loadNewer()
    await rest(5)
    all = first.slice(0, 603)
    for (let n = 600; n < 603; n++) hear(room, all[n]!)
    open()
    await came
    const got = shown(room)
    assert.equal(got.at(-1), 602)
    assert.deepEqual(got, range(got[0]!, 603))
    assert.equal(away(room), false)
    all = first
    hear(room, first[603]!)
    assert.equal(shown(room).at(-1), 603)
  })

test('a newer page that fails keeps the place, says so and waits before the next try', async () => {
  const room = enter(850)
  await up(room, 6)
  const held = shown(room)
  asked.length = 0
  down5xx = true
  for (let i = 0; i < 9; i++) assert.equal(await room.loadNewer(), false)
  assert.equal(asked.length, 1)
  assert.equal(store.get(room.noticeAtom)?.kind, 'error')
  room.backToLatest()
  await rest()
  assert.deepEqual(shown(room), held)
  assert.equal(away(room), true)
  down5xx = false
  later = 3100
  assert.equal(await room.loadNewer(), true)
  room.backToLatest()
  await rest()
  inOrder(room, 850, 900)
})

test('a page that fails is asked for again only after a wait', async () => {
  const room = enter(850)
  room.setFollowing(false)
  down5xx = true
  for (let i = 0; i < 20; i++) await room.loadOlder()
  assert.equal(asked.length, 1)
  down5xx = false
  later = 3100
  await room.loadOlder()
  inOrder(room, 800, 900)
})

test('lines loaded by reading back stay when a reconnect brings the newest', async () => {
  const room = enter(850)
  await up(room, 2)
  room.seedChannels({ general: all.slice(850) as never })
  inOrder(room, 750, 900)
  await up(room, 10)
  const held = shown(room)
  room.seedChannels({ general: all.slice(850) as never })
  assert.deepEqual(shown(room), held)
  assert.equal(away(room), true)
})

test('an older page that comes after a jump is not put above the wrong lines', async () => {
  const room = enter(850)
  room.setFollowing(false)
  let open = () => undefined as void
  gate = new Promise((done) => (open = done))
  const late = room.loadOlder()
  assert.equal(await room.openLine(all[300]!.id), true)
  open()
  await late
  inOrder(room, 275, 325)
  await room.loadOlder()
  inOrder(room, 225, 325)
})

test('a jump from the start of the history can still be read up from', async () => {
  const room = enter(850)
  await room.openLine(all[30]!.id)
  await room.loadOlder()
  await room.loadOlder()
  assert.equal(shown(room)[0], 0)
  await room.openLine(all[600]!.id)
  await room.loadOlder()
  inOrder(room, 525, 625)
})

const far = (n: number) => ({ ...line(n), id: `${5000 + n}-0`, at: 5000 + n })
const hear = (room: Room, one: object) => (room as unknown as { appendLine: (one: object) => void }).appendLine(one)

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)
const kept = (room: Room, channel: string) => (room as unknown as { tails: Map<string, { id: string }[]> }).tails.get(channel)?.map((one) => at(one.id))
const count = (room: Room) => store.get(room.linesAtom).length

test('someone reading an old line in a busy channel keeps it, and the lines held stay bounded', async () => {
  const room = enter(700)
  room.setFollowing(false)
  const leave = reads(room, () => 710, () => 730)
  let held = 0
  for (let i = 0; i < 2600; i++) {
    hear(room, far(i))
    held = Math.max(held, count(room))
  }
  assert.ok(held <= 301, `${held} lines`)
  assert.ok(shown(room).includes(710) && shown(room).includes(730))
  assert.equal(away(room), true)
  assert.equal(behind(room), 2600)
  leave()
})

test('lines are cut at the old end for someone reading near the newest ones', () => {
  const room = enter(700)
  room.setFollowing(false)
  const ids = () => store.get(room.linesAtom).map((one) => one.id)
  const leave = room.watchList({ ...noHand, seen: () => ({ first: ids().at(-30)!, last: ids().at(-2)! }) })
  for (let i = 0; i < 1000; i++) hear(room, far(i))
  assert.ok(count(room) <= 300)
  assert.equal(ids().at(-1), far(999).id)
  assert.equal(away(room), false)
  room.setFollowing(true)
  hear(room, far(1000))
  assert.equal(count(room), 200)
  leave()
})

test('at the newest line the lines wait for a hand, up to three hundred', async () => {
  const room = enter(850)
  let hand = true
  const leave = room.watchList({ ...noHand, handOn: () => hand, touch: true, seen: () => null })
  for (let i = 0; i < 600; i++) hear(room, far(i))
  assert.equal(count(room), 300)
  hand = false
  hear(room, far(600))
  assert.equal(count(room), 200)
  leave()
})

test('the lines that waited for a hand go once it rests, also when nothing new comes', async () => {
  const room = enter(850)
  let hand = true
  const leave = room.watchList({ handOn: () => hand, touch: false, seen: () => null })
  for (let i = 0; i < 200; i++) hear(room, far(i))
  assert.equal(count(room), 250)
  hand = false
  await rest(300)
  assert.equal(count(room), 200)
  leave()
})

test('under a finger no line above is cut, and it is once the finger is off', async () => {
  const room = enter(850)
  await up(room, 10)
  let hand = true
  const leave = reads(room, () => shown(room).at(-1)! - 20, () => shown(room).at(-1)!, { handOn: () => hand, touch: true })
  const top = shown(room)[0]
  await room.loadNewer()
  await room.loadNewer()
  await rest()
  assert.equal(shown(room)[0], top)
  assert.equal(count(room), 300)
  hand = false
  await rest()
  assert.equal(count(room), 200)
  leave()
})

const phone = (hand: () => boolean, held: () => boolean = () => false) => ({ ...noHand, handOn: hand, held, touch: true })
const swipesDown = async (room: Room, pages: number) => {
  let held = 0
  for (let i = 0; i < pages && away(room); i++) {
    const last = shown(room).at(-1)!
    await room.loadNewer()
    held = Math.max(held, count(room))
    fit(room)
    assert.ok(shown(room).at(-1)! > last, `stopped at line ${last}`)
    inOrder(room, shown(room)[0]!, shown(room).at(-1)! + 1)
  }
  return held
}

test('swiping down a phone without a pause goes on to the newest line', async (t) => {
  const room = enter(850)
  await up(room, 17)
  assert.equal(shown(room)[0], 0)
  let hand = true
  t.after(reads(room, () => shown(room).at(-1)! - 20, () => shown(room).at(-1)!, phone(() => hand)))
  const held = await swipesDown(room, 30)
  assert.equal(away(room), false)
  assert.equal(shown(room).at(-1), 899)
  assert.ok(held > 300 && held <= 600, `${held} lines`)
  hand = false
  await rest()
  assert.equal(count(room), 200)
})

test('a list that still moves on its own keeps the lines above it', async (t) => {
  const room = enter(850)
  await up(room, 17)
  let [hand, glides] = [true, true]
  t.after(reads(room, () => shown(room).at(-1)! - 20, () => shown(room).at(-1)!, { ...phone(() => hand), glides: () => glides }))
  await swipesDown(room, 4)
  const held = count(room)
  assert.ok(held > 300)
  hand = false
  await rest()
  assert.equal(count(room), held)
  glides = false
  await rest()
  assert.equal(count(room), 200)
})

test('a finger that stays down keeps every line above it, up to six hundred', async (t) => {
  const room = enter(850)
  await up(room, 17)
  let down = true
  t.after(reads(room, () => shown(room).at(-1)! - 20, () => shown(room).at(-1)!, phone(() => true, () => down)))
  const top = shown(room)[0]
  for (let i = 0; i < 30; i++) await room.loadNewer()
  await rest()
  assert.equal(shown(room)[0], top)
  assert.equal(count(room), 600)
  assert.equal(away(room), true)
  down = false
  await rest()
  assert.equal(count(room), 200)
  assert.equal(await room.loadNewer(), true)
})

test('swiping back up after swiping down goes on without a pause', async (t) => {
  const room = enter(850)
  await up(room, 12)
  let at = () => [shown(room).at(-1)! - 20, shown(room).at(-1)!]
  t.after(reads(room, () => at()[0]!, () => at()[1]!, phone(() => true)))
  await swipesDown(room, 4)
  assert.ok(count(room) > 250)
  at = () => [shown(room)[0]!, shown(room)[0]! + 20]
  for (let first = shown(room)[0]!; first > 0; first = shown(room)[0]!) {
    await room.loadOlder()
    assert.ok(shown(room)[0]! < first, `stopped at line ${first}`)
    assert.ok(count(room) <= 300, `${count(room)} lines`)
    fit(room)
  }
})

test('a channel left at its newest line keeps fifty lines and shows them at once', async () => {
  const room = enter(850)
  await up(room, 2)
  room.showChannel('other')
  assert.deepEqual(kept(room, 'general'), range(850, 900))
  asked.length = 0
  room.showChannel('general')
  inOrder(room, 850, 900)
  assert.equal(kept(room, 'general'), undefined)
  assert.equal(room.lineSpot(), null)
  assert.equal(room.takeScrollPlan(), 'bottom')
  assert.equal(behind(room), 0)
  await rest()
  assert.deepEqual(asked, [])
  await up(room, 2)
  inOrder(room, 750, 900)
})

for (const how of ['read far back', 'jumped back'] as const)
  test(`a channel ${how} and left has its newest fifty lines ready again`, async () => {
    const room = enter(850)
    if (how === 'read far back') await up(room, 10)
    else await room.openLine(all[100]!.id)
    asked.length = 0
    room.showChannel('other')
    assert.equal(kept(room, 'general'), undefined)
    room.onWire({ ...far(1), type: 'message' }, 'general')
    all = [...first, far(1)]
    await rest()
    assert.deepEqual(asked, ['newest'])
    assert.deepEqual(kept(room, 'general'), range(851, 901))
    room.showChannel('general')
    inOrder(room, 851, 901)
    assert.equal(away(room), false)
    assert.deepEqual(asked, ['newest'])
  })

test('a channel opened again before its newest lines are back waits for them, then shows them', async () => {
  const room = enter(850)
  await up(room, 10)
  asked.length = 0
  let open = () => undefined as void
  gate = new Promise((done) => (open = done))
  room.showChannel('other')
  room.showChannel('general')
  assert.deepEqual([shown(room).length, store.get(room.waitingAtom)], [0, true])
  open()
  await rest()
  inOrder(room, 850, 900)
  assert.deepEqual(asked, ['newest'])
  assert.equal(store.get(room.waitingAtom), false)
  assert.equal(room.takeScrollPlan(), 'bottom')
})

test('a group that is left lets go of every line, and a late page brings none back', async () => {
  const room = enter(850)
  const leave = room.join()
  await up(room, 5)
  room.showChannel('other')
  room.seedChannels({ third: all.slice(800) as never })
  assert.equal(kept(room, 'third')!.length, 50)
  let open = () => undefined as void
  gate = new Promise((done) => (open = done))
  room.showChannel('general')
  leave()
  await rest()
  open()
  await rest()
  assert.equal(count(room), 0)
  assert.equal((room as unknown as { tails: Map<string, unknown> }).tails.size, 0)
})

test('a delete that is refused puts its line back only where it belongs', async () => {
  const room = enter(850)
  const fetched = globalThis.fetch
  globalThis.fetch = (async (input: string, init?: RequestInit) => (init?.method === 'DELETE' ? (await rest(1500), Response.json({ error: 'no' }, { status: 500 })) : fetched(input, init))) as typeof fetch
  room.deleteOwn(store.get(room.linesAtom)[20]!)
  await up(room, 8)
  const held = shown(room)
  assert.ok(held.at(-1)! < 870)
  await rest(900)
  assert.deepEqual(shown(room), held)
  globalThis.fetch = fetched
})

const seal = (n: number) => ({ ...line(n), id: `s${n + 1}`, sealed: {} })
const sealedRange = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => seal(from + i))
const sealedShown = (room: Room) => store.get(room.linesAtom).map((one) => Number(one.id.slice(1)) - 1)
const sealedInOrder = (room: Room, from: number, to: number) => assert.deepEqual(sealedShown(room), range(from, to))
const readUp = async (room: Room, pages: number) => {
  room.setFollowing(false)
  const ids = () => store.get(room.linesAtom)
  const leave = room.watchList({ ...noHand, seen: () => ({ first: ids()[0]!.id, last: ids()[20]!.id }) })
  for (let i = 0; i < pages; i++) {
    await room.loadOlder()
    fit(room)
  }
  leave()
}
const readDown = async (room: Room, pages: number) => {
  const ids = () => store.get(room.linesAtom)
  const leave = room.watchList({ ...noHand, seen: () => ({ first: ids().at(-20)!.id, last: ids().at(-1)!.id }) })
  for (let i = 0; i < pages; i++) {
    await room.loadNewer()
    fit(room)
  }
  leave()
}

let ends = 900
let opened: string[] = []
const enterSealed = () => {
  ends = 900
  opened = []
  const room = serverChat(`sealed${++rooms}`)
  room.showChannel('general')
  const page = (from: number, to: number) => ({ lines: sealedRange(Math.max(0, from), Math.min(ends, to)) as never[], next: from > 0 ? seal(from).id : null })
  const ask = async (what: string) => {
    asked.push(what)
    await gate
  }
  room.seal = {
    older: async (_channel: string, before: string) => {
      await ask(before)
      const n = Number(before.slice(1)) - 1
      return page(n - 50, n)
    },
    newest: async () => {
      await ask('newest')
      return page(ends - 50, ends)
    },
    newer: async (_channel: string, after: string) => {
      await ask(`after ${after}`)
      return page(Number(after.slice(1)), Number(after.slice(1)) + 50).lines
    },
    around: async (_channel: string, id: string) => {
      await ask(`around ${id}`)
      const n = Number(id.slice(1)) - 1
      return page(n - 25, n + 25)
    },
    open: (lines: { id: string }[]) => opened.push(...lines.map((one) => one.id)),
    renew: () => undefined
  } as never
  room.putSealed('general', sealedRange(850, 900) as never, seal(850).id)
  return room
}

test('a shielded channel reads back and down again without a hole', async () => {
  const room = enterSealed()
  await readUp(room, 6)
  sealedInOrder(room, 550, 750)
  assert.equal(away(room), true)
  await readDown(room, 2)
  sealedInOrder(room, 650, 850)
  await readUp(room, 1)
  sealedInOrder(room, 600, 800)
  await readDown(room, 3)
  sealedInOrder(room, 700, 900)
  assert.equal(away(room), false)
  assert.ok(opened.includes(seal(899).id))
  await readUp(room, 1)
  sealedInOrder(room, 650, 850)
})

test('a shielded channel read back and cut at the bottom reads back without a hole', async () => {
  const room = enterSealed()
  await readUp(room, 3)
  sealedInOrder(room, 700, 900)
  room.setFollowing(true)
  room.addSealed('general', seal(900) as never)
  sealedInOrder(room, 701, 901)
  await readUp(room, 1)
  sealedInOrder(room, 651, 851)
})

test('a shielded channel read back and left keeps fifty lines and reads back without a hole', async () => {
  const room = enterSealed()
  await readUp(room, 3)
  room.showChannel('other')
  room.addSealed('general', seal(900) as never)
  assert.equal((room as unknown as { tails: Map<string, unknown[]> }).tails.get('general')!.length, 50)
  room.showChannel('general')
  sealedInOrder(room, 851, 901)
  await readUp(room, 2)
  sealedInOrder(room, 751, 901)
})

test('a shielded channel left far back has its newest lines ready again', async () => {
  const room = enterSealed()
  await readUp(room, 6)
  asked.length = 0
  room.showChannel('other')
  await rest()
  assert.deepEqual(asked, ['newest'])
  room.showChannel('general')
  sealedInOrder(room, 850, 900)
  await readUp(room, 1)
  sealedInOrder(room, 800, 900)
})

test('a shielded page that comes after the list was cut leaves no hole', async () => {
  const room = enterSealed()
  await readUp(room, 3)
  let open = () => undefined as void
  gate = new Promise((done) => (open = done))
  const late = room.loadOlder()
  room.setFollowing(true)
  room.addSealed('general', seal(900) as never)
  room.setFollowing(false)
  open()
  await late
  sealedInOrder(room, 701, 901)
  await readUp(room, 1)
  sealedInOrder(room, 651, 851)
})

test('a jump to an old plain line in a shielded channel reads both ways from there', async () => {
  const room = enterSealed()
  await room.openLine(all[600]!.id)
  await room.loadOlder()
  inOrder(room, 525, 625)
  assert.deepEqual(asked, [all[575]!.id])
  await readDown(room, 1)
  inOrder(room, 525, 675)
  room.backToLatest()
  await rest()
  sealedInOrder(room, 850, 900)
  await readUp(room, 1)
  sealedInOrder(room, 800, 900)
})

test('a shielded channel goes on from its last plain line to its first shielded one', async () => {
  const room = enterSealed()
  await room.openLine(all[880]!.id)
  await readDown(room, 1)
  const got = store.get(room.linesAtom)
  assert.deepEqual(got.filter((one) => !one.sealed).map((one) => at(one.id)), range(855, 900))
  assert.deepEqual(got.filter((one) => one.sealed).map((one) => one.id), sealedRange(0, 50).map((one) => one.id))
  assert.ok(asked.includes('after s0'))
})

test('a jump to a shielded line that is not held lands on it, and one press goes back', async () => {
  const room = enterSealed()
  assert.equal(await room.openLine('s301'), true)
  sealedInOrder(room, 275, 325)
  assert.equal(away(room), true)
  room.addSealed('general', seal(900) as never)
  ends = 901
  assert.equal(behind(room), 1)
  await readUp(room, 1)
  sealedInOrder(room, 225, 325)
  room.backToLatest()
  await rest()
  sealedInOrder(room, 851, 901)
  assert.equal(behind(room), 0)
})

type Said = { appendLine: (one: unknown) => void }
const say = (room: Room, from: number, to: number) => {
  for (let n = from; n < to; n++) (room as unknown as Said).appendLine(all[n])
}

test('a line jumped to stays while new lines come in', async () => {
  const room = enter(300, 500)
  all = first.slice(0, 500)
  const leave = reads(room, () => 340, () => 360)
  assert.equal(await room.openLine(all[350]!.id), true)
  all = first
  say(room, 500, 530)
  room.setFollowing(false)
  say(room, 530, 560)
  assert.ok(shown(room).includes(350))
  assert.equal(store.get(room.pausedAtom), true)
  assert.equal(behind(room), 60)
  leave()
  room.resume(false)
  await rest()
  say(room, 560, 561)
  assert.equal(store.get(room.pausedAtom), false)
  assert.equal(behind(room), 0)
})

test('a jump the list has not taken yet counts for the trim only while its line is held', async () => {
  for (const [name, gone] of [['held', false], ['deleted', true]] as const) {
    const room = enter(550, 750)
    room.setFollowing(false)
    const leave = reads(room, () => 700, () => 720)
    let open: () => void = () => undefined
    gate = new Promise((done) => (open = done))
    const loading = room.loadOlder()
    await room.jumpToReply(all[742]!.id)
    if (gone) room.onWire({ type: 'delete', id: all[742]!.id } as never, 'general')
    open()
    await loading
    gate = null
    fit(room)
    assert.ok(shown(room).includes(720), `${name}: the lines on screen stay`)
    assert.equal(shown(room).includes(742), !gone, name)
    assert.equal(shown(room)[0], 500, `${name}: the older page is in`)
    leave()
  }
})

test('a jump that ends at the bottom never pauses the chat', async () => {
  const room = enter(0, 500)
  const seen: boolean[] = []
  const stop = store.sub(room.pausedAtom, () => seen.push(store.get(room.pausedAtom)))
  await room.openLine(all[497]!.id)
  say(room, 500, 503)
  room.setFollowing(true)
  assert.equal(store.get(room.behindAtom), 0)
  say(room, 503, 504)
  stop()
  inOrder(room, 304, 504)
  assert.deepEqual(seen, [])
  assert.equal(store.get(room.behindAtom), 0)
})

test('a page or a reconnect that comes in with a jump does not call it off', async () => {
  const room = enter(850)
  room.setFollowing(false)
  const late = room.loadOlder()
  await room.openLine(all[870]!.id)
  await late
  assert.deepEqual(room.takeScrollPlan(), { id: all[870]!.id })
  room.setFollowing(true)
  await room.openLine(all[870]!.id)
  room.seedChannels({ general: all.slice(850) as never })
  assert.deepEqual(room.takeScrollPlan(), { id: all[870]!.id })
})

test('an older page that lands with a press back to the newest line does not call the press off', async () => {
  for (const [smooth, plan] of [
    [true, 'smooth'],
    [false, 'bottom']
  ] as const) {
    const room = enter(850)
    room.setFollowing(false)
    const late = room.loadOlder()
    room.resume(smooth)
    await late
    inOrder(room, 800, 900)
    assert.equal(room.takeScrollPlan(), plan)
  }
})

test('an older page keeps the place of someone who left the newest line again', async () => {
  const room = enter(850)
  const late = room.loadOlder()
  room.resume(true)
  room.setFollowing(false)
  await late
  assert.equal(room.takeScrollPlan(), 'keep')
})

test('a page waits for a turning wheel, and its encrypted lines are opened once they are in the chat', async () => {
  const room = enter(800)
  let still = () => undefined as void
  const wheel = new Promise<void>((done) => (still = done))
  const leave = reads(room, () => 800, () => 820, { rests: () => wheel })
  room.setFollowing(false)
  let landed = false
  const plain = room.loadOlder().then(() => (landed = true))
  await rest(20)
  assert.equal(landed, false)
  assert.equal(shown(room)[0], 800)
  still()
  await plain
  assert.equal(shown(room)[0], 750)
  leave()

  const sealed = enterSealed()
  const there: boolean[] = []
  Object.assign(sealed.seal!, { open: (lines: { id: string }[]) => there.push(...lines.map(({ id }) => store.get(sealed.linesAtom).some((one) => one.id === id))) })
  const away = sealed.watchList({ ...noHand, rests: () => rest(20) as Promise<void>, seen: () => ({ first: seal(850).id, last: seal(870).id }) })
  sealed.setFollowing(false)
  await sealed.loadOlder()
  assert.equal(there.length, 50)
  assert.ok(there.every(Boolean), 'lines were opened before they were in the chat')
  away()
})
