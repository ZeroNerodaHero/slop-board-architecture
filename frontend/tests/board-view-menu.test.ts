import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { arrange, DEFAULT_PREFS } from '../src/app/board/view-prefs.ts'
import { STACK_IDS } from '../src/infra/window-stack.ts'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')
const menu = read('app/board/view-menu.tsx')
const stage = read('app/board/stage.tsx')
const page = read('app/board/BoardPage.tsx')
const frame = read('shared-components/PageFrame.tsx')
const prefsSrc = read('app/board/view-prefs.ts')

const card = (slug: string, createdAt: number, replies: number, sticky = false) => ({
  slug,
  board: 'random',
  subject: slug,
  opNum: 1,
  createdAt,
  bumpedAt: 0,
  replies,
  images: 0,
  views: 0,
  sticky,
  sunk: false,
  excerpt: '',
  thumb: 'a.jpg'
})

const cards = [card('a', 1, 5), card('b', 3, 1), card('pin', 0, 0, true), card('c', 2, 9)]

test('bump keeps the board order, new and replies sort with pins first', () => {
  assert.equal(arrange(cards, DEFAULT_PREFS), cards)
  assert.deepEqual(arrange(cards, { ...DEFAULT_PREFS, sort: 'new' }).map((c) => c.slug), ['pin', 'b', 'c', 'a'])
  assert.deepEqual(arrange(cards, { ...DEFAULT_PREFS, sort: 'replies' }).map((c) => c.slug), ['pin', 'c', 'a', 'b'])
})

test('the view menu sits by new thread in the window stack', () => {
  assert.ok(STACK_IDS.includes('board-view'))
  assert.match(menu, /useStackedWindow\(pop, 'board-view', open\)/)
  assert.doesNotMatch(menu, /z-\[|zIndex/)
  assert.match(menu, /<Tooltip content=\{open \? null : 'view options'\}>/)
  assert.match(menu, /const on = filters\.words\.length > 0 \|\| prefs\.sort !== 'bump'/)
  assert.match(stage, /tools=\{open \? undefined : <ViewMenu /)
  assert.match(page, /\{covered \? <DeskTitle title=\{title\} \/> : tools\}\n\s*<NewThreadButton /)
  assert.doesNotMatch(frame, /titleNext/)
})

test('hide images is gone and its saved pref is cleared', () => {
  assert.doesNotMatch(menu, /hide images|noImages/)
  assert.match(prefsSrc, /write\('boards:no-images', null\)/)
})

test('on a phone the view menu stays above the keyboard', () => {
  assert.match(menu, /const unwatch = watchKeyboard\(\(now\) => \{\s*kb = now\s*place\(\)/)
  assert.match(menu, /if \(phone && kb\?\.keyboard\) \{\s*const lo = kb\.top \+ EDGE\s*const hi = kb\.top \+ kb\.height - EDGE/)
  assert.match(menu, /el\.style\.maxHeight = `\$\{Math\.max\(0, hi - top\)\}px`/)
  assert.match(menu, /\[&>\*\]:shrink-0/)
})

test('scrolling inside the view menu does not re-place it', () => {
  assert.match(menu, /if \(e\.target instanceof Node && el\.contains\(e\.target\)\) return\s*place\(\)/)
  assert.match(menu, /window\.addEventListener\('scroll', scrolled, true\)/)
  assert.doesNotMatch(menu, /addEventListener\('scroll', place/)
})
