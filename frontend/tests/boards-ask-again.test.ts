import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, event, FAILURES, focus, go, hold, leave, link, openPage, pass, release, says, see, setStage, stage } from './fake-page.ts'

await setStage(
  [
    [/\/ConfirmDialog\.tsx$/, `import { useLayoutEffect, useRef } from 'react'; export const ConfirmDialog = ({ id, onYes, onNo }) => { const open = useRef(true); useLayoutEffect(() => () => { if (open.current) onNo() }, []); globalThis.stage.press = () => { open.current = false; onYes() }; return shows(id) }`],
    [/\/PageFrame\.tsx$/, 'export const PageFrame = ({ title, aside, phoneBar, children }) => [title, aside, phoneBar, children]'],
    [/\/board\/skeleton\.tsx$/, `export const PhoneThreadBones = () => shows('loading'); export const ThreadBones = () => shows('loading'); export const BoardSkeleton = () => shows('loading')`],
    [/\/Skeleton\.tsx$/, `export const Skeleton = () => shows('loading')`],
    [
      /\/board\/compose\.tsx$/,
      `import { useState } from 'react'; export const BoardDropZone = ({ children }) => children; export const ReplyComposer = () => { const [text, setText] = useState(''); globalThis.stage.write = setText; return shows(text && 'reply ' + text) }; export const NewThreadDialog = () => { const [text, setText] = useState(''); globalThis.stage.write = setText; return shows('new thread ' + text) }`
    ],
    [/\/board\/human\.tsx$/, 'export const useHumanTokens = () => ({})'],
    [/\/BoardPage\.tsx$/, 'export const BoardColumn = ({ children }) => children'],
    [/\/board-drop\.tsx$/, 'export const useBoardDrop = () => ({ over: false, handlers: {}, refusal: null })'],
    [/\/new-thread-button\.tsx$/, 'export const NewThreadButton = ({ onClick }) => { globalThis.stage.compose = onClick; return null }'],
    [/\/ThreadSidebar\.tsx$/, `export const ThreadSidebar = ({ active, catalog, loading }) => shows(loading ? 'loading' : (catalog ? 'list ' : 'side ') + active.map((card) => card.slug).join(' '))`],
    [/\/board\/catalog\.tsx$/, `export const NoThreads = () => shows('list '); export const threadMatches = () => true; export const useBoardQuery = () => ''; export const OpText = ({ text }) => shows('row ' + text)`],
    [/\/search\/phone-search\.tsx$/, 'export const PhoneBoardUnder = ({ children }) => children; export const PhoneSearchField = () => null; export const usePhoneSearch = () => ({ on: false })'],
    [/\/search\/desk-search\.tsx$/, 'export const DeskSearch = () => null; export const DeskArea = () => null; export const DeskPage = ({ children }) => children'],
    [/\/board\/prefs\.tsx$/, 'const filters = { words: [] }; export const useFilters = () => ({ filters, ready: true })'],
    [/\/board\/quotes\.tsx$/, `export const backlinkCounts = () => new Map(); export const PostText = ({ text }) => shows('post ' + text)`],
    [/\/board\/clock\.tsx?$/, 'export const useNow = () => 0'],
    [/\/phone-thread\.tsx$/, `export const PhonePost = ({ post }) => shows('post ' + post.text)`],
    [/\/ChatLineParts\.tsx$/, 'export const useLongPress = () => ({ handlers: {} })'],
    [/\/Tooltip\.tsx$/, 'export const Tooltip = ({ children }) => children ?? null']
  ],
  '/board',
  /\/app\/board\/(stage|ThreadPage|index-page|phone-board|failure)\.tsx$|\/media-context\.tsx$/
)

