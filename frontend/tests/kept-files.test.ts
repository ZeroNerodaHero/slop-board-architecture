import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

await import('./alias.ts')

const listeners = new Set<(e: { key: string }) => void>()
Object.assign(globalThis, { window: { addEventListener: (_: string, fn: (e: { key: string }) => void) => listeners.add(fn), removeEventListener: () => undefined } })
const stored = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) }
})

const { DRAFTS_KEY, dropDraft, dropSent, readDrafts, saveDraft, sendStarts } = await import('../src/app/board/drafts.ts')
const { holdFiles, keptFile, releaseFiles } = await import('../src/app/board/kept-files.ts')

const settle = () => new Promise((resolve) => setTimeout(resolve))
const box = {}
const held = (key: string) => ({ key, file: new File([key], `${key}.png`) })
const media = (key: string) => ({ key, kind: 'image' as const, name: `${key}.png`, thumb: null, id: null })
const draft = (id: string, keys: string[]) => ({ id, mode: 'reply' as const, board: 'tech', boardTitle: 'tech', subject: '', text: 'hi', media: keys.map(media), at: 1 })
const alive = (keys: string[]) => keys.filter((key) => keptFile(key))

afterEach(async () => {
  releaseFiles(box)
  for (const one of readDrafts()) dropDraft(one.id)
  await settle()
})

test('a removed file is let go and the others stay', async () => {
  const [a, b] = [held('a'), held('b')]
  holdFiles(box, [a, b])
  holdFiles(box, [b])
  await settle()
  assert.deepEqual(alive(['a', 'b']), ['b'])
  assert.equal(keptFile('b'), b.file)
})

test('a closed box keeps only what a saved draft lists', async () => {
  holdFiles(box, [held('a'), held('b')])
  releaseFiles(box)
  saveDraft(draft('d', ['b']))
  await settle()
  assert.deepEqual(alive(['a', 'b']), ['b'])
})

test('a deleted draft lets its files go, unless a box still shows them', async () => {
  holdFiles(box, [held('a')])
  saveDraft(draft('d', ['a']))
  dropDraft('d')
  await settle()
  assert.deepEqual(alive(['a']), ['a'])
  releaseFiles(box)
  await settle()
  assert.deepEqual(alive(['a']), [])
})

test('sent files go and a file added meanwhile stays in the draft', async () => {
  holdFiles(box, [held('a'), held('b')])
  saveDraft(draft('d', ['a', 'b']))
  releaseFiles(box)
  await settle()
  assert.deepEqual(alive(['a', 'b']), ['a', 'b'])
  sendStarts('k', 'd', 'hi')
  dropSent({ id: 'd', key: 'k', text: 'hi', files: new Set(['a']) })
  await settle()
  assert.deepEqual(alive(['a', 'b']), ['b'])
})

test('a removal still unsaved can be read back within the same click', async () => {
  holdFiles(box, [held('a')])
  saveDraft(draft('d', ['a']))
  holdFiles(box, [])
  saveDraft(draft('d', []))
  assert.deepEqual(alive(['a']), ['a'])
  await settle()
  assert.deepEqual(alive(['a']), [])
})

test('a draft deleted in another tab lets its files go here', async () => {
  holdFiles(box, [held('a')])
  saveDraft(draft('d', ['a']))
  releaseFiles(box)
  await settle()
  assert.deepEqual(alive(['a']), ['a'])
  stored.set(DRAFTS_KEY, '[]')
  for (const fn of listeners) fn({ key: DRAFTS_KEY })
  await settle()
  assert.deepEqual(alive(['a']), [])
})
