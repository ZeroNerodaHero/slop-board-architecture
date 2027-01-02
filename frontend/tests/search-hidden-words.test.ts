import assert from 'node:assert/strict'
import { test } from 'node:test'

import { setStage } from './fake-page.ts'

await setStage([[/app\/board\/prefs\.tsx$/, `export const useFilters = () => ({ filters: { words: ['rotten'] }, ready: true }); export const useEarlyFilters = useFilters`]], '/')

const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { MemoryRouter } = await import('react-router-dom')
const { SearchResults } = await import('../src/app/search/SearchResults.tsx')

const none = { items: [], more: false }
const thread = (slug: string, more: object) => ({ board: 'tech', hue: 10, slug, subject: 'apple pie', archived: false, at: 1, line: null, ...more })
const shown = (threads: ReturnType<typeof thread>[]) => {
  const found = { words: 'apple', board: null, boards: none, threads: { items: threads, more: false }, groups: none, people: none }
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SearchResults, { found })))
  return [...html.matchAll(/href="\/board\/tech\/(\w+)["#?]/g)].map((link) => link[1])
}

test('a thread found by its title is left out for a hidden word in its first text, as on its board', () => {
  assert.deepEqual(shown([thread('bad', { excerpt: 'a **Rotten** core' }), thread('good', { excerpt: 'a good core' })]), ['good'])
})

test('a thread found by its text is left out for a hidden word that its line does not reach', () => {
  assert.deepEqual(shown([thread('bad', { line: '…long after it an apple', excerpt: 'rotten words first' }), thread('good', { line: 'an apple', excerpt: 'an apple' })]), ['good'])
})

test('only words a reader sees count, as on the board', () => {
  assert.deepEqual(shown([thread('split', { excerpt: 'a *rot*ten core' }), thread('marked', { excerpt: 'a *rotten* core' }), thread('link', { excerpt: 'a [good link](https://example.com/rotten) here' })]), ['split'])
})

test('a thread without its first text is judged by its title and its line', () => {
  assert.deepEqual(shown([thread('archived', { archived: true, excerpt: null }), thread('older', {}), thread('titled', { subject: 'rotten apple', excerpt: null }), thread('lined', { line: 'a rotten apple' })]), ['archived', 'older'])
})

test('the words a card shows count too, also of an archived thread', () => {
  const far = `${'some words '.repeat(20)}rotten`
  assert.deepEqual(shown([thread('late', { text: far, excerpt: 'some words' }), thread('archived', { archived: true, excerpt: null, text: 'rotten' }), thread('good', { text: 'fine' })]), ['good'])
})
