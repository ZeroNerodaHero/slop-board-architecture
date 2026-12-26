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
  assert.match(catalog, /\{list\.cards\.length === 0 && <NoThreads id=\{`\$\{id\}-empty`\} total=\{total\} search=\{list\} \/>\}/)
  assert.match(board, /\{list\.cards\.length === 0 && <NoThreads id="board-list-empty" total=\{total\} search=\{list\} className="mt-1" \/>\}/)
  assert.match(sidebar, /\{list\.cards\.length === 0 && <NoThreads id="thread-list-empty" total=\{total\} search=\{list\}/)
})

test('a list that failed to load shows no empty line behind the error', () => {
  assert.match(catalog, /if \(total === null \|\| \(searching && \(search\.waiting \|\| search\.growing \|\| search\.failure\)\)\) return null/)
  assert.match(stage, /const total = listFailure \? null : source\.length/)
  assert.match(board, /<BoardList list=\{list\} drawn=\{drawn\} color=\{color\} total=\{total\} \/>/)
})

test('the total reaches the catalog, the sidebar and the phone sheet', () => {
  assert.match(sidebar, /<CatalogGrid id="board-catalog" list=\{list\} drawn=\{shown\} color=\{color\} total=\{total\} \/>/)
  assert.equal(sidebar.match(/<ThreadSidebarList board=\{board\.slug\} list=\{list\} drawn=\{drawn\} total=\{total\}/g)?.length, 2)
  assert.match(stage, /<Thread spec=\{board\} list=\{listOpen \? list : undefined\} total=\{total\}/)
  assert.match(thread, /<ThreadListSheet board=\{spec\} list=\{list\} total=\{total\}/)
})
