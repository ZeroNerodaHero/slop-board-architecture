import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const data = readFileSync(join(import.meta.dirname, '../src/app/board/data.ts'), 'utf8')

test('a failed thread list is not fetched again just because the board view mounts', () => {
  assert.match(data, /function threadsQuery[\s\S]{0,200}retry: retryUnlessMissing, retryOnMount: false,/)
})

test('a failed archive is not fetched again just because the board view mounts', () => {
  const archive = data.slice(data.indexOf('export function useArchive'), data.indexOf('const ahead'))
  assert.match(archive, /retry: retryUnlessMissing,\s+retryOnMount: false,/)
})
