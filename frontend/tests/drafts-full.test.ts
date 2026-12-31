import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

await import('./alias.ts')

const ROOM = 5 * 1024 * 1024
const texts = new Map<string, string>()
let room = ROOM
let refused = false
let wide = false
let tries = 0
const sizeOf = (key: string, text: string) => key.length + text.length * (wide && /\P{ASCII}/u.test(text) ? 2 : 1)
const used = (but = '') => [...texts].reduce((sum, [key, text]) => sum + (key === but ? 0 : sizeOf(key, text)), 0)
const storage = {
  get length() {
    return texts.size
  },
  key: (index: number) => [...texts.keys()][index] ?? null,
  getItem: (key: string) => texts.get(key) ?? null,
  setItem(key: string, text: string) {
    tries += 1
    if (used(key) + sizeOf(key, text) > room) throw new DOMException('no room', 'QuotaExceededError')
    texts.set(key, text)
  },
  removeItem: (key: string) => void texts.delete(key)
}
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  get() {
    if (refused) throw new DOMException('not allowed', 'SecurityError')
    return storage
  }
})

const { DRAFTS_KEY, dropDraft, findDraft, readDrafts, saveDraft } = await import('../src/app/board/drafts.ts')
const { lastCopy } = await import('../src/infra/last-copy.ts')

const PICTURE = `data:image/jpeg;base64,${'A'.repeat(23_400)}`
const media = (id: string, count: number, thumb = PICTURE) =>
  Array.from({ length: count }, (_, i) => ({ key: `${id}-${i}`, kind: 'image' as const, name: 'p.jpg', thumb, id: `up-${id}-${i}` }))
const draft = (n: number, pictures = 4, text = `words ${n}`) => ({
  id: `d${n}`, mode: 'thread' as const, board: 'tech', boardTitle: 'tech', subject: `subject ${n}`, text, media: media(`d${n}`, pictures), at: n
})
type Stored = ReturnType<typeof draft>
const stored = () => (JSON.parse(texts.get(DRAFTS_KEY) ?? '[]') as Stored[]).toSorted((a, b) => a.at - b.at)
const pictures = () => stored().map((one) => one.media.filter((item) => item.thumb).length)
const fill = (count: number) => {
  for (let n = 1; n <= count; n += 1) saveDraft(draft(n))
}

beforeEach(() => {
  refused = false
  wide = false
  room = ROOM
  texts.clear()
  saveDraft(draft(0))
  dropDraft('d0')
  texts.clear()
  readDrafts()
  tries = 0
})

test('a list that does not fit loses only the pictures of the oldest drafts, one at a time', () => {
  fill(56)
  const left = pictures()
  assert.equal(left.length, 56)
  const gone = 56 * 4 - left.reduce((sum, count) => sum + count, 0)
  assert.equal(gone, Math.ceil((56 * 4 * PICTURE.length - ROOM) / PICTURE.length) + 1)
  assert.deepEqual(left.slice(Math.ceil(gone / 4)), Array(56 - Math.ceil(gone / 4)).fill(4))
  assert.ok(ROOM - used() < PICTURE.length, 'more went than was needed')
})

test('the first picture of a draft, the one in the list, goes last', () => {
  fill(55)
  room = used() - 1
  saveDraft(draft(55, 4, 'words 55, and more'))
  assert.deepEqual(stored()[0]?.media.map((item) => !!item.thumb), [true, true, true, false])
})

test('words, names and uploads of every draft stay', () => {
  fill(70)
  assert.deepEqual(
    stored().map((one) => ({ ...one, media: one.media.map((item) => ({ ...item, thumb: null })) })),
    Array.from({ length: 70 }, (_, i) => ({ ...draft(i + 1), media: draft(i + 1).media.map((item) => ({ ...item, thumb: null })) }))
  )
})

test('the copies of the home page go before any picture', () => {
  fill(50)
  texts.set('last:threads', 'x'.repeat(90_000))
  texts.set('last:feed', 'x'.repeat(36_000))
  texts.set('settings.theme', 'dark')
  texts.set('last', 'mine')
  room = used() + 100
  saveDraft(draft(51))
  assert.deepEqual(pictures(), Array(51).fill(4))
  assert.deepEqual([...texts.keys()].filter((key) => key !== DRAFTS_KEY), ['settings.theme', 'last'])
})

test('nothing is touched while everything fits', () => {
  texts.set('last:threads', 'x')
  fill(5)
  assert.equal(tries, 5)
  assert.equal(texts.get('last:threads'), 'x')
  assert.deepEqual(pictures(), Array(5).fill(4))
})

test('a home copy thrown away for a draft is written again with the next answer', () => {
  const answer = { data: ['a'], at: Date.now() }
  const copy = lastCopy<string[]>({ name: 'words', most: 1000, now: () => answer, slim: (all) => all, open: (raw) => raw as string[] })
  copy.save()
  assert.ok(texts.has('last:words'))
  room = used()
  saveDraft(draft(1, 0))
  assert.equal(texts.has('last:words'), false)
  room = ROOM
  copy.save()
  assert.ok(texts.has('last:words'))
})

test('a draft larger than all the room gives up its own pictures before its words', () => {
  room = 60_000
  saveDraft(draft(1, 0))
  saveDraft(draft(2, 4))
  assert.deepEqual(stored().map((one) => one.text), ['words 1', 'words 2'])
  assert.deepEqual(pictures(), [0, 2])
})

test('with no room for a word the stored drafts stay as they are and this tab keeps the new one', () => {
  fill(3)
  const before = texts.get(DRAFTS_KEY)
  room = 10
  saveDraft(draft(4))
  assert.equal(texts.get(DRAFTS_KEY), before)
  assert.equal(findDraft('d4')?.text, 'words 4')
  assert.equal(findDraft('d4')?.media.filter((item) => item.thumb).length, 4)
})

test('with storage refused altogether the drafts stay in this tab, whole', () => {
  refused = true
  saveDraft(draft(1))
  saveDraft(draft(2))
  assert.deepEqual(readDrafts().map((one) => [one.id, one.media.filter((item) => item.thumb).length]), [['d2', 4], ['d1', 4]])
  assert.equal(tries, 0)
})

test('one letter that doubles the size of the whole list takes few tries', () => {
  wide = true
  fill(50)
  tries = 0
  saveDraft(draft(51, 4, 'смотри'))
  assert.equal(stored().length, 51)
  assert.equal(stored().at(-1)?.text, 'смотри')
  assert.ok(ROOM - used() < 2 * PICTURE.length, 'more went than was needed')
  assert.ok(tries <= 16, `${tries} tries`)
})

test('typing on in a full storage writes once for most saves', () => {
  fill(60)
  tries = 0
  for (let n = 0; n < 50; n += 1) saveDraft(draft(60, 4, 'w'.repeat(n * 20)))
  assert.ok(tries <= 60, `${tries} tries`)
})

test('a draft another tab wrote meanwhile keeps its words and its pictures', () => {
  fill(54)
  const other = [...stored(), { ...draft(55), text: 'from the other tab' }]
  texts.set(DRAFTS_KEY, JSON.stringify(other))
  room = used()
  saveDraft(draft(56))
  assert.equal(stored().length, 56)
  assert.equal(stored().find((one) => one.id === 'd55')?.text, 'from the other tab')
  assert.deepEqual(pictures().slice(-2), [4, 4])
})
