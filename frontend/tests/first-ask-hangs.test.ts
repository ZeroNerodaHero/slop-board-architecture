import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { go, link, openPage, pass, says, setStage } from './fake-page.ts'

await setStage([], '/', /\/(boards-feed|ProfilePopup)\.tsx$/)

type Fate = 'never' | number | Response | (() => Response)
interface Sent {
  path: string
  at: number
  cache: RequestCache | undefined
  signal: AbortSignal | null | undefined
}
let sent: Sent[] = []
let fate: (path: string, nth: number) => Fate = () => 0
let body: (path: string) => unknown = () => ({})
const stopped = (signal: AbortSignal) => new Promise<never>((_, stop) => signal.addEventListener('abort', () => stop(signal.reason)))
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const path = new URL(input, 'http://local/').pathname
  const what = fate(path, sent.filter((ask) => ask.path === path).length)
  const answer = says(200, body(path))
  sent.push({ path, at: Date.now(), cache: init?.cache, signal: init?.signal })
  if (what === 0) return answer
  const waits = what === 'never' ? new Promise<never>(() => undefined) : typeof what === 'number' ? new Promise((done) => setTimeout(done, what)) : null
  if (waits) await (init?.signal ? Promise.race([waits, stopped(init.signal)]) : waits)
  return typeof what === 'function' ? what() : what instanceof Response ? what : answer
}) as typeof fetch
const asked = (path: string) => sent.filter((ask) => ask.path === path)

