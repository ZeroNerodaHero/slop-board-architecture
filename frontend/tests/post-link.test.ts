import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { createMemoryRouter, redirect } from 'react-router-dom'

import { openAtPost, postPath, shareLink, threadAtPost } from '../src/infra/post-link.ts'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

test('a comment has a path of its own and the first post has the path of its thread', () => {
  assert.equal(postPath('linux', 'why-debian-is', { id: 44, op: false }), '/board/linux/why-debian-is/44')
  assert.equal(postPath('linux', 'why-debian-is', { id: 43, op: true }), '/board/linux/why-debian-is')
})

test('the path of a comment leads to the thread at that comment', () => {
  assert.equal(threadAtPost('/board/linux/why-debian-is/44'), '/board/linux/why-debian-is#p44')
  assert.equal(threadAtPost('/board/linux/why-debian-is/0044/'), '/board/linux/why-debian-is#p44')
  for (const other of ['/board/linux/why-debian-is', '/board/linux/archive', '/board/linux/archive/44', '/board/linux/why-debian-is/x44', '/board/linux/why-debian-is/44/5', '/board/linux/why-debian-is/1234567890123456', '/groups/linux/general/44', '/'])
    assert.equal(threadAtPost(other), null, other)
})

test('a first visit goes on to the thread in place, with its search kept', () => {
  const put: unknown[][] = []
  const history = { state: { idx: 0 }, replaceState: (...how: unknown[]) => void put.push(how) }
  openAtPost({ pathname: '/board/linux/why-debian-is/44', search: '?a=1' }, history)
  openAtPost({ pathname: '/board/linux/why-debian-is', search: '' }, history)
  assert.deepEqual(put, [[{ idx: 0 }, '', '/board/linux/why-debian-is?a=1#p44']])
})

test('a pressed link leaves one step back, not two', async () => {
  const router = createMemoryRouter(
    [
      { path: '/', element: null },
      { path: '/board/:board/:slug', element: null },
      {
        path: '/board/:board/:slug/:no',
        element: null,
        loader: ({ request }) => {
          const to = threadAtPost(new URL(request.url).pathname)
          return to ? redirect(to) : null
        }
      }
    ],
    { initialEntries: ['/'] }
  )
  await router.navigate('/board/linux/why-debian-is/44')
  assert.equal(router.state.location.pathname + router.state.location.hash, '/board/linux/why-debian-is#p44')
  await router.navigate(-1)
  assert.equal(router.state.location.pathname, '/')
  router.dispose()
})

test('the site uses both ways in', () => {
  const router = read('router.tsx')
  assert.match(router, /^openAtPost\(window\.location, window\.history\);\nwatchSheetPages\(\);\nexport const router/m)
  assert.match(router, /path: '\/board\/:board\/:slug\/:no', loader: toPost, element: <NotFoundPage \/>/)
})

const url = 'https://nodentity.xyz/board/linux/why-debian-is/44'
const failing = (name: string) => async () => {
  throw Object.assign(new Error(name), { name })
}
const copies = (ok: boolean) => {
  const got: string[] = []
  return { got, copy: async (text: string) => (got.push(text), ok) }
}

test('without a share window the link is copied', async () => {
  const { got, copy } = copies(true)
  assert.equal(await shareLink(url, copy), 'copied')
  assert.deepEqual(got, [url])
  assert.equal(await shareLink(url, copies(false).copy), 'failed')
})

test('the share window gets the link and nothing is copied', async () => {
  const { got, copy } = copies(true)
  const shared: ShareData[] = []
  assert.equal(await shareLink(url, copy, async (data) => void shared.push(data)), 'shared')
  assert.deepEqual([shared, got], [[{ url }], []])
})

test('a share window closed without sharing says nothing, a refused one copies', async () => {
  for (const name of ['AbortError', 'InvalidStateError']) {
    const { got, copy } = copies(true)
    assert.equal(await shareLink(url, copy, failing(name)), 'closed')
    assert.deepEqual(got, [])
  }
  const { got, copy } = copies(true)
  assert.equal(await shareLink(url, copy, failing('NotAllowedError')), 'copied')
  assert.deepEqual(got, [url])
})

test('only threads get the button, and only the phone gets its share window', () => {
  const button = read('app/board/share-post.tsx')
  assert.match(button, /shareLink\(url, copyText, phone \? phoneShare\(\) : undefined\)/)
  assert.match(button, /<Tooltip content=\{note \?\? 'share'\} open=\{!!note\}>\s+<button type="button" aria-label="share"/)
  assert.match(button, /copied: 'link copied'/)
  assert.match(read('app/board/ThreadPage.tsx'), /extra=\{<SharePost post=\{post\} \/>\}/)
  assert.match(read('app/board/phone-thread.tsx'), /extra=\{<SharePost post=\{post\} phone \/>\}/)
  for (const chat of ['shared-components/ChatPanel.tsx', 'shared-components/FriendChat.tsx', 'shared-components/ChatLine.tsx']) assert.doesNotMatch(read(chat), /SharePost|post-link/)
})
