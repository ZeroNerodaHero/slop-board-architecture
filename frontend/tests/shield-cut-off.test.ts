import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { settle, until } from './quiet.ts'
import { people, type Tab, world } from './shield-wiped-rig.ts'

const { ANN, CAT } = people
const OF_ANN = ['self', 'device', 'groupKeys', 'cache', 'seen']
const settled = (shown: string) => shown === 'locked' || shown === 'ready'
const left = () => OF_ANN.filter((name) => [...(world.disk.get(name)?.keys() ?? [])].some((key) => key !== 'pref'))

before(world.begin)

const looksAt = async (tab: Tab) => {
  await until(() => tab.store.get(tab.auth.myIdAtom) === ANN.id && settled(tab.shown()), 'the keys never loaded')
  await settle()
  return tab.shown()
}
const opened = async () => {
  const tab = await world.visit()
  await tab.ready(ANN)
  return tab
}
const openedWithChat = async () => {
  await world.chatWith()
  const tab = await opened()
  await tab.dms.loadDms()
  await tab.openChat()
  await settle()
  assert.deepEqual(left(), ['self', 'device', 'cache', 'seen'])
  return tab
}
const annAgain = async (reloaded: Tab) => {
  const tab = await world.visit(reloaded.name)
  await settle()
  if (tab.store.get(tab.auth.myIdAtom) !== ANN.id) assert.equal(await tab.auth.login('ann', 'password'), true)
  return tab
}

async function cutAtEachStep(go: (tab: Tab, other: Tab | null) => unknown, check: (when: string, tab: Tab, other: Tab | null) => Promise<unknown>, second = false) {
  const wrong: string[] = []
  for (let at = 1, ended = false; !ended; at++) {
    assert.ok(at < 60, 'the work never ends')
    world.begin()
    const tab = await openedWithChat()
    const other = second ? await opened() : null
    const cut = world.cutOff(tab, at)
    void Promise.resolve(go(tab, other)).catch(() => undefined)
    await settle()
    ended = cut.names.length < at
    world.close(tab)
    const when = ended ? 'at the end' : `step ${at}, ${cut.names[at - 1]}`
    await check(when, tab, other).then(
      (found) => found && wrong.push(`${when}: ${String(found)}`),
      (err: Error) => wrong.push(`${when}: ${err.message.split('\n')[0]}`)
    )
  }
  assert.deepEqual(wrong, [])
}

const lockedThenOnce = async (tab: Tab) => {
  const shown = await looksAt(tab)
  if (shown !== 'locked' || tab.shield.shieldSigner()) return `${shown} after the reload`
  if (left().length) return `${left().join('+')} left`
  if ((await tab.shield.unlockShield(ANN.phrase)) !== 'ok') return 'the phrase does not open'
  await settle()
  const next = await looksAt(await world.visit(tab.name))
  return next === 'ready' ? null : `${next} after the phrase`
}

test('a reload at each step of a lock finds the chats locked, and the phrase opens them once', () =>
  cutAtEachStep((tab) => tab.shield.lockShield(), async (_, tab) => lockedThenOnce(await annAgain(tab))))

test('a tab that is open is locked at each step of a lock elsewhere, also after a reload', () =>
  cutAtEachStep(
    (tab) => tab.shield.lockShield(),
    async (_, __, other) => {
      await settle()
      const told = world.marks.get('shield-lock')?.startsWith('locked')
      if (told && (other!.shown() !== 'locked' || other!.shield.shieldSigner())) return `the other tab is ${other!.shown()}`
      world.close(other!)
      return lockedThenOnce(await annAgain(other!))
    },
    true
  ))

for (const ends of ['is cut off', 'goes on'])
  test(`a tab that opens while the wipe of a lock is held stays locked when that wipe ${ends}`, async () => {
    world.begin()
    const tab = await openedWithChat()
    const wipe = world.hold(tab)
    void tab.shield.lockShield()
    await settle()
    assert.deepEqual([wipe.reached, tab.shown(), left().length], [true, 'locked', 4])
    const next = await world.visit()
    await settle()
    assert.equal(next.shown() === 'ready', false)
    if (ends === 'is cut off') world.close(tab)
    wipe.open()
    assert.equal(await lockedThenOnce(next), null)
  })

