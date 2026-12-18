import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')
const catalog = read('app/board/catalog.tsx')
const board = read('app/board/BoardPage.tsx')
const sidebar = read('app/board/ThreadSidebar.tsx')

test('an empty board or a search with no hits says so in every thread list', () => {
  assert.match(catalog, /searching \? 'no threads match' : 'no threads yet'/)
  assert.match(catalog, /if \(cards\.length === 0\) return <NoThreads id=\{`\$\{id\}-empty`\}/)
  assert.match(board, /if \(cards\.length === 0\) return <NoThreads id="board-list-empty"/)
  assert.match(sidebar, /if \(active\.length === 0\) return <NoThreads id="thread-list-empty"/)
})

test('the empty line knows when a search is on', () => {
  assert.match(board, /searching=\{!!query\.trim\(\)\}/)
  assert.match(sidebar, /<CatalogGrid id="board-catalog" cards=\{active\} color=\{color\} searching=\{searching\} \/>/)
  assert.equal(sidebar.match(/!!useBoardQuery\((board|board\.slug)\)\.trim\(\)/g)?.length, 2)
})

test('the empty words fit the copy limit', () => {
  for (const words of ['no threads match', 'no threads yet']) assert.ok(words.split(' ').length <= 8)
})
