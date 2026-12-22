import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { editionDay, frontPage, homePath, HOME_VIEWS, smallStories, viewAt } = await import('../src/app/home/front-page.ts')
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
  assert.deepEqual([...HOME_VIEWS], ['bulletin', 'boards', 'groups'])
  assert.equal(viewAt(null), 0)
  assert.equal(viewAt('nope'), 0)
  assert.equal(homePath(0), '/')
  for (const at of [1, 2]) assert.equal(viewAt(new URLSearchParams(homePath(at).slice(2)).get('view')), at)
})

test('the masthead carries the day', () => {
  assert.equal(editionDay(new Date(2026, 11, 22)), 'tue 22 dec')
})

test('an anonymous story takes its face from the thread number, never a name', () => {
  const src = read('app/home/phone-bulletin.tsx')
  assert.equal(isValidName('no.4812'), false)
  for (const [, name] of src.matchAll(/<GeneratedAvatar name=\{([^}]+\})/g)) assert.equal(name, '`no.${item.opNum}')
  assert.match(src, /\{!item\.by && <GeneratedAvatar/)
})

test('no view on the phone home starts a thread', () => {
  for (const path of ['app/home/PhoneHome.tsx', 'app/home/phone-bulletin.tsx', 'app/home/phone-lists.tsx', 'shared-components/PhoneTop.tsx']) {
    assert.doesNotMatch(read(path), /new thread|new-thread/, path)
  }
})

test('the join button on a group row sits above the row link', () => {
  const src = read('app/home/phone-lists.tsx')
  assert.match(src, /<Button [^>]*className=\{cn\(JOIN, 'relative z-10'\)\}[^>]*aria-label=\{asked \? `asked to join/)
  assert.match(src, /cn\(JOIN, 'pointer-events-none relative'\)/)
})
