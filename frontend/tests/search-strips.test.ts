import assert from 'node:assert/strict'
import { test } from 'node:test'

import { setStage } from './fake-page.ts'

await setStage([[/app\/board\/prefs\.tsx$/, `export const useFilters = () => ({ filters: { words: [] }, ready: true }); export const useEarlyFilters = useFilters`]], '/')

const { QueryClientProvider } = await import('@tanstack/react-query')
const { Provider } = await import('jotai')
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { MemoryRouter } = await import('react-router-dom')
const { SearchResults } = await import('../src/app/search/SearchResults.tsx')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { markFoundGroup, markFoundPerson } = await import('../src/infra/site-search.ts')
const { store } = await import('../src/infra/store.ts')

const kind = <T>(items: T[], total?: number) => ({ items, more: total !== undefined, ...(total && { total }) })
const thread = (i: number) => ({ board: 'tech', hue: 10, slug: `t${i}`, subject: 'apple pie', archived: false, at: 1, line: null })
const person = (name: string, following: boolean, added_you?: boolean) => ({ name, avatar: null, verified: true, oauth_verified: false, following, added_you })
const group = (name: string, more: object = {}) => ({ name, slug: name, title: name, tag: 7, color: '#5865f2', icon: null, mine: false, members: 1, line: 'about', ...more })
const board = { slug: 'apples', title: 'apples', hue: 10 }
const none = { words: 'apple', board: null, boards: kind([]), threads: kind([]), groups: kind([]), people: kind([]) }
const draw = (found: object) =>
  renderToStaticMarkup(
    createElement(QueryClientProvider, { client: queryClient }, createElement(Provider, { store }, createElement(MemoryRouter, null, createElement(SearchResults, { found: { ...none, ...found } as never }))))
  )
const order = (html: string) => [...html.matchAll(/data-card="(\w+)"|data-found="(people|groups|boards)"/g)].map((one) => one[1] ?? one[2]).join(' ')
const states = (html: string) => [...html.matchAll(/data-friend="(\w+)"/g)].map((one) => one[1]).join(' ')
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

const people = kind([person('apple1', true, true), person('apple2', true, false), person('apple3', false, true), person('apple4', false, false)])
const groups = kind([group('apples1'), group('apples2', { mine: true, members: 1200 })])

store.set(meAtom, 'ann')

test('people come after thread 1, groups after 3, boards after 5, or all after the last one', () => {
  const at = (count: number) => order(draw({ threads: kind(Array.from({ length: count }, (_, i) => thread(i))), people, groups, boards: kind([board]) }))
  assert.equal(at(0), 'people groups boards')
  assert.equal(at(1), 'lone people groups boards')
  assert.equal(at(2), 'wide people wide groups boards')
  assert.equal(at(3), 'wide people half half groups boards')
  assert.equal(at(5), 'wide people half half groups mini mini boards')
  assert.equal(at(7), 'wide people half half groups mini mini boards mini mini')
})

test('only threads leave no place for the others', () => {
  assert.equal(order(draw({ board: 'tech', threads: kind([thread(0), thread(1), thread(2)]) })), 'wide half half')
  assert.match(plain(draw({})), /nothing found/)
})

test('all four friend states have their word, and none says follow', () => {
  const html = draw({ people })
  assert.equal(states(html), 'friends sent asked none')
  assert.deepEqual([/ 1 friend /, / 2 request sent/, / 3 accept/, / 4 add friend/].map((words) => words.test(plain(html))), [true, true, true, true])
  assert.doesNotMatch(html.replace(/data-[\w-]+="[^"]*"/g, ''), /follow/i)
  assert.equal((html.match(/<button/g) ?? []).length, 3, 'a friend has no button')
})

test('an answer from before the server says who added you claims nothing', () => {
  assert.equal(states(draw({ people: kind([person('apple1', true), person('apple2', false)]) })), 'added unknown')
})

test('your own name has no friend button', () => {
  const html = draw({ people: kind([person('ann', false, false)]) })
  assert.equal(states(html), 'you')
  assert.doesNotMatch(html, /<button/)
})

test('how many more there are is shown only when the server says so', () => {
  assert.match(plain(draw({ people: { ...people, more: true, total: 9 } })), /\+5/)
  assert.doesNotMatch(plain(draw({ people })), /\+/)
  assert.doesNotMatch(plain(draw({ people: { ...people, more: true } })), /\+/)
})

test('a group says its number, its members and that you are in it', () => {
  const html = draw({ groups })
  assert.match(plain(html), /#0007 · 1 member /)
  assert.match(plain(html), /#0007 · 1.2k members/)
  assert.equal((html.match(/data-in=""/g) ?? []).length, 1)
})

test('a change is kept in every stored answer', () => {
  type Page = { people: typeof people; groups: { items: { mine: boolean; members?: number }[] } }
  const keys = [
    ['search-all', null, 'apple'],
    ['search-all', null, 'apples']
  ]
  const uncounted = group('apples3', { members: undefined })
  for (const queryKey of keys) queryClient.setQueryData(queryKey, { pages: [{ ...none, people, groups: kind([...groups.items, uncounted]) }], pageParams: [null] })
  const pages = () => keys.map((queryKey) => queryClient.getQueryData<{ pages: Page[] }>(queryKey)!.pages[0]!)
  markFoundPerson('apple4', true)
  markFoundGroup('apples1', true)
  for (const page of pages()) {
    assert.deepEqual(page.people.items.map((one) => one.following), [true, true, false, true])
    assert.deepEqual(page.groups.items.map((one) => one.mine), [true, true, false])
    assert.deepEqual(page.groups.items.map((one) => one.members), [2, 1200, undefined])
  }
  markFoundGroup('apples1', true)
  markFoundGroup('apples3', true)
  for (const page of pages()) {
    assert.deepEqual(page.groups.items.map((one) => one.mine), [true, true, true])
    assert.deepEqual(page.groups.items.map((one) => one.members), [2, 1200, undefined])
  }
  queryClient.clear()
})
