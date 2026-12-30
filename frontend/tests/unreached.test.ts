import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

const { plainWords } = await import('../src/infra/unreached.ts')
const { uploadError } = await import('../src/infra/upload.ts')

const WORDLESS: [string, number[]][] = [
  ['too many tries', [429]],
  [WORDS, [502, 503, 504, 520, 521, 522, 523, 524]],
  ['too big', [413]],
  ['the server said no', [400, 401, 403, 404, 405, 409, 422, 451, 499]],
  ['server trouble', [500, 501, 505, 519, 525, 526, 530, 200, 204, 304]]
]

for (const [words, statuses] of WORDLESS)
  test(`an answer without words reads "${words}" at ${statuses.join(', ')}, and the error keeps its own text`, () => {
    for (const status of statuses) {
      const err = new ApiError(`http ${status}`, status)
      assert.deepEqual([messageOf(err), uploadError(err), notPublished(err)], [words, words, `not published: ${words}`], String(status))
      assert.deepEqual([err.message, err.status], [`http ${status}`, status])
      assert.deepEqual([messageOf(new Error(`http ${status}`)), plainWords(String(status))], [words, words])
    }
  })

test('words of the server or the caller stay as they are, whatever the status', () => {
  for (const own of ['link not shown: open the window again', 'video too big. 10 mb at most', 'too many tries. wait 15 minutes', 'not allowed', 'http 502 from the shop', 'saw http 502', '404 cats'])
    for (const status of [0, 400, 413, 429, 500, 502]) assert.equal(messageOf(new ApiError(own, status)), own)
})

const answering = async (status: number, body: string, type: string, ask: () => Promise<unknown>) => {
  const real = globalThis.fetch
  globalThis.fetch = async () => new Response(body, { status, headers: { 'content-type': type } })
  try {
    return await ask().then(() => null, messageOf)
  } finally {
    globalThis.fetch = real
  }
}

test('a real answer: an html page or an empty body is told in plain words, and json words win', async () => {
  const { api } = await import('../src/infra/api.ts')
  const join = () => api.joinGroup('garden')
  for (const body of ['<h1>Bad gateway</h1>', '']) {
    assert.equal(await answering(502, body, 'text/html', join), WORDS)
    assert.equal(await answering(429, body, 'text/html', join), 'too many tries')
    assert.equal(await answering(403, body, 'text/html', join), 'the server said no')
  }
  assert.equal(await answering(429, '{"error":"too many tries. wait a minute"}', 'application/json', join), 'too many tries. wait a minute')
})

test('a 200 that is not json is server trouble', async () => {
  const { api } = await import('../src/infra/api.ts')
  assert.equal(await answering(200, '<h1>hello</h1>', 'text/html', api.health), 'server trouble')
})

test('no chat notice is cut at eight words, whatever the answer without words', () => {
  const dms = readFileSync(new URL('../src/infra/atoms/dm-atoms.ts', import.meta.url), 'utf8')
  const chat = readFileSync(new URL('../src/infra/atoms/chat-atoms.ts', import.meta.url), 'utf8')
  const told = [...`${dms}${chat}`.matchAll(/how(?:Dm)?Notice\(`([^`$]*)\$\{(?:messageOf\(err\)|why)\}`\)/g)].map(([, before]) => before)
  assert.deepEqual([...new Set(told)].sort(), ['chat not loaded: ', 'lines not loaded: ', 'not deleted: '])
  for (const before of ['', ...told])
    for (const [words, statuses] of WORDLESS)
      for (const status of statuses) {
        const line = `${before}${messageOf(new ApiError(`http ${status}`, status))}`
        assert.equal(line, `${before}${words}`)
        assert.equal(clampWords(line), line)
      }
})
