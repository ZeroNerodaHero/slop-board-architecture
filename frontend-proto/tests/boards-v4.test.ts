import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { makeThreadSlug, slugifySubject } from '../src/app/board/slug.ts'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const home = read('app/home/HomePage.tsx')
const feed = read('app/home/boards-feed.tsx')
const board = read('app/board/BoardPage.tsx')
const catalog = read('app/board/catalog.tsx')
const row = read('app/board/stream-row.tsx')
const thread = read('app/board/ThreadPage.tsx')
const sidebar = read('app/board/ThreadSidebar.tsx')
const compose = read('app/board/compose.tsx')
const prefs = read('app/board/prefs.tsx')
const clock = read('app/board/clock.ts')
const slugSrc = read('app/board/slug.ts')
const storeSrc = read('app/board/store.ts')

test('new posts replaces live posts across home', () => {
  assert.doesNotMatch(home, /live posts/i)
  assert.doesNotMatch(feed, /live posts/i)
  assert.match(home, /title="new posts"/)
  assert.match(home, /heading="new posts"/)
  assert.match(feed, /new posts/)
  assert.match(feed, /<span id="live-title"/)
  assert.doesNotMatch(feed, /id="live-title"[\s\S]{0,400}<button|resume|RiPlayLine|RiPauseLine|setPaused|aria-pressed/)
  assert.match(feed, /setHover\(true\)/)
  assert.match(feed, /setAway\(!atTop\)/)
})

test('board catalog is the default dense grid and the list stays a divider', () => {
  assert.doesNotMatch(board, /FiltersBar|BOARDS\.map|hide word|aspect-\[4\/3\]|drop or pick/i)
  assert.match(board, /noGoLive/)
  assert.match(board, /HideWordsButton/)
  assert.match(board, /\/archive/)
  assert.doesNotMatch(board, /ARCHIVE/)
  assert.match(board, /id="board-new-thread"/)
  assert.match(board, /StreamRow/)
  assert.match(board, /CatalogGrid/)
  assert.match(board, /=== 'list' \? 'list' : 'catalog'/)
  assert.match(board, /useFileDrop/)
  assert.match(board, /onAnimationEnd/)
  assert.match(catalog, /grid-cols-2 gap-x-1 gap-y-3 min-\[420px\]:grid-cols-3 lg:grid-cols-6/)
  assert.match(catalog, /R: \{card\.replies\} \/ I: \{card\.images\}/)
  assert.match(catalog, /text-increase/)
  assert.match(catalog, /TOP_VIEW/)
  assert.match(catalog, /h-\[150px\]/)
  assert.match(catalog, /object-cover/)
  assert.doesNotMatch(catalog, /shadow-|ring-/)
})

test('hide words lives in an overflow menu opening a ConfirmDialog', () => {
  assert.match(prefs, /MenuButton/)
  assert.match(prefs, /ConfirmDialog/)
  assert.match(prefs, /label: 'hide words'/)
  assert.doesNotMatch(prefs, /BOARDS\.map/)
})

test('a post is anonymous or the account, with one toggle', () => {
  assert.doesNotMatch(compose, /Checkbox|type="checkbox"/)
  assert.match(compose, /post as anon/)
  assert.match(compose, /post as \$\{account\.name\}/)
  assert.match(compose, /aria-pressed/)
  assert.match(compose, /if \(!account\) return null/)
  assert.match(compose, /localStorage/)
})

test('opening post requires an image while replies do not', () => {
  assert.match(compose, /mode === 'thread' \? files\.length > 0/)
  assert.match(compose, /id=\{`\$\{id\}-send`\}/)
  assert.match(compose, /disabled=\{!ready\}/)
})

test('thread images keep a fixed ratio and open in the group viewer', () => {
  assert.match(thread, /<ThreadImages/)
  assert.match(thread, /<MediaView/)
  assert.match(thread, /shown=\{shots\.map\(\(shot\) => shot\.image\.src\)\}/)
  assert.match(thread, /OpenMediaContext/)
  assert.doesNotMatch(thread, /expand image|collapse image|function Shot/)
  assert.doesNotMatch(compose, /expand image|collapse image/)
})

