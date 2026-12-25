import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { leadsThread, previewRow, noticeOf, ONE_FILE_NOTICE, overFiles, threadFileError } = await import('../src/app/board/new-thread.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const compose = read('app/board/compose.tsx')
const preview = read('app/board/thread-preview.tsx')
const notices = read('app/board/new-thread.ts')
const page = read('app/board/stage.tsx')
const menu = read('app/board/media-menu.tsx')
const dialog = compose.slice(compose.indexOf('export function NewThreadDialog'), compose.indexOf('export function ReplyComposer'))

test('the footer reserves the human check and the notice from the first frame', () => {
  assert.match(dialog, /id="thread-human-slot" aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">\s*\{human\.widget\}/)
  assert.match(dialog, /id="thread-notice"/)
  assert.match(dialog, /!notice && 'invisible'/)
  assert.match(dialog, /lg:h-14 lg:grid-cols-\[minmax\(0,1fr\)_auto\]/)
  assert.doesNotMatch(dialog, /302px|h-\[93px\]/)
  assert.match(dialog, /id="thread-send"/)
  assert.match(dialog, /id="thread-cancel"/)
  assert.doesNotMatch(dialog, /\{notice && /)
  assert.match(dialog, /noticeOf\(\{/)
})

test('the split keeps its height so a long post cannot push the footer', () => {
  assert.match(dialog, /lg:h-\[460px\] lg:grid-cols-2 lg:grid-rows-\[minmax\(0,1fr\)\]/)
  assert.match(preview, /min-h-0 flex-1 flex-col gap-2 overflow-y-auto/)
})

test('a vpn refusal shows in the footer instead of the popup', () => {
  assert.match(dialog, /const release = takeVpn\(\(\) => \{\s+if \(draft\.openId\.current === sentId\) setVpn\(true\)\s+\}\)/)
  assert.match(dialog, /draft\.publish\(recorder\.clip\)\.finally\(/)
  assert.match(dialog, /useEffect\(\(\) => \(\) => releaseVpn\.current\?\.\(\), \[\]\)/)
  assert.match(dialog, /VPN_SHORT/)
  assert.doesNotMatch(compose, /VPN_WORDS/)
  assert.match(compose, /if \(mode === 'reply'\) fail\(failureOf\(err\)\)\s+else if \(!isVpn\(err\)\) fail\(failureOf\(err\) \?\? HUMAN_GONE\.message\)/)
})

test('voice is cancelled, never sent through stopThen', () => {
  assert.match(compose, /recorder\.cancel\(\)/)
  assert.doesNotMatch(compose, /stopThen\(/)
  assert.match(dialog, /const clipTaken = !!doc \|\| recorder\.phase !== 'idle'/)
  assert.match(dialog, /if \(noSubject \|\| !hasLead \|\| taking\) \{/)
  assert.match(dialog, /const voiceOn = recorder\.phase === 'recording' \|\| recorder\.phase === 'stopped'/)
})

test('the box takes drops and pastes on the whole box, not the backdrop', () => {
  assert.match(dialog, /<dialog[\s\S]*?<div className="relative flex min-h-0 flex-col rounded-\[inherit\] \[html\[data-keyboard\]_&\]:shrink-0" onPaste=\{draft\.paste\} \{\.\.\.drop\.handlers\}>/)
  assert.match(dialog, /drop to attach/)
})

test('the preview draws text through the post formatter and links as plain blue words', () => {
  assert.match(preview, /parseLine\(line\)/)
  assert.match(preview, /renderInline\(parsed\.parts, parsed\.kind === 'green' \? GREEN : INERT\)/)
  assert.doesNotMatch(preview, /dangerouslySetInnerHTML|<a |ExternalLink/)
  assert.match(preview, /if \(!line\) return <div>\{'\\u00a0'\}<\/div>/)
})

test('the page hands the box its title and post limit', () => {
  assert.match(page, /boardTitle=\{board\.title\}/)
  assert.match(page, /postMax=\{board\.postMax \?\? 2000\}/)
})

test('new thread copy is lowercase and short', () => {
  const words = [
    'new thread', 'subject', 'post', 'media', 'add media', 'image', 'video', 'file', 'voice',
    'one file or voice clip', 'stop recording', 'clear media', 'play', 'pause', 'remove', 'post as', 'anon', 'preview',
    'anonymous', 'just now', 'post goes here', 'subject needed', 'image or video needed', 'stop recording first', 'cancel', 'start thread', 'drop to attach'
  ]
  for (const w of words) {
    assert.ok(compose.includes(w) || menu.includes(w) || preview.includes(w) || notices.includes(w), w)
    assert.equal(w, w.toLowerCase())
    assert.ok(w.split(' ').length <= 8, w)
  }
})

test('the media box is one + with a menu and never says more than it needs', () => {
  for (const gone of ['drop or paste anywhere', 'add more', 'up to ${', '1 file or clip']) assert.ok(!dialog.includes(gone), gone)
  assert.match(compose, /const MEDIA_AREA = 'relative flex h-\[108px\] shrink-0/)
  assert.match(menu, /useStackedWindow\(pop, 'media-menu', shown\)/)
  assert.doesNotMatch(menu, /z-\[|z-\d|zIndex|shadow-/)
  assert.match(menu, /aria-disabled=\{row\.off \|\| undefined\}/)
  assert.match(menu, /max-md:h-11/)
  assert.deepEqual([...dialog.matchAll(/label: '(\w+)', icon/g)].map((hit) => hit[1]), ['image', 'video', 'file', 'voice'])
  const box = dialog.slice(dialog.indexOf('id="thread-tray"'))
  assert.ok(box.indexOf('<MediaMenu') < box.indexOf('{...strip.list}'), 'the + stays left of the tiles')
  assert.match(box, /\{!full && <MediaMenu /)
})

test('a pdf or txt dragged over the box is taken by the box, not the board behind it', () => {
  const drag = (type: string) => {
    const seen = { prevented: false, stopped: false }
    const e = {
      dataTransfer: { types: ['Files'], dropEffect: 'none' as DataTransfer['dropEffect'], items: [{ kind: 'file', type }] as unknown as DataTransfer['items'] },
      preventDefault: () => (seen.prevented = true),
      stopPropagation: () => (seen.stopped = true)
    }
    return { e, seen }
  }
  for (const type of ['application/pdf', 'text/plain', 'image/png']) {
    const box = drag(type)
    assert.equal(overFiles(box.e, true), true)
    assert.equal(box.e.dataTransfer.dropEffect, 'copy', type)
    assert.equal(box.seen.prevented, true, type)
    assert.equal(box.seen.stopped, true, `${type} must not reach the board's dragover, which says none to documents`)
    const zone = drag(type)
    overFiles(zone.e, false)
    assert.equal(zone.seen.stopped, false, 'the thread drop zone still lets the drag through')
  }
  const text = { dataTransfer: { types: ['text/plain'], dropEffect: 'none' as DataTransfer['dropEffect'] }, preventDefault: () => assert.fail(), stopPropagation: () => assert.fail() }
  assert.equal(overFiles(text, true), false)
  assert.match(dialog, /useBoardDrop\(draft\.addFiles, true\)/)
  assert.match(compose, /onDragOver: \(e: DragEvent\) => \{\s*overFiles\(e, own\)/)
})

test('the notice says nothing when there is nothing to say', () => {
  const base = { vpn: false, failed: null, subject: 'a subject', hasLead: true, recording: false, tried: true, vpnWords: 'turn off vpn to post' }
  assert.equal(noticeOf(base), null)
  assert.equal(noticeOf({ ...base, subject: '', hasLead: false, tried: false }), null, 'no hint before the first press')
  assert.deepEqual(noticeOf({ ...base, vpn: true, tried: false }), { tone: 'bad', words: 'turn off vpn to post' })
  assert.deepEqual(noticeOf({ ...base, vpn: true, failed: 'x' }), { tone: 'bad', words: 'turn off vpn to post' })
  assert.deepEqual(noticeOf({ ...base, failed: 'thread is locked', subject: '' }), { tone: 'bad', words: 'thread is locked' })
  assert.deepEqual(noticeOf({ ...base, subject: '  ', hasLead: false }), { tone: 'hint', words: 'subject needed' })
  assert.deepEqual(noticeOf({ ...base, hasLead: false, recording: true }), { tone: 'hint', words: 'image or video needed' })
  assert.deepEqual(noticeOf({ ...base, recording: true }), { tone: 'hint', words: 'stop recording first' })
  const chip = dialog.slice(dialog.indexOf('id="thread-notice"'), dialog.indexOf('</div>', dialog.indexOf('id="thread-notice"')))
  assert.match(chip, /<span className="truncate">\{notice\?\.words\}<\/span>/)
  assert.doesNotMatch(chip, /\?\? VPN_SHORT|\?\? '/, 'no fallback words hide in the empty status')
  assert.match(chip, /notice\?\.tone === 'bad' && <RiAlertLine/)
})

test('the preview shows every attachment in one row, in the order of the box, voice last', () => {
  const pdf = { key: 'pdf', kind: 'pdf', url: 'blob:pdf', file: { name: 'pricing.pdf' } }
  const txt = { key: 'txt', kind: 'text', url: 'blob:txt', file: { name: 'notes.txt' } }
  const png = { key: 'png', kind: 'image', url: 'blob:png', file: { name: 'ram.png' } }
  const second = { ...png, key: 'second', url: 'blob:second' }
  assert.deepEqual(previewRow([pdf, png], null), [
    { key: 'pdf', kind: 'chip', chip: 'pdf', name: 'pricing.pdf', meta: 'pdf' },
    { key: 'png', kind: 'image', url: 'blob:png' }
  ])
  assert.deepEqual(
    previewRow([png, txt, second], '0:03').map((tile) => tile.key),
    ['png', 'txt', 'second', 'voice']
  )
  assert.deepEqual(previewRow([pdf], '0:03').at(-1), { key: 'voice', kind: 'chip', chip: 'voice', name: 'voice', meta: '0:03' })
  assert.deepEqual(previewRow([], null), [])
  assert.match(dialog, /previewRow\(draft\.files, voiceTile\)/)
  assert.match(preview, /<AttachRow id="thread-preview-media" size="preview">/)
})

test('a video alone starts a thread and leads the preview', () => {
  const mp4 = { kind: 'video', url: 'blob:mp4', file: { name: 'clip.mp4' } }
  const pdf = { kind: 'pdf', url: 'blob:pdf', file: { name: 'pricing.pdf' } }
  const png = { kind: 'image', url: 'blob:png', file: { name: 'ram.png' } }
  assert.equal(leadsThread([mp4]), true)
  assert.equal(leadsThread([png]), true)
  assert.equal(leadsThread([pdf]), false)
  assert.equal(leadsThread([{ kind: 'text' }]), false)
  assert.equal(leadsThread([]), false)
  const picked = new File(['x'], 'clip.mp4')
  assert.deepEqual(previewRow([{ ...mp4, file: picked, key: 'mp4' }], null), [{ key: 'mp4', kind: 'video', shot: { frame: null, play: { id: 'blob:mp4', poster: '' }, word: null } }])
  assert.deepEqual(
    previewRow([{ ...mp4, key: 'mp4' }, { ...png, key: 'png' }], null).map((tile) => tile.kind),
    ['video', 'image']
  )
  const base = { vpn: false, failed: null, subject: 'a subject', recording: false, tried: true, vpnWords: 'x' }
  assert.equal(noticeOf({ ...base, hasLead: leadsThread([mp4]) }), null, 'no image needed with a video attached')
  assert.deepEqual(noticeOf({ ...base, hasLead: leadsThread([pdf]) }), { tone: 'hint', words: 'image or video needed' })
  assert.match(dialog, /const hasLead = leadsThread\(draft\.files\)/)
  assert.match(compose, /fail\('add image or video'\)/)
  assert.match(preview, /tile\.kind === 'video'/)
})

test('a video plus another file is refused before upload while a video alone still leads', () => {
  const mp4 = { kind: 'video', url: 'blob:mp4', file: { name: 'clip.mp4' } }
  const pdf = { kind: 'pdf', url: 'blob:pdf', file: { name: 'pricing.pdf' } }
  const png = { kind: 'image', url: 'blob:png', file: { name: 'ram.png' } }
  assert.equal(threadFileError([mp4, pdf]), ONE_FILE_NOTICE)
  assert.equal(threadFileError([pdf, mp4]), ONE_FILE_NOTICE)
  assert.equal(threadFileError([png, mp4, pdf]), ONE_FILE_NOTICE)
  assert.equal(leadsThread([mp4, pdf]), false)
  assert.equal(leadsThread([pdf, mp4]), false)
  assert.equal(threadFileError([mp4]), null)
  assert.equal(leadsThread([mp4]), true)
  assert.equal(threadFileError([png, mp4]), null)
  assert.equal(leadsThread([png, mp4]), true)
  assert.equal(threadFileError([png, pdf]), null)
  assert.equal(leadsThread([png, pdf]), true)
  assert.equal(ONE_FILE_NOTICE, ONE_FILE_NOTICE.toLowerCase())
  assert.ok(ONE_FILE_NOTICE.split(' ').length <= 8)
  const publish = compose.slice(compose.indexOf('const publish = async'), compose.indexOf('const paste = '))
  assert.match(publish, /const fileError = mode === 'thread' \? threadFileError\(files\) : null/)
  assert.ok(publish.indexOf('threadFileError(files)') < publish.indexOf('send(clip'))
})

test('the human check never takes footer room and opens in a dialog only when cloudflare asks', () => {
  assert.match(dialog, /const human = useHumanTokens\('thread-turnstile', true, true\)/)
  assert.match(dialog, /<HumanCheck id="thread-human" human=\{human\} \/>/)
  assert.match(dialog, /if \(!asking && !human\.check\) leave\(\)/)
  assert.doesNotMatch(dialog, /humanSlot/)
})

test('start thread stays pressable, shows a spinner while busy, and marks the missing field on a press', () => {
  const send = dialog.slice(dialog.indexOf('id="thread-send"'), dialog.indexOf('start thread', dialog.indexOf('id="thread-send"')))
  assert.match(send, /disabled=\{draft\.busy\}/)
  assert.match(send, /\{draft\.busy \? <BusySpinner size=\{14\} \/> : <RiArrowRightLine/)
  assert.match(dialog, /aria-invalid=\{badSubject \|\| undefined\}/)
  assert.match(dialog, /aria-invalid=\{badLead \|\| undefined\}/)
  assert.match(dialog, /badSubject && \['border-decrease[^']*', SHAKE\]/)
  assert.doesNotMatch(compose, /animate-/)
})

test('a good attach or a remove clears an old refusal in the thread box only', () => {
  assert.match(compose, /else if \(clear\) setFlash\(null\)/)
  assert.match(compose, /hold\(lists\.flat\(\), mode === 'thread' && !refusedAny\)/)
  assert.match(compose, /if \(mode === 'thread'\) setFlash\(null\)/)
})

test('the remove x and its tooltip say the same word', () => {
  assert.match(compose, /<Tooltip content="remove">\s*<button\s+type="button"\s+data-icon14=""\s+aria-label="remove"/)
  assert.match(preview, /export const ThreadPreview = memo\(/)
  assert.match(preview, /focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue/)
})

test('a send that cannot get a human token ends with words in the notice', () => {
  assert.match(compose, /import \{ HUMAN_GONE, HumanCheck, useHumanTokens \} from '@\/app\/board\/human'/)
  assert.match(compose, /fail\(failureOf\(err\) \?\? HUMAN_GONE\.message\)/)
})

test('clear media and the voice x clear an old error, like a file x does', () => {
  const clear = compose.slice(compose.indexOf('const clearFiles = () => {'), compose.indexOf('const removeFile = '))
  assert.match(clear, /if \(mode === 'thread'\) setFlash\(null\)/)
  assert.match(dialog, /<TileRemove\s+onRemove=\{\(\) => \{\s+recorder\.cancel\(\)\s+onCalm\(\)\s+\}\}/)
  assert.match(dialog, /onCalm=\{\(\) => draft\.setFlash\(null\)\}/)
})

test('on phones the status line takes a row only when it always has words, and floats above the buttons otherwise', () => {
  assert.match(dialog, /const localOnly = typeof me !== 'string'/)
  assert.match(dialog, /localOnly && 'max-md:gap-1 max-md:pt-1'/)
  assert.match(dialog, /'flex h-\[30px\] w-full min-w-0 items-center justify-center',\s+!localOnly && 'max-lg:pointer-events-none max-lg:absolute max-lg:inset-x-0 max-lg:top-0 max-lg:h-6 max-lg:-translate-y-1\/2[^']*'\s+\)\}\s+>\s*<div\s+id="thread-notice"/)
  assert.match(dialog, /!localOnly && 'max-lg:h-6 max-lg:rounded-control max-lg:border max-lg:border-primaryStroke max-lg:bg-backgroundSecondary max-lg:px-2.5 max-lg:empty:hidden'/)
  assert.match(dialog, /\{localOnly && \(\s+<span className="inline-flex items-center gap-1.5">/)
})

test('the fields scroll and the buttons stay pinned when the sheet is short', () => {
  assert.match(dialog, /<form\s+className="flex min-h-0 flex-col \[html\[data-keyboard\]_&\]:shrink-0"/)
  assert.match(dialog, /<div className="min-h-0 overflow-y-auto overscroll-contain \[html\[data-keyboard\]_&\]:shrink-0 \[html\[data-keyboard\]_&\]:overflow-visible lg:grid lg:h-\[460px\]/)
  assert.match(dialog, /'relative flex shrink-0 flex-col items-center gap-2 border-t border-primaryStroke px-4 py-3'/)
})

test('the greentext hint is gone and ?format sits at the end of the post as row', () => {
  assert.doesNotMatch(compose, /is greentext/)
  assert.match(dialog, /<PostAsChip id="thread-as"[^\n]*\/>\s*<\/div>\s*<FormatButton id="thread-format" className=\{FORMAT_BUTTON\} \/>\s*<\/div>/)
  assert.match(compose, /const FORMAT_BUTTON = 'h-\[30px\] py-0 text-xs/)
  const help = read('app/board/format-help.tsx')
  assert.match(help, /<Button id=\{id\} size="sm" variant="secondary"[\s\S]*?>\s*\?format\s*<\/Button>/)
})

test('the format dialog is one closable ok dialog with the five rows', async () => {
  const help = read('app/board/format-help.tsx')
  assert.match(help, /<ConfirmDialog id=\{id\} title="format" closable alone yes="ok" onYes=\{onClose\} onNo=\{onClose\}>/)
  assert.match(help, /font-code/)
  assert.doesNotMatch(help, /shadow-|z-\[/)
  const FORMAT_ROWS = ['*italic*', '**bold**', '[link](https://example.com)', '# header', '>greentext']
  assert.ok(help.includes(`FORMAT_ROWS = [${FORMAT_ROWS.map((row) => `'${row}'`).join(', ')}]`))
  const { parseLine } = await import('../src/app/board/post-format.ts')
  assert.deepEqual(
    FORMAT_ROWS.map((row) => {
      const line = parseLine(row)
      return [line.kind, line.parts.map((p) => p.kind).join(',')]
    }),
    [
      ['plain', 'em'],
      ['plain', 'strong'],
      ['plain', 'link'],
      ['header', 'text'],
      ['green', 'text']
    ]
  )
})

test('the reply box gets format in its + menu, not a new button', () => {
  const reply = compose.slice(compose.indexOf('function BoardComposer'), compose.indexOf('const LABEL ='))
  assert.match(reply, /const format: AttachAction = \{ key: 'format', label: 'format', icon: <RiText aria-hidden size=\{18\} \/>, onPick: \(\) => setFormatOpen\(true\) \}/)
  assert.match(reply, /actions=\{\[format\]\}/)
  assert.match(reply, /<AttachAdd [^\n]*extras=\{\[format\]\}/)
  assert.match(reply, /\{formatOpen && <FormatDialog id=\{`\$\{id\}-format-dialog`\} onClose=\{\(\) => setFormatOpen\(false\)\} \/>\}/)
  assert.doesNotMatch(reply, /FormatButton/)
  const menu = read('shared-components/AttachMenu.tsx')
  assert.ok(menu.indexOf('for (const action of actions)') > menu.indexOf("key: 'voice'"), 'actions come after file and voice message')
  assert.match(menu, /close\(true\);\s*action\.onPick\(\);/)
})

test('the new words are lowercase and short', () => {
  for (const w of ['?format', 'format', 'ok', 'a poster put this link here.']) {
    assert.equal(w, w.toLowerCase())
    assert.ok(w.split(' ').length <= 8, w)
  }
  assert.ok(read('app/board/quotes.tsx').includes("'a poster put this link here.'"))
})

test('dropping more than one non-image in a thread keeps one and shows ONE_CLIP', () => {
  const hold = compose.slice(compose.indexOf('const hold = useCallback'), compose.indexOf('const addFiles = useCallback'))
  assert.match(hold, /const docs = held\.filter\(\(item\) => item\.kind !== 'image'\)/)
  assert.match(hold, /const refused = single && \(taken \? docs\.length > 0 : docs\.length > 1\)/)
  assert.match(hold, /const doc = taken \? undefined : docs\.at\(-1\)/)
  assert.match(hold, /else if \(refused\) setFlash\(\{ kind: 'error', words: ONE_CLIP, at: Date\.now\(\) \}\)/)
})
