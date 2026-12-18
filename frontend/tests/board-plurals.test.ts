import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')
const { counted } = await import('../src/utils/count.ts')

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src/app/board', path), 'utf8')

test('one of a thing reads singular', () => {
  assert.equal(counted(1, 'thread', 'threads'), '1 thread')
  assert.equal(counted(0, 'thread', 'threads'), '0 threads')
  assert.equal(counted(2, 'reply', 'replies'), '2 replies')
})

test('board counts never say 1 threads, 1 posts, 1 replies or 1 images', () => {
  for (const file of ['index-page.tsx', 'catalog.tsx', 'thread-row.tsx', 'ThreadSidebar.tsx']) {
    assert.doesNotMatch(read(file), /\$\{[\w.]+\} (threads|posts|replies|images)`/, file)
  }
  const catalog = read('catalog.tsx')
  assert.match(catalog, /\{threads === 1 \? 'thread' : 'threads'\}/)
  assert.match(catalog, /\{board\.posts === 1 \? 'post' : 'posts'\}/)
})