test('the phrase typed while the wipe of a lock is held opens the chats, and they stay open', async () => {
  for (const where of ['here', 'in another tab']) {
    world.begin()
    const tab = await openedWithChat()
    const other = await opened()
    const wipe = world.hold(tab)
    const lock = tab.shield.lockShield()
    await settle()
    const mine = where === 'here' ? tab : other
    assert.deepEqual([tab.shown(), other.shown()], ['locked', 'locked'])
    const unlock = mine.shield.unlockShield(ANN.phrase)
    await settle()
    wipe.open()
    assert.equal(await unlock, 'ok')
    await lock
    await settle()
    assert.deepEqual([tab.shown(), other.shown()], ['ready', 'ready'], where)
    assert.equal(await looksAt(await world.visit()), 'ready')
    assert.deepEqual([world.marks.has('shield-wiping'), world.marks.get('shield-lock')?.split(' ')[0]], [false, 'open'])
  }
})

const leavings: Record<string, (tab: Tab) => unknown> = {
  'a sign out': (tab) => tab.auth.logout(),
  'a sign out everywhere': (tab) => tab.auth.logoutAll(),
  'a sign in as somebody else': (tab) => tab.auth.login('cat', 'password'),
  'a login that has ended': (tab) => {
    world.signedInAs(null)
    return tab.auth.signOutIfGone()
  }
}
for (const [how, leave] of Object.entries(leavings)) {
  test(`a reload at each step of ${how}: the same account needs its phrase again`, () =>
    cutAtEachStep(leave, async (when, tab) => {
      const stays = world.signedIn() === ANN
      const shownOut = tab.store.get(tab.auth.myIdAtom) !== ANN.id
      const next = await annAgain(tab)
      if (stays || (how === 'a login that has ended' && !shownOut && when !== 'at the end')) return null
      return lockedThenOnce(next)
    }))

  test(`a reload at each step of ${how}: the next account sees nothing and unlocks once`, () =>
    cutAtEachStep(leave, async (_, tab) => {
      if (world.signedIn() === ANN) return null
      const next = await world.visit(tab.name)
      await settle()
      if (next.store.get(next.auth.myIdAtom) !== CAT.id) assert.equal(await next.auth.login('cat', 'password'), true)
      await until(() => settled(next.shown()), 'the keys never loaded')
      await settle()
      if (next.shown() !== 'locked' || next.shield.shieldSigner() || left().length) return `${next.shown()}, ${left().join('+')} left`
      if ((await next.shield.unlockShield(CAT.phrase)) !== 'ok') return 'the phrase does not open'
      await settle()
      const last = await world.visit(next.name)
      await until(() => settled(last.shown()), 'the keys never loaded')
      return last.shown() === 'ready' && last.shield.shieldSigner()?.userId === CAT.id ? null : `${last.shown()} after the phrase`
    }))
}

test('a reload at each step of an unlock keeps what was shown open', () =>
  cutAtEachStep(
    async (tab) => {
      await tab.shield.lockShield()
      await tab.shield.unlockShield(ANN.phrase)
    },
    async (_, tab) => {
      const was = tab.shown()
      const next = await annAgain(tab)
      const shown = await looksAt(next)
      if (was === 'ready' && shown !== 'ready') return `${shown} after it was open`
      if (shown === 'locked') return lockedThenOnce(next)
      return null
    }
  ))

for (const [broken, what] of [['all', 'neither reads nor writes'], ['writes', 'does not write']] as const)
  test(`a lock whose wipe fails holds on every later visit, until the phrase: the disk ${what}`, async () => {
    world.begin()
    const tab = await openedWithChat()
    world.breakStorage(broken)
    await tab.shield.lockShield()
    world.close(tab)
    const next = await annAgain(tab)
    assert.equal(await looksAt(next), 'locked')
    assert.equal(await next.shield.unlockShield(ANN.phrase), 'ok')
    await next.shield.loadShield()
    await settle()
    assert.equal(next.shown(), 'ready')
    world.breakStorage('nothing')
    assert.equal(await looksAt(await world.visit(next.name)), 'locked')
    assert.deepEqual([left(), world.marks.has('shield-wiping')], [[], false])
    const last = await world.visit()
    assert.equal(await last.shield.unlockShield(ANN.phrase), 'ok')
    await settle()
    assert.equal(await looksAt(await world.visit()), 'ready')
  })

