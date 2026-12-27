import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { hold, leave, openPage, pass, release, says, setStage, stage } from './fake-page.ts'

await setStage([], '/')
const START = 1_800_000_000_000
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START })
mock.method(performance, 'now', () => Date.now() - START + 1_000)

const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { forgetFollowing } = await import('../src/infra/atoms/follow-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { useFriendship } = await import('../src/shared-components/useFriendship.ts')

const added = new Set<string>()
stage.answer = (path) => {
  if (path === '/api/me') return says(200, { name: 'ann', account: true, id: 'id-ann' })
  if (path === '/api/following') return says(200, [...added].map((name) => ({ name, verified: true, avatar: null, bio: '', presence: 'offline', mutual: false, followed_at: '2026-01-01T00:00:00Z' })))
  const [, , , name, what] = path.split('/')
  if (what === 'follow') added.add(name!)
  if (what === 'unfollow') added.delete(name!)
  if (what === 'follow' || what === 'unfollow') return new Response(null, { status: 204 })
  return says(200, [])
}

type Button = ReturnType<typeof useFriendship>
const drawn: Record<string, Button[]> = { bob: [], cat: [] }
const Page = () => {
  drawn.bob!.push(useFriendship({ name: 'bob', addedYou: false }))
  drawn.cat!.push(useFriendship({ name: 'cat', addedYou: false }))
  return null
}
const button = (name: string) => drawn[name]!.at(-1)!
const press = (name = 'bob', timeStamp = performance.now()) => void button(name).toggle({ timeStamp } as Event)
const sent = () => stage.asks.filter(({ path }) => path.endsWith('follow')).map(({ path }) => path.split('/').slice(3).join(' '))

beforeEach(async () => {
  added.clear()
  store.set(meAtom, 'ann')
  await pass(1_000)
  await openPage('/', { '/': Page })
  stage.asks.length = 0
})
afterEach(async () => {
  stage.line = null
  leave()
  forgetFollowing()
  await pass(3_000)
})

for (const gap of [50, 150, 450]) {
  test(`a second press ${gap} ms after the first adds once and takes nothing back`, async () => {
    press()
    await pass(gap)
    press()
    await pass(1_000)
    assert.deepEqual(sent(), ['bob follow'])
    assert.equal(button('bob').state, 'sent')
  })
}

test('a press half a second later takes the friend back', async () => {
  press()
  await pass(500)
  press()
  await pass(1_000)
  assert.deepEqual(sent(), ['bob follow', 'bob unfollow'])
  assert.equal(button('bob').state, 'none')
})

test('a row of quick presses adds once, and a press after a pause counts', async () => {
  for (let i = 0; i < 6; i++) {
    press()
    await pass(200)
  }
  assert.deepEqual(sent(), ['bob follow'])
  await pass(500)
  press()
  await pass(100)
  assert.deepEqual(sent(), ['bob follow', 'bob unfollow'])
})

test('a press while the answer is on its way counts as the last one', async () => {
  const held = hold()
  press()
  await pass(900)
  press()
  await pass(100)
  await release(held)
  press()
  await pass(1_000)
  assert.deepEqual(sent(), ['bob follow'])
})

test('a quick second press that a busy page hears late does nothing', async () => {
  const at = performance.now()
  press('bob', at)
  await pass(900)
  press('bob', at + 150)
  await pass(1_000)
  assert.deepEqual(sent(), ['bob follow'])
})

test('a quick press on somebody else counts', async () => {
  press('bob')
  await pass(100)
  press('cat')
  await pass(100)
  press('bob')
  await pass(1_000)
  assert.deepEqual(sent(), ['bob follow', 'cat follow'])
})

test('a press without a time of its own counts, and so does the next one later', async () => {
  press('bob', 0)
  await pass(600)
  press('bob', 0)
  await pass(1_000)
  assert.deepEqual(sent(), ['bob follow', 'bob unfollow'])
})

test('a press before the page knows who you are does not use up the next one', async () => {
  store.set(meAtom, undefined)
  await pass(50)
  press()
  store.set(meAtom, 'ann')
  await pass(100)
  press()
  await pass(1_000)
  assert.deepEqual(sent(), ['bob follow'])
})
