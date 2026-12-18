import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')
const catalog = read('app/board/catalog.tsx')
const board = read('app/board/BoardPage.tsx')
const sidebar = read('app/board/ThreadSidebar.tsx')
const stage = read('app/board/stage.tsx')
const thread = read('app/board/ThreadPage.tsx')

test('an empty board or a list with every thread hidden says so in every thread list', () => {
  assert.match(catalog, /total > 0 \? 'no threads match' : 'no threads yet'/)
  assert.match(catalog, /if \(cards\.length === 0\) return <NoThreads id=\{`\$\{id\}-empty`\} total=\{total\} \/>/)
  assert.match(board, /if \(cards\.length === 0\) return <NoThreads id="board-list-empty" total=\{total\} className="mt-1" \/>/)
  assert.match(sidebar, /if \(active\.length === 0\) return <NoThreads id="thread-list-empty" total=\{total\}/)
})

test('a list that failed to load shows no empty line behind the error', () => {
  assert.match(catalog, /if \(total === null\) return null/)
  assert.match(stage, /const total = listFailure \? null : \(archive \? archived\.cards : active\.cards\)\.length/)
  assert.match(board, /total=\{threads\.failure \? null : threads\.cards\.length\}/)
})

test('the total reaches the catalog, the sidebar and the phone sheet', () => {
  assert.match(sidebar, /<CatalogGrid id="board-catalog" cards=\{active\} color=\{color\} total=\{total\} \/>/)
  assert.equal(sidebar.match(/<ThreadSidebarList board=\{board\.slug\} active=\{active\} total=\{total\}/g)?.length, 2)
  assert.match(stage, /<ThreadPage spec=\{board\} cards=\{cards\} total=\{total\}/)
  assert.match(thread, /<ThreadListSheet board=\{spec\} active=\{cards\} total=\{total\}/)
})
