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
const all = Array.from({ length: 900 }, (_, n) => line(n))
const at = (id: string) => all.findIndex((one) => one.id === id)

const asked: string[] = []
let down = false
let gate: Promise<void> | null = null

globalThis.fetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input), 'http://localhost/')
  const around = /\/around\/(.+)$/.exec(url.pathname)
  if (around) {
    const n = at(decodeURIComponent(around[1]!))
    return Response.json({ lines: all.slice(Math.max(0, n - 25), n + 25) })
  }
  if (!url.pathname.endsWith('/before')) return Response.json([])
  const id = url.searchParams.get('id')
  if (!id) return Response.json({ lines: [] })
  asked.push(id)
  await gate
  if (down) return Response.json({ error: 'database error' }, { status: 500 })
  return Response.json({ lines: all.slice(Math.max(0, at(id) - 50), at(id)) })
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

const now = Date.now
let later = 0
beforeEach(() => {
  asked.length = 0
  down = false
  gate = null
  later = 0
  Date.now = () => now() + later
})
afterEach(() => {
  Date.now = now
})

test('every page of older lines loads, back to the first', async () => {
  const room = enter(850)
  room.setFollowing(false)
  for (let i = 0; i < 30; i++) await room.loadOlder()
  inOrder(room, 0, 900)
  assert.equal(asked.length, 18)
})

test('a page that fails is asked for again only after a wait', async () => {
  const room = enter(850)
  room.setFollowing(false)
  down = true
  for (let i = 0; i < 20; i++) await room.loadOlder()
  assert.equal(asked.length, 1)
  down = false
  later = 3100
  await room.loadOlder()
  inOrder(room, 800, 900)
})

