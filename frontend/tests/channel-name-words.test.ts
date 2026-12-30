import assert from 'node:assert/strict'
import { test } from 'node:test'

import { setStage } from './fake-page.ts'

await setStage([], '/')
const { channelNameFault, shortNameFault } = await import('../src/app/explore/room-parts.tsx')

const channels = [{ name: 'music' }] as Parameters<typeof channelNameFault>[1]

test('every reason the page gives for a channel name has short words', () => {
  assert.equal(shortNameFault(channelNameFault('around', channels)), 'reserved word')
  assert.equal(shortNameFault(channelNameFault('music', channels)), 'name taken')
  assert.equal(shortNameFault(channelNameFault('', channels)), 'needs a name')
  assert.equal(shortNameFault(channelNameFault('garden', channels)), '')
})

test('the refusals of the server for a name have the same short words, others stay as they are', () => {
  assert.equal(shortNameFault('that name is reserved'), 'reserved word')
  assert.equal(shortNameFault('name taken'), 'name taken')
  assert.equal(shortNameFault('bad name. use a-z 0-9 _ - (1 to 32)'), 'needs a name')
  assert.equal(shortNameFault('no such channel'), 'no such channel')
})
