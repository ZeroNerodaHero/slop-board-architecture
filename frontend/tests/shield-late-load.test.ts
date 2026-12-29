import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { settle, until } from './quiet.ts'
import { people, type Tab, world } from './shield-wiped-rig.ts'

const { newPhrase } = await import('../src/infra/shield/phrase.ts')
const { ANN } = people

before(world.begin)

const arrives = async () => {
  const tab = await world.visit()
  await until(() => tab.store.get(tab.auth.myIdAtom) === ANN.id && ['locked', 'ready'].includes(tab.shown()), 'the keys never loaded')
  await settle()
  return tab
}
const opened = async () => {
  const tab = await world.visit()
  await tab.ready(ANN)
  assert.equal(tab.shown(), 'ready')
  return tab
}
const locked = async () => {
  const tab = await opened()
  await tab.shield.lockShield()
  await settle()
  return tab
}
const recordGoes = () => {
  world.disk.get('self')!.clear()
  world.disk.get('device')?.clear()
}
const remembers = async () => {
  const tab = await opened()
  world.disk.get('self')!.clear()
  return tab
}
const isOpen = (tab: Tab) => tab.shown() === 'ready' && !!tab.shield.shieldSigner() && !!tab.shield.shieldCacheKey()
const isShut = (tab: Tab) => tab.shown() === 'locked' && !tab.shield.shieldSigner() && !tab.shield.shieldCacheKey()
const told = (tab: Tab) => `${tab.shown()}, ${tab.shield.shieldSigner() ? 'signer' : 'no signer'}`
const kidOf = (tab: Tab) => String(tab.shield.shieldSigner()?.kid)

async function atEachStep(round: (pause: (tab: Tab) => Promise<{ goesOn: () => Promise<void>; ended: boolean }>) => Promise<string | false>) {
  const wrong: string[] = []
  for (let at = 1, ended = false; !ended; at++) {
    assert.ok(at < 80, 'the load never ends')
    world.begin()
    const said = await round(async (tab) => {
      const gate = world.pauseAt(at)
      const work = tab.shield.loadShield()
      await settle()
      ended = !gate.reached
      if (ended) gate.open()
      return {
        ended,
        goesOn: async () => {
          gate.open()
          await work
          await settle()
        }
      }
    })
    if (said) wrong.push(`step ${at}: ${said}`)
  }
  assert.deepEqual(wrong, [])
}

const asksOf = async (work: () => Promise<unknown>) => {
  const real = globalThis.fetch
  const asked: string[] = []
  globalThis.fetch = (input, init) => {
    const { pathname } = new URL(String(input), 'http://local')
    if (pathname.startsWith('/api/shield/')) asked.push(pathname.slice('/api/shield/'.length))
    return real(input, init)
  }
  try {
    await work()
    await settle()
  } finally {
    globalThis.fetch = real
  }
  return asked
}

for (const [how, start] of [
  ['at the first unlock', arrives],
  ['after a lock', locked]
] as const)
  test(`a load that ends late keeps what was opened meanwhile: ${how}`, () =>
    atEachStep(async (pause) => {
      const tab = await start()
      const load = await pause(tab)
      assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
      await load.goesOn()
      return !isOpen(tab) && told(tab)
    }))

for (const [how, start] of [
  ['an open tab', opened],
  ['a tab that opens from the remembered copy', remembers]
] as const)
  test(`a load that ends late keeps a new phrase made meanwhile: ${how}`, () =>
    atEachStep(async (pause) => {
      const tab = await start()
      const load = await pause(tab)
      assert.equal(await tab.shield.resetShield(newPhrase()), 'ok')
      const kid = kidOf(tab)
      await load.goesOn()
      const next = await arrives()
      return !(isOpen(tab) && isOpen(next) && kidOf(tab) === kid && kidOf(next) === kid) && `${told(tab)}, next visit ${told(next)}`
    }))

for (const [how, start] of [
  ['an open tab', opened],
  ['a locked tab', locked],
  ['a tab that opens from the remembered copy', remembers]
] as const)
  for (const early of [true, false])
    test(`a load that ends late keeps a new phrase made in another tab: ${how}, ${early ? 'heard at once' : 'heard late'}`, () =>
      atEachStep(async (pause) => {
        const tab = await opened()
        const late = await start()
        if (!early) world.hearLate()
        const load = await pause(late)
        assert.equal(await tab.shield.resetShield(newPhrase()), 'ok')
        await load.goesOn()
        if (!early) await world.hear()
        const next = await arrives()
        if (!isOpen(next) || kidOf(next) !== kidOf(tab)) return `next visit ${told(next)}`
        return !load.ended && !(isOpen(late) && kidOf(late) === kidOf(tab)) && told(late)
      }))

test('a load that ends late keeps a new phrase whose tab was closed right after it was saved', async () => {
  const wrong: string[] = []
  for (let at = 1, ended = false; !ended; at++) {
    assert.ok(at < 80, 'the new phrase never ends')
    world.begin()
    const tab = await opened()
    const late = await opened()
    const gate = world.pauseAt(2)
    const work = late.shield.loadShield()
    await settle()
    world.saved()
    world.cutOff(tab, at)
    const making = tab.shield.resetShield(newPhrase())
    ended = await Promise.race([making.then(() => true), settle().then(() => false)])
    const saved = world.saved().includes('self')
    gate.open()
    await work
    await settle()
    const next = await arrives()
    if (saved && !isOpen(next)) wrong.push(`step ${at}: ${told(next)}`)
  }
  assert.deepEqual(wrong, [])
})

test('a tab whose record is gone is locked after a load, with nothing left open', async () => {
  world.begin()
  const tab = await opened()
  recordGoes()
  await tab.shield.loadShield()
  await settle()
  assert.ok(isShut(tab), told(tab))
  assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
  assert.ok(isOpen(tab), told(tab))
})

test('a lock in another tab at each step of a load leaves nothing open', () =>
  atEachStep(async (pause) => {
    const tab = await opened()
    const late = await opened()
    recordGoes()
    const load = await pause(late)
    await tab.shield.lockShield()
    await settle()
    const early = told(late)
    const shutEarly = !late.shield.shieldSigner() && !late.shield.shieldCacheKey()
    await load.goesOn()
    return !(shutEarly && isShut(late)) && `${early}, then ${told(late)}`
  }))

test('a load in a browser that can not save keeps the tab open', () =>
  atEachStep(async (pause) => {
    const tab = await arrives()
    world.breakStorage('writes')
    assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
    const load = await pause(tab)
    await load.goesOn()
    return !isOpen(tab) && told(tab)
  }))

test('a load and an unlock ask no more than they need', async () => {
  world.begin()
  let tab = null as Tab | null
  assert.deepEqual(await asksOf(async () => (tab = await arrives())), ['config', 'me'])
  assert.deepEqual(await asksOf(() => tab!.shield.unlockShield(ANN.phrase)), [])
  assert.deepEqual(await asksOf(() => tab!.shield.loadShield()), ['config', 'me'])
  assert.deepEqual(await asksOf(arrives), ['config', 'me'])
  world.disk.get('self')!.clear()
  if (world.disk.get('device')?.has('seed')) {
    assert.deepEqual(await asksOf(async () => assert.ok(isOpen(await arrives()))), ['config', 'me'])
  }
})
