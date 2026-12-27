import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, hold, leave, link, openPage, pass, release, says, setStage, stage } from './fake-page.ts'

await setStage(
  [
    [/ThreadPreviewCard\.tsx$/, 'export const ThreadPreviewCard = ({ thread }) => shows(thread.slug);'],
    [/ChatLineParts\.tsx$/, 'export const useLongPress = () => ({ open: false, handlers: {} });'],
    [/tile-favorite\.tsx$/, 'export const useTileFavorite = () => ({ change: null });']
  ],
  '/',
  /(nothing|prefs|recent|SearchResults)\.tsx$/
)
const make = document.createElement.bind(document)
document.createElement = ((name: string) => Object.assign(make(name), { closest: () => null })) as typeof document.createElement

const own = (value: unknown) => ({ value })
globalThis.localStorage = Object.create(
  {},
  {
    getItem: own(function (this: Record<string, string>, key: string) {
      return this[key] ?? null
    }),
    setItem: own(function (this: Record<string, string>, key: string, value: string) {
      this[key] = value
    }),
    removeItem: own(function (this: Record<string, string>, key: string) {
      delete this[key]
    })
  }
)

const { ThreadTiles } = await import('../src/app/home/recent.tsx')
const { startEvents } = await import('../src/infra/events.ts')
const { forgetMe, login, logout, meAtom, myIdAtom, register, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { keepOpened } = await import('../src/infra/my-threads.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

const ME = '/api/me'
const THREADS = '/api/me/threads'

let cookie: string | null = null
let meFails = 0
const thread = (slug: string) => ({ board: 'tech', hue: 10, slug, subject: slug, archived: false, excerpt: null, at: 5 })
stage.answer = (path, search) => {
  if (path === ME) {
    if (meFails-- > 0) return down()
    return says(200, cookie ? { id: `id-${cookie}`, name: cookie } : { id: null, name: null })
  }
  if (path === THREADS) {
    const opened = (search.get('opened') ?? '').split(',').filter(Boolean)
    return says(200, { opened: opened.map((place) => thread(place.split('/')[1]!)), posted: cookie ? [thread(`${cookie}thread`)] : [] })
  }
  if (path === '/api/boards') return says(200, { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: 0 })
  if (path === '/api/me/board-filters') return says(200, { words: [], hiddenBoards: [] })
  if (path === '/api/me/watches') return says(200, { watches: [], away: [] })
  if (path === '/api/login' || path === '/api/signup') return says(200, { name: cookie })
  return says(200, {})
}

const shown = () => [...stage.shown].sort()
const saved = (who: string) => localStorage.getItem(`threads:mine:id-${who}`) ?? ''
const count = (path: string) => stage.asks.filter((ask) => ask.path === path).length
const enter = async (name: string, how: typeof login | typeof register = login) => {
  cookie = name
  await how(name, 'a password')
}
const out = async () => {
  const gone = logout()
  cookie = null
  await pass(100)
  assert.equal(await gone, true)
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)
queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } })

beforeEach(async () => {
  cookie = null
  meFails = 0
  stage.line = null
  for (const who of ['id-ann', 'id-bob', 'guest']) localStorage.removeItem(`threads:mine:${who}`)
  forgetMe()
  queryClient.clear()
  await openPage('/', { '/': ThreadTiles })
  await pass(500)
  assert.deepEqual(shown(), [])
  stage.asks.length = 0
})
afterEach(async () => {
  leave()
  stage.line = null
  store.set(viewerUnsureAtom, false)
  forgetMe()
  await pass(50)
  queryClient.clear()
})

for (const [what, how] of [['logging in', login], ['signing up', register]] as const)
  test(`${what} on home brings your threads without a reload`, async () => {
    await enter('ann', how)
    await pass(200)
    assert.deepEqual([count(THREADS), shown()], [1, ['annthread']])
    await pass(600_000)
    assert.equal(count(THREADS), 1)
  })

test('what a visitor opened stays beside the threads of the account', async () => {
  keepOpened({ ...thread('seen'), first: null })
  await pass(50)
  assert.deepEqual(shown(), ['seen'])
  await enter('ann')
  await pass(200)
  assert.deepEqual(shown(), ['annthread', 'seen'])
})

for (const late of [1_500, 5_000])
  test(`an account id that comes ${late} ms late is waited for, and nothing is asked under no account`, async () => {
    stage.holds = /^\/api\/me$/
    const held = hold()
    await enter('ann')
    await pass(late)
    assert.deepEqual([count(THREADS), shown()], [0, []])
    await release(held)
    await pass(200)
    assert.deepEqual([count(THREADS), shown()], [1, ['annthread']])
  })

for (const fails of [1, 2, 5])
  test(`threads come by themselves when who you are fails ${fails} times after the login`, async () => {
    meFails = fails
    await enter('ann')
    await pass(30_000)
    assert.deepEqual([count(THREADS), shown()], [1, ['annthread']])
    assert.equal(count(ME), fails + 1)
  })

test('ann signs out and bob signs in: each sees only their own', async () => {
  await enter('ann')
  await pass(200)
  assert.deepEqual(shown(), ['annthread'])
  await out()
  await pass(1_000)
  assert.deepEqual([shown(), saved('ann')], [[], ''])
  await enter('bob')
  await pass(1_000)
  assert.deepEqual(shown(), ['bobthread'])
  assert.ok(!saved('bob').includes('ann') && saved('ann') === '')
})

for (const holds of [ME, THREADS])
  for (const fails of [false, true])
    test(`ann's ${holds} still runs when bob signs in, and ${fails ? 'bob is refused at first' : 'lands late'}: bob sees only bob's`, async () => {
      stage.holds = new RegExp(`^${holds}$`)
      const old = hold()
      await enter('ann')
      await pass(200)
      assert.ok(old.length > 0)
      stage.line = null
      await out()
      if (fails) meFails = 2
      await enter('bob')
      await release(old)
      await pass(5_000)
      assert.deepEqual([shown(), store.get(meAtom), store.get(myIdAtom)], [['bobthread'], 'bob', 'id-bob'])
      assert.ok(!saved('bob').includes('ann') && saved('ann') === '')
    })

test('bob signs in on another tab while it is asked who ann is: nothing of bob is taken for ann', async () => {
  stage.holds = /^\/api\/me$/
  const old = hold()
  await enter('ann')
  cookie = 'bob'
  await pass(200)
  tellLogin('in')
  store.set(viewerUnsureAtom, true)
  await release(old)
  await pass(60_000)
  assert.deepEqual([count(THREADS), shown(), saved('ann'), saved('bob')], [0, [], '', ''])
})
