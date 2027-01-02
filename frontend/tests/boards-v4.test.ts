import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const home = read('app/home/HomePage.tsx')
const feed = read('app/home/boards-feed.tsx')
const feedHold = read('app/home/feed-hold.ts')
const side = read('app/home/side.tsx')
const board = read('app/board/BoardPage.tsx')
const stage = read('app/board/stage.tsx')
const drop = read('app/board/board-drop.tsx')
const shapes = read('app/board/shapes.ts')
const catalog = read('app/board/catalog.tsx') + shapes
const keptImage = read('shared-components/KeptImage.tsx')
const row = read('app/board/thread-row.tsx')
const thread = read('app/board/ThreadPage.tsx') + shapes
const sidebar = read('app/board/ThreadSidebar.tsx') + read('app/board/side-shape.ts')
const compose = read('app/board/compose.tsx')
const preview = read('app/board/thread-preview.tsx')
const prefs = read('app/board/prefs.tsx')
const clock = read('app/board/clock.tsx')
const viewMenu = read('app/board/view-menu.tsx')
const viewPrefs = read('app/board/view-prefs.ts')
const data = read('app/board/data.ts')
const files = read('app/board/FileCard.tsx')
const attachRow = read('app/board/attach-row.tsx')

test('new posts replaces live posts across home', () => {
  assert.doesNotMatch(home, /live posts/i)
  assert.doesNotMatch(feed, /live posts/i)
  assert.match(home, /<Bulletin/)
  assert.match(feed, /new posts/)
  assert.match(feed, /<FeedTabRow title="new-title" panel="home-feed" \/>/)
  assert.doesNotMatch(feed, /resume|RiPlayLine|RiPauseLine|setPaused|aria-pressed/)
  assert.doesNotMatch(feed, /LivePill|LiveFeed|live-title|live\b/)
  assert.match(feed, /setFeedHover\(true\)/)
  assert.doesNotMatch(`${feed}${feedHold}`, /setFeedAway|\baway\b|ResizeObserver|onScroll\b/)
  assert.match(feed, /const ROWS = 8\n/)
  assert.doesNotMatch(feed, /export function (NewPill|NewPosts)|limit/)
})

test('home has one layout and no query string flag', () => {
  assert.doesNotMatch(home, /useSearchParams|feedB|fresh/)
  assert.doesNotMatch(feed, /blog|getBlog|fresh/)
  assert.match(home, /<SiteNews \/>/)
})

