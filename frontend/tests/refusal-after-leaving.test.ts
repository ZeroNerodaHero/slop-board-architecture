import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

import './alias.ts'

const { closeLeft, groupPageUp, nameGroup, leftRefusalsAtom, tellAfterLeaving } = await import('../src/infra/refusal-told.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const refused = (what: string) => ({ whats: [what], whys: ['not allowed'], alone: true })
const told = () => store.get(leftRefusalsAtom).map(({ group, title, unsaved }) => [group, title, unsaved.whats.join()])

afterEach(() => store.set(leftRefusalsAtom, []))

test('a refusal is for the page of the group while that page is there', () => {
  const down = groupPageUp('moss')
  tellAfterLeaving('moss', refused('about'))
  assert.deepEqual(told(), [['moss', null, 'about']])
  closeLeft('moss')
  down()
  assert.deepEqual(told(), [])
})

test('a refusal is told with the name the page last had once the page is gone', () => {
  const down = groupPageUp('moss-2')
  nameGroup('moss-2', 'moss')
  nameGroup('moss-2', 'moss garden')
  down()
  tellAfterLeaving('moss-2', refused('about'))
  assert.deepEqual(told(), [['moss-2', 'moss garden', 'about']])
})

test('a refusal nobody closed goes along with its name when the page goes', () => {
  nameGroup('moss', 'moss')
  const down = groupPageUp('moss')
  tellAfterLeaving('moss', refused('about'))
  down()
  assert.deepEqual(told(), [['moss', 'moss', 'about']])
})

test('a refusal of one group is never that of the group whose page is there', () => {
  nameGroup('moss', 'moss')
  groupPageUp('moss')()
  const down = groupPageUp('garden')
  tellAfterLeaving('moss', refused('about'))
  tellAfterLeaving('garden', refused('badge'))
  assert.deepEqual(told(), [['moss', 'moss', 'about'], ['garden', null, 'badge']])
  closeLeft('moss')
  assert.deepEqual(told(), [['garden', null, 'badge']])
  down()
})

test('the page of one group going late does not take down the page after it', () => {
  const moss = groupPageUp('moss')
  const garden = groupPageUp('garden')
  moss()
  tellAfterLeaving('garden', refused('about'))
  assert.deepEqual(told(), [['garden', null, 'about']])
  garden()
})

test('a refusal told with the name stays that one when the page comes back', () => {
  nameGroup('moss', 'moss')
  tellAfterLeaving('moss', refused('about'))
  const down = groupPageUp('moss')
  tellAfterLeaving('moss', refused('badge'))
  assert.deepEqual(told(), [['moss', 'moss', 'about,badge']])
  down()
})

test('the next account is told nothing', () => {
  store.set(meAtom, 'ann')
  tellAfterLeaving('moss', refused('about'))
  store.set(meAtom, 'pal1')
  assert.deepEqual(told(), [])
  store.set(meAtom, undefined)
})