const { useQuery } = await import('@tanstack/react-query')
const { useEffect } = await import('react')
const { startEvents } = await import('../src/infra/events.ts')
const { api } = await import('../src/infra/api.ts')
const { askUntilAnswered } = await import('../src/infra/ask-until-answered.ts')
const { meAtom, viewerSure, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { useArchive, useBoards, useEveryBoardThreads, useThreadPosts, useThreads } = await import('../src/app/board/data.ts')
const { useSiteNews } = await import('../src/app/home/boards-feed.tsx')
const { useProfileCard } = await import('../src/shared-components/ProfilePopup.tsx')
const { trendingQuery } = await import('../src/infra/atoms/home-atoms.ts')
const { loadExplore } = await import('../src/infra/atoms/groups-atoms.ts')
const { useAsks } = await import('../src/infra/use-asks.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')

let shown: unknown = null
const probe = (read: () => unknown) => () => {
  shown = read()
  return null
}
const useProfilePage = () => {
  useEffect(() => askUntilAnswered((options: never) => api.aboutBlocks('cat', options), (page) => void (shown = page.cols), () => undefined), [])
  return shown
}
const PAGES: Record<string, [string, () => unknown]> = {
  boards: ['/api/boards', () => useBoards().data?.boards.length],
  board: ['/api/boards/tech/threads', () => useThreads('tech').cards[0]?.slug],
  archive: ['/api/boards/tech/archive', () => useArchive('tech', true).cards[0]?.slug],
  thread: ['/api/boards/tech/threads/long', () => useThreadPosts('tech', 'long').thread?.posts.length],
  lists: ['/api/board-threads', () => useEveryBoardThreads(useBoards().data?.boards).lists[1]?.cards[0]?.slug],
  news: ['/api/news', () => useSiteNews().posts.length || undefined],
  asks: ['/api/anon-requests', () => useAsks().data?.requests.length],
  trending: ['/api/groups/trending', () => useQuery(trendingQuery).data?.groups[0]?.name],
  groups: ['/api/explore', () => useQuery({ queryKey: ['explore'], queryFn: loadExplore, enabled: viewerSure }).data?.discover[0]?.name],
  profile: ['/api/users/cat/about-blocks', useProfilePage],
  popup: ['/api/users/cat', () => useProfileCard('cat', true, true).card?.name]
}
const cards = [{ slug: 'long', board: 'tech', subject: 's', opNum: 1, createdAt: 1, bumpedAt: 1, replies: 0, images: 0, views: 0, last: [], thumb: null }]
let club = 'club'
const answerFor = (path: string): unknown => {
  if (path === '/api/boards') return { boards: ['tech', 'meta'].map((slug) => ({ slug, title: slug, slots: 9 })), totals: {}, at: 1 }
  if (path === '/api/board-threads') return { boards: ['tech', 'meta'].map((slug) => ({ slug, threads: cards, next: null })) }
  if (path.endsWith('/long')) return { board: { slug: 'tech' }, thread: { subject: 's', posts: [{ id: 1, text: 'a', images: [] }], hasMoreAfter: false } }
  if (path.endsWith('/threads') || path.endsWith('/archive')) return { board: { slug: 'tech' }, threads: cards, next: null }
  if (path === '/api/news') return { posts: [{ id: '1', slug: 'a', title: 'a', body: 'a', href: null, publishedAt: 1 }] }
  if (path === '/api/anon-requests') return { requests: [{ id: 1 }] }
  if (path === '/api/groups/trending') return { updated_at: 1, groups: [{ name: club, mine: false }] }
  if (path === '/api/explore') return { yours: [], discover: [{ name: club, slug: club, public: true, channels: [] }] }
  if (path.endsWith('/about-blocks')) return { blocks: [], cols: 12, socials: { links: [] } }
  return { name: 'cat', verified: false, avatar: null, bio: '', presence: 'online', yours: [], posts: [] }
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)
await openPage('/away', Object.fromEntries(Object.entries(PAGES).map(([name, [, read]]) => [`/${name}`, probe(read)])))

const open = async (name: string) => {
  shown = undefined
  go(`/${name}`)
  await pass(100)
}
beforeEach(async () => {
  body = answerFor
  fate = () => 0
  club = 'club'
  store.set(meAtom, 'ann')
  await pass(100)
  sent = []
})
afterEach(async () => {
  go('/away')
  await pass(60_000)
  store.set(viewerUnsureAtom, false)
  queryClient.clear()
  await pass(60_000)
})

for (const [name, [path]] of Object.entries(PAGES)) {
  test(`${name}: a first request that never answers gets a second one beside it after 20 seconds`, async () => {
    if (name === 'groups') store.set(meAtom, null)
    fate = (at, nth) => (at === path && nth === 0 ? 'never' : 0)
    await open(name)
    await pass(19_000)
    assert.equal(asked(path).length, 1)
    assert.equal(shown, undefined)
    await pass(1_500)
    assert.deepEqual(asked(path).map((ask) => ask.cache), [undefined, 'no-store'])
    assert.ok(shown)
    assert.equal(asked(path)[0]!.signal?.aborted, true)
    await pass(30_000)
    assert.equal(asked(path).length, 2)
  })
}

const pieces = (gaps: number[], text: string) => {
  const parts = gaps.map((_, i) => text.slice(Math.floor((text.length * i) / gaps.length), Math.floor((text.length * (i + 1)) / gaps.length)))
  return () => {
    const { signal } = sent.at(-1)!
    return new Response(
      new ReadableStream<Uint8Array>({
        async start(line) {
          signal?.addEventListener('abort', () => line.error(signal.reason))
          for (const [i, part] of parts.entries()) {
            await new Promise((done) => setTimeout(done, gaps[i]))
            if (signal?.aborted) return
            line.enqueue(new TextEncoder().encode(part))
          }
          line.close()
        }
      })
    )
  }
}
const BOARDS = '/api/boards'
const boardsText = JSON.stringify(answerFor(BOARDS))
const pairs = { boards: BOARDS, trending: '/api/groups/trending', groups: '/api/explore', asks: '/api/anon-requests', profile: '/api/users/cat/about-blocks', popup: '/api/users/cat' }
const isAborted = (ask: Sent) => ask.signal?.aborted === true

test('a slow first answer still wins and ends the second ask', async () => {
  fate = (path, nth) => (path === BOARDS ? (nth === 0 ? 25_000 : 'never') : 0)
  await open('boards')
  await pass(26_000)
  assert.equal(shown, 2)
  assert.deepEqual(asked(BOARDS).map(isAborted), [false, true])
  await pass(60_000)
  assert.equal(asked(BOARDS).length, 2)
})

test('an answer that keeps coming is never asked for twice, however long it takes', async () => {
  fate = (path) => (path === BOARDS ? pieces([10_000, 25_000, 25_000, 25_000], boardsText) : 0)
  await open('boards')
  await pass(60_000)
  assert.equal(shown, undefined)
  await pass(30_000)
  assert.equal(shown, 2)
  assert.equal(asked(BOARDS).length, 1)
})

test('an answer that stops halfway is cut after 30 seconds of silence and asked for again', async () => {
  fate = (path, nth) => (path === BOARDS && nth === 0 ? pieces([5_000, 100_000_000], boardsText) : 0)
  await open('boards')
  await pass(34_000)
  assert.equal(asked(BOARDS).length, 1)
  await pass(5_000)
  assert.equal(asked(BOARDS).length, 2)
  assert.equal(shown, 2)
})

test('an api that never answers gets at most 2 asks a minute for each question', async () => {
  for (const [name, path] of Object.entries(pairs)) {
    if (name === 'groups') store.set(meAtom, null)
    else store.set(meAtom, 'ann')
    await pass(100)
    sent = []
    fate = () => 'never'
    await open(name)
    await pass(600_000)
    const count = asked(path).length
    assert.ok(count <= 20, `${name}: ${count} asks in 10 minutes`)
    assert.ok(sent.filter((ask) => ask.path === path && !isAborted(ask)).length <= 2)
    go('/away')
    await pass(60_000)
    queryClient.clear()
  }
})

test('leaving the page ends both asks and sends no more', async () => {
  for (const [name, path] of Object.entries(pairs)) {
    store.set(meAtom, name === 'groups' ? null : 'ann')
    await pass(100)
    sent = []
    fate = (at) => (at === path ? 'never' : 0)
    await open(name)
    await pass(22_000)
    assert.equal(asked(path).length, 2, name)
    go('/away')
    await pass(100)
    assert.ok(asked(path).every(isAborted), name)
    await pass(120_000)
    assert.equal(asked(path).length, 2, name)
    fate = () => 0
    await open(name)
    assert.ok(shown, name)
    go('/away')
    queryClient.clear()
    await pass(100)
  }
})

test('a page left before the second ask never sends it, and coming back loads', async () => {
  for (const [name, path] of Object.entries(pairs)) {
    store.set(meAtom, name === 'groups' ? null : 'ann')
    await pass(100)
    sent = []
    fate = (at, nth) => (at === path && nth === 0 ? 'never' : 0)
    await open(name)
    await pass(10_000)
    go('/away')
    await pass(60_000)
    assert.deepEqual(asked(path).map(isAborted), [true], name)
    await open(name)
    await pass(2_000)
    assert.ok(shown, name)
    go('/away')
    queryClient.clear()
    await pass(40_000)
  }
})

for (const [from, to] of [['ann', 'bob'], ['ann', null], [null, 'bob']] as const) {
  for (const [name, path] of Object.entries(pairs)) {
    test(`${name}: from ${from ?? 'signed out'} to ${to ?? 'signed out'}, both asks end and the old answer is never shown`, async () => {
      if (name === 'asks' && !from) return
      store.set(meAtom, from)
      await pass(100)
      sent = []
      let old = true
      const seen: unknown[] = []
      fate = (at) => (at === path && old ? 'never' : 0)
      await open(name)
      await pass(22_000)
      const both = asked(path)
      assert.equal(both.length, 2)
      old = false
      club = 'new'
      store.set(meAtom, to)
      await pass(200)
      seen.push(shown)
      assert.ok(both.every(isAborted))
      await pass(40_000)
      seen.push(shown)
      assert.ok(!seen.includes('club'))
      if (name !== 'asks') assert.ok(shown)
    })
  }
}

test('a switch while the refresh fails shows no old answer and heals', async () => {
  for (const name of ['trending', 'groups', 'boards'] as const) {
    store.set(meAtom, 'ann')
    await pass(100)
    sent = []
    let state: 'hang' | 'fail' | 'fine' = 'hang'
    club = 'club'
    fate = (at) => (at !== pairs[name] || state === 'fine' ? 0 : state === 'hang' ? 'never' : says(503, { error: 'down' }))
    await open(name)
    await pass(22_000)
    state = 'fail'
    store.set(meAtom, 'bob')
    await pass(5_000)
    assert.equal(shown, undefined, name)
    state = 'fine'
    club = 'new'
    await pass(65_000)
    if (name !== 'groups') assert.ok(shown, name)
    assert.notEqual(shown, 'club')
    go('/away')
    queryClient.clear()
    await pass(100)
  }
})
