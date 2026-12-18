import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

Object.assign(globalThis, { location: new URL('https://nodentity.test/') })

const { ApiError, isMissingPage } = await import('../src/infra/api.ts')

test('only a 404 means the page is missing', () => {
  assert.equal(isMissingPage(new ApiError('not found', 404)), true)
})

test('other errors are failures, not empty pages', () => {
  for (const status of [400, 401, 403, 429, 500, 503]) assert.equal(isMissingPage(new ApiError(`http ${status}`, status)), false)
  assert.equal(isMissingPage(new TypeError('Failed to fetch')), false)
  assert.equal(isMissingPage(null), false)
})
