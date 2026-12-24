import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { type NearBar, nearBar } from '../src/app/board/near-bar.ts'

const compose = readFileSync(new URL('../src/app/board/compose.tsx', import.meta.url), 'utf8')
const walk = (...steps: [tray: boolean, reply: boolean][]) => {
  let last: NearBar = null
  return steps.map(([tray, reply]) => (last = nearBar(last, tray, reply)))
}

test('pictures alone sit right above the comment bar', () => {
  assert.deepEqual(walk([true, false]), ['tray'])
  const stack = compose.slice(compose.indexOf('{near && ('), compose.indexOf('id="chat-replying"'))
  assert.match(stack, /'pointer-events-none absolute inset-x-0 bottom-full mb-3 flex items-start gap-1\.5 max-md:gap-3', near === 'tray' \? 'flex-col-reverse' : 'flex-col'\)\}>\s+\{floating && tray\}\s+\{reply && \(/)
  assert.doesNotMatch(stack, /aria-hidden/)
})

test('whichever came first keeps its place by the bar', () => {
  assert.deepEqual(walk([true, false], [true, true]), ['tray', 'tray'])
  assert.deepEqual(walk([false, true], [true, true]), ['reply', 'reply'])
})

test('the one that is left takes the place by the bar', () => {
  assert.deepEqual(walk([true, false], [true, true], [false, true]), ['tray', 'tray', 'reply'])
  assert.deepEqual(walk([false, true], [true, true], [true, false]), ['reply', 'reply', 'tray'])
  assert.deepEqual(walk([true, true], [false, false]), ['tray', null])
})
