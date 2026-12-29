import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { settle, until } from './quiet.ts'
import { people, type Tab, world } from './shield-wiped-rig.ts'

const { ANN, CAT } = people
const settled = (shown: string) => shown === 'locked' || shown === 'ready'

before(world.begin)

const looksAt = async (tab: Tab, who = ANN) => {
  await until(() => tab.store.get(tab.auth.myIdAtom) === who.id && settled(tab.shown()), 'the keys never loaded')
  await settle()
  return tab.shown()
}
const visits = async (shown: string, who = ANN) => {
  const tab = await world.visit()
  assert.equal(await looksAt(tab, who), shown)
  return tab
}
const opened = async () => {
  const tab = await world.visit()
  await tab.ready(ANN)
  return tab
}
const lockedPair = async () => {
  world.begin()
  const tab = await opened()
  await tab.shield.lockShield()
  await settle()
  return { tab, late: await visits('locked') }
}
const watch = async (tab: Tab) => {
  const { shieldStateAtom, unlockSheetAtom } = (await import(new URL(`../src/infra/atoms/shield-state.ts?tab=${tab.name}`, import.meta.url).href)) as typeof import('../src/infra/atoms/shield-state.ts')
  const said: string[] = []
  tab.store.set(unlockSheetAtom, true)
  tab.store.sub(shieldStateAtom, () => said.push(tab.store.get(shieldStateAtom)))
  return { said, asks: () => tab.store.get(unlockSheetAtom) }
}
const shut = (tab: Tab) => {
  assert.deepEqual([tab.shown(), tab.shield.shieldSigner(), tab.shield.shieldCacheKey()], ['locked', null, null])
}

test('a tab that waits for the phrase goes from locked to open, with nothing in between', async () => {
  const { tab, late } = await lockedPair()
  const seen = await watch(late)
  assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
  await settle()
  assert.deepEqual([late.shown(), seen.said], ['ready', ['ready']])
  assert.equal(late.shield.shieldSigner()?.userId, ANN.id)
})

test('an unlock after signing out and in again opens the other tab too', async () => {
  world.begin()
  const tab = await opened()
  await tab.shield.lockShield()
  assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
  await tab.auth.logout()
  await settle()
  assert.equal(await tab.auth.login('ann', 'password'), true)
  assert.equal(await looksAt(tab), 'locked')
  const late = await visits('locked')
  assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
  await settle()
  assert.equal(late.shown(), 'ready')
})

test('a new phrase made elsewhere opens a waiting tab with the new keys', async () => {
  const { newPhrase } = await import('../src/infra/shield/phrase.ts')
  const { tab, late } = await lockedPair()
  assert.equal(await tab.shield.resetShield(newPhrase()), 'ok')
  await settle()
  assert.equal(late.shown(), 'ready')
  assert.deepEqual(late.shield.shieldSigner()?.kid, tab.shield.shieldSigner()?.kid)
})

for (const [when, start] of [
  ['after a lock', async () => (await lockedPair()).tab],
  ['at the first unlock', async () => (world.begin(), visits('locked'))]
] as const)
  test(`a tab that is still opening at each step of an unlock elsewhere ends open: ${when}`, async () => {
    const wrong: string[] = []
    for (let at = 1, ended = false; !ended; at++) {
      assert.ok(at < 80, 'opening never ends')
      const tab = await start()
      const pause = world.pauseAt(at)
      const opening = world.visit()
      await settle()
      ended = !pause.reached
      if (ended) pause.open()
      assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
      await settle()
      pause.open()
      const late = await opening
      const shown = await looksAt(late)
      if (shown !== 'ready' || !late.shield.shieldSigner()) wrong.push(`step ${at}: ${shown}`)
    }
    assert.deepEqual(wrong, [])
  })

