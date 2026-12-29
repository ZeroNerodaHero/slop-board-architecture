import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { settle } from './quiet.ts'
import { people, type Tab, world } from './shield-wiped-rig.ts'

const { ANN, BEN, CAT } = people
const always = () => true
type Kept = { pairs: [string, number][] }
type Lists = Pick<typeof import('../src/infra/shield/dm-store.ts'), 'addSeen' | 'sawKept' | 'seenBook'>

const { seenCheck, SEEN_KEEP } = await import('../src/infra/shield/dm-logic.ts')
const of = <T>(tab: Tab, file: string) => import(new URL(`../src/infra/${file}?tab=${tab.name}`, import.meta.url).href) as Promise<T>
const lists = (tab: Tab) => of<Lists>(tab, 'shield/dm-store.ts')
const pairs = (from: string) => (world.disk.get('seen')?.get(from) as Kept | undefined)?.pairs ?? []
const ids = (from: string) => pairs(from).map(([, id]) => id).sort((a, b) => a - b)
const fill = (from: string, count: number) => void world.disk.get('seen')!.set(from, { pairs: Array.from({ length: count }, (_, i) => [`old${i + 1}`, i + 1]) })

const opened = async () => {
  const tab = await world.visit()
  await tab.ready(tab.store.get(tab.auth.myIdAtom) === CAT.id ? CAT : ANN)
  return tab
}
const add = async (tab: Tab, mid: string, id: number, still = always) => {
  const { addSeen, seenBook } = await lists(tab)
  const book = await seenBook(BEN.id)
  const found = seenCheck(book, mid, id)
  if (found === 'new') addSeen(BEN.id, book, mid, id, still)
  return found
}
const check = async (tab: Tab, mid: string, id: number) => seenCheck(await (await lists(tab)).seenBook(BEN.id), mid, id)

beforeEach(async () => {
  await settle()
  world.begin()
})

test('two tabs that save side by side keep both', async () => {
  const [one, two] = [await opened(), await opened()]
  fill(BEN.id, 3)
  for (const tab of [one, two]) assert.equal(await check(tab, 'old1', 1), 'same')
  await add(one, 'a', 11)
  await settle()
  await add(two, 'b', 12)
  await settle()
  assert.deepEqual(ids(BEN.id), [1, 2, 3, 11, 12])
})

test('two tabs that save at the same moment keep both', async () => {
  const [one, two] = [await opened(), await opened()]
  await Promise.all([add(one, 'a', 11), add(two, 'b', 12), add(one, 'c', 13), add(two, 'd', 14)])
  await settle()
  assert.deepEqual(ids(BEN.id), [11, 12, 13, 14])
})

test('a tab that saves learns what the other tab saved', async () => {
  const [one, two] = [await opened(), await opened()]
  for (const tab of [one, two]) await check(tab, 'a', 11)
  await add(one, 'a', 11)
  await settle()
  await add(two, 'b', 12)
  await settle()
  assert.deepEqual([await check(two, 'a', 11), await check(two, 'a', 15)], ['same', 'replay'])
})

test('two tabs that save the same line keep it once, and it stays good in both', async () => {
  const [one, two] = [await opened(), await opened()]
  assert.deepEqual(await Promise.all([add(one, 'a', 11), add(two, 'a', 11)]), ['new', 'new'])
  await settle()
  assert.deepEqual([pairs(BEN.id), world.saved().filter((name) => name === 'seen').length], [[['a', 11]], 1])
  for (const tab of [one, two, await opened()]) assert.equal(await add(tab, 'a', 11), 'same')
})

test('a saved list is joined, also when it comes late', async () => {
  const tab = await opened()
  fill(BEN.id, 5)
  world.missReads(1)
  assert.equal(await add(tab, 'a', 11), 'new')
  await settle()
  assert.deepEqual(ids(BEN.id), [1, 2, 3, 4, 5, 11])
  assert.deepEqual([await check(tab, 'old2', 2), await check(tab, 'old2', 12), await check(tab, 'a', 11)], ['same', 'replay', 'same'])
})

test('a list that did not come is asked for again', async () => {
  const tab = await opened()
  fill(BEN.id, 5)
  world.missReads(1)
  await check(tab, 'old2', 2)
  assert.equal(await check(tab, 'old2', 12), 'replay')
})

test('a browser that cannot open its storage keeps the list for the visit', async () => {
  const tab = await opened()
  world.breakStorage('all')
  assert.equal(await add(tab, 'a', 11), 'new')
  await settle()
  assert.deepEqual([await add(tab, 'a', 11), await check(tab, 'a', 12), await check(tab, 'b', 11)], ['same', 'replay', 'swapped'])
})

