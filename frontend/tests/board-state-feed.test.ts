import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { countBoards, stateCards, stateCounts } = await import('../src/app/board/patch.ts')

const data = readFileSync(join(import.meta.dirname, '../src/app/board/data.ts'), 'utf8')

const BOARD = { slug: 'tech', title: 'tech', hue: 1, threads: 2, posts: 6, images: 2, archived: 0, slots: 150 }

function card(slug: string) {
  return { slug, board: 'tech', subject: slug, opNum: 1, createdAt: 100, bumpedAt: 100, replies: 2, images: 1, views: 0, sticky: false, sunk: false, excerpt: slug, thumb: null }
}

test('thread state frames from the board feed update any board, not only the open thread', () => {
  const state = data.slice(data.indexOf('function stateFrame'), data.indexOf('function threadFrame'))
  assert.match(state, /if \(frame\.type !== 'board_thread_state'\) return/)
  assert.match(state, /count\(frame\.board, stateCounts\(frame, cardIn\(frame\.board, frame\.slug\)\)\)/)
  assert.match(state, /boardKeys\.threads\(frame\.board\)/)
  assert.match(state, /boardKeys\.thread\(frame\.board, frame\.slug\)/)
  const thread = data.slice(data.indexOf('function threadFrame'), data.indexOf('export function useFeedEvents'))
  assert.doesNotMatch(thread, /board_thread_state/)
  for (const hook of ['useFeedEvents', 'useFeedFrames', 'useBoardEvents']) {
    const body = data.slice(data.indexOf(`export function ${hook}`))
    assert.match(body.slice(0, body.indexOf('\n}\n')), /stateFrame\(frame\)/, hook)
  }
})

test('an archive frame heard twice moves the thread and counts once', () => {
  const frame = { board: 'tech', slug: 'b', archived: true, closed: true, sunk: false, sticky: false }
  let cards = [card('a'), card('b')]
  let boards = { boards: [BOARD], totals: { threads: 2, posts: 6, images: 2, archived: 0 } }
  for (let i = 0; i < 2; i++) {
    boards = countBoards(boards, 'tech', stateCounts(frame, cards.find((c) => c.slug === frame.slug)))!
    cards = stateCards(cards, frame)!
  }
  assert.deepEqual(cards.map((c) => c.slug), ['a'])
  assert.deepEqual(boards.totals, { threads: 1, posts: 3, images: 1, archived: 1 })
})

test('a pin frame heard twice pins once and changes no counts', () => {
  const frame = { board: 'tech', slug: 'b', archived: false, closed: false, sunk: false, sticky: true }
  let cards = [card('a'), card('b')]
  for (let i = 0; i < 2; i++) cards = stateCards(cards, frame)!
  assert.deepEqual(cards.map((c) => [c.slug, c.sticky]), [['b', true], ['a', false]])
})
