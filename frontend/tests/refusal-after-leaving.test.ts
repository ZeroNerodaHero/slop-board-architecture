import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

import './alias.ts'

const { awayOf, closeLeft, frontAtom, groupPageUp, nameGroup, pageErrorOf, pageRefusalOf, tellAfterLeaving, tellPageError, waitingAtom } = await import('../src/infra/refusal-told.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const refused = (what: string) => ({ whats: [what], whys: ['not allowed'], alone: true })
const told = () => store.get(waitingAtom).map((one) => ('unsaved' in one ? [one.group, one.title, one.unsaved.whats.join()] : [one.group, one.error]))

afterEach(() => store.set(waitingAtom, []))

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

const drawn = () => {
  const front = store.get(frontAtom)
  return [pageErrorOf(front, 'garden'), pageRefusalOf(front, 'garden')?.unsaved.whats.join() ?? '', awayOf(front)?.group ?? '']
}

const onGarden = () => {
  nameGroup('moss', 'moss')
  return groupPageUp('garden')
}

const TELLS = {
  'the error of the page': [() => tellPageError('garden', 'broke'), () => tellPageError('garden', ''), ['broke', '', '']],
  'its own refusal': [() => tellAfterLeaving('garden', refused('badge')), () => closeLeft('garden'), ['', 'badge', '']],
  'a refusal of another group': [() => tellAfterLeaving('moss', refused('about')), () => closeLeft('moss'), ['', '', 'moss']]
} as const

for (const [one, [tell, close, shown]] of Object.entries(TELLS))
  for (const [two, [tellNext, closeNext, shownNext]] of Object.entries(TELLS))
    if (one !== two)
      test(`${one}, then ${two}: one at a time, in the order they came`, () => {
        const down = onGarden()
        tell()
        tellNext()
        assert.deepEqual(drawn(), shown)
        close()
        assert.deepEqual(drawn(), shownNext)
        closeNext()
        assert.deepEqual(drawn(), ['', '', ''])
        down()
      })

test('an error of a page that is not drawn holds nothing up, and does not take the place of what is told', () => {
  nameGroup('moss', 'moss')
  tellPageError('garden', 'broke')
  tellAfterLeaving('moss', refused('about'))
  assert.deepEqual(drawn(), ['', '', 'moss'])
  const down = groupPageUp('garden')
  assert.deepEqual(drawn(), ['', '', 'moss'])
  closeLeft('moss')
  assert.deepEqual(drawn(), ['broke', '', ''])
  tellPageError('garden', '')
  down()
})

test('a second error of the page takes the place of the first', () => {
  const down = onGarden()
  tellPageError('garden', 'broke')
  tellAfterLeaving('moss', refused('about'))
  tellPageError('garden', 'broke again')
  assert.deepEqual(drawn(), ['broke again', '', ''])
  tellPageError('garden', '')
  assert.deepEqual(drawn(), ['', '', 'moss'])
  down()
})
