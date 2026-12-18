import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const compose = read('app/board/compose.tsx')
const preview = read('app/board/thread-preview.tsx')
const page = read('app/board/BoardPage.tsx')
const dialog = compose.slice(compose.indexOf('export function NewThreadDialog'), compose.indexOf('export function ReplyComposer'))

test('the footer reserves the human check and the notice from the first frame', () => {
  assert.match(dialog, /id="thread-human-slot" className="h-\[65px\] w-\[302px\][^"]*overflow-hidden">\s*\{human\.widget\}/)
  assert.match(dialog, /id="thread-notice"/)
  assert.match(dialog, /!notice && 'invisible'/)
  assert.match(dialog, /lg:grid-cols-\[302px_minmax\(0,1fr\)_auto\]/)
  assert.match(dialog, /lg:h-\[93px\]/)
  assert.match(dialog, /id="thread-send"/)
  assert.match(dialog, /id="thread-cancel"/)
  assert.doesNotMatch(dialog, /\{notice && /)
})

test('the split keeps its height so a long post cannot push the footer', () => {
  assert.match(dialog, /lg:h-\[420px\] lg:grid-cols-2 lg:grid-rows-\[minmax\(0,1fr\)\]/)
  assert.match(preview, /min-h-0 flex-1 flex-col gap-2 overflow-y-auto/)
})

test('a vpn refusal shows in the footer instead of the popup', () => {
  assert.match(dialog, /const release = takeVpn\(\(\) => setVpn\(true\)\)/)
  assert.match(dialog, /draft\.publish\(recorder\.clip\)\.finally\(/)
  assert.match(dialog, /useEffect\(\(\) => \(\) => releaseVpn\.current\?\.\(\), \[\]\)/)
  assert.match(dialog, /VPN_SHORT/)
  assert.doesNotMatch(compose, /VPN_WORDS/)
  assert.match(compose, /if \(!\(mode === 'thread' && isVpn\(err\)\)\) fail\(failureOf\(err\)\)/)
})

test('voice is cancelled, never sent through stopThen', () => {
  assert.match(compose, /recorder\.cancel\(\)/)
  assert.doesNotMatch(compose, /stopThen\(/)
  assert.match(dialog, /disabled=\{recorder\.phase === 'asking'\}/)
  assert.match(dialog, /!taking/)
})

test('the box takes drops and pastes on the whole box, not the backdrop', () => {
  assert.match(dialog, /<dialog[\s\S]*?<div className="relative flex shrink-0 flex-col rounded-\[inherit\]" onPaste=\{draft\.paste\} \{\.\.\.drop\.handlers\}>/)
  assert.match(dialog, /drop to attach/)
})

test('the preview draws text as nodes and links as plain blue words', () => {
  assert.match(preview, /splitLinks\(line\)/)
  assert.match(preview, /greenLine\(line\)/)
  assert.doesNotMatch(preview, /dangerouslySetInnerHTML|<a |ExternalLink/)
})

test('the page hands the box its title and post limit', () => {
  assert.match(page, /boardTitle=\{board\.title\}/)
  assert.match(page, /postMax=\{board\.postMax \?\? 2000\}/)
})

test('new thread copy is lowercase and short', () => {
  const words = [
    'new thread', 'subject', 'post', 'media', 'drop or paste anywhere', 'no media', 'add image', 'add file', 'record voice',
    'stop recording', 'clear media', 'remove', 'remove voice', 'post as', 'anon', 'account', 'sign in first', 'preview',
    'anonymous', 'just now', 'post goes here', 'subject needed', 'image needed', 'stop recording first', 'cancel', 'start thread', 'drop to attach'
  ]
  for (const w of words) {
    assert.ok(compose.includes(w) || preview.includes(w), w)
    assert.equal(w, w.toLowerCase())
    assert.ok(w.split(' ').length <= 8, w)
  }
})