test('what found no room is saved as soon as there is room', async () => {
  const [one, two] = [await opened(), await opened()]
  fill(BEN.id, 2)
  await check(one, 'a', 11)
  world.breakStorage('writes')
  await add(one, 'a', 11)
  await add(one, 'b', 12)
  await settle()
  assert.deepEqual(ids(BEN.id), [1, 2])
  world.breakStorage('nothing')
  await add(two, 'c', 13)
  await add(one, 'd', 14)
  await settle()
  assert.deepEqual(ids(BEN.id), [1, 2, 11, 12, 13, 14])
})

test('what found no room before a lock is not saved after it', async () => {
  const tab = await opened()
  let locked = false
  world.breakStorage('writes')
  await add(tab, 'a', 11, () => !locked)
  await settle()
  world.breakStorage('nothing')
  locked = true
  await add(tab, 'b', 12)
  await settle()
  assert.deepEqual(ids(BEN.id), [12])
})

test('a line that comes while a save fails is saved by itself', async () => {
  const tab = await opened()
  let wanted = true
  await check(tab, 'a', 11)
  await add(tab, 'a', 11, () => wanted)
  wanted = false
  await add(tab, 'b', 12)
  await settle()
  assert.deepEqual(ids(BEN.id), [12])
})

test('what is saved is not held any longer', async () => {
  const tab = await opened()
  world.breakStorage('writes')
  await add(tab, 'a', 11)
  await settle()
  const book = await (await lists(tab)).seenBook(BEN.id)
  assert.equal(book.unsaved.length, 1)
  world.breakStorage('nothing')
  await add(tab, 'b', 12)
  await settle()
  assert.equal(book.unsaved.length, 0)
})

test('a line read before a lock is not told to the list after it', async () => {
  const tab = await opened()
  const { sawKept } = await lists(tab)
  await check(tab, 'a', 11)
  sawKept(BEN.id, 'a', 11, () => false)
  assert.equal(await check(tab, 'a', 12), 'new')
  sawKept(BEN.id, 'a', 11, always)
  assert.equal(await check(tab, 'a', 12), 'replay')
})

test('a full list loses its oldest lines only', async () => {
  const [one, two] = [await opened(), await opened()]
  fill(BEN.id, SEEN_KEEP)
  for (const tab of [one, two]) await check(tab, 'old1', 1)
  await add(one, 'a', 9001)
  await settle()
  await add(two, 'b', 9002)
  await settle()
  const kept = pairs(BEN.id)
  assert.deepEqual([kept.length, kept[0], kept.slice(-2)], [SEEN_KEEP, ['old3', 3], [['a', 9001], ['b', 9002]]])
})

test('a full list keeps its newest line in the tab too', async () => {
  const tab = await opened()
  fill(BEN.id, SEEN_KEEP)
  for (const [mid, id] of [['a', 9001], ['b', 9002]] as const) {
    assert.equal(await add(tab, mid, id), 'new')
    await settle()
    assert.deepEqual([await check(tab, mid, id), await check(tab, mid, id + 500)], ['same', 'replay'])
  }
  assert.deepEqual([await check(tab, 'old2', 9500), await check(tab, 'old3', 9500)], ['new', 'replay'])
})

test('a full list in a tab that saved nothing for a while loses its oldest lines only', async () => {
  const [one, two] = [await opened(), await opened()]
  fill(BEN.id, SEEN_KEEP)
  await check(two, 'old1', 1)
  for (let i = 1; i <= 20; i++) await add(one, `a${i}`, 9000 + i)
  await settle()
  await add(two, 'b', 9100)
  await settle()
  const known = (await (await lists(two)).seenBook(BEN.id)).order
  assert.equal(known.length, SEEN_KEEP)
  assert.deepEqual(known, pairs(BEN.id).map(([mid]) => mid))
})

for (const count of [0, SEEN_KEEP]) test(`two tabs that note one line in two rows agree on the stored row, with ${count} notes before it`, async () => {
  const [one, two] = [await opened(), await opened()]
  fill(BEN.id, count)
  for (const tab of [one, two]) await check(tab, 'old1', 1)
  assert.equal(await add(one, 'm', 9001), 'new')
  await settle()
  assert.equal(await add(two, 'm', 9500), 'new')
  await settle()
  assert.deepEqual(pairs(BEN.id).filter(([mid]) => mid === 'm'), [['m', 9001]])
  for (const tab of [one, two]) assert.deepEqual([await check(tab, 'm', 9001), await check(tab, 'm', 9500)], ['same', 'replay'])
})

test('an old line read from the kept copy takes no place in a full list', async () => {
  const tab = await opened()
  const { sawKept } = await lists(tab)
  fill(BEN.id, SEEN_KEEP)
  await check(tab, 'old1', 1)
  for (let i = 0; i < 50; i++) sawKept(BEN.id, `kept${i}`, -i, always)
  const found = []
  for (let i = 1; i <= SEEN_KEEP; i++) found.push(await check(tab, `old${i}`, 9000 + i))
  assert.equal(found.filter((verdict) => verdict !== 'replay').length, 0)
})

