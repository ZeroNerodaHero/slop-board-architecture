import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

globalThis.location = { origin: 'http://localhost', pathname: '/board' } as Location

const { QueriesObserver, QueryClient } = await import('@tanstack/query-core')
const { getBoardThreads } = await import('../src/contracts/get-board-threads.ts')
const { everyThread, freshRound, sharedThreads } = await import('../src/app/board/lists.ts')
const { newestCard } = await import('../src/app/board/patch.ts')
const { ApiError } = await import('../src/infra/api.ts')

type Answer = { status: number; body?: unknown } | 'drop'
type Reply = Answer | (() => Answer | Promise<Answer>)

const calls: string[] = []
let routes: Record<string, Reply> = {}

globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input)
  calls.push(url)
  const route = routes[url] ?? { status: 404, body: { error: 'no route' } }
  const reply = typeof route === 'function' ? await route() : route
  if (reply === 'drop') throw new TypeError('failed to fetch')
  return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status })
}) as typeof fetch

interface Card {
  slug: string
}

function card(board: string, slug: string) {
  return { slug, board, subject: slug, opNum: 1, createdAt: 1, bumpedAt: 1, replies: 0, images: 1, views: 0, archived: false, closed: false, sunk: false, sticky: false, excerpt: '', thumb: null }
}

function serve(next: Record<string, Reply>) {
  freshRound()
  routes = next
  calls.length = 0
}

function asked(url: string): number {
  return calls.filter((call) => call === url).length
}

function slugs(cards: Card[] | undefined): string[] {
  return (cards ?? []).map((item) => item.slug)
}

const ALL = '/api/board-threads'
const TECH = '/api/boards/tech/threads'
const META = '/api/boards/meta/threads'
const OWN = {
  [TECH]: { status: 200, body: { board: {}, threads: [card('tech', 'a'), card('tech', 'b')], next: null } },
  [META]: { status: 200, body: { board: {}, threads: [card('meta', 'm')], next: null } }
}
const SHARED = { status: 200, body: { boards: [{ slug: 'tech', threads: [card('tech', 'a'), card('tech', 'b')], next: null }, { slug: 'meta', threads: [card('meta', 'm')], next: null }] } }
const FAIL = { status: 500, body: { error: 'boom' } }

const key = (board: string) => ['board', board, 'threads']

function retryUnlessMissing(count: number, err: unknown): boolean {
  return count < 3 && !(err instanceof ApiError && err.status === 404)
}

function load(boards: string[], client = new QueryClient()) {
  const filled = (board: string) => client.getQueryData(key(board)) !== undefined
  const observer = new QueriesObserver<Card[]>(
    client,
    boards.map((board) => ({ queryKey: key(board), queryFn: () => sharedThreads(board, newestCard((client.getQueryData(key(board)) ?? []) as Parameters<typeof newestCard>[0]), filled), retry: retryUnlessMissing, retryDelay: 1, staleTime: Infinity }))
  )
  const stop = observer.subscribe(() => {})
  const off = () => {
    stop()
    client.clear()
  }
  return { client, off, data: (board: string) => client.getQueryData<Card[]>(key(board)), error: (board: string) => client.getQueryState(key(board))?.error }
}

async function settled(client: InstanceType<typeof QueryClient>) {
  await new Promise((done) => setTimeout(done, 5))
  while (client.isFetching() > 0) await new Promise((done) => setTimeout(done, 5))
}

test('the shared lists ask one route, with a query only once something was seen', async () => {
  serve({ [ALL]: { status: 200, body: { boards: [] } }, [`${ALL}?seen=7`]: { status: 200, body: { boards: [] } } })
  assert.deepEqual(await getBoardThreads(), { boards: [] })
  assert.deepEqual(await getBoardThreads(7), { boards: [] })
  assert.deepEqual(calls, [ALL, `${ALL}?seen=7`])
})

test('a first fill of several boards makes one shared request and nothing else', async () => {
  serve({ [ALL]: SHARED })
  const page = load(['tech', 'meta'])
  await settled(page.client)
  assert.deepEqual(slugs(page.data('tech')), ['a', 'b'])
  assert.deepEqual(slugs(page.data('meta')), ['m'])
  assert.deepEqual(calls, [ALL])
  page.off()
})

test('a next continues on the board route in order without repeats', async () => {
  serve({
    [ALL]: { status: 200, body: { boards: [{ slug: 'tech', threads: [card('tech', 'a'), card('tech', 'b')], next: 'abc' }, { slug: 'meta', threads: [], next: null }] } },
    [`${TECH}?cursor=abc`]: { status: 200, body: { board: {}, threads: [card('tech', 'b'), card('tech', 'c')], next: 'def' } },
    [`${TECH}?cursor=def`]: { status: 200, body: { board: {}, threads: [card('tech', 'd')], next: null } }
  })
  const page = load(['tech', 'meta'])
  await settled(page.client)
  assert.deepEqual(slugs(page.data('tech')), ['a', 'b', 'c', 'd'])
  assert.deepEqual(calls.sort(), [ALL, `${TECH}?cursor=abc`, `${TECH}?cursor=def`].sort())
  page.off()
})

for (const [name, reply] of [
  ['a 404', { status: 404, body: { error: 'not found' } }],
  ['a 500', FAIL],
  ['a 502', { status: 502 }],
  ['a 429', { status: 429, body: { error: 'slow down' } }],
  ['a dropped connection', 'drop'],
  ['a 200 without boards', { status: 200, body: { nope: true } }]
] as [string, Answer][]) {
  test(`${name} on the shared route falls back to each board`, async () => {
    serve({ ...OWN, [ALL]: reply })
    const page = load(['tech', 'meta'])
    await settled(page.client)
    assert.deepEqual(slugs(page.data('tech')), ['a', 'b'])
    assert.deepEqual(slugs(page.data('meta')), ['m'])
    assert.deepEqual([asked(ALL), asked(TECH), asked(META)], [1, 1, 1])
    page.off()
  })
}

