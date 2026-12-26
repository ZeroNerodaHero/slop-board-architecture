import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')
const catalog = read('app/board/catalog.tsx')
const prefs = read('app/board/prefs.tsx')
const page = read('app/board/BoardPage.tsx')
const thread = read('app/board/ThreadPage.tsx')
const segmented = read('shared-components/Segmented.tsx')
const viewMenu = read('app/board/view-menu.tsx')
const sidebar = read('app/board/ThreadSidebar.tsx')

const between = (src: string, from: string, to: string) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)))

test('banner archive keeps a 28px look with a 44px reach on phones, search left the banner', () => {
  assert.match(catalog, /const REACH = "max-md:after:absolute max-md:after:-inset-\[9px\] max-md:after:content-\[''\]"/)
  const corner = between(catalog, 'const CORNER', 'export const SMALL_SQUARE')
  assert.match(corner, /'relative flex h-7 w-7 /)
  assert.match(corner, /REACH\n\)/)
  assert.match(catalog, /aria-label="archive" className=\{CORNER\}/)
  const head = catalog.slice(catalog.indexOf('export function BoardHead'))
  assert.doesNotMatch(head, /BoardSearch|searchId/)
  assert.match(head, /absolute bottom-2 right-2 flex max-md:bottom-3 max-md:right-3/)
})

test('the board row is view and new thread, one height, with no search', () => {
  assert.match(catalog, /export const ROW_HEIGHT = 'h-\[34px\] max-md:h-11'/)
  const box = between(catalog, 'export function BoardSearchBox', 'export function BoardHead')
  assert.match(box, /<SearchBox .*className=\{ROW_HEIGHT\}/)
  const shared = read('shared-components/SearchBox.tsx')
  assert.match(shared, /'relative min-w-0 flex-1', className/)
  assert.match(shared, /placeholder="search"/)
  assert.match(page, /\{covered \? <DeskTitle title=\{title\} \/> : tools\}\n\s*<NewThreadButton dropping=\{drop\.over\} /)
  assert.doesNotMatch(page, /SearchBox|threadMatches/)
  assert.match(page, /'w-\[34px\] max-md:w-11', ROW_HEIGHT/)
  assert.match(viewMenu, /'h-\[34px\] max-md:h-11 max-md:w-11'/)
})

test('the phone thread list sheet has the row search at the top of its list', () => {
  const sheet = sidebar.slice(sidebar.indexOf('id="thread-list-sheet"'))
  assert.match(sheet, /<div data-list-start>\n\s*<div className="sticky top-0 z-30 flex bg-backgroundSecondary pb-2">\n\s*<BoardSearchBox board=\{board\.slug\} id="thread-list-sheet-search" \/>/)
})

test('hide words is a 28px circle on phones, not a tall pill', () => {
  assert.match(catalog, /export const SMALL_SQUARE = cn\('relative h-7 w-7 shrink-0 p-0 max-md:min-h-0', REACH\)/)
  assert.match(prefs, /buttonClassName\('secondary', cn\(SMALL_SQUARE, count > 0/)
  assert.doesNotMatch(prefs, /'relative h-7 w-7 p-0'/)
})

test('the view menu is 44px on phones, its rows and sort too', () => {
  assert.match(segmented, /reach = false/)
  assert.match(viewMenu, /RAIL_BUTTON, 'h-\[34px\] max-md:h-11 max-md:w-11'/)
  assert.match(viewMenu, /max-md:h-11 max-md:text-base'/)
  assert.match(viewMenu, /max-md:h-10 max-md:text-sm/)
  assert.match(page, /id="board-toolbar" className="sticky top-0 z-30 flex items-center justify-end gap-2 bg-background pb-2"/)
})

test('thread page quote number reaches only inside its own post on phones', () => {
  const postNo = between(thread, 'function PostNo', 'function PostWhen')
  assert.match(postNo, /className="relative shrink-0 [^"]*max-md:after:absolute max-md:after:-inset-x-1\.5 max-md:after:-bottom-1 max-md:after:-top-\[11px\] max-md:after:content-\[''\]"/)
  assert.doesNotMatch(postNo, /-inset-y-3\.5|-inset-x-2 /)
  assert.match(thread, /op \? 'py-2' : 'py-1\.5'/)
})

test('board title reaches 44px on phones', () => {
  assert.match(catalog, /const REACH_TALL = "max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-2\.5 max-md:after:content-\[''\]"/)
  const title = between(catalog, 'export function BoardTitle', 'export function BoardSearch(')
  assert.match(title, /'relative shrink-0 rounded-control [^']*', REACH_TALL\)/)
})
