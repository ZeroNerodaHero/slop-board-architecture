import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, FAILURES, hold, leave, link, openPage, pass, release, says, see, setStage, stage } from './fake-page.ts'

await setStage(
  [
    [/\/PageView\.tsx$/, `export const PageView = ({ name }) => shows('page of ' + name)`],
    [/\/NoSuchUser\.tsx$/, `export const NoSuchUser = () => shows('no such user')`],
    [/\/Skeleton\.tsx$/, `export const Skeleton = () => shows('loading')`],
    [/\/Button\.tsx$/, `export const Button = ({ id, onClick }) => { globalThis.stage.press = onClick; return shows(id) }`],
    [/\/AboutBar\.tsx$/, 'export const useAboutBar = () => null'],
    [/\/AboutDoc\.tsx$/, 'export const useAboutDoc = () => null'],
    [/\/VoiceLevel\.tsx$/, 'export const useHeardUid = () => null'],
    [/\/FollowButton\.tsx$/, `export const FollowButton = ({ added }) => shows(added === undefined ? '' : 'added ' + added)`]
  ],
  '/people',
  /\/shared-components\/(ProfilePopup|About|lazy-part)\.tsx$/
)

const { startEvents } = await import('../src/infra/events.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { forgetHeld } = await import('../src/infra/about-held.ts')
const { forgetFollowing, peeksAtom } = await import('../src/infra/atoms/follow-atoms.ts')
const { closeProfilePopup, openProfilePopup } = await import('../src/infra/atoms/profile-popup-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { ProfilePopup } = await import('../src/shared-components/ProfilePopup.tsx')

let who: string | null = 'ann'
let failing: (about: boolean) => (() => Response) | null = () => null
stage.answer = (path) => {
  const [, name, about] = path.match(/^\/api\/users\/(\w+)(\/about-blocks)?$/) ?? []
  if (!name) return says(200, path === '/api/dms' || path === '/api/following' ? [] : {})
  const fails = failing(!!about)
  if (fails) return fails
  if (name === 'none') return says(404, { error: 'no such user' })
  if (about) return says(200, { blocks: [{ id: 'a', kind: 'text', md: 'hi', x: 0, y: 0, w: 4, h: 2 }], cols: 12, meta: {}, socials: { links: [] }, avatar: null })
  return says(200, { name, bio: `seen by ${who}`, followers: 1, presence: 'offline', verified: true, avatar: null, following: who === 'bob' })
}
const cards = () => stage.asks.filter((ask) => /^\/api\/users\/\w+$/.test(ask.path))
const pages = () => stage.asks.filter((ask) => ask.path.endsWith('/about-blocks'))
const CARD = ['added false', 'page of cat']
const shown = () => [...stage.shown].sort()
const open = async (name = 'cat') => {
  openProfilePopup({ name, verified: true, avatar: null })
  await pass(300)
}
const card = () => store.get(peeksAtom).cat?.card
const become = async (name: string | null) => {
  who = name
  store.set(meAtom, name)
  forgetFollowing()
  await pass(100)
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(async () => {
  forgetHeld()
  failing = () => null
  who = 'ann'
  stage.phone = false
  stage.line = null
  stage.holds = /^\/api\/users/
  store.set(meAtom, 'ann')
  forgetFollowing()
  await openPage('/people', { '/people': ProfilePopup })
  await pass(100)
  stage.reports.length = 0
  stage.asks.length = 0
})
afterEach(async () => {
  closeProfilePopup()
  await pass(100)
  leave()
  await pass(1_000)
  assert.deepEqual(stage.shown, [])
})

test('only the first failure is reported', async () => {
  failing = () => () => says(500, { error: `broke ${cards().length}` })
  await open()
  await pass(60_000)
  assert.ok(cards().length > 5)
  assert.equal(stage.reports.length, 1)
})

for (const phone of [false, true])
  test(`a popup opened while the api is away shows by itself once it is back, ${phone ? 'phone' : 'desktop'}`, async () => {
    stage.phone = phone
    failing = () => down
    await open()
    for (let i = 0; i < 40; i++) {
      await pass(250)
      assert.deepEqual(shown(), [], 'neither the loading look nor a page while it asks')
    }
    assert.ok(cards().length > 3)
    failing = () => null
    await pass(25_000)
    assert.deepEqual(shown(), CARD)
    const asked = stage.asks.length
    await pass(120_000)
    assert.equal(stage.asks.length, asked)
  })

test('a popup that answers asks as before', async () => {
  await open()
  assert.deepEqual(shown(), CARD)
  link(false)
  link(true)
  await pass(120_000)
  assert.deepEqual([cards().length, pages().length], [1, 1])
})

for (const [why, fails] of FAILURES)
  test(`the card and the page in a popup are asked for again after ${why}`, async () => {
    failing = (about) => (about ? null : fails)
    await open()
    failing = (about) => (about ? fails : null)
    await pass(3_000)
    assert.deepEqual(shown(), ['about-retry', 'added false'])
    failing = () => null
    await pass(3_000)
    assert.deepEqual(shown(), CARD)
  })

for (const [status, fails] of [['403', () => says(403, { error: 'no' })], ['429', () => says(429, { error: 'slow down', retry_after: 1 })]] as const)
  test(`a popup refused with a ${status} is not asked for again`, async () => {
    failing = () => fails
    await open()
    link(false)
    link(true)
    await pass(120_000)
    assert.equal(cards().length, 1)
    closeProfilePopup()
    await pass(100)
    stage.asks.length = 0
    failing = (about) => (about ? fails : null)
    await open()
    await pass(120_000)
    assert.equal(pages().length, 1)
    assert.deepEqual(shown(), ['about-retry', 'added false'])
    failing = () => null
    stage.press()
    await pass(300)
    assert.deepEqual(shown(), CARD)
  })

test('a name nobody has is an answer, also after the api was away', async () => {
  failing = () => down
  await open('none')
  await pass(3_000)
  failing = () => null
  await pass(25_000)
  assert.deepEqual(shown(), ['no such user'])
  const asked = cards().length
  await pass(120_000)
  assert.equal(cards().length, asked)
})

test('closing the popup ends the asks, also with one running', async () => {
  failing = () => down
  await open()
  await pass(10_000)
  const held = hold()
  await pass(31_000)
  assert.equal(held.length, 1)
  const before = cards().length
  closeProfilePopup()
  await pass(100)
  await release(held)
  link(false)
  link(true)
  await pass(120_000)
  assert.equal(cards().length, before)
})

test('another person in the popup ends the asks for the first', async () => {
  failing = () => down
  await open()
  await pass(5_000)
  await open('dan')
  const before = cards().filter((ask) => ask.path.endsWith('cat')).length
  failing = () => null
  await pass(25_000)
  assert.deepEqual(shown(), ['added false', 'page of dan'])
  assert.equal(cards().filter((ask) => ask.path.endsWith('cat')).length, before)
})

for (const running of [false, true])
  for (const next of [null, 'bob'])
    test(`${next ? 'switching accounts' : 'signing out'} while it waits shows only the new account's card, ${running ? 'an ask running' : 'between asks'}`, async () => {
      failing = () => down
      await open()
      await pass(5_000)
      const held = running ? hold() : []
      if (running) {
        failing = () => null
        await pass(12_000)
        assert.equal(held.length, 1)
        failing = () => down
      }
      stage.line = null
      await become(next)
      await release(held)
      await pass(3_000)
      assert.equal(card(), undefined)
      failing = () => null
      await pass(25_000)
      assert.equal(card()?.bio, `seen by ${next}`)
      assert.deepEqual(shown(), [`added ${next === 'bob'}`, 'page of cat'])
    })

test('a card on screen is not replaced by a failure', async () => {
  await open()
  closeProfilePopup()
  await pass(60_000)
  stage.asks.length = 0
  failing = (about) => (about ? null : down)
  await open()
  await pass(60_000)
  assert.deepEqual(shown(), CARD)
  assert.equal(cards().length, 1)
})

test('a hidden page does not ask, and does when it is seen again', async () => {
  failing = () => down
  await open()
  await see('hidden')
  await pass(60_000)
  const hidden = cards().length
  await pass(120_000)
  assert.equal(cards().length, hidden)
  failing = () => null
  await see('visible')
  await pass(2_500)
  assert.deepEqual(shown(), CARD)
})
