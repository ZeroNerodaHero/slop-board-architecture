import assert from 'node:assert/strict'
import { test } from 'node:test'

import { HeardCalls, isCallStep } from '../src/infra/calls-heard.ts'

test('news of a call only goes forward', () => {
  const heard = new HeardCalls<number>()
  assert.ok(heard.hear('a', 'ringing', 1))
  assert.ok(heard.hear('a', 'ringing', 2))
  assert.ok(heard.hear('a', 'accepted', 3))
  assert.ok(!heard.hear('a', 'ringing', 4))
  assert.ok(heard.hear('a', 'ended', 5))
  for (const what of ['ringing', 'accepted', 'declined', 'missed', 'ended'] as const) assert.ok(!heard.hear('a', what, 6))
  assert.deepEqual(heard.of('a'), { what: 'ended', kept: 5 })
  assert.ok(heard.hear('b', 'ringing', 7))
  assert.deepEqual(heard.all(), [5, 7])
})

test('it keeps the newest calls and no more', () => {
  const heard = new HeardCalls<number>()
  for (let i = 0; i < 40; i += 1) heard.hear(`c${i}`, 'missed', i)
  assert.deepEqual([heard.all().length, heard.of('c7'), heard.of('c8')?.kept], [32, undefined, 8])
  heard.clear()
  assert.deepEqual(heard.all(), [])
})

test('who is talking is not a step of the call', () => {
  assert.ok(isCallStep('ringing') && isCallStep('ended'))
  for (const what of ['voice', 'voice_left', 'toString', undefined]) assert.ok(!isCallStep(what))
})
