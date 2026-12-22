import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { openThread } = await import('../src/contracts/open-thread.ts')
const { postReply } = await import('../src/contracts/post-reply.ts')
const { sendKeyOf } = await import('../src/app/board/send-key.ts')

const keys: (string | undefined)[] = []
let lost = false

globalThis.fetch = (async (_input: string | URL | Request, init: RequestInit = {}) => {
  keys.push((init.headers as Record<string, string>)['idempotency-key'])
  if (lost) throw new TypeError('Failed to fetch')
  return new Response(JSON.stringify({ post: { id: 1 }, thread: { slug: 's' } }), { status: 201 })
}) as typeof fetch

const base = { draft: 'reply:tech:fan', mode: 'reply' as const, board: 'tech', slug: 'fan', subject: '', text: 'hi', files: [] as string[], voice: null, as: null }

async function press(write: typeof base & { replyTo?: number; voice?: Blob | null }) {
  const { key, sent } = sendKeyOf(write)
  await postReply(write.board, write.slug, { text: write.text, imageIds: [] }, key)
  sent()
}

test('a retry after a lost answer carries the first key, and the next send a new one', async () => {
  keys.length = 0
  lost = true
  await assert.rejects(press(base))
  await assert.rejects(press({ ...base, text: ' hi\n' }))
  lost = false
  await press(base)
  await press(base)
  assert.match(keys[0] ?? '', /^[0-9a-f-]{36}$/)
  assert.deepEqual(keys.slice(0, 3), [keys[0], keys[0], keys[0]])
  assert.notEqual(keys[3], keys[0])
})

test('changing what is sent makes a new key', () => {
  const clip = new Blob(['a'])
  const all = [
    base,
    { ...base, text: 'hi!' },
    { ...base, files: ['a'] },
    { ...base, files: ['a', 'b'] },
    { ...base, files: ['b', 'a'] },
    { ...base, voice: clip },
    { ...base, voice: new Blob(['a']) },
    { ...base, replyTo: 7 },
    { ...base, as: 'beta-user' },
    { ...base, slug: 'other' },
    { ...base, board: 'random' },
    { ...base, mode: 'thread' as const },
    { ...base, subject: 'fan' }
  ]
  const made = all.map((item) => sendKeyOf(item).key)
  assert.equal(new Set(made).size, all.length)
  assert.deepEqual(all.map((item) => sendKeyOf(item).key), made)
})

test('a new thread sends its key too', async () => {
  keys.length = 0
  await openThread('tech', { subject: 's', text: '', imageIds: ['i'] }, 'key-1')
  assert.deepEqual(keys, ['key-1'])
})

test('one press makes one key, kept until the send went through', () => {
  const compose = readFileSync(new URL('../src/app/board/compose.tsx', import.meta.url), 'utf8')
  assert.equal(compose.match(/sendKeyOf\(\{/g)?.length, 1)
  assert.match(compose, /send\(clip, false, pressed, key\)\.catch\([\s\S]+?return send\(clip, true, pressed, key\)\n\s+\}\)\n\s+sent\(\)/)
})
