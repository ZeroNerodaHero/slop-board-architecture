import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { dropDraft, findDraft, isBlank, mediaWords, readDrafts, replyDraftId, resumeLater, resumeWaiting, saveDraft, takeResume } = await import('../src/app/board/drafts.ts')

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
  assert.equal(resumeWaiting('tech'), false)
  assert.equal(takeResume('tech'), null)
  assert.equal(resumeWaiting('music'), true)
  assert.equal(takeResume('music'), 'c')
  assert.equal(takeResume('music'), null)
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
  assert.match(compose, /setTimeout\(\(\) => commitRef\.current\(\), AUTOSAVE_MS\)/)
  assert.match(compose, /place=\{place\}/)
})
