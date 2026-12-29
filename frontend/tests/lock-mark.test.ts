import assert from 'node:assert/strict'
import { afterEach, before, beforeEach, test } from 'node:test'
import { settle } from './quiet.ts'
import { people, type Tab, world } from './shield-wiped-rig.ts'

const mark = await import('../src/infra/shield/lock-mark.ts')
const { ANN } = people
const KEY = 'shield-lock'
const random = Math.random
const setItem = localStorage.setItem

const shortMarks = () => void (Math.random = () => 0.5)
const longMarks = () => void (Math.random = random)
const stored = () => world.marks.get(KEY)?.split(' ')[0]
const keysLeft = () => ['self', 'device'].filter((name) => [...(world.disk.get(name)?.keys() ?? [])].some((key) => key !== 'pref'))

const told: string[] = []
mark.onLockElsewhere((change) => void told.push(change))

before(world.begin)
beforeEach(() => {
  world.begin()
  told.length = 0
})
afterEach(() => {
  longMarks()
  localStorage.setItem = setItem
})

const elsewhere = (value: string) => void world.marks.set(KEY, value)
const refusesWrites = (meanwhile: () => void = () => undefined) => {
  localStorage.setItem = () => {
    meanwhile()
    throw new DOMException('no room', 'QuotaExceededError')
  }
}
const lockedBefore = () => {
  elsewhere('locked 1.one')
  const still = mark.noLockSince()
  told.length = 0
  return still
}

test('a refused mark of an unlock is not a lock from elsewhere', () => {
  const still = lockedBefore()
  refusesWrites()
  mark.unlockBegins()
  assert.deepEqual([still(), told], [true, []])
  mark.tellLock('open')
  assert.deepEqual([still(), told], [true, []])
})

test('a refused mark of a lock does not bring an old unlock back', () => {
  elsewhere('open 1.one')
  mark.noLockSince()
  told.length = 0
  refusesWrites()
  mark.countLock()
  mark.tellLock('locked')
  mark.noLockSince()
  assert.deepEqual(told, [])
})

for (const [what, go] of [
  ['the start of an unlock', () => mark.unlockBegins()],
  ['the end of an unlock', () => mark.tellLock('open')]
] as const)
  test(`a lock from elsewhere that lands while the mark for ${what} is refused counts`, () => {
    const still = lockedBefore()
    refusesWrites(() => elsewhere('locked 2.two'))
    go()
    assert.deepEqual([still(), told], [false, ['locked']])
  })

test('a lock from elsewhere right before or right after a refused mark counts', () => {
  for (const when of ['before', 'after']) {
    const still = lockedBefore()
    refusesWrites()
    if (when === 'before') elsewhere('locked 2.two')
    mark.unlockBegins()
    if (when === 'after') elsewhere('locked 2.two')
    assert.deepEqual([still(), told], [false, ['locked']], when)
  }
})

test('a storage that neither reads nor writes tells of no lock', () => {
  world.noStorage()
  mark.noLockSince()
  told.length = 0
  const still = mark.noLockSince()
  mark.unlockBegins()
  mark.tellLock('open')
  mark.tellLock('locked')
  assert.deepEqual([still(), told], [true, []])
})

const opened = async () => {
  const tab = await world.visit()
  await tab.ready(ANN)
  return tab
}
const lockedWithoutRoom = async (tab: Tab) => {
  world.noRoom()
  shortMarks()
  world.marks.set(KEY, 'open 1767000000000.aaaa')
  await tab.shield.lockShield()
  await settle()
  longMarks()
  assert.deepEqual([tab.shown(), stored(), keysLeft()], ['locked', 'locked', []])
}

for (const when of ['in the same page', 'after a reload', 'in a new tab'])
  test(`the phrase opens the chats at the first try with the storage full to the last letter, ${when}`, async () => {
    const tab = await opened()
    await lockedWithoutRoom(tab)
    if (when !== 'in the same page') world.close(tab)
    const mine = when === 'in the same page' ? tab : await world.visit(when === 'after a reload' ? tab.name : undefined)
    await settle()
    assert.equal(mine.shown(), 'locked')
    assert.equal(await mine.shield.unlockShield(ANN.phrase), 'ok')
    await settle()
    assert.deepEqual([mine.shown(), !!mine.shield.shieldSigner(), stored()], ['ready', true, 'locked'])
    const next = await world.visit(mine.name)
    await settle()
    assert.equal(next.shown(), 'ready')
  })

for (const heard of ['at once', 'late'])
  test(`a lock in another tab at each step of an unlock wins with the storage full, heard ${heard}`, async () => {
    const wrong: string[] = []
    for (let at = 1, ended = false; !ended; at++) {
      assert.ok(at < 60, 'the work never ends')
      world.begin()
      const tab = await opened()
      const other = await opened()
      await lockedWithoutRoom(tab)
      const pause = world.pauseAt(at)
      const unlock = tab.shield.unlockShield(ANN.phrase)
      await settle()
      ended = !pause.reached
      if (ended) pause.open()
      if (heard === 'late') world.hearLate()
      const was = world.marks.get(KEY)
      Math.random = () => 0.25
      await other.shield.lockShield()
      longMarks()
      assert.equal(stored() === 'locked' && world.marks.get(KEY) !== was, true)
      pause.open()
      await unlock
      await world.hear()
      const next = await world.visit(tab.name)
      await settle()
      const shown = [tab.shown(), !!tab.shield.shieldSigner(), other.shown(), next.shown(), keysLeft().length].join()
      if (shown !== 'locked,false,locked,locked,0') wrong.push(`step ${at}: ${shown}`)
    }
    assert.deepEqual(wrong, [])
  })

test('a reload at each step of an unlock with the storage full: open stays open, else the phrase opens once', async () => {
  const wrong: string[] = []
  for (let at = 1, ended = false; !ended; at++) {
    assert.ok(at < 60, 'the work never ends')
    world.begin()
    const tab = await opened()
    await lockedWithoutRoom(tab)
    const cut = world.cutOff(tab, at)
    void tab.shield.unlockShield(ANN.phrase)
    await settle()
    ended = cut.names.length < at
    const was = tab.shown()
    world.close(tab)
    const next = await world.visit(tab.name)
    await settle()
    const shown = next.shown()
    if (was === 'ready' && shown !== 'ready') wrong.push(`step ${at}: ${shown} after it was open`)
    if (shown === 'locked' && (await next.shield.unlockShield(ANN.phrase)) !== 'ok') wrong.push(`step ${at}: the phrase does not open`)
    await settle()
    if (next.shown() !== 'ready') wrong.push(`step ${at}: ${next.shown()}`)
  }
  assert.deepEqual(wrong, [])
})
