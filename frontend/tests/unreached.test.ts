import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

Object.assign(globalThis, { location: new URL('https://nodentity.test/') })

const { ApiError, messageOf } = await import('../src/infra/api.ts')
const { NoAnswer } = await import('../src/infra/ask-beside.ts')
const { clampWords } = await import('../src/infra/composer-state.ts')
const { isChunkLoadError } = await import('../src/infra/chunk-reload.ts')
const { notPublished } = await import('../src/infra/about-finish.ts')

const WORDS = 'could not reach the server'
const TEXTS = ['Failed to fetch', 'Failed to fetch (nodentity.test)', 'Load failed', 'NetworkError when attempting to fetch resource.', 'network error']

for (const text of TEXTS)
  test(`"${text}" is read as plain words, and the error keeps its own text`, () => {
    const lost = new TypeError(text)
    assert.equal(messageOf(lost), WORDS)
    assert.equal(notPublished(lost), `not published: ${WORDS}`)
    assert.equal(lost.message, text)
  })

test('a stopped request does not say the server is out of reach', () => {
  const stopped = [
    new DOMException('The user aborted a request.', 'AbortError'),
    new DOMException('Fetch is aborted', 'AbortError'),
    new DOMException('signal timed out', 'TimeoutError'),
    new TypeError('cancelled'),
    new NoAnswer()
  ]
  for (const err of stopped) assert.equal(messageOf(err), err.message)
})

test('every other reason is read as it is', () => {
  for (const err of [new ApiError('slow down', 429), new ApiError('Load failed', 500), new Error('Failed to fetch'), new TypeError('x is not a function')]) assert.equal(messageOf(err), err.message)
  assert.equal(messageOf('Failed to fetch'), 'Failed to fetch')
})

test('a missing file of an old version is not a server out of reach', () => {
  const gone = new TypeError('Failed to fetch dynamically imported module: https://nodentity.test/assets/old.js')
  assert.equal(messageOf(gone), gone.message)
  assert.ok(isChunkLoadError(gone))
})

test('the chat lines keep their last word', () => {
  for (const before of ['chat not loaded', 'lines not loaded', 'not deleted']) {
    const line = `${before}: ${messageOf(new TypeError('Load failed'))}`
    assert.equal(clampWords(line), line)
  }
})