test('replies use the group composer and the group reply bar', () => {
  assert.match(compose, /ComposerSlot/)
  assert.match(compose, /ChatTextBox/)
  assert.match(compose, /AttachMenu/)
  assert.match(compose, /useVoiceRecorder/)
  assert.match(compose, /replying to/)
  assert.match(thread, /useLongPress/)
  assert.match(thread, /scroll-mt-\[var\(--page-top\)\]/)
  assert.match(thread, /last:border-b-0/)
  assert.match(thread, /LineActions/)
  assert.match(thread, /ReplyQuote shape="bubbles"/)
  assert.match(thread, /pr-16 max-md:pr-24/)
  assert.match(thread, /cursor-pointer overflow-hidden rounded-card border border-transparent hover:border-primaryStroke/)
  assert.doesNotMatch(thread, /pointer-events-auto/)
  assert.match(thread, /report post/)
  assert.match(thread, /PostText/)
  assert.match(thread, /No\.\$\{/)
  assert.doesNotMatch(compose, /aria-label="replace"|replace image/)
})

test('thread page has a fixed-width layout-stable sidebar on desktop and a bottom sheet on phones', () => {
  assert.match(thread, /<ThreadSidebar/)
  assert.match(thread, /<ThreadListSheet/)
  assert.match(thread, /id="thread-list-open"/)
  assert.match(sidebar, /id="thread-sidebar"/)
  assert.match(sidebar, /LIST_W_MIN = 200/)
  assert.match(sidebar, /LIST_W_MAX = 480/)
  assert.match(sidebar, /EDGE_A = 240/)
  assert.match(sidebar, /EDGE_E = 340/)
  assert.match(sidebar, /EDGE_F = 440/)
  assert.match(sidebar, /BAND_HYST = 8/)
  assert.match(sidebar, /new ResizeObserver/)
  assert.match(sidebar, /list === 'e'/)
  assert.match(sidebar, /cursor-col-resize/)
  assert.match(sidebar, /-right-\[3px\]/)
  assert.match(sidebar, /min-w-0 shrink-0/)
  assert.match(sidebar, /addEventListener\('pointermove', move, true\)/)
  assert.match(sidebar, /localStorage/)
  assert.match(sidebar, /\[scrollbar-width:none\]/)
  assert.match(sidebar, /\[&::-webkit-scrollbar\]:hidden/)
  assert.doesNotMatch(sidebar, /RiArrowLeftSLine/)
  assert.match(sidebar, /overflow-y-auto/)
  assert.match(sidebar, /aria-current=\{active \? 'page' : undefined\}/)
  assert.match(sidebar, /line-clamp-2/)
  assert.match(sidebar, /list === 'b'/)
  assert.match(sidebar, /h-5 w-5/)
  assert.match(sidebar, /active \? 'border-primaryBlue' : 'border-transparent hover:border-primaryStroke'/)
  assert.match(sidebar, /px-1/)
  assert.doesNotMatch(sidebar, /bg-primaryStroke\/40/)
  assert.match(sidebar, /<Tooltip[\s\S]*<OpText text=\{card\.excerpt\}/)
  assert.match(compose, /id="chat-replying"/)
  assert.match(compose, /id="chat-reply-cancel"/)
  assert.match(compose, /video: reply\.video/)
  assert.match(compose, /text-textTertiary">: \{quoteWords/)
  assert.doesNotMatch(sidebar, /h-12 w-16/)
  assert.doesNotMatch(sidebar, /id="thread-sidebar-archive-toggle"/)
  assert.match(sidebar, /SHEET_DIALOG/)
  assert.match(sidebar, /open:flex/)
})

test('thread slugs append a random 6-char lowercase base36 suffix and seeded slugs match', () => {
  assert.equal(slugifySubject('Linux Fan Curve!'), 'linux-fan-curve')
  assert.equal(slugifySubject('   friday co-op   '), 'friday-co-op')
  assert.equal(slugifySubject('???'), 'thread')

  const a = makeThreadSlug('linux fan curve')
  const b = makeThreadSlug('linux fan curve')
  assert.match(a, /^linux-fan-curve-[0-9a-z]{6}$/)
  assert.match(b, /^linux-fan-curve-[0-9a-z]{6}$/)
  assert.notEqual(a, b)

  const seeded = [...storeSrc.matchAll(/slug:\s*'([^']+)'/g)].map((m) => m[1]!)
  assert.ok(seeded.length >= 19)
  for (const slug of seeded) {
    assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*-[0-9a-z]{6}$/, slug)
  }
  assert.match(storeSrc, /uniqueSlug\(board, subject\)/)
})

test('board files follow repo rules', () => {
  for (const [name, src] of [
    ['board', board],
    ['catalog', catalog],
    ['row', row],
    ['thread', thread],
    ['sidebar', sidebar],
    ['compose', compose],
    ['prefs', prefs],
    ['clock', clock],
    ['slug', slugSrc]
  ]) {
    assert.doesNotMatch(src, /shadow-|box-shadow|ring-|<select|<[a-z][^>]*\btitle=|\/\/ |\/\*[\s\S]*?\*\//, name)
    assert.doesNotMatch(src, /rounded-(md|lg|xl|2xl|full)\b|rounded-\[(?!inherit\])/, name)
  }
})
