import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

globalThis.location = { origin: 'http://localhost', pathname: '/board/tech' } as Location
Object.defineProperty(navigator, 'sendBeacon', { value: () => true })

const { QueryClientProvider, QueryObserver } = await import('@tanstack/react-query')
const { createElement } = await import('react')
const { renderToString } = await import('react-dom/server')
const { boardKeys, useThreads } = await import('../src/app/board/data.ts')
const { queryClient } = await import('../src/infra/query-client.ts')

type Seen = ReturnType<typeof useThreads>

const LIST = '/api/boards/tech/threads'
const CARD = { slug: 'a', board: 'tech', subject: 'a' }
const TECH = { slug: 'tech', title: 'tech', slots: 300 }

const calls: string[] = []
let status = 200

globalThis.fetch = (async (input: string | URL | Request) => {
  calls.push(String(input))
  return new Response(JSON.stringify(status === 200 ? { board: TECH, threads: [CARD], next: null } : { error: 'no' }), { status })
}) as typeof fetch

function page() {
  const draw = (): Seen => {
    const seen: Seen[] = []
    const Probe = ({ take }: { take: (now: Seen) => void }) => {
      take(useThreads('tech'))
      return null
    }
    renderToString(createElement(QueryClientProvider, { client: queryClient }, createElement(Probe, { take: (now) => seen.push(now) })))
    assert.ok(seen[0])
    return seen[0]
  }
  draw()
  const options = () => {
    const query = queryClient.getQueryCache().find({ queryKey: boardKeys.threads('tech') })
    assert.ok(query)
    return { ...queryClient.defaultQueryOptions(query.options as object), queryKey: boardKeys.threads('tech'), retryDelay: 1 }
  }
  const observer = new QueryObserver(queryClient, options())
  const stop = observer.subscribe(() => {})
  const redraw = (): Seen => {
    draw()
    observer.setOptions(options())
    return draw()
  }
  return { redraw, stop }
}

async function quiet() {
  await new Promise((done) => setTimeout(done, 20))
  while (queryClient.isFetching() > 0) await new Promise((done) => setTimeout(done, 5))
}

function fresh(answer: number) {
  queryClient.clear()
  calls.length = 0
  status = answer
}

function listBoards(boards: object[]) {
  queryClient.setQueryData(boardKeys.boards, { boards, totals: {}, at: 1 })
}

test('a board asks for its threads before the board list has answered', async () => {
  fresh(200)
  const open = page()
  await quiet()
  assert.deepEqual(calls, [LIST])
  assert.equal(open.redraw().settled, false)
  listBoards([TECH])
  const shown = open.redraw()
  assert.equal(shown.settled, true)
  assert.deepEqual(shown.cards, [CARD])
  await quiet()
  assert.deepEqual(calls, [LIST])
  open.stop()
})

test('a list that failed early shows no error and is asked again once the board is listed', async () => {
  fresh(500)
  const open = page()
  await quiet()
  assert.equal(calls.length, 1)
  const waiting = open.redraw()
  assert.equal(waiting.failure, null)
  assert.equal(waiting.settled, false)
  open.redraw()
  await quiet()
  assert.equal(calls.length, 1)
  status = 200
  listBoards([TECH])
  open.redraw()
  await quiet()
  assert.equal(calls.length, 2)
  const shown = open.redraw()
  assert.equal(shown.failure, null)
  assert.deepEqual(shown.cards, [CARD])
  open.stop()
})

test('a list that fails once the board is listed is tried again as before', async () => {
  fresh(500)
  listBoards([TECH])
  const open = page()
  await quiet()
  assert.equal(calls.length, 4)
  const shown = open.redraw()
  assert.ok(shown.failure)
  assert.equal(shown.settled, true)
  open.stop()
})

test('a board that does not exist is asked once and nothing of it is kept', async () => {
  fresh(404)
  const open = page()
  await quiet()
  listBoards([])
  const shown = open.redraw()
  assert.equal(shown.failure, null)
  assert.equal(shown.settled, true)
  await quiet()
  assert.deepEqual(calls, [LIST])
  open.stop()
  await quiet()
  assert.equal(queryClient.getQueryState(boardKeys.threads('tech')), undefined)
})