const { startEvents } = await import('../src/infra/events.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { BoardStage } = await import('../src/app/board/stage.tsx')
const { BoardIndex } = await import('../src/app/board/index-page.tsx')
const play = stage as typeof stage & { compose: () => void; write: (text: string) => void }

type Fail = (() => Response) | null
let failing: (path: string) => Fail = () => null
const board = (slug: string) => ({ slug, title: slug, hue: 1, slots: 10, threads: 2, posts: 2, images: 0, archived: 1 })
const card = (on: string, slug: string) => ({ slug, board: on, subject: slug, opNum: 1, createdAt: 1, bumpedAt: 1, replies: 0, images: 0, views: 0, sticky: false, sunk: false, excerpt: '', opText: slug, thumb: null })
const post = (id: number, text: string) => ({ id, text, at: 1, op: id === 1, images: [], audio: null, file: null, reply: null })
let edition = 1
stage.answer = (path) => {
  const fails = failing(path)
  if (fails) return fails
  if (path === '/api/boards') return says(200, { boards: [board('tech'), board('meta')], totals: { threads: 2, posts: 2, images: 0, archived: 0 }, at: 1 })
  if (path === '/api/board-threads') return says(200, { boards: ['tech', 'meta'].map((slug) => ({ slug, threads: [card(slug, `${slug}-a`)], next: null })) })
  const [, , , slug = '', list, thread, more] = path.split('/')
  if (!path.startsWith('/api/boards/')) return says(200, {})
  if (more) return says(200, more === 'mine' ? { postIds: [] } : null)
  if (slug === 'none') return says(404, { error: 'no such board' })
  if (thread) return thread === 'gone' ? says(404, { error: 'no such thread' }) : says(200, { board: board(slug), thread: { subject: thread, archived: false, closed: false, posts: [post(1, `${thread} ${edition}`)], hasMoreAfter: false } })
  return says(200, { board: board(slug), threads: [card(slug, list === 'archive' ? 'old' : `${slug}-a`)], next: null })
}
const BOARDS = /^\/api\/(boards|board-threads)(\/|$)/
const asks = (which = BOARDS) => stage.asks.filter((ask) => which.test(ask.path) && !/(views|mine)$/.test(ask.path))
const allDown = () => (failing = (path) => (BOARDS.test(path) ? down : null))
const open = async (at: string) => {
  await openPage(at, { '/board': BoardIndex, '/board/:board': BoardStage, '/board/:board/archive': BoardStage, '/board/:board/:slug': BoardStage })
  await pass(200)
}
const up = () => (failing = () => null)
const settled = async () => {
  const asked = asks().length
  await pass(120_000)
  assert.equal(asks().length, asked, 'an answered page is left alone')
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(() => {
  up()
  edition = 1
  stage.phone = false
  stage.line = null
  stage.holds = /./
  stage.hangs = false
  stage.reports.length = 0
  store.set(meAtom, 'ann')
})
afterEach(async () => {
  leave()
  await pass(1_000)
  assert.deepEqual(stage.shown, [])
  queryClient.clear()
  stage.asks.length = 0
})

const shown = () => [...stage.shown].sort()

const PAGES = [
  ['the boards', '/board', false, ['boards-failed', 'loading'], []],
  ['a board', '/board/tech', false, ['board-failed', 'loading'], ['list tech-a']],
  ['a board', '/board/tech', true, ['board-failed', 'loading'], ['row tech-a']],
  ['an archive', '/board/tech/archive', false, ['board-failed', 'loading', 'threads-failed'], ['list old']],
  ['a thread', '/board/tech/t', false, ['board-failed', 'loading'], ['post t 1', 'side tech-a']],
  ['a thread', '/board/tech/t', true, ['board-failed', 'loading'], ['post t 1']]
] as const

for (const [what, at, phone, broken, wanted] of PAGES) {
  const where = phone ? 'phone' : 'desktop'
  test(`${what} opened while the api is away shows by itself once it is back, ${where}`, async () => {
    stage.phone = phone
    allDown()
    await open(at)
    await pass(12_000)
    assert.deepEqual(shown(), broken)
    for (let i = 0; i < 40; i++) {
      await pass(250)
      assert.deepEqual(shown(), broken, 'the window stays while it asks')
    }
    up()
    await pass(35_000)
    assert.deepEqual(shown(), wanted)
    await settled()
  })
}

for (const [what, at, phone, , wanted] of PAGES)
  test(`${what} is asked for as before when it answers, ${phone ? 'phone' : 'desktop'}`, async () => {
    stage.phone = phone
    await open(at)
    assert.deepEqual(shown(), wanted)
    const paths = asks().map((ask) => ask.path)
    assert.equal(new Set(paths).size, paths.length, paths.join(' '))
    link(false)
    await settled()
  })

for (const [why, fails] of FAILURES)
  test(`a thread is asked for again after ${why}`, async () => {
    failing = (path) => (path.endsWith('/t') ? fails : null)
    await open('/board/tech/t')
    await pass(12_000)
    assert.deepEqual(shown(), ['loading', 'side tech-a', 'thread-failed'])
    up()
    await pass(10_000)
    assert.deepEqual(shown(), ['post t 1', 'side tech-a'])
  })

const LISTS = [
  ['the thread lists of the index', '/board', false, ['boards-failed'], []],
  ['the thread list of a board', '/board/tech', false, ['list ', 'threads-failed'], ['list tech-a']],
  ['the thread list of a board', '/board/tech', true, ['list ', 'threads-failed'], ['row tech-a']]
] as const
for (const [what, at, phone, broken, wanted] of LISTS)
  test(`${what} alone comes back too, ${phone ? 'phone' : 'desktop'}`, async () => {
    stage.phone = phone
    failing = (path) => (/threads/.test(path) ? down : null)
    await open(at)
    await pass(12_000)
    for (let i = 0; i < 40; i++) {
      await pass(250)
      assert.deepEqual(shown(), broken)
    }
    up()
    await pass(35_000)
    assert.deepEqual(shown(), wanted)
    await settled()
  })

const archiveDown = () => (failing = (path) => (path.endsWith('/archive') ? down : null))
const listDown = () => (failing = (path) => (path.endsWith('/threads') ? down : null))

for (const [where, to, phone, wanted] of [
  ['its board', '/board/tech', false, ['list tech-a']],
  ['its board', '/board/tech', true, ['row tech-a']],
  ['a thread', '/board/tech/t', false, ['post t 1', 'side tech-a']],
  ['a thread', '/board/tech/t', true, ['post t 1']]
] as const) {
  const on = phone ? 'phone' : 'desktop'
  const old = phone ? ['row old'] : ['list old']
  test(`the window of a failed archive does not follow to ${where}, ${on}`, async () => {
    stage.phone = phone
    await open('/board/tech/t')
    archiveDown()
    go('/board/tech/archive')
    await pass(12_000)
    assert.ok(shown().includes('threads-failed'))
    go(to)
    await pass(200)
    assert.deepEqual(shown(), wanted)
    const before = asks(/\/archive$/).length
    await pass(65_000)
    assert.deepEqual(shown(), wanted)
    assert.equal(asks(/\/archive$/).length, before, 'an archive out of sight is not asked for')
    up()
    await settled()
    go('/board/tech/archive')
    await pass(1_000)
    assert.deepEqual(shown(), old)
    await settled()
  })

  test(`${where} opened from an archive while everything is down comes back alone, ${on}`, async () => {
    stage.phone = phone
    allDown()
    await open('/board/tech/archive')
    await pass(12_000)
    go(to)
    await pass(12_000)
    assert.deepEqual(shown(), ['board-failed', 'loading'])
    up()
    await pass(65_000)
    assert.deepEqual(shown(), wanted)
    await settled()
  })
}

for (const phone of [false, true])
  test(`an archive that still fails on return shows its window and goes on asking, ${phone ? 'phone' : 'desktop'}`, async () => {
    stage.phone = phone
    archiveDown()
    await open('/board/tech/archive')
    await pass(12_000)
    go('/board/tech')
    await pass(60_000)
    stage.asks.length = 0
    go('/board/tech/archive')
    await pass(12_000)
    assert.deepEqual(shown(), ['list ', 'threads-failed'])
    assert.ok(asks(/\/archive$/).length >= 1)
    await pass(60_000)
    stage.asks.length = 0
    await pass(60_000)
    const round = asks(/\/archive$/).length
    assert.ok(round >= 2 && round <= 8, String(round))
    up()
    await pass(35_000)
    assert.deepEqual(shown(), [phone ? 'row old' : 'list old'])
    await settled()
  })

test('the button on an archive asks for it at once', async () => {
  archiveDown()
  await open('/board/tech/archive')
  await pass(12_000)
  up()
  stage.press()
  await pass(200)
  assert.deepEqual(shown(), ['list old'])
  await settled()
})

for (const phone of [false, true])
  test(`an archive shows while the thread list of its board fails, ${phone ? 'phone' : 'desktop'}`, async () => {
    stage.phone = phone
    listDown()
    await open('/board/tech/archive')
    const old = [phone ? 'row old' : 'list old']
    assert.deepEqual(shown(), old)
    await pass(12_000)
    assert.deepEqual(shown(), old)
    go('/board/tech')
    await pass(200)
    assert.deepEqual(shown(), ['list ', 'threads-failed'])
    up()
    await pass(35_000)
    assert.deepEqual(shown(), [phone ? 'row tech-a' : 'list tech-a'])
    await settled()
  })

for (const [phone, broken, wanted] of [
  [false, ['post t 1', 'side ', 'threads-failed'], ['post t 1', 'side tech-a']],
  [true, ['post t 1'], ['post t 1']]
] as const)
  test(`a thread shows the failure of its thread list only beside that list, ${phone ? 'phone' : 'desktop'}`, async () => {
    stage.phone = phone
    listDown()
    await open('/board/tech/t')
    await pass(12_000)
    assert.deepEqual(shown(), broken)
    up()
    await pass(35_000)
    assert.deepEqual(shown(), wanted)
    await settled()
  })

test('a half written thread and reply stay when a failed archive is left', async () => {
  archiveDown()
  await open('/board/tech/archive')
  await pass(12_000)
  play.compose()
  await pass(200)
  play.write('half')
  await pass(200)
  go('/board/tech')
  await pass(35_000)
  assert.deepEqual(shown(), ['list tech-a', 'new thread half'])
  up()
  await pass(35_000)
  assert.deepEqual(shown(), ['list tech-a', 'new thread half'])
})

test('the lists of the index cost two asks a round while the api is away', async () => {
  failing = (path) => (/threads/.test(path) ? down : null)
  await open('/board')
  await pass(60_000)
  stage.asks.length = 0
  await pass(31_000)
  assert.deepEqual([...new Set(asks().map((ask) => ask.path))].sort(), ['/api/board-threads', '/api/boards/tech/threads'])
  assert.ok(asks().length <= 4, String(asks().length))
})

test('the lists of the index come one by one when only the shared answer fails', async () => {
  failing = (path) => (/threads/.test(path) ? down : null)
  await open('/board')
  await pass(12_000)
  failing = (path) => (path === '/api/board-threads' ? down : null)
  await pass(35_000)
  assert.deepEqual(shown(), [])
  await settled()
})

for (const [status, fails] of [['403', () => says(403, { error: 'no' })], ['429', () => says(429, { error: 'slow down', retry_after: 1 })]] as const)
  test(`a thread refused with a ${status} is not asked for again, and the button still asks`, async () => {
    failing = (path) => (path.endsWith('/t') ? fails : null)
    await open('/board/tech/t')
    await pass(12_000)
    await settled()
    assert.deepEqual(shown(), ['loading', 'side tech-a', 'thread-failed'])
    up()
    stage.press()
    await pass(200)
    assert.deepEqual(shown(), ['post t 1', 'side tech-a'])
  })

test('a removed thread is not asked for again and leads to its board', async () => {
  await open('/board/tech/gone')
  assert.deepEqual(shown(), ['list tech-a'])
  await settled()
})

test('a thread that was removed while the api was away leads to its board', async () => {
  allDown()
  await open('/board/tech/gone')
  await pass(12_000)
  up()
  await pass(35_000)
  assert.deepEqual(shown(), ['list tech-a'])
  await settled()
})

test('an unknown board leads to the index, also when it was opened while the api was away', async () => {
  allDown()
  await open('/board/none')
  await pass(12_000)
  up()
  await pass(35_000)
  assert.deepEqual(shown(), [])
  await settled()
})

test('the button asks at once, and an older answer changes nothing', async () => {
  allDown()
  await open('/board/tech/t')
  await pass(60_000)
  stage.holds = /\/t$/
  const held = hold()
  await pass(31_000)
  assert.equal(held.length, 1)
  up()
  edition = 2
  stage.line = null
  stage.press()
  await pass(4_000)
  assert.deepEqual(shown(), ['post t 2', 'side tech-a'])
  await release(held)
  await pass(200)
  assert.deepEqual(shown(), ['post t 2', 'side tech-a'])
  await settled()
})

test('a post that lands while the thread is asked for is shown once', async () => {
  allDown()
  await open('/board/tech/t')
  await pass(12_000)
  up()
  stage.holds = /\/t$/
  const held = hold()
  await pass(31_000)
  assert.equal(held.length, 1)
  event({ kind: 'frame', frame: { type: 'board_post', board: 'tech', slug: 't', post: post(2, 'live'), closed: false } })
  await release(held)
  await pass(1_000)
  assert.deepEqual(shown(), ['post live', 'post t 1', 'side tech-a'])
})

for (const [where, to, wanted] of [
  ['another thread', '/board/tech/u', ['post u 1', 'side tech-a']],
  ['another board', '/board/meta', ['list meta-a']]
] as const)
  test(`going to ${where} while it waits ends the asks for the first`, async () => {
    allDown()
    await open('/board/tech/t')
    await pass(12_000)
    stage.holds = /\/t$/
    const held = hold()
    await pass(31_000)
    assert.equal(held.length, 1)
    go(to)
    await pass(200)
    const before = asks(/\/t$/).length
    await release(held)
    await pass(12_000)
    up()
    await pass(35_000)
    assert.deepEqual(shown(), wanted)
    assert.equal(asks(/\/t$/).length, before)
    await settled()
  })

for (const [what, at] of [['the boards', '/board'], ['a board', '/board/tech'], ['a thread', '/board/tech/t']] as const)
  test(`leaving ${what} ends the asks`, async () => {
    allDown()
    await open(at)
    await pass(30_000)
    const before = asks().length
    go('/')
    await pass(200)
    link(false)
    link(true)
    focus()
    await pass(120_000)
    assert.equal(asks().length, before)
  })

test('a hidden page does not ask, and does when it is seen again', async () => {
  allDown()
  await open('/board/tech')
  await pass(12_000)
  await see('hidden')
  await pass(60_000)
  const hidden = asks().length
  await pass(120_000)
  assert.equal(asks().length, hidden)
  up()
  await see('visible')
  await pass(2_500)
  assert.deepEqual(shown(), ['list tech-a'])
})

test('the link coming back asks at once', async () => {
  allDown()
  await open('/board/tech/t')
  await pass(120_000)
  link(false)
  up()
  link(true)
  await pass(2_500)
  assert.deepEqual(shown(), ['post t 1', 'side tech-a'])
})

test('a half written reply stays when a later ask for its thread fails', async () => {
  await open('/board/tech/t')
  play.write('half')
  await pass(200)
  allDown()
  link(false)
  link(true)
  await pass(40_000)
  assert.ok(shown().includes('reply half'))
  assert.ok(shown().includes('post t 1'))
  up()
  link(false)
  link(true)
  await pass(4_000)
  assert.deepEqual(shown(), ['post t 1', 'reply half', 'side tech-a'])
})

test('a half written thread stays while the list waits and when it comes back', async () => {
  failing = (path) => (/threads/.test(path) ? down : null)
  await open('/board/tech')
  await pass(12_000)
  play.compose()
  await pass(200)
  play.write('half')
  await pass(20_000)
  assert.deepEqual(shown(), ['list ', 'new thread half', 'threads-failed'])
  up()
  await pass(35_000)
  assert.deepEqual(shown(), ['list tech-a', 'new thread half'])
})

for (const next of [null, 'bob'])
  test(`a thread waits on and comes back when ${next ? 'accounts are switched' : 'someone signs out'}`, async () => {
    allDown()
    await open('/board/tech/t')
    await pass(12_000)
    store.set(meAtom, next)
    await pass(5_000)
    assert.deepEqual(shown(), ['board-failed', 'loading'])
    up()
    await pass(35_000)
    assert.deepEqual(shown(), ['post t 1', 'side tech-a'])
  })

test('only the asks of the first load are reported', async () => {
  failing = (path) => (BOARDS.test(path) ? () => says(500, { error: `broke ${asks().length}` }) : null)
  await open('/board/tech/t')
  await pass(12_000)
  const first = stage.reports.length
  await pass(60_000)
  assert.equal(stage.reports.length, first)
})