test('a reload at each step of a lock finds the chats locked when no mark fits any more', () =>
  cutAtEachStep(
    (tab) => {
      world.noRoom()
      return tab.shield.lockShield()
    },
    async (_, tab) => lockedThenOnce(await annAgain(tab))
  ))

test('a lock wipes at once also when an older mark stands and no longer one fits', async () => {
  world.begin()
  const tab = await openedWithChat()
  world.marks.set('shield-wiping', '1 x')
  world.noRoom()
  await tab.shield.lockShield()
  await settle()
  assert.deepEqual([tab.shown(), left(), world.marks.has('shield-wiping')], ['locked', [], false])
})

test('a browser that keeps no marks still locks and unlocks', async () => {
  world.begin()
  const tab = await openedWithChat()
  world.noStorage()
  await tab.shield.lockShield()
  assert.deepEqual([tab.shown(), left()], ['locked', []])
  assert.equal(await tab.shield.unlockShield(ANN.phrase), 'ok')
  await settle()
  assert.equal(tab.shown(), 'ready')
  assert.equal(await looksAt(await world.visit()), 'ready')
})

test('a wipe that is finished later touches nothing but the encrypted chats', async () => {
  world.begin()
  const tab = await openedWithChat()
  world.marks.set('drafts', 'unsent words')
  const cut = world.cutOff(tab, 3)
  void tab.shield.lockShield()
  await settle()
  assert.deepEqual([cut.names.length, left().length], [3, 4])
  const before = [...world.marks].filter(([key]) => key !== 'shield-wiping')
  assert.equal(await looksAt(await world.visit(tab.name)), 'locked')
  assert.deepEqual([...world.marks], before)
})

test('a lock that another tab hears late, at each step of the unlock after it, leaves the new keys alone', async () => {
  const wrong: string[] = []
  for (let at = 1, ended = false; !ended; at++) {
    assert.ok(at < 60, 'the work never ends')
    world.begin()
    const tab = await opened()
    await opened()
    world.hearLate()
    await tab.shield.lockShield()
    const pause = world.pauseAt(at)
    const unlock = tab.shield.unlockShield(ANN.phrase)
    await settle()
    ended = !pause.reached
    await world.hear()
    pause.open()
    const result = await unlock
    await settle()
    const next = result === 'ok' ? await looksAt(await world.visit()) : result
    if (next !== 'ready' || tab.shown() !== 'ready') wrong.push(`step ${at}: ${tab.shown()}, then ${next}`)
  }
  assert.deepEqual(wrong, [])
})

test('a wipe that comes late leaves the keys of a later unlock alone', async () => {
  world.begin()
  const tab = await openedWithChat()
  world.cutOff(tab, 3)
  void tab.shield.lockShield()
  await settle()
  const wipe = world.hold()
  const slow = await world.visit(tab.name)
  await settle()
  assert.equal(wipe.reached, true)
  const other = await world.visit()
  assert.equal(await looksAt(other), 'locked')
  assert.equal(await other.shield.unlockShield(ANN.phrase), 'ok')
  await settle()
  wipe.open()
  assert.equal(await looksAt(slow), 'ready')
  assert.equal(await looksAt(await world.visit()), 'ready')
})

test('a wipe for one account does not shorten a lock that is not finished', async () => {
  world.begin()
  const tab = await openedWithChat()
  world.breakStorage('writes')
  await tab.shield.lockShield()
  world.close(tab)
  world.signedInAs(null)
  const next = await world.visit(tab.name)
  await next.auth.askWhoAfresh()
  await settle()
  world.breakStorage('nothing')
  assert.equal(await next.auth.login('ann', 'password'), true)
  assert.equal(await lockedThenOnce(next), null)
})

test('a guest finishes a wipe that was cut off', async () => {
  world.begin()
  const tab = await openedWithChat()
  world.cutOff(tab, 3)
  void tab.shield.lockShield()
  await settle()
  assert.equal(left().length, 4)
  world.signedInAs(null)
  await world.visit(tab.name)
  await settle()
  assert.deepEqual([left(), world.marks.has('shield-wiping')], [[], false])
})
