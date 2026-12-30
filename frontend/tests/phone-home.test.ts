import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { frontPage, homePath, HOME_VIEWS, railAt, rowAt, smallStories, viewAt, wordShows } = await import('../src/app/home/front-page.ts')
const { agoBrief } = await import('../src/utils/since.ts')
const { isValidName } = await import('../src/infra/names.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const COLUMNS = { lead: 6, half: 3, ad: 2, 'wide-ad': 3, classified: 6 }

test('the front page fills every row at any number of stories', () => {
  for (let count = 0; count <= 16; count++) {
    const places = frontPage(count)
    assert.equal(places.length, count)
    let row = 0
    for (const place of places) {
      row += COLUMNS[place]
      assert.ok(row <= 6, `${count}: ${places.join(' ')}`)
      if (row === 6) row = 0
    }
    assert.equal(row, 0, `${count}: ${places.join(' ')}`)
  }
  assert.deepEqual(frontPage(7), ['lead', 'half', 'half', 'ad', 'ad', 'ad', 'classified'])
  assert.equal(smallStories(7), 4)
  assert.equal(smallStories(2), 0)
})

test('the bulletin is the first view and every view has an address', () => {
  assert.deepEqual([...HOME_VIEWS], ['bulletin', 'boards', 'groups', 'profile'])
  assert.equal(viewAt(null), 0)
  assert.equal(viewAt('nope'), 0)
  assert.equal(homePath(0), '/')
  for (const at of [1, 2, 3]) assert.equal(viewAt(new URLSearchParams(homePath(at).slice(2)).get('view')), at)
})

test('an anonymous story takes its face from the thread number, never a name', () => {
  const src = read('app/home/phone-bulletin.tsx')
  assert.equal(isValidName('no.4812'), false)
  for (const [, name] of src.matchAll(/<GeneratedAvatar name=\{([^}]+\})/g)) assert.equal(name, '`no.${item.opNum}')
  assert.match(src, /\{!item\.by && <GeneratedAvatar/)
})

test('no view on the phone home starts a thread', () => {
  for (const path of ['app/home/PhoneHome.tsx', 'app/home/phone-boards.tsx', 'app/home/phone-bulletin.tsx', 'app/home/phone-lists.tsx', 'app/home/phone-groups.tsx', 'app/home/phone-profile-tab.tsx', 'shared-components/PhoneTop.tsx', 'shared-components/PhoneYou.tsx']) {
    assert.doesNotMatch(read(path), /new thread|new-thread/, path)
  }
})

test('the rail block rests under a word and stretches between two', () => {
  const marks = [{ x: 12, w: 66 }, { x: 123, w: 62 }, { x: 234, w: 62 }]
  marks.forEach((mark, at) => assert.deepEqual(railAt(marks, at), mark))
  let x = 12
  for (let part = 0.05; part < 2; part += 0.05) {
    const block = railAt(marks, part)
    assert.ok(block.x >= x, `${part}`)
    assert.ok(block.x + block.w <= 296.001, `${part}`)
    x = block.x
  }
  const half = railAt(marks, 0.5)
  assert.ok(half.w > 66)
  assert.ok(half.x > 12 && half.x < 123)
  assert.deepEqual(railAt([], 1), { x: 0, w: 0 })
})

test('the phone header has the four words and your picture, no title and no counts', () => {
  const top = read('shared-components/PhoneTop.tsx') + read('shared-components/PhoneYou.tsx')
  const home = read('app/home/PhoneHome.tsx')
  assert.doesNotMatch(top, /nodentity|icon-192|compactCount|dmUnreadAtom/)
  assert.doesNotMatch(home, /compactCount|useBoards/)
  assert.match(top, /aria-label="you, friends and dms"/)
})

test('the phone bulletin ends at its last story, with no counts and no hint to swipe', () => {
  assert.doesNotMatch(read('app/home/phone-bulletin.tsx'), /totals|edition|swipe/)
  for (const path of ['app/home/PhoneHome.tsx', 'app/home/phone-boards.tsx', 'app/home/phone-groups.tsx', 'app/home/phone-lists.tsx']) assert.doesNotMatch(read(path), /swipe/, path)
})

test('a words row that does not fit rests with the picked word whole and no word cut at the left', () => {
  const marks = [{ x: 12, w: 47 }, { x: 65, w: 43 }, { x: 114, w: 44 }, { x: 164, w: 40 }]
  const room = 195
  assert.equal(rowAt(marks, 0, room, 5), 0)
  assert.equal(rowAt(marks, 2, room, 5), 0)
  for (let at = 0; at < 4; at++) {
    const left = rowAt(marks, at, room, 5)
    assert.ok(wordShows(marks[at]!, left, room), `${at}`)
    assert.ok(left === 0 || marks.some((mark) => mark.x - 5 === left), `${at}: ${left}`)
  }
  assert.equal(rowAt(marks, 2.5, room, 5), rowAt(marks, 3, room, 5) / 2)
  assert.equal(wordShows(marks[3]!, 0, room), false)
  assert.equal(rowAt([], 0, room, 5), 0)
})

test('the profile page is the profile itself, in a file of its own, asked for from the page before it', () => {
  const home = read('app/home/PhoneHome.tsx')
  const tab = read('app/home/phone-profile-tab.tsx')
  assert.doesNotMatch(home + tab, /^import .*@\/app\/profile\//m)
  assert.match(tab, /lazyPart\(\(\) => import\('@\/app\/profile\/ProfilePage'\)/)
  assert.match(tab, /if \(!me \|\| !near\) return <ProfileBones \/>/)
  assert.match(home, /useState\(at >= PROFILE - 1\)/)
})

test('the focus ring hugs the word and goes away with a press', () => {
  const home = read('app/home/PhoneHome.tsx')
  assert.match(home, /onPointerDown=\{\(\) => ring\(false\)\}/)
  assert.match(home, /rounded-control [^"]*group-focus-visible\/tab:outline [^"]*group-data-\[ring=off\]\/tabs:outline-none/)
})

test('a phone bulletin card says who and when in its header, with no row and no counts under the words', () => {
  const src = read('app/home/phone-bulletin.tsx')
  assert.doesNotMatch(src, /item\.replies|item\.views|compactCount|Foot|Writer/)
  assert.equal(src.match(/<Kick item=\{item\} place=\{place\} \/>/g)?.length, 4)
  assert.match(src, /<Ago brief at=\{item\.at\} className="shrink-0"/)
})

test('a small ad has a picture 78 px tall, and so does its loading shape', () => {
  const src = read('app/home/phone-bulletin.tsx')
  assert.match(src, /<Picture item=\{item\} small className="h-\[78px\] w-full /)
  assert.match(src, /<Bone className="h-\[78px\] rounded-none" \/>/)
})

test('a card age is short, with no spaces around it', () => {
  const now = Date.parse('2026-01-10T00:00:00Z')
  const age = (mins: number) => agoBrief(new Date(now - mins * 60000).toISOString(), now)
  assert.deepEqual([0, 3, 59, 60, 23 * 60].map(age), ['now', '3m', '59m', '1h', '23h'])
  assert.equal(age(6 * 24 * 60), '6d')
})