test('in an outage the shared route is asked once, and retries go to each board', async () => {
  serve({ [ALL]: FAIL, [TECH]: FAIL, [META]: FAIL })
  const page = load(['tech', 'meta'])
  await settled(page.client)
  assert.ok(page.error('tech') instanceof ApiError && (page.error('tech') as InstanceType<typeof ApiError>).status === 500)
  assert.ok(page.error('meta') instanceof ApiError)
  assert.deepEqual([asked(ALL), asked(TECH), asked(META)], [1, 4, 4])
  routes = { ...OWN, [ALL]: SHARED }
  calls.length = 0
  freshRound()
  await Promise.all(['tech', 'meta'].map((board) => page.client.refetchQueries({ queryKey: key(board) })))
  await settled(page.client)
  assert.deepEqual(slugs(page.data('tech')), ['a', 'b'])
  assert.deepEqual(calls, [ALL])
  page.off()
})

test('a 404 from the board route is what the board sees', async () => {
  serve({ [ALL]: 'drop', [TECH]: { status: 404, body: { error: 'no such board' } }, [META]: OWN[META] })
  const page = load(['tech', 'meta'])
  await settled(page.client)
  assert.equal((page.error('tech') as InstanceType<typeof ApiError>).status, 404)
  assert.deepEqual([asked(ALL), asked(TECH)], [1, 1])
  page.off()
})

test('a failing later page retries on the board route, not the shared one', async () => {
  serve({ [ALL]: { status: 200, body: { boards: [{ slug: 'tech', threads: [card('tech', 'a')], next: 'abc' }, { slug: 'meta', threads: [], next: null }] } }, [TECH]: { status: 200, body: { board: {}, threads: [card('tech', 'a')], next: 'abc' } }, [`${TECH}?cursor=abc`]: FAIL })
  const page = load(['tech', 'meta'])
  await settled(page.client)
  assert.ok(page.error('tech') instanceof ApiError)
  assert.deepEqual([asked(ALL), asked(TECH), asked(`${TECH}?cursor=abc`)], [1, 3, 4])
  page.off()
})

test('one board refetched, retried or tried again asks only its own route, and all of them together ask the shared one', async () => {
  serve({ ...OWN, [ALL]: { status: 200, body: { boards: [{ slug: 'meta', threads: [card('meta', 'm')], next: null }] } }, [TECH]: FAIL })
  const page = load(['tech', 'meta'])
  await settled(page.client)
  assert.deepEqual([asked(ALL), asked(TECH)], [1, 4])
  routes = { ...OWN, [`${META}?seen=1`]: OWN[META], [`${ALL}?seen=1`]: SHARED }
  calls.length = 0
  freshRound()
  await page.client.refetchQueries({ queryKey: key('tech') })
  await page.client.refetchQueries({ queryKey: key('meta') })
  assert.deepEqual(calls, [TECH, `${META}?seen=1`])
  await page.client.invalidateQueries({ queryKey: ['board'] })
  await settled(page.client)
  assert.deepEqual(calls, [TECH, `${META}?seen=1`, `${ALL}?seen=1`])
  page.off()
})

test('an older shared answer never replaces a newer fetch or a live update', async () => {
  serve({ [`${META}?seen=1`]: OWN[META], [ALL]: SHARED })
  const client = new QueryClient()
  client.setQueryData(key('meta'), [card('meta', 'm')])
  let release: () => void = () => {}
  const gate = new Promise<void>((done) => {
    release = done
  })
  routes[ALL] = async () => {
    await gate
    return { status: 200, body: { boards: [{ slug: 'tech', threads: [card('tech', 'a')], next: null }, { slug: 'meta', threads: [card('meta', 'old')], next: null }, { slug: 'news', threads: [card('news', 'n')], next: null }] } }
  }
  const page = load(['tech', 'news'], client)
  await new Promise((done) => setTimeout(done, 10))
  assert.equal(asked(ALL), 1)
  const meta = load(['meta'], client)
  await client.refetchQueries({ queryKey: key('meta') })
  client.setQueryData<Card[]>(key('meta'), (cards) => [card('meta', 'live'), ...(cards ?? [])])
  void client.invalidateQueries({ queryKey: key('tech') })
  release()
  await settled(client)
  assert.deepEqual(slugs(meta.data('meta')), ['live', 'm'])
  assert.deepEqual(slugs(page.data('tech')), ['a'])
  assert.deepEqual(slugs(page.data('news')), ['n'])
  assert.deepEqual([asked(ALL), asked(TECH), asked(`${META}?seen=1`)], [1, 0, 1])
  page.off()
  meta.off()
})

test('one board alone never asks the shared route', async () => {
  serve({ ...OWN, [ALL]: SHARED })
  assert.deepEqual(slugs(await everyThread('tech')), ['a', 'b'])
  const page = load(['tech'])
  await settled(page.client)
  assert.deepEqual(slugs(page.data('tech')), ['a', 'b'])
  assert.equal(asked(ALL), 0)
  page.off()
})

test('only the index and home fill through the shared lists', () => {
  const data = readFileSync(new URL('../src/app/board/data.ts', import.meta.url), 'utf8')
  for (const text of ['threadsQuery(board.slug, true, together)', 'sharedThreads(board, seen, filled, options)', 'load: LoadThreads = everyThread', 'queryFn: () => listThreads(board, load)', '...threadsQuery(board, listed),', 'freshRound()'])
    assert.ok(data.includes(text), text)
  assert.ok(!data.includes('getThreads('))
})
