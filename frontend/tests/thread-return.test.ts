import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

await import('./alias.ts')

const { queryClient } = await import('../src/infra/query-client.ts')
const { boardKeys, takePost, useBoardEvents, useThreadPosts } = await import('../src/app/board/data.ts')
const { QueryClientProvider } = await import('@tanstack/react-query')
const { createElement, useLayoutEffect } = await import('react')

const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null })
const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, textContent: '' })
Object.assign(globalThis, { window: globalThis, document: page, HTMLIFrameElement: class {} })
const { createRoot } = await import('react-dom/client')

const PAGE = 200
const server = new Map<string, number[]>()
const asked: string[] = []
let edge: ((path: string) => number[] | undefined) | null = null
let broken = false

const post = (id: number) => ({ id, text: `post ${id}`, at: id, op: id === 1, images: [], audio: null, file: null, reply: null })

function answer(path: string): Response {
  const url = new URL(path, 'http://local')
  const slug = url.pathname.split('/').at(-1)!
  const after = Number(url.searchParams.get('after'))
  const left = (edge?.(path) ?? server.get(slug) ?? []).filter((id) => id > after)
  const thread = { subject: slug, archived: false, closed: false, posts: left.slice(0, PAGE).map(post), hasMoreAfter: left.length > PAGE }
  return new Response(JSON.stringify({ board: { slug: 'tech', title: 'tech' }, thread }))
}

globalThis.fetch = (async (path: string) => {
  asked.push(path)
  if (broken) return new Response('{"error":"down"}', { status: 404 })
  return answer(path)
}) as typeof fetch

let shown: number[] | null = null
const seen: (number[] | null)[] = []
let view: ReturnType<typeof useThreadPosts>

function Reader({ slug }: { slug: string }) {
  const posts = useThreadPosts('tech', slug)
  useBoardEvents('tech', slug)
  useLayoutEffect(() => {
    view = posts
    shown = posts.thread?.posts.map((item) => item.id) ?? null
    seen.push(shown)
  })
  return null
}

const root = createRoot(box as unknown as Element)

async function rest() {
  let quiet = 0
  let before = -1
  while (quiet < 5) {
    await new Promise((done) => setTimeout(done, 5))
    quiet = queryClient.isFetching() === 0 && seen.length === before ? quiet + 1 : 0
    before = seen.length
  }
}

async function open(slug: string | null) {
  seen.length = 0
  asked.length = 0
  root.render(slug === null ? null : createElement(QueryClientProvider, { client: queryClient }, createElement(Reader, { slug })))
  await rest()
}

afterEach(async () => {
  edge = null
  broken = false
  await open(null)
  queryClient.clear()
})

test('replies made while another thread was open are there on return', async () => {
  server.set('a', [1, 2]).set('b', [10])
  await open('a')
  assert.deepEqual(shown, [1, 2])
  assert.equal(asked.length, 1)
  await open('b')
  server.set('a', [1, 2, 3])
  await open('a')
  assert.deepEqual(seen.find((ids) => ids?.[0] === 1), [1, 2])
  assert.ok(!seen.includes(null))
  assert.deepEqual(shown, [1, 2, 3])
  assert.equal(asked.length, 1)
})

test('replies made while away from the boards are there on return', async () => {
  server.set('a', [1, 2])
  await open('a')
  await open(null)
  server.set('a', [1, 2, 3])
  await open('a')
  assert.deepEqual(seen[0], [1, 2])
  assert.deepEqual(shown, [1, 2, 3])
})

test('a shared copy from before a live reply does not take that reply away on return', async () => {
  server.set('a', [1, 2]).set('b', [10])
  await open('a')
  takePost('tech', 'a', post(3))
  await open('b')
  const old = '/api/boards/tech/threads/a?after=0'
  edge = (path) => (path === old ? [1, 2] : undefined)
  server.set('a', [1, 2, 3, 4])
  await open('a')
  assert.ok(seen.every((ids) => ids?.[0] === 10 || ids?.includes(3)))
  assert.deepEqual(shown, [1, 2, 3, 4])
})

test('a removed reply is gone on return', async () => {
  server.set('a', [1, 2, 3]).set('b', [10])
  await open('a')
  await open('b')
  server.set('a', [1, 2])
  await open('a')
  assert.deepEqual(shown, [1, 2])
})

test('a long thread still loads on after a return, and after a return that failed', async () => {
  const long = Array.from({ length: 250 }, (_, i) => i + 1)
  server.set('a', long).set('b', [1000])
  await open('a')
  assert.equal(shown?.length, 200)
  assert.equal(view.more, true)
  await open('b')
  await open('a')
  assert.equal(shown?.length, 200)
  assert.equal(view.more, true)
  await open('b')
  broken = true
  await open('a')
  assert.equal(shown?.length, 200)
  assert.equal(view.more, true)
  broken = false
  assert.equal(await view.loadMore(), null)
  await rest()
  assert.equal(shown?.length, 250)
})

test('the first visit asks once and names no post', async () => {
  server.set('fresh', [1, 2])
  await open('fresh')
  assert.deepEqual(asked, ['/api/boards/tech/threads/fresh?after=0'])
  assert.ok(queryClient.getQueryData(boardKeys.thread('tech', 'fresh')))
})
