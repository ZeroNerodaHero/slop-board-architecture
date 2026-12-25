import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { dropDraft, findDraft, isBlank, mediaWords, readDrafts, replyDraftId, resumeLater, resumeShown, resumeWaiting, saveDraft, setDraftMediaId, unsentWords } = await import('../src/app/board/drafts.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const base = { mode: 'thread' as const, board: 'tech', boardTitle: 'tech', subject: '', text: '', media: [] }

test('drafts keep newest first and a delete takes only that one', () => {
  saveDraft({ ...base, id: 'a', subject: 'when will ddr5 prices fall', at: 1 })
  saveDraft({ ...base, id: 'b', board: 'random', boardTitle: 'random', subject: 'post your desk', at: 3 })
  saveDraft({ ...base, id: 'c', board: 'music', boardTitle: 'music', text: 'ambient albums', at: 2 })
  assert.deepEqual(readDrafts().map((d) => d.id), ['b', 'c', 'a'])
  saveDraft({ ...base, id: 'a', subject: 'when will ddr5 prices fall', at: 4 })
  assert.deepEqual(readDrafts().map((d) => d.id), ['a', 'b', 'c'])
  dropDraft('b')
  assert.equal(findDraft('b'), null)
  assert.deepEqual(readDrafts().map((d) => d.id), ['a', 'c'])
})

test('only the words typed after the sent ones stay in the box', () => {
  for (const [now, sent, left] of [
    ['a', 'a', ''],
    ['a b', 'a', 'b'],
    ['a\nb', 'a', 'b'],
    ['a\n\n  b c ', 'a', 'b c '],
    ['a b', 'a ', 'b'],
    ['a\nb', 'a ', 'b'],
    ['a ', 'a', ''],
    ['a\n', 'a', ''],
    ['a', 'a ', ''],
    ['a a b', 'a', 'a b'],
    ['a\n>b', 'a', '>b'],
    ['>a\nb', '>a', 'b'],
    ['>>12\na\nb', '>>12\na', 'b'],
    ['a >>12 b', 'a', '>>12 b'],
    ['a **b**', 'a', '**b**']
  ] as const)
    assert.equal(unsentWords(now, sent), left, JSON.stringify([now, sent]))
})

test('words that are not plainly typed after the sent ones all stay', () => {
  for (const [now, sent] of [
    ['apple', 'a'],
    ['a, b', 'a'],
    ['a!', 'a'],
    ['b a', 'a'],
    ['a x b', 'a b'],
    ['A b', 'a'],
    ['b', 'a'],
    ['', 'a'],
    ['b', ''],
    [' b', ' '],
    ['>a b', '>a'],
    ['# a b', '# a'],
    ['a > b', 'a'],
    ['a # b', 'a'],
    ['**a b**', '**a'],
    ['[a b](https://example.com)', '[a'],
    ['>>12\na', '>>12\n'],
    ['>>12 a', '>>12']
  ] as const)
    assert.equal(unsentWords(now, sent), now, JSON.stringify([now, sent]))
})

test('a reply draft has one slot per thread', () => {
  assert.equal(replyDraftId('random', 'hi-bruhs'), 'reply:random:hi-bruhs')
  assert.notEqual(replyDraftId('random', 'hi-bruhs'), replyDraftId('tech', 'hi-bruhs'))
})

test('blank drafts are not kept and the media line is short', () => {
  assert.equal(isBlank({ subject: ' ', text: '\n', media: [] }), true)
  assert.equal(isBlank({ subject: '', text: 'x', media: [] }), false)
  const pic = { key: 'k', kind: 'image' as const, name: 'a.jpg', thumb: null, id: null }
  assert.equal(mediaWords([]), 'text only')
  assert.equal(mediaWords([pic]), '1 image')
  assert.equal(mediaWords([pic, { ...pic, key: 'j' }]), '2 images')
  assert.equal(mediaWords([pic, { ...pic, kind: 'pdf' as const }]), '2 files')
})

test('a draft from another board opens the box on that board once', () => {
  resumeLater('music', 'c')
  assert.equal(resumeWaiting('tech'), null)
  resumeShown('tech')
  assert.equal(resumeWaiting('music'), 'c')
  resumeShown('music')
  assert.equal(resumeWaiting('music'), null)
})

test('setDraftMediaId patches one media key and ignores missing drafts or keys', () => {
  const first = { key: 'k1', kind: 'image' as const, name: 'a.jpg', thumb: 'data:image/jpeg;base64,a', id: null }
  const second = { key: 'k2', kind: 'pdf' as const, name: 'b.pdf', thumb: null, id: null }
  saveDraft({ ...base, id: 'm1', subject: 'uploads', media: [first, second], at: 10 })

  setDraftMediaId('m1', 'k1', 'img-123')
  const updated = findDraft('m1')
  assert.deepEqual(updated?.media, [
    { ...first, id: 'img-123' },
    second
  ])

  const before = readDrafts()
  setDraftMediaId('missing-draft', 'k1', 'img-999')
  assert.deepEqual(readDrafts(), before)

  setDraftMediaId('m1', 'missing-key', 'img-999')
  assert.deepEqual(findDraft('m1')?.media, [
    { ...first, id: 'img-123' },
    second
  ])

  dropDraft('m1')
  setDraftMediaId('m1', 'k2', 'file-456')
  assert.equal(findDraft('m1'), null)
})

test('the box has a drafts tab, a trash icon and no sync words', () => {
  const compose = read('app/board/compose.tsx')
  const pane = read('app/board/drafts-pane.tsx')
  assert.match(compose, /id=\{`thread-tab-\$\{name\}`\}/)
  assert.match(compose, /id="thread-save"/)
  assert.match(compose, /id="thread-resume"/)
  assert.match(pane, /aria-label="delete draft"/)
  assert.match(pane, /title="delete draft\?"/)
  assert.match(compose, /this device only/)
  assert.doesNotMatch(compose + pane, /synced|sync to/)
  assert.match(compose, /setTimeout\(\(\) => commitRef\.current\('idle'\), AUTOSAVE_MS\)/)
  assert.match(compose, /place=\{place\}/)
  assert.match(compose, /setDraftMediaId\(savedId, item\.key, made\)/)
})