test('lines loaded by reading back stay when a reconnect merges the newest', async () => {
  const room = enter(850)
  room.setFollowing(false)
  for (let i = 0; i < 30; i++) await room.loadOlder()
  room.seedChannels({ general: all.slice(850) as never })
  inOrder(room, 0, 900)
  room.setFollowing(true)
  room.seedChannels({ general: all.slice(850) as never })
  inOrder(room, 400, 900)
  room.setFollowing(false)
  await room.loadOlder()
  inOrder(room, 350, 900)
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

test('a shielded channel reads back past 500 lines', async () => {
  const room = serverChat('shielded')
  room.showChannel('general')
  const sealed = (from: number, to: number) => all.slice(from, to).map((one) => ({ ...one, sealed: {} })) as never[]
  room.seal = {
    older: async (_channel: string, before: string) => {
      asked.push(before)
      const n = at(before)
      return { lines: sealed(Math.max(0, n - 50), n), next: n - 50 > 0 ? all[n - 50]!.id : null }
    }
  } as never
  room.putSealed('general', sealed(850, 900), all[850]!.id)
  room.setFollowing(false)
  for (let i = 0; i < 17; i++) await room.loadOlder()
  inOrder(room, 0, 900)
  assert.equal(asked.length, 17)
})

const far = (n: number) => ({ ...line(n), id: `${5000 + n}-0`, at: 5000 + n })
const hear = (room: Room, one: object) => (room as unknown as { appendLine: (one: object) => void }).appendLine(one)

test('a new line does not cut what was loaded by reading back', async () => {
  const room = enter(850)
  room.setFollowing(false)
  for (let i = 0; i < 1500; i++) hear(room, far(i))
  for (let i = 0; i < 17; i++) await room.loadOlder()
  assert.equal(shown(room)[0], 0)
  for (let i = 1500; i < 2100; i++) hear(room, far(i))
  assert.equal(store.get(room.linesAtom).length, 3000)
  assert.equal(shown(room)[0], 0)
})

test('a chat left scrolled up in a busy channel stays bounded', () => {
  const room = enter(850)
  room.setFollowing(false)
  for (let i = 0; i < 2600; i++) hear(room, far(i))
  assert.equal(store.get(room.linesAtom).length, 2050)
  assert.equal(store.get(room.linesAtom).at(-1)!.id, far(2599).id)
  room.setFollowing(true)
  hear(room, far(2600))
  assert.equal(store.get(room.linesAtom).length, 500)
})

const kept = (room: Room, channel: string) => (room as unknown as { tails: Map<string, { id: string }[]> }).tails.get(channel)!.map((one) => at(one.id))
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

test('a channel read far back keeps only its newest 500 lines once another is shown', async () => {
  const room = enter(850)
  room.setFollowing(false)
  for (let i = 0; i < 17; i++) await room.loadOlder()
  inOrder(room, 0, 900)
  room.showChannel('other')
  assert.deepEqual(kept(room, 'general'), range(400, 900))
  room.showChannel('general')
  inOrder(room, 400, 900)
  assert.equal(room.lineSpot(), null)
  assert.equal(room.takeScrollPlan(), 'bottom')
  assert.equal(store.get(room.behindAtom), 0)
  room.setFollowing(false)
  await room.loadOlder()
  assert.deepEqual(kept(room, 'general'), range(400, 900))
  for (let i = 0; i < 8; i++) await room.loadOlder()
  inOrder(room, 0, 900)
})

test('a channel left at an old line it jumped to keeps the newest 500 lines', async () => {
  const room = enter(850)
  room.setFollowing(false)
  for (let i = 0; i < 12; i++) await room.loadOlder()
  inOrder(room, 250, 900)
  await room.openLine(all[100]!.id)
  inOrder(room, 75, 125)
  room.showChannel('other')
  assert.deepEqual(kept(room, 'general'), range(400, 900))
  room.showChannel('general')
  inOrder(room, 400, 900)
  assert.equal(store.get(room.pinnedAtom), false)
})

test('a short channel is kept whole when another is shown', () => {
  const room = enter(400)
  room.showChannel('other')
  room.showChannel('general')
  inOrder(room, 400, 900)
})

test('lines wait to be cut while a hand is on the chat, up to a limit', () => {
  const room = enter(850)
  const count = () => store.get(room.linesAtom).length
  let hand = false
  let n = 0
  const more = (lines: number) => {
    for (const end = n + lines; n < end; n++) hear(room, far(n))
  }
  const leave = room.watchHand(() => hand)
  room.setFollowing(false)
  more(2100)
  assert.equal(count(), 2050)
  const first = store.get(room.linesAtom)[0]!.id
  hand = true
  more(500)
  assert.equal(count(), 2550)
  assert.equal(store.get(room.linesAtom)[0]!.id, first)
  for (let i = 0; i < 64; i++) {
    more(100)
    assert.equal(count(), 2550)
  }
  hand = false
  more(1)
  assert.equal(count(), 2541)
  more(100)
  assert.equal(count(), 2050)
  hand = true
  room.setFollowing(true)
  more(600)
  assert.equal(count(), 1000)
  leave()
  more(1)
  assert.equal(count(), 500)
})

const SEALED = 1200
const seal = (n: number) => ({ ...line(n), id: `s${n + 1}`, sealed: {} })
const sealedRange = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => seal(from + i))
const sealedShown = (room: Room) => store.get(room.linesAtom).map((one) => Number(one.id.slice(1)) - 1)
const sealedInOrder = (room: Room, from: number, to: number) => assert.deepEqual(sealedShown(room), Array.from({ length: to - from }, (_, i) => from + i))
const readUp = async (room: Room, pages: number) => {
  room.setFollowing(false)
  for (let i = 0; i < pages; i++) await room.loadOlder()
}

const enterSealed = () => {
  const room = serverChat(`sealed${++rooms}`)
  room.showChannel('general')
  room.seal = {
    older: async (_channel: string, before: string) => {
      asked.push(before)
      await gate
      const n = Number(before.slice(1)) - 1
      const from = Math.max(0, n - 50)
      return { lines: sealedRange(from, n), next: from > 0 ? seal(from).id : null }
    }
  } as never
  room.putSealed('general', sealedRange(850, 900) as never, seal(850).id)
  return room
}

for (const [pages, name] of [
  [12, 'part'],
  [17, 'all']
] as const) {
  test(`a shielded channel read back in ${name} and cut at the bottom reads back without a hole`, async () => {
    const room = enterSealed()
    await readUp(room, pages)
    room.setFollowing(true)
    room.addSealed('general', seal(900) as never)
    sealedInOrder(room, 401, 901)
    await readUp(room, 1)
    sealedInOrder(room, 351, 901)
    await readUp(room, 10)
    sealedInOrder(room, 0, 901)
  })

  test(`a shielded channel read back in ${name} and cut while another is shown reads back without a hole`, async () => {
    const room = enterSealed()
    await readUp(room, pages)
    room.showChannel('other')
    room.addSealed('general', seal(900) as never)
    room.showChannel('general')
    sealedInOrder(room, 401, 901)
    await readUp(room, 11)
    sealedInOrder(room, 0, 901)
  })

  test(`a shielded channel read back in ${name} and left keeps 500 lines and reads back without a hole`, async () => {
    const room = enterSealed()
    await readUp(room, pages)
    room.showChannel('other')
    assert.equal(kept(room, 'general').length, 500)
    room.showChannel('general')
    sealedInOrder(room, 400, 900)
    await readUp(room, 11)
    sealedInOrder(room, 0, 900)
  })

  test(`a shielded channel read back in ${name} and cut by a merge reads back without a hole`, async () => {
    const room = enterSealed()
    await readUp(room, pages)
    room.setFollowing(true)
    room.putSealed('general', sealedRange(900, 920) as never)
    sealedInOrder(room, 420, 920)
    await readUp(room, 11)
    sealedInOrder(room, 0, 920)
  })
}

test('a shielded page that comes after the list was cut leaves no hole', async () => {
  const room = enterSealed()
  await readUp(room, 12)
  let open = () => undefined as void
  gate = new Promise((done) => (open = done))
  const late = room.loadOlder()
  room.setFollowing(true)
  room.addSealed('general', seal(900) as never)
  room.setFollowing(false)
  open()
  await late
  sealedInOrder(room, 401, 901)
  await readUp(room, 11)
  sealedInOrder(room, 0, 901)
})

test('a jump to an old plain line in a shielded channel reads up from there', async () => {
  const room = enterSealed()
  await room.openLine(all[600]!.id)
  await room.loadOlder()
  inOrder(room, 525, 625)
  assert.deepEqual(asked, [all[575]!.id])
  room.backToLatest()
  sealedInOrder(room, 850, 900)
  await readUp(room, 17)
  sealedInOrder(room, 0, 900)
})

test('a shielded tail cut behind a jump reads back without a hole', async () => {
  const room = enterSealed()
  await readUp(room, 17)
  await room.openLine(all[600]!.id)
  for (let n = 900; n < 900 + SEALED; n++) room.addSealed('general', seal(n) as never)
  room.backToLatest()
  sealedInOrder(room, 100, 2100)
  await readUp(room, 2)
  sealedInOrder(room, 0, 2100)
})

test('a shielded page that comes after a jump goes to the saved tail', async () => {
  const room = enterSealed()
  await readUp(room, 12)
  let open = () => undefined as void
  gate = new Promise((done) => (open = done))
  const late = room.loadOlder()
  await room.openLine(all[600]!.id)
  open()
  await late
  inOrder(room, 575, 625)
  room.backToLatest()
  sealedInOrder(room, 400, 900)
  await readUp(room, 8)
  sealedInOrder(room, 0, 900)
})

type Said = { appendLine: (one: unknown) => void }
const say = (room: Room, from: number, to: number) => {
  for (let n = from; n < to; n++) (room as unknown as Said).appendLine(all[n])
}

test('a line jumped to stays while new lines come in', async () => {
  const room = enter(0, 500)
  assert.equal(await room.openLine(all[40]!.id), true)
  say(room, 500, 530)
  room.setFollowing(false)
  say(room, 530, 560)
  inOrder(room, 0, 560)
  assert.equal(store.get(room.pausedAtom), true)
  assert.equal(store.get(room.behindAtom), 60)
  room.resume(false)
  say(room, 560, 561)
  inOrder(room, 61, 561)
  assert.equal(store.get(room.pausedAtom), false)
  assert.equal(store.get(room.behindAtom), 0)
})

test('one new line after a jump among 900 loaded lines cuts nothing', async () => {
  const room = enter(450, 899)
  room.setFollowing(false)
  for (let i = 0; i < 9; i++) await room.loadOlder()
  inOrder(room, 0, 899)
  room.setFollowing(true)
  await room.openLine(all[700]!.id)
  say(room, 899, 900)
  inOrder(room, 0, 900)
  assert.equal(store.get(room.behindAtom), 1)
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
  inOrder(room, 4, 504)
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
