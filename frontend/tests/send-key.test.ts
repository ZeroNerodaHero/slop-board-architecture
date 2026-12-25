import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const { openThread } = await import('../src/contracts/open-thread.ts')
const { postReply } = await import('../src/contracts/post-reply.ts')
const { letGoKeys, sendKeyOf } = await import('../src/app/board/send-key.ts')

const keys: (string | undefined)[] = []
let lost = false

globalThis.fetch = (async (_input: string | URL | Request, init: RequestInit = {}) => {
  keys.push((init.headers as Record<string, string>)['idempotency-key'])
  if (lost) throw new TypeError('Failed to fetch')
  return new Response(JSON.stringify({ post: { id: 1 }, thread: { slug: 's' } }), { status: 201 })
}) as typeof fetch

const base: Parameters<typeof sendKeyOf>[0] = { draft: 'reply:tech:fan', mode: 'reply' as const, board: 'tech', slug: 'fan', subject: '', text: 'hi', files: [] as string[], voice: null, as: null }

async function press(write: typeof base) {
  const { key, sent } = sendKeyOf(write)
  await postReply(write.board, write.slug ?? '', { text: write.text, imageIds: [] }, key)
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

test('a post that went out leaves the keys of other unsent ones alone', () => {
  const [mine, sameDraft, otherDraft] = [base, { ...base, text: 'ho' }, { ...base, draft: 'reply:tech:cat', slug: 'cat' }]
  const kept = [mine, otherDraft].map((item) => sendKeyOf(item).key)
  sendKeyOf(sameDraft).sent()
  sendKeyOf({ ...otherDraft, draft: 'reply:tech:dog' }).sent()
  assert.deepEqual([mine, otherDraft].map((item) => sendKeyOf(item).key), kept)
})

test('a stored key is used again after a reload, unless what is sent is new', () => {
  const was = { ...base, draft: 'stored', replyTo: 7, voice: new Blob(['a']) }
  const { key, kept } = sendKeyOf(was)
  letGoKeys('stored')
  const after = (now: Partial<typeof was>, stored: typeof kept | null = JSON.parse(JSON.stringify(kept))) => {
    const made = sendKeyOf({ ...was, voice: null, ...now }, stored).key
    letGoKeys('stored')
    return made
  }
  assert.equal(after({}), key)
  assert.equal(after({ replyTo: undefined }), key)
  assert.notEqual(after({ replyTo: 9 }), key)
  assert.notEqual(after({ voice: new Blob(['b']) }), key)
  assert.notEqual(after({ as: 'ann' }), key)
  assert.notEqual(after({}, null), key)
})

test('a quote dropped without a reload still makes a new key', () => {
  const was = { ...base, draft: 'same page', replyTo: 7 }
  const { key, kept } = sendKeyOf(was)
  assert.notEqual(sendKeyOf({ ...was, replyTo: undefined }, kept).key, key)
})

test('a new thread sends its key too', async () => {
  keys.length = 0
  await openThread('tech', { subject: 's', text: '', imageIds: ['i'] }, 'key-1')
  assert.deepEqual(keys, ['key-1'])
})

test('one press makes one key, kept until the send went through', () => {
  const compose = readFileSync(new URL('../src/app/board/compose.tsx', import.meta.url), 'utf8')
  assert.equal(compose.match(/sendKeyOf\(\{/g)?.length, 1)
  assert.match(compose, /send\(row, clip, false, pressed, flight, keyNow, back\)\.catch\([\s\S]+?return send\(row, clip, true, pressed, flight, keyNow, back\)\n\s+\}\)\n\s+out\?\.sent\(\)/)
})