test('a newer line read from the kept copy is noted in a full list too', async () => {
  const tab = await opened()
  const { sawKept } = await lists(tab)
  fill(BEN.id, SEEN_KEEP)
  await check(tab, 'old1', 1)
  for (let i = 0; i < 20; i++) sawKept(BEN.id, `kept${i}`, 9000 + i, always)
  for (let i = 0; i < 20; i++) assert.deepEqual([await check(tab, `kept${i}`, 9000 + i), await check(tab, `kept${i}`, 9500 + i)], ['same', 'replay'])
})

const chat = {
  private: { from: BEN.id, open: async (tab: Tab) => {
    await tab.dms.loadDms()
    await tab.openChat()
  }, locks: async (tab: Tab) => tab.store.get(tab.dms.dmThreadsAtom).ben!.lines.map((l) => l.lock) },
  group: { from: `g:${BEN.id}`, open: async (tab: Tab) => tab.openGroup(), locks: async (tab: Tab) => {
    const { serverChat } = await of<typeof import('../src/infra/atoms/chat-atoms.ts')>(tab, 'atoms/chat-atoms.ts')
    return tab.store.get(serverChat('club').linesAtom).map((l) => l.lock)
  } }
}

for (const [kind, { from, open, locks }] of Object.entries(chat)) {
  const read = async (tab: Tab) => {
    tab.leaveChats()
    await settle()
    await open(tab)
    await settle()
    return locks(tab)
  }
  const good = (found: unknown[]) => assert.deepEqual([found.length > 0, found.filter((lock) => lock !== 'ok')], [true, []])

  const refused = (found: unknown[]) => found.filter((lock) => lock === 'bad').length
  const takeTurns = async (one: Tab, two: Tab) => {
    for (const first of [one, two]) {
      await world.says('hello')
      good(await read(first))
    }
  }

  test(`a ${kind} chat open in two tabs saves every line, also after one of them closes`, async () => {
    await world.chatWith()
    const [one, two] = [await opened(), await opened()]
    await takeTurns(one, two)
    const before = ids(from).length
    for (let i = 0; i < 10; i++) {
      await world.says(`line ${i}`)
      good(await read(one))
      good(await read(two))
    }
    assert.equal(ids(from).length, before + 10)
    world.close(one)
    await world.says('last')
    good(await read(two))
    assert.equal(ids(from).length, before + 11)
    good(await read(await opened()))
  })

  test(`a ${kind} chat read at once in two tabs, twice, stays good`, async () => {
    await world.chatWith()
    for (let i = 0; i < 5; i++) await world.says(`line ${i}`)
    const [one, two] = [await opened(), await opened()]
    for (let i = 0; i < 2; i++) for (const found of await Promise.all([read(one), read(two)])) good(found)
    assert.equal(new Set(ids(from)).size, ids(from).length)
  })

  test(`a ${kind} chat reads the same in both tabs`, async () => {
    await world.chatWith()
    const [one, two] = [await opened(), await opened()]
    await takeTurns(one, two)
    await world.says('new')
    for (const tab of [one, two]) good(await read(tab))
    world.repeats(-1)
    for (const tab of [two, one]) assert.equal(refused(await read(tab)), 1)
  })

  test(`a ${kind} chat reads the same when its list comes late`, async () => {
    await world.chatWith()
    good(await read(await opened()))
    const two = await opened()
    await world.says('new')
    world.missReads(1)
    good(await read(two))
    world.repeats(0)
    assert.equal(refused(await read(two)), 1)
    assert.equal(refused(await read(await opened())), 1)
  })
}

test('a page of fifty lines asks for no more saves than lines', async () => {
  await world.chatWith()
  const tab = await opened()
  await chat.private.open(tab)
  await settle()
  for (let i = 0; i < 50; i++) await world.says(`line ${i}`)
  world.saved()
  tab.leaveChats()
  await chat.private.open(tab)
  await settle()
  const saves = world.saved().filter((name) => name === 'seen').length
  assert.ok(saves <= 50, `${saves} saves`)
  tab.leaveChats()
  await chat.private.open(tab)
  await settle()
  assert.deepEqual(world.saved(), [])
})

test('the next account starts with an empty list', async () => {
  await world.chatWith()
  const tab = await opened()
  await chat.private.open(tab)
  await settle()
  world.breakStorage('writes')
  await add(tab, 'a', 11)
  await settle()
  world.breakStorage('nothing')
  await tab.auth.logout()
  await settle()
  await tab.signIn(CAT)
  assert.equal(await add(tab, 'b', 12), 'new')
  await settle()
  assert.deepEqual(pairs(BEN.id), [['b', 12]])
})
