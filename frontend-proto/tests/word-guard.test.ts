import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { find } from '../../scripts/word-guard.mjs'

test('identity wording stays out of tracked files', () => {
  const root = join(dirname(import.meta.dirname), '..')
  assert.deepEqual(find(root), [])
})
