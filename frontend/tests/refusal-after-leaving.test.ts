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

const { refusalWords, undone, withMore } = await import('../src/infra/unsaved.ts')
const { Unknown } = await import('../src/infra/press.ts')
const not = (doing: string, what: string | undefined, why = 'no answer') => undone(doing, what, new Error(why))

test('a press that is not done is told as today on the page of its group, and by name on another one', () => {
  assert.deepEqual(refusalWords(not('kicked', 'fo3'), false), { text: 'not kicked: no answer' })
  assert.deepEqual(refusalWords(not('kicked', 'fo3'), true), { text: 'not kicked: no answer', lead: 'fo3 not kicked' })
  assert.deepEqual(refusalWords(not('saved', 'nsfw'), true), { text: 'not saved: no answer', lead: 'nsfw not saved' })
  assert.deepEqual(refusalWords(not('saved', undefined), true), { text: 'not saved: no answer', lead: 'not saved' })
})

test('a join or a leave nobody can know the end of is told without a verdict, a known one with it', () => {
  const cut = new Error('no answer')
  for (const [doing, asks] of [['joined', 'join'], ['left', 'leave']] as const) {
    assert.deepEqual(refusalWords(undone(doing, undefined, cut, asks), false), { text: `${asks} group: no answer` })
    assert.deepEqual(refusalWords(undone(doing, undefined, cut, asks), true), { text: `${asks} group: no answer`, lead: asks })
  }
  assert.deepEqual(refusalWords(withMore(undone('joined', undefined, cut, 'join'), not('left', undefined)), true), { text: 'join group and not left: no answer', lead: 'join and not left' })
})

test('a press nobody can know the end of names what was tried, alone, beside another and in a row', () => {
  const tried = (tries: string, why = 'no answer') => undone('kicked', 'fo3', new Unknown(tries, new Error(why)))
  const left = undone('left', undefined, new Error('no answer'), 'leave')
  assert.deepEqual(refusalWords(withMore(left, tried('kick pal1')), true), { text: 'leave group and kick pal1: no answer', lead: 'leave and kick pal1' })
  const kick = tried('kick fo3')
  assert.deepEqual(refusalWords(kick, false), { text: 'kick fo3: no answer' })
  assert.deepEqual(refusalWords(kick, true), { text: 'kick fo3: no answer', lead: 'kick fo3' })
  assert.deepEqual(refusalWords(withMore(kick, tried('ban pal1')), false), { text: 'kick fo3 and ban pal1: no answer' })
  assert.deepEqual(refusalWords(withMore(kick, not('banned', 'pal1')), true), { text: 'kick fo3 and not banned: no answer', lead: 'kick fo3 and pal1 not banned' })
  const three = withMore(withMore(kick, not('banned', 'pal1', 'not allowed')), tried('kick pal2'))
  assert.deepEqual(refusalWords(three, true), { text: '3 changes: no answer, not allowed', lead: '3 changes' })
  assert.deepEqual(refusalWords(three, false), { text: '3 changes: no answer, not allowed' })
})

test('what a press says itself is not said twice', () => {
  assert.deepEqual(refusalWords(not('saved', 'timeout of pal1', 'not lifted: no answer'), true), { text: 'not lifted: no answer', lead: 'timeout of pal1 not lifted' })
})

test('two presses are both named, more of them are changes', () => {
  const two = withMore(not('kicked', 'fo3'), not('banned', 'pal1', 'not allowed'))
  assert.deepEqual(refusalWords(two, true), { text: 'not kicked and not banned: no answer, not allowed', lead: 'fo3 not kicked and pal1 not banned' })
  assert.deepEqual(refusalWords(withMore(two, not('saved', 'nsfw')), true), { text: 'not saved: no answer, not allowed', what: 'changes' })
  assert.deepEqual(refusalWords(refused('about'), true), { text: 'not saved: not allowed', what: 'about' })
})

test('a field and a press of one group are two notices, in the order they came, on its page and after it', () => {
  const words = () => {
    const front = store.get(frontAtom)
    const one = pageRefusalOf(front, 'garden') ?? awayOf(front)
    return one && refusalWords(one.unsaved, one.title !== null).text
  }
  for (const leaves of [false, true])
    for (const pressFirst of [false, true]) {
      nameGroup('garden', 'garden')
      const down = groupPageUp('garden')
      const tells = [() => tellAfterLeaving('garden', refused('about')), () => tellAfterLeaving('garden', not('kicked', 'fo3'))]
      const closes = [() => closeLeft('garden'), () => closeLeft('garden', true)]
      const says = ['not saved: not allowed', 'not kicked: no answer']
      const [first, second] = pressFirst ? [1, 0] : [0, 1]
      tells[first]!()
      tells[second]!()
      if (leaves) down()
      assert.equal(words(), says[first])
      closes[first]!()
      assert.equal(words(), says[second])
      closes[second]!()
      assert.equal(words(), null)
      if (!leaves) down()
    }
})