test('the home feed is the api feed, held while hovered and fed by board:feed', () => {
  assert.match(feedHold, /queryFn: readFeed, \.\.\.FRAMED, \.\.\.TAB_LONG \}/)
  assert.match(feedHold, /const data = await loadFeed\(/)
  assert.match(feedHold, /useFeedEvents\(/)
  assert.match(feedHold, /if \(hover\) queued = \[post, \.\.\.queued\b/)
  assert.match(home, /useHeldFeed\(\)/)
  assert.doesNotMatch(read('app/home/bulletin-window.ts'), /useFeedEvents/)
  assert.match(feed, /useEffect\(\(\) => \(\) => setFeedHover\(false\), \[\]\)/)
  assert.match(data, /export function useFeedEvents\(take: \(post: FeedPost\) => void, drop: \(postId: number\) => void\)/)
  assert.match(data, /dropFeedPost\(data, frame\.postId\)\n[^}]*feedCopy\.patch\(drop\)\n  dropFromGallery\(frame\.postId\)\n  return frame\.postId/)
  assert.match(data, /function dropFromGallery\(postId: number\) \{[^]*?store\.set\(galleryLive, \(live\) => dropLive\(live, postId\)\)[^]*?dropFeedPost\(page, postId\)[^]*?setQueryData<GalleryPages>\(boardKeys\.gallery/)
  assert.match(feedHold, /queued = queued\.filter\(\(post\) => post\.postId !== postId\)/)
  assert.match(read('app/board/index-page.tsx'), /useFeedFrames\(\)/)
  assert.match(data, /const topics = slug \? \['board:feed', `board:\$\{board\}:\$\{slug\}`\] : \['board:feed'\]/)
  assert.match(data, /`board:\$\{board\}:\$\{slug\}`/)
  assert.match(data, /if \(opened\) for/)
  assert.match(read('app/board/stage.tsx'), /useBoardEvents\(slug, thread\)/)
  assert.doesNotMatch(board, /useFeedEvents/)
  assert.doesNotMatch(thread, /useThreadEvents|useBoardEvents/)
  assert.match(data, /'board_post'/)
  assert.match(data, /'board_post_removed'/)
  assert.match(data, /'board_thread_state'/)
  assert.doesNotMatch(data.replace(/if \(opened\) for[^\n]*/, ''), /invalidateQueries/)
  assert.match(data, /bumpCards\(cards, post\)/)
  assert.match(data, /pruneCards\(next, slots\)/)
  assert.match(data, /dropAhead\(board, slug, frame\.postId\)/)
  assert.match(data, /framedSince\(cached, arrivals, since\)/)
  assert.match(data, /applyCounts\(data, heldCounts\)/)
  assert.match(feedHold, /prependFeed\(data, posts, FEED_MAX\)/)
  assert.match(feedHold, /boardKeys\.feed/)
})

test('archived boards open from the board their thread or archive sends', () => {
  const stage = read('app/board/stage.tsx')
  assert.match(stage, /listed\.board \?\? posts\.board \?\? archived\.board/)
  assert.match(stage, /<BoardError\s+id="board-failed"/)
  assert.match(thread, /<BoardError id="thread-failed"/)
  assert.match(thread, /return loadRest\(\)/)
  assert.match(thread, /id="more-failed"/)
  assert.match(compose, /saved\?\.reload\.then\(\(err\) => \{\s+if \(err && !sending\.current\) fail\(failureOf\(err\)\)/)
  assert.match(data, /if \(next\.isFetchNextPageError\) return next\.error/)
  assert.doesNotMatch(catalog, /useArchive/)
})

test('list failures show the board error with a retry', () => {
  assert.match(read('app/board/stage.tsx'), /id="threads-failed"/)
  assert.match(read('app/board/index-page.tsx'), /id="boards-failed"/)
  assert.match(read('app/home/bulletin.tsx'), /id="bulletin-failed"/)
})

test('board queries stay put until a frame or a reopen', () => {
  assert.match(data, /FRAMED = \{ staleTime: Infinity, refetchOnWindowFocus: false \}/)
  assert.equal(data.match(/\.\.\.FRAMED/g)?.length, 3)
})

test('the board list refetches on focus so a new board shows up', () => {
  assert.match(data, /queryKey: boardKeys\.boards, queryFn: \(\) => loadBoards\(\), staleTime: BOARDS_FRESH_MS, refetchOnWindowFocus: true/)
})

test('archive pages keep loading while the end is in view', () => {
  assert.match(board, /useEffect\(loadNext, \[archive\.pages, archive\.more, grow, list\.more, list\.loaded, list\.cards\.length, open\]\)/)
})

test('the thread page is the stage pane only', () => {
  assert.doesNotMatch(thread, /embedded|listOwn|PageFrame|BoardTitle|useThreads|<ThreadSidebar/)
  assert.match(read('app/board/stage.tsx'), /<Thread spec=\{board\} \/>/)
})

test('the board map counts its threads in words', () => {
  assert.match(side, /counted\(board\.threads, 'thread', 'threads'\)/)
  assert.doesNotMatch(side, /Ri[A-Z]\w+/)
})

test('every treemap block with room says its thread count, sized in real pixels', () => {
  assert.match(side, /const width = useWidth\(map\) \|\| W/)
  assert.match(side, /fit\(groups, width\)/)
  assert.match(side, /const tag = label\(box\.w, box\.h, board\.slug, board\.threads\)/)
  assert.match(side, /\{tag\.number > 0 && \(/)
  assert.match(side, /content=\{tag\.unit \? null : threads\}/)
})

test('a post file sits in the attachments row and opens in the shared viewers', () => {
  assert.match(attachRow, /onOpen=\{covered \? \(\) => uncover\(file\.poster\) : videoId \? \(\) => open\?\.\(videoKey\(videoId\)\) : undefined\}/)
  assert.match(attachRow, /<FileView file=\{file\} onClose=\{\(\) => setOpen\(false\)\} \/>/)
  assert.match(attachRow, /<AudioPlayer\s+src=\{entry\.audio\.src\}/)
  assert.match(files, /\?download=1/)
  assert.match(thread, /<PostAttachments post=\{post\} \/>/)
})

test('board catalog is the default dense grid and the list stays a divider', () => {
  assert.doesNotMatch(board, /FiltersBar|BOARDS\.map|hide word|aspect-\[4\/3\]|drop or pick/i)
  assert.doesNotMatch(board, /HideWordsButton|Segmented/)
  assert.match(viewMenu, /<RiEqualizer2Line aria-hidden size=\{phone \? BUTTON_ICON : RAIL_ICON\} \/>/)
  assert.doesNotMatch(board, /\/archive/)
  assert.match(catalog, /\/archive`\} aria-label="archive"/)
  assert.doesNotMatch(board, /ARCHIVE/)
  assert.match(stage, /<NewThreadButton /)
  assert.match(stage, /open \? undefined : drop\.handlers/)
  assert.match(board, /ThreadRow/)
  assert.match(sidebar, /<CatalogGrid id="board-catalog" list=\{list\} drawn=\{shown\} color=\{color\} total=\{total\} \/>/)
  assert.match(viewPrefs, /=== 'list' \? 'list' : 'catalog'/)
  assert.match(drop, /useFileDrop/)
  assert.match(drop, /\}, 'all'\)/)
  assert.match(drop, /refusalOf\(first, kind\)/)
  assert.match(drop, /setRefused\(why\)/)
  assert.match(drop, /<BoardError id="board-drop-refused"/)
  assert.match(stage, /dropping=\{drop\.over\}/)
  assert.doesNotMatch(board, /animate-|onAnimationEnd/)
  assert.match(catalog, /grid-cols-2 gap-x-1 gap-y-3 min-\[420px\]:grid-cols-3 lg:grid-cols-6/)
  assert.doesNotMatch(catalog, /R: \{card\.replies\}/)
  assert.match(catalog, /aria-label=\{counted\(card\.replies, 'reply', 'replies'\)\}/)
  assert.match(catalog, /<LeadThumb src=\{card\.thumb\} video=\{card\.video\} side=\{320\}/)
  assert.match(keptImage, /loading=\{eager \|\| cover\.on \? 'eager' : 'lazy'\}/)
  assert.match(catalog, /text-increase/)
  assert.match(catalog, /TOP_VIEW/)
  assert.match(catalog, /h-\[150px\]/)
  assert.match(keptImage, /object-cover/)
  assert.match(keptImage, /return \(\s*<span className=\{cn\('relative block h-full w-full', over && 'absolute inset-0'\)\}>\s*<img[\s\S]*\{cover\.on && <canvas [^\n]*'absolute inset-0 [^\n]*\/>\}\s*<\/span>\s*\)/)
  assert.doesNotMatch(catalog, /shadow-|ring-/)
})

test('hide words opens a ConfirmDialog and saves to the account or this browser', () => {
  assert.match(prefs, /ConfirmDialog/)
  assert.match(prefs, /aria-label="hide words"/)
  assert.match(prefs, /hideWord\(word\) : showWord\(word\)/)
  assert.match(prefs, /writeLocalFilters\(/)
  assert.match(prefs, /disabled=\{!ok\}/)
  assert.doesNotMatch(prefs, /transition-|duration-/)
  assert.doesNotMatch(prefs, /BOARDS\.map/)
})

test('a post is anonymous or the account, with one toggle', () => {
  assert.doesNotMatch(compose, /Checkbox|type="checkbox"/)
  assert.match(compose, /aria-pressed/)
  assert.match(compose, /PostAsChip/)
})

test('opening post requires an image or a video while replies do not', () => {
  assert.match(compose, /mode === 'thread' \? files\.length > 0/)
  assert.match(compose, /mode === 'thread' && !leadsThread\(files\)/)
  assert.match(compose, /images: THREAD_IMAGES,\s+single: true,/)
  assert.match(compose, /fitIn\(prev, held, \{ images, single, voice: voiceTaken\.current \}\)/)
  assert.match(compose, /id=\{`\$\{id\}-send`\}/)
  assert.match(compose, /disabled=\{!ready\}/)
})

test('a post uploads its files first, then sends their ids with a fresh human token', () => {
  assert.match(compose, /finishUpload\(item\.key, async \(again, gone\) => uploadHeld\(board, item\.key, item\.kind, file, !!again, gone, await tokenOf\(pressed\)\)\)/)
  assert.match(compose, /kind === 'image' \? uploadImage\(board, file, token, gone\) : uploadFile\(board, file, token, /)
  assert.match(compose, /uploadAudio\(clip\.blob, clip\.peaks, await tokenOf\(pressed\), gone\)/)
  assert.match(compose, /if \(item\.id && !fresh\) return item\.id/)
  assert.match(compose, /if \(voice\?\.clip === clip && !fresh\) return voice\.id/)
  assert.match(compose, /STALE_UPLOAD\.has\(errorCodeOf\(err\) \?\? ''\)/)
  assert.match(compose, /`\$\{kind\}_missing`, `\$\{kind\}_used`, `\$\{kind\}_not_yours`/)
  assert.doesNotMatch(compose, /err\.status/)
  assert.match(compose, /return send\(row, clip, true, pressed, flight, keyNow, back\)/)
  assert.match(compose, /take: human\.take,/)
  assert.match(compose, /const token = await take\(\)\n\s+if \(!\(await same\(\)\)\) throw new PostAsChanged\(\)\n\s+return token/)
  assert.match(compose, /const turnstileToken = await take\(\)/)
  assert.match(compose, /fail\(failureOf\(err\)\)/)
  assert.match(compose, /refusalOf\(file, kind\)/)
  assert.doesNotMatch(compose, /one file per post|NoticeDialog|ConfirmDialog/)
})

test('board errors say the api text or the offline line, in one shared dialog', () => {
  const failure = read('app/board/failure.tsx')
  const human = read('app/board/human.tsx')
  const queue = read('app/board/human-queue.ts')
  assert.match(failure, /const OFFLINE = 'could not reach the server'/)
  assert.match(failure, /if \(err === HUMAN_GONE\) return null/)
  assert.match(failure, /if \(err === HUMAN_FAILED\) return HUMAN_FAILED\.message/)
  assert.match(thread, /<BoardError id="ask-failed"/)
  assert.match(prefs, /<BoardError id=/)
  assert.doesNotMatch(`${thread}${prefs}`, /messageOf/)
  assert.doesNotMatch(`${human}${queue}`, /\blive\b|Promise\.reject/)
  assert.match(queue, /HUMAN_FAILED = new Error\('human check failed\. try again'\)/)
  assert.match(queue, /if \(next === null\) \{\s+settle\(\(waiter\) => waiter\.fail\(HUMAN_FAILED\)\)/)
  assert.match(human, /<Turnstile key=\{tries\}/)
  assert.match(human, /const mounted = !signedIn && \(shown \|\| asking\)/)
  assert.match(thread, /useHumanTokens\('reply-turnstile', !closed, true\)/)
  assert.match(thread, /id="reply-human-slot" aria-hidden className="pointer-events-none invisible absolute[^"]*">\s+\{human\.widget\}/)
  assert.match(thread, /<HumanCheck id="ask-human" human=\{human\} \/>/)
  assert.match(human, /if \(!human\.check\) return null\s+return \(\s+<ConfirmDialog key=\{human\.sitting\} id=\{id\} title="human check" alone yes="cancel" yesVariant="secondary" onYes=\{human\.dismiss\} onNo=\{human\.dismiss\}>\s+<div data-human-box="" className="flex h-\[65px\] w-\[300px\] max-w-full justify-center overflow-hidden">\s+<div className="w-\[300px\] shrink-0">\{human\.check\}<\/div>/)
  assert.match(read('shared-components/ConfirmDialog.tsx'), /id=\{`\$\{id\}-ok`\} size="sm" variant=\{yesVariant === 'secondary' \? 'secondary' : 'primary'\}/)
  assert.match(thread, /const next = dockEl\.offsetHeight > free \+ 1 \|\| baseDock\.current \+ TRAY_ROOM > free/)
  assert.match(thread, /baseDock\.current = Math\.min\(baseDock\.current, dockEl\.offsetHeight - pictures\)/)
  assert.match(thread, /const TRAY_ROOM = 220/)
  assert.match(compose, /return here\.current && same\(\) \? \{ reload: onSent\(made\.post\.id\) \} : null/)
  assert.match(compose, /useEffect\(\(\) => \{\s+here\.current = true\s+return \(\) => \{\s+here\.current = false/)
  assert.match(thread, /<div ref=\{posts\} className=\{cn\(!closed && \(phone && !reply \? 'pb-1\.5' : 'pb-9'\)\)\}>/)
  assert.match(thread, /setReply\(\(now\) => \(now === reply \? null : now\)\)\s+return loadRest\(\)/)
  assert.doesNotMatch(thread, /\{!closed && human\.widget\}/)
  assert.doesNotMatch(read('shared-components/Turnstile.tsx'), /\.catch\(\(\) => \{\s+if \(gone\) return;\s+setFailed\(true\);\s+onTokenRef/)
})

test('thread images keep a fixed ratio and open in the group viewer', () => {
  assert.match(thread, /<PostAttachments/)
  assert.match(thread, /<MediaView/)
  assert.doesNotMatch(thread.slice(thread.indexOf('<MediaView')).split('/>')[0]!, /shown=/)
  assert.match(attachRow, /const ratio = ratioOf\(entry\.image\.aspect\)[\s\S]*?ratio=\{ratio\}/)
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
  assert.match(thread, /<ReplyQuote\s+shape="bubbles"/)
  assert.match(thread, /relative flex min-w-0 flex-nowrap items-baseline gap-2 pr-\[6\.5rem\] max-md:pr-\[9\.5rem\]">\s+<span\s+data-line-actions\s+className=\{cn\(\s+'absolute right-2 top-1\/2 z-10 flex -translate-y-1\/2 /)
  assert.doesNotMatch(thread, /-top-3\.5/)
  assert.match(attachRow, /cursor-pointer text-left hover:border-primaryStroke focus-visible:border-primaryBlue/)
  assert.doesNotMatch(thread, /pointer-events-auto/)
  assert.doesNotMatch(thread, /report/)
  assert.match(thread, /file: reply\.file/)
  assert.match(thread, /PostText/)
  assert.match(thread, /`no\.\$\{id\}`/)
  assert.match(thread, /id="thread"[\s\S]*?cn\('isolate /)
  assert.match(compose, /\{reply && \(\s+<div\s+id="chat-replying"\s+data-reply-to=\{reply\.id\}\s+className="absolute inset-x-0 bottom-full mb-3 /)
  assert.doesNotMatch(compose, /aria-label="replace"|replace image/)
})

test('pictures on a comment sit inside its box, above the typing line', () => {
  assert.match(compose, /<div className=\{cn\(trayOpen && \[BOX, flash\?\.kind === 'error' \? 'border-decrease' : BOX_EDGE\]\)\}>\s+\{tray\}\s+<ComposerSlot/)
  assert.match(compose, /data-tray=""\s+\{\.\.\.strip\.list\}\s+className="relative flex h-\[136px\] min-h-0 gap-2 overflow-x-auto overflow-y-hidden [^"]*max-md:h-\[120px\]"/)
  assert.match(compose, /<span data-attach-name="" className="shrink-0 truncate [^"]*">\s+\{item\.file\.name\}/)
  assert.match(compose, /trayOpen \? 'shrink-0 bubble:gap-1' : \[PILL, 'bubble:has-\[\[data-composer\]\[data-multi\]\]:rounded-card'\]/)
  assert.doesNotMatch(compose, /trayBelow|top-full|near-bar|pointer-events-auto/)
  assert.match(thread, /if \(toEnd\.current <= END_PX\) el\.scrollTop = el\.scrollHeight - el\.clientHeight - toEnd\.current/)
  assert.match(thread, /tray && !closed && \['flex min-h-0 shrink flex-col', !phone && 'border-transparent'\]/)
})

test('thread page has a fixed-width layout-stable sidebar on desktop and a plain title at every width', () => {
  const stage = read('app/board/stage.tsx')
  assert.match(stage, /<ThreadSidebar/)
  assert.match(stage, /subject=\{open \? <span className="block min-w-0 truncate text-lg font-semibold leading-none">\{subject && signPieces\(subject\)\}<\/span> : undefined\}/)
  assert.match(sidebar, /id="thread-sidebar"/)
  assert.match(sidebar, /LIST_W_MIN = 200/)
  assert.match(sidebar, /LIST_W_MAX = 480/)
  assert.match(sidebar, /EDGE_A = 240/)
  assert.match(sidebar, /EDGE_E = 340/)
  assert.match(sidebar, /EDGE_F = 440/)
  assert.match(sidebar, /BAND_HYST = 8/)
  assert.match(sidebar, /new ResizeObserver/)
  assert.match(sidebar, /raw === 'e'/)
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
  assert.match(sidebar, /raw === 'b'/)
  assert.match(sidebar, /h-5 w-5/)
  assert.match(sidebar, /active \? 'border-primaryBlue' : 'border-transparent hover:border-primaryStroke'/)
  assert.match(sidebar, /px-1/)
  assert.doesNotMatch(sidebar, /bg-primaryStroke\/40/)
  assert.match(sidebar, /<Tooltip[\s\S]*<OpText text=\{card\.excerpt\}/)
  assert.match(compose, /id="chat-replying"/)
  assert.match(compose, /id="chat-reply-cancel"/)
  assert.match(compose, /file: reply\.file/)
  assert.match(compose, /text-textTertiary">: \{quoteWords/)
  assert.doesNotMatch(sidebar, /h-12 w-16/)
  assert.doesNotMatch(sidebar, /id="thread-sidebar-archive-toggle"/)
  assert.doesNotMatch(sidebar, /<dialog|SHEET_DIALOG/)
})

test('a new thread goes to the slug the api made', () => {
  assert.match(compose, /navigate\(`\/board\/\$\{board\}\/\$\{made\.thread\.slug\}`\)/)
  assert.match(thread, /mine=\{mine\.has\(post\.id\)\}/)
  assert.match(thread, /asked=\{asked\.has\(post\.id\)\}/)
})

test('board files follow repo rules', () => {
  for (const [name, src] of [
    ['board', board],
    ['catalog', catalog],
    ['row', row],
    ['thread', thread],
    ['sidebar', sidebar],
    ['compose', compose],
    ['preview', preview],
    ['prefs', prefs],
    ['clock', clock],
    ['data', data],
    ['files', files],
    ['attachRow', attachRow],
    ['strip', read('app/board/strip.tsx')],
    ['feed', feedHold],
    ['side', side]
  ]) {
    assert.doesNotMatch(src, /shadow-|box-shadow|ring-|<select|<[a-z][^>]*\btitle=|\/\/ |\/\*[\s\S]*?\*\//, name)
    assert.doesNotMatch(src, /rounded-(md|lg|xl|2xl|full)\b|rounded-\[(?!inherit\])/, name)
  }
})

test('board and home files this branch touches do not animate', () => {
  const touched = [
    ...['BoardPage.tsx', 'FileCard.tsx', 'attach-order.ts', 'attach-row.tsx', 'strip.tsx', 'ThreadPage.tsx', 'ThreadSidebar.tsx', 'catalog.tsx', 'compose.tsx', 'data.ts', 'failure.tsx', 'files.ts', 'human.tsx', 'image.ts', 'index-page.tsx', 'patch.ts', 'prefs.tsx', 'quotes.tsx', 'stage.tsx', 'thread-preview.tsx', 'thread-row.tsx'].map((name) => `app/board/${name}`),
    ...['HomePage.tsx', 'NewsLog.tsx', 'bulletin.tsx', 'bulletin-classifieds.tsx', 'bulletin-service.ts', 'bulletin-terminal.tsx', 'bulletin-window.ts', 'feed-hold.ts', 'side.tsx'].map((name) => `app/home/${name}`)
  ]
  for (const path of touched) assert.doesNotMatch(read(path), /animate-|transition-|active:scale/, path)
  const feedMotion = feed.match(/animate-[\w-]+|transition-[\w-]+|active:scale/g)
  assert.deepEqual(feedMotion, ['animate-feed-in'])
  assert.match(feed, /arrived\.has\(post\.postId\) && 'motion-safe:animate-feed-in'/)
})

test('home news and new posts are dense table rows with slots kept from first paint', () => {
  assert.match(feed, /const ROWS = 8\n/)
  assert.match(feed, /const PHONE_NEWS_ROWS = 4\n/)
  assert.match(feed, /const ROW = 'h-6 shrink-0 odd:bg-backgroundSecondary max-md:h-8'/)
  assert.match(feed, /\{SLOTS\.slice\(shown\.length\)\.map\(\(slot\) =>/)
  assert.match(feed, /\{SLOTS\.map\(\(slot\) =>/)
  assert.match(feed, /<li key=\{`slot-\$\{slot\}`\} aria-hidden className=\{cn\(EMPTY_ROW, NEWS_ROW, phone\)\} \/>/)
  assert.match(feed, /<li key=\{`slot-\$\{slot\}`\} aria-hidden className=\{EMPTY_ROW\} \/>/)
  assert.match(feed, /<Ago short at=\{post\.at\} \/>/)
  assert.match(feed, /<Ago short at=\{item\.publishedAt\} \/>/)
  assert.doesNotMatch(feed, /h-\[4\.75rem\]/)
})

test('new posts is 8 rows tall and scrolls to every older post it holds', () => {
  assert.match(feed, /const NEW_BOX = 'relative h-\[13\.25rem\] [^']*\boverflow-y-auto\b[^']*'/)
  assert.match(feed, /const HEAD = 'grid h-5 /)
  assert.match(feed, /id="home-feed"\s+className=\{cn\(NEW_BOX, HIDE_BARS\)\}/)
  for (const src of [feed, read('app/home/PhoneHome.tsx')]) assert.match(src, /import \{ HIDE_BARS \} from '@\/utils\/hide-bars'/)
  assert.match(feed, /\{shown\.map\(\(post, at\) =>/)
  assert.doesNotMatch(feed, /\.slice\(0, (NEW_)?ROWS\)|PHONE_NEW_ROWS/)
  assert.match(feed, /if \(el && added > 0 && el\.scrollTop > 0\) el\.scrollTop \+= added \*/)
  assert.equal(13.25 * 4, 5 + 8 * 6)
})

test('site news has no head row, is as tall as new posts and sits at the bottom of a computer screen', () => {
  const news = feed.slice(feed.indexOf('export function SiteNews()'))
  assert.doesNotMatch(news, /HEAD|>title<|>text<|>age</)
  assert.match(news, /<ul id="home-news" className="flex flex-col md:h-\[13\.25rem\]">/)
  assert.match(feed, /const NEWS_ROW = 'md:h-\[12\.5%\]'/)
  assert.doesNotMatch(feed, /NEWS_ROWS = 12|min-h-\[24\.5rem\]/)
  assert.match(feed, /onScrollEnd=/)
  assert.match(feed, /Math\.round\(from \/ row\) \* row/)
  assert.match(home, /<PageFrame wide shell fit fitMin="md:min-h-\[40rem\]">/)
  assert.match(home, /<div className="flex min-h-0 flex-col gap-6 md:h-full">\s*<Bulletin \/>\s*<SiteNews \/>/)
})