test('a tab that asks for its keys again at each step of an unlock elsewhere ends open', async () => {
  const wrong: string[] = []
  for (let at = 1, ended = false; !ended; at++) {
    assert.ok(at < 80, 'asking never ends')
    const { tab, late } = await lockedPair()
    const pause = world.pauseAt(at)
    const asking = late.shield.loadShield()
    await settle()
    ended = !pause.reached
    if (ended) pause.open()
    assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
    await settle()
    pause.open()
    await asking
    await settle()
    if (late.shown() !== 'ready' || !late.shield.shieldSigner()) wrong.push(`step ${at}: ${late.shown()}`)
  }
  assert.deepEqual(wrong, [])
})

test('a newer lock at each step of the opening keeps the waiting tab locked', async () => {
  const wrong: string[] = []
  for (let at = 1, ended = false; !ended; at++) {
    assert.ok(at < 80, 'opening never ends')
    const { tab, late } = await lockedPair()
    world.hearLate()
    assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
    await settle()
    shut(late)
    const seen = await watch(late)
    const pause = world.pauseAt(at)
    await world.hear()
    ended = !pause.reached
    if (ended) pause.open()
    world.hearLate()
    await tab.shield.lockShield()
    pause.open()
    await settle()
    const early = late.shown()
    await world.hear()
    if (late.shown() !== 'locked' || late.shield.shieldSigner() || (!ended && early !== 'locked')) wrong.push(`step ${at}: ${early}, then ${late.shown()}`)
    if (!ended && (!seen.asks() || seen.said.length)) wrong.push(`step ${at}: the phrase is gone, ${seen.said.join()}`)
  }
  assert.deepEqual(wrong, [])
})

test('old news of an unlock opens nothing after a newer lock, and the phrase stays', async () => {
  const { tab, late } = await lockedPair()
  world.hearLate()
  assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
  const old = world.marks.get('shield-lock')!
  assert.match(old, /^open /)
  await tab.shield.lockShield()
  await settle()
  const seen = await watch(late)
  world.marks.set('shield-lock', old)
  await world.hear()
  shut(late)
  assert.deepEqual([seen.asks(), seen.said], [true, []])
})

test('keys kept only in the memory of the other tab open nothing here, and the phrase stays', async () => {
  const { tab, late } = await lockedPair()
  const seen = await watch(late)
  world.breakStorage('writes')
  assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
  await settle()
  assert.equal(tab.shown(), 'ready')
  shut(late)
  assert.deepEqual([seen.asks(), seen.said], [true, []])
})

for (const heard of [true, false])
  test(`an unlock of the next account opens nothing for the one before: the change is ${heard ? 'heard' : 'not heard yet'}`, async () => {
    const { tab, late } = await lockedPair()
    if (!heard) world.hearLate()
    await tab.auth.logout()
    await tab.signIn(CAT)
    assert.equal(tab.shown(), 'ready')
    const open = () => late.shield.shieldSigner()
    if (!heard) {
      const news = world.marks.get('shield-lock')!
      assert.match(news, /^open /)
      const login = world.marks.get('login-mark')!
      world.marks.delete('login-mark')
      await world.hear()
      assert.equal(late.store.get(late.auth.myIdAtom), ANN.id)
      shut(late)
      world.marks.set('login-mark', login)
      await world.hear()
    }
    await until(() => late.store.get(late.auth.myIdAtom) !== ANN.id, 'the change was never heard')
    await settle()
    assert.ok(!open() || open()?.userId === CAT.id)
    assert.equal(tab.shown(), 'ready')
    assert.equal((world.disk.get('self')!.get('self') as { accountId: string }).accountId, CAT.id)
  })

test('signing out at each step of the opening leaves nothing open', async () => {
  const wrong: string[] = []
  for (let at = 1, ended = false; !ended; at++) {
    assert.ok(at < 80, 'opening never ends')
    const { tab, late } = await lockedPair()
    world.hearLate()
    assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
    await settle()
    const pause = world.pauseAt(at)
    await world.hear()
    ended = !pause.reached
    if (ended) pause.open()
    const leaving = late.auth.logout()
    pause.open()
    await leaving
    await settle()
    if (late.shown() !== 'hidden' || late.shield.shieldSigner()) wrong.push(`step ${at}: ${late.shown()}`)
  }
  assert.deepEqual(wrong, [])
})
