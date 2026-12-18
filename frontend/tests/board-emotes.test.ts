import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { parseComposer } from '../src/infra/composer-text.ts'
import { emoteIdsByName } from '../src/infra/emote-text.ts'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')

const compose = read('app/board/compose.tsx')
const chat = read('shared-components/ChatPanel.tsx')
const dm = read('shared-components/FriendChat.tsx')

const attachMenus = (src: string) => [...src.matchAll(/<AttachMenu\b[\s\S]*?\/>/g)].map((m) => m[0])

test('the board composer offers no emote picker', () => {
  const menus = attachMenus(compose)
  assert.ok(menus.length > 0)
  for (const menu of menus) assert.doesNotMatch(menu, /\bcomposer=/)
})

test('the board text box draws no emotes', () => {
  const field = /<ChatTextBox\b[\s\S]*?\/>/.exec(compose)?.[0] ?? ''
  assert.match(field, /emotes=\{false\}/)
  const pog = new Map([['pog', '0b7c6c1e-4f0a-4c1e-9d55-6a1f5d3e2b10']])
  assert.deepEqual(parseComposer('yes :pog:', emoteIdsByName([], pog)), [{ kind: 'text', text: 'yes :pog:' }])
})

test('chat and dms keep the emote picker', () => {
  for (const src of [chat, dm]) {
    assert.ok(attachMenus(src).some((menu) => /\bcomposer=\{/.test(menu)))
    assert.doesNotMatch(src, /emotes=\{false\}/)
  }
})
