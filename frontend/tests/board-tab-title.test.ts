import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src/app/board', path), 'utf8')

test('the board list names its tab', () => {
  const index = read('index-page.tsx')
  assert.match(index, /import \{ useTabTitle \} from '@\/infra\/use-tab-title'/)
  assert.match(index, /useTabTitle\('boards'\)/)
})

test('a board, its archive and a thread name the tab, thread first', () => {
  const stage = read('stage.tsx')
  assert.match(stage, /import \{ useTabTitle \} from '@\/infra\/use-tab-title'/)
  assert.match(stage, /const lead = open \? subject : archive \? 'archive' : null/)
  assert.match(stage, /useTabTitle\(board \? \(lead \? `\$\{lead\} · \/\$\{board\.title\}\/` : `\/\$\{board\.title\}\/`\) : null\)/)
  assert.ok(stage.indexOf('useTabTitle(') < stage.indexOf('if (gone)'))
})
