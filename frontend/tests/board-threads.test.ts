import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

globalThis.location = { origin: 'http://localhost', pathname: '/board' } as Location

const { getBoardThreads } = await import('../src/contracts/get-board-threads.ts')
const { everyThread, sharedThreads } = await import('../src/app/board/lists.ts')
const { ApiError } = await import('../src/infra/api.ts')

type Reply = { status: number; body?: unknown } | 'drop'

const calls: string[] = []
let routes: Record<string, Reply> = {}

globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input)
  calls.push(url)
  const reply = routes[url] ?? { status: 404, body: { error: 'no route' } }
  if (reply === 'drop') throw new TypeError('failed to fetch')
  return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status })
}) as typeof fetch

function card(board: string, slug: string) {
  return { slug, board, subject: slug, opNum: 1, createdAt: 1, bumpedAt: 1, replies: 0, images: 1, views: 0, archived: false, closed: false, sunk: false, sticky: false, excerpt: '', thumb: null }
}

function serve(next: Record<string, Reply>) {
  routes = next
  calls.length = 0
}

function asked(url: string): number {
  return calls.filter((call) => call === url).length
}

function slugs(cards: { slug: string }[]): string[] {
  return cards.map((item) => item.slug)
}

const ALL = '/api/board-threads'
const TECH = '/api/boards/tech/threads'
const META = '/api/boards/meta/threads'
const OWN = {
  [TECH]: { status: 200, body: { board: {}, threads: [card('tech', 'a'), card('tech', 'b')], next: null } },
  [META]: { status: 200, body: { board: {}, threads: [card('meta', 'm')], next: null } }
}

test('the shared lists ask one route with no query', async () => {
  serve({ [ALL]: { status: 200, body: { boards: [] } } })
  assert.deepEqual(await getBoardThreads(), { boards: [] })
  assert.deepEqual(calls, [ALL])
})

test('two boards in one tick share one request and ask nothing else', async () => {
  serve({ [ALL]: { status: 200, body: { boards: [{ slug: 'tech', threads: [card('tech', 'a')], next: null }, { slug: 'meta', threads: [], next: null }] } } })
  const [tech, meta] = await Promise.all([sharedThreads('tech'), sharedThreads('meta')])
  assert.deepEqual(slugs(tech), ['a'])
  assert.deepEqual(meta, [])
  assert.equal(asked(ALL), 1)
  assert.equal(calls.filter((call) => call.startsWith('/api/boards/')).length, 0)
})

test('a next continues on the board route in order without repeats', async () => {
  serve({
    [ALL]: { status: 200, body: { boards: [{ slug: 'tech', threads: [card('tech', 'a'), card('tech', 'b')], next: 'abc' }] } },
    [`${TECH}?cursor=abc`]: { status: 200, body: { board: {}, threads: [card('tech', 'b'), card('tech', 'c')], next: 'def' } },
    [`${TECH}?cursor=def`]: { status: 200, body: { board: {}, threads: [card('tech', 'd')], next: null } }
  })
  assert.deepEqual(slugs(await sharedThreads('tech')), ['a', 'b', 'c', 'd'])
  assert.equal(asked(TECH), 0)
  assert.equal(asked(`${TECH}?cursor=abc`), 1)
  assert.equal(asked(`${TECH}?cursor=def`), 1)
})

for (const [name, reply] of [
  ['a 404', { status: 404, body: { error: 'not found' } }],
  ['a 500', { status: 500, body: { error: 'boom' } }],
  ['a 502', { status: 502 }],
  ['a 429', { status: 429, body: { error: 'slow down' } }],
  ['a dropped connection', 'drop'],
  ['a 200 without boards', { status: 200, body: { nope: true } }]
] as [string, Reply][]) {
  test(`${name} on the shared route falls back to each board`, async () => {
    serve({ ...OWN, [ALL]: reply })
    const [tech, meta] = await Promise.all([sharedThreads('tech'), sharedThreads('meta')])
    assert.deepEqual(slugs(tech), ['a', 'b'])
    assert.deepEqual(slugs(meta), ['m'])
    assert.equal(asked(ALL), 1)
    assert.equal(asked(TECH), 1)
    assert.equal(asked(META), 1)
  })
}

test('the board route decides the failure when both fail', async () => {
  serve({ [ALL]: { status: 500 }, [TECH]: { status: 500, body: { error: 'boom' } } })
  await assert.rejects(sharedThreads('tech'), (err) => err instanceof ApiError && err.status === 500)
  serve({ [ALL]: 'drop', [TECH]: { status: 404, body: { error: 'no such board' } } })
  await assert.rejects(sharedThreads('tech'), (err) => err instanceof ApiError && err.status === 404)
})

test('a board missing from the answer walks from its first page', async () => {
  serve({ ...OWN, [ALL]: { status: 200, body: { boards: [{ slug: 'meta', threads: [card('meta', 'x')], next: null }] } } })
  assert.deepEqual(slugs(await sharedThreads('tech')), ['a', 'b'])
  assert.equal(asked(TECH), 1)
})

test('a call after the answer settles asks again', async () => {
  serve({ [ALL]: { status: 200, body: { boards: [{ slug: 'tech', threads: [], next: null }] } } })
  await sharedThreads('tech')
  await sharedThreads('tech')
  assert.equal(asked(ALL), 2)
})

test('a failed shared request is not kept', async () => {
  serve({ ...OWN, [ALL]: 'drop' })
  await sharedThreads('tech')
  routes[ALL] = { status: 200, body: { boards: [{ slug: 'tech', threads: [card('tech', 'z')], next: null }] } }
  assert.deepEqual(slugs(await sharedThreads('tech')), ['z'])
  assert.equal(asked(ALL), 2)
  assert.equal(asked(TECH), 1)
})

test('one board alone never asks the shared route', async () => {
  serve(OWN)
  assert.deepEqual(slugs(await everyThread('tech')), ['a', 'b'])
  assert.equal(asked(ALL), 0)
})

test('only the index and home load through the shared lists', () => {
  const data = readFileSync(new URL('../src/app/board/data.ts', import.meta.url), 'utf8')
  for (const text of ['threadsQuery(board.slug, true, sharedThreads)', 'Promise<ThreadCard[]> = everyThread', 'queryFn: () => load(board)', 'useQuery(threadsQuery(board, listed))']) assert.ok(data.includes(text), text)
  assert.ok(!data.includes('getThreads('))
})
