import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'

import './alias.ts'
import type { Unsaved } from '../src/infra/unsaved.ts'
import { startClock } from './clock.ts'

const { awayOf, closeTold, frontAtom, groupPageUp, nameGroup, pageErrorOf, pageRefusalOf, tellAfterLeaving, tellPageError, waitingAtom } = await import('../src/infra/refusal-told.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const closeFirst = (group: string) => {
  const one = store.get(waitingAtom).find((one) => one.group === group && 'unsaved' in one)
  if (one && 'unsaved' in one) closeTold(one.id)
}
const refused = (what: string) => ({ whats: [what], whys: ['not allowed'], alone: true })
const told = () => store.get(waitingAtom).map((one) => ('unsaved' in one ? [one.group, one.title, one.unsaved.whats.join()] : [one.group, one.error]))

startClock()
const GATHER_MS = 300
const passes = (ms = GATHER_MS) => mock.timers.tick(ms)
const tellsAlone = (group: string, unsaved: Parameters<typeof tellAfterLeaving>[1]) => {
  tellAfterLeaving(group, unsaved)
  passes()
}

afterEach(() => {
  store.set(waitingAtom, [])
  passes()
})

test('a refusal is for the page of the group while that page is there', () => {
  const down = groupPageUp('moss')
  tellAfterLeaving('moss', refused('about'))
  assert.deepEqual(told(), [['moss', null, 'about']])
  closeFirst('moss')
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
  closeFirst('moss')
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
  tellsAlone('moss', refused('about'))
  const down = groupPageUp('moss')
  tellsAlone('moss', refused('badge'))
  assert.deepEqual(told(), [['moss', 'moss', 'about'], ['moss', null, 'badge']])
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
  passes()
  const front = store.get(frontAtom)
  return [pageErrorOf(front, 'garden')?.error ?? '', pageRefusalOf(front, 'garden')?.unsaved.whats.join() ?? '', awayOf(front)?.group ?? '']
}

const onGarden = () => {
  nameGroup('moss', 'moss')
  return groupPageUp('garden')
}

const TELLS = {
  'the error of the page': [() => tellPageError('garden', 'broke'), () => tellPageError('garden', ''), ['broke', '', '']],
  'its own refusal': [() => tellAfterLeaving('garden', refused('badge')), () => closeFirst('garden'), ['', 'badge', '']],
  'a refusal of another group': [() => tellAfterLeaving('moss', refused('about')), () => closeFirst('moss'), ['', '', 'moss']]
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
  closeFirst('moss')
  assert.deepEqual(drawn(), ['broke', '', ''])
  tellPageError('garden', '')
  down()
})

const closePageError = () => closeTold(pageErrorOf(store.get(frontAtom), 'garden')!.id)
test('of the errors of the page that come while one is up only the newest comes after it, and the open one keeps its words', () => {
  const down = onGarden()
  tellPageError('garden', 'broke')
  const up = store.get(frontAtom)
  tellAfterLeaving('moss', refused('about'))
  tellPageError('garden', 'broke again')
  tellPageError('garden', 'and again')
  assert.equal(store.get(frontAtom), up)
  closePageError()
  assert.deepEqual(drawn(), ['', '', 'moss'])
  closeFirst('moss')
  assert.deepEqual(drawn(), ['and again', '', ''])
  closePageError()
  assert.deepEqual(drawn(), ['', '', ''])
  down()
})

for (const between of [false, true])
  for (const [what, words, after] of [
    ['a newer one', ['broke again'], 'broke again'],
    ['two newer ones', ['broke again', 'and again'], 'and again'],
    ['a newer one, then the words of the open one', ['broke again', 'broke'], 'broke again'],
    ['a newer one twice', ['broke again', 'broke again'], 'broke again'],
    ['the words of the open one', ['broke'], '']
  ] as const)
    test(`an error of the page is up and ${what} come${between ? ', a refusal of another group between them' : ''}: ${after ? 'one more notice' : 'none more'}`, () => {
      const down = onGarden()
      tellPageError('garden', 'broke')
      const up = store.get(frontAtom)
      if (between) tellsAlone('moss', refused('about'))
      for (const error of words) tellPageError('garden', error)
      assert.equal(store.get(frontAtom), up)
      closePageError()
      if (between) {
        assert.deepEqual(drawn(), ['', '', 'moss'])
        closeFirst('moss')
      }
      assert.deepEqual(drawn(), [after, '', ''])
      if (after) closePageError()
      assert.deepEqual(drawn(), ['', '', ''])
      down()
    })

test('the newest error of the page stands where the waiting one stood', () => {
  const down = onGarden()
  tellPageError('garden', 'broke')
  tellPageError('garden', 'broke again')
  tellsAlone('moss', refused('about'))
  tellPageError('garden', 'and again')
  closePageError()
  assert.deepEqual(drawn(), ['and again', '', ''])
  closePageError()
  assert.deepEqual(drawn(), ['', '', 'moss'])
  closeFirst('moss')
  down()
})

test('an error of the page is up at once, and the same words are not told twice in a row', () => {
  const down = onGarden()
  tellPageError('garden', 'broke')
  assert.equal(pageErrorOf(store.get(frontAtom), 'garden')?.error, 'broke')
  tellPageError('garden', 'broke')
  closePageError()
  assert.equal(store.get(frontAtom), null)
  down()
})

test('an error of the page that was not up yet gives its place to a newer one', () => {
  const down = onGarden()
  tellsAlone('garden', refused('about'))
  tellPageError('garden', 'broke')
  tellPageError('garden', 'broke again')
  closeFirst('garden')
  assert.deepEqual(drawn(), ['broke again', '', ''])
  closePageError()
  assert.deepEqual(drawn(), ['', '', ''])
  down()
})

test('a press or the page going clears every error of the page, and nothing else', () => {
  const down = onGarden()
  tellPageError('garden', 'broke')
  tellPageError('garden', 'broke again')
  tellAfterLeaving('garden', refused('about'))
  tellPageError('garden', '')
  assert.deepEqual(drawn(), ['', 'about', ''])
  down()
})

const { inPartOrder, namedByChannel, refusalWords, undone, withMore } = await import('../src/infra/unsaved.ts')
const { Unknown } = await import('../src/infra/press.ts')
const not = (doing: string, what: string | undefined, why = 'no answer') => undone(doing, what, new Error(why))

test('a press that is not done is told as today on the page of its group, and by name on another one', () => {
  assert.deepEqual(refusalWords(not('kicked', 'fo3'), false), { text: 'not kicked: no answer' })
  assert.deepEqual(refusalWords(not('kicked', 'fo3'), true), { text: 'not kicked: no answer', lead: 'fo3 not kicked' })
  assert.deepEqual(refusalWords(not('saved', 'nsfw'), true), { text: 'not saved: no answer', lead: 'nsfw not saved' })
  assert.deepEqual(refusalWords(not('saved', undefined), true), { text: 'not saved: no answer', lead: 'not saved' })
})

test('a join or a leave nobody can know the end of is told without a verdict', () => {
  const cut = new Error('no answer')
  for (const [doing, asks] of [['joined', 'join'], ['left', 'leave']] as const) {
    assert.deepEqual(refusalWords(undone(doing, undefined, cut, asks), false), { text: `${asks} group: no answer` })
    assert.deepEqual(refusalWords(undone(doing, undefined, cut, asks), true), { text: `${asks} group: no answer`, lead: asks })
  }
})

test('a press nobody can know the end of names what was tried, alone, beside another and in a row', () => {
  const tried = (tries: string, why = 'no answer') => undone('kicked', 'fo3', new Unknown(tries, new Error(why)))
  const left = undone('left', undefined, new Error('no answer'), 'leave')
  assert.deepEqual(refusalWords(withMore(left, tried('kick pal1')), true), { text: 'leave group and kick pal1: no answer', lead: 'leave and kick pal1' })
  const kick = tried('kick fo3')
  assert.deepEqual(refusalWords(kick, false), { text: 'kick fo3: no answer' })
  assert.deepEqual(refusalWords(kick, true), { text: 'kick fo3: no answer', lead: 'kick fo3' })
  assert.deepEqual(refusalWords(withMore(kick, tried('ban pal1')), false), { text: 'kick fo3 and ban pal1: no answer' })
  const three = withMore(withMore(kick, tried('ban pal1', 'server trouble')), tried('kick pal2'))
  assert.deepEqual(refusalWords(three, true), { text: '3 changes: no answer, server trouble', lead: '3 changes' })
  assert.deepEqual(refusalWords(three, false), { text: '3 changes: no answer, server trouble' })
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

test('a press that names itself on its own page does so alone and beside its like, and beside another press the notice reads as before', () => {
  const save = (what: string, why = 'no answer') => undone('saved', what, new Error(why), undefined, true)
  const one = save('#music about')
  const two = withMore(one, save('#songs name', 'name taken'))
  assert.deepEqual(refusalWords(one, false), { text: 'not saved: no answer', lead: '#music about not saved' })
  assert.deepEqual(refusalWords(one, true), refusalWords(one, false))
  assert.deepEqual(refusalWords(two, false), { text: 'not saved: no answer; name taken', lead: '#music about not saved and #songs name not saved' })
  assert.deepEqual(refusalWords(withMore(two, save('#talk about')), false), { text: 'not saved: no answer; name taken; no answer', lead: '#music about not saved, #songs name not saved and #talk about not saved' })
  assert.deepEqual(refusalWords(withMore(one, not('kicked', 'fo3')), false), { text: 'not saved and not kicked: no answer' })
  assert.deepEqual(refusalWords(withMore(one, not('kicked', 'fo3')), true), { text: 'not saved and not kicked: no answer', lead: '#music about not saved and fo3 not kicked' })
})

test('a later save of a channel takes away the reason of an older one that sent the same fields, whichever is told first', () => {
  const save = (channel: string, why: string, n: number, ...fields: string[]) => undone('saved', fields.length > 1 ? channel : `${channel} ${fields[0]}`, new Error(why), undefined, true, { n, fields, left: fields })
  const words = (...all: ReturnType<typeof save>[]) => refusalWords(all.reduce((now, next) => withMore(now, next)), true)
  const [older, newer] = [save('#music', 'server error', 1, 'name'), save('#music', 'name taken', 2, 'name')]
  for (const both of [[older, newer], [newer, older]]) {
    assert.deepEqual(words(...both), { text: 'not saved: name taken', lead: '#music name not saved' })
    assert.deepEqual(words(...both, save('#songs', 'too long', 3, 'name')), { text: 'not saved: name taken; too long', lead: '#music name not saved and #songs name not saved' })
    assert.deepEqual(words(...both, not('kicked', 'fo3')), { text: 'not saved and not kicked: name taken, no answer', lead: '#music name not saved and fo3 not kicked' })
    assert.deepEqual(words(both[0]!, not('kicked', 'fo3'), both[1]!).text.split(': ')[1]!.split(', ').sort(), ['name taken', 'no answer'])
    assert.deepEqual(words(not('kicked', 'fo3'), ...both), { text: 'not kicked and not saved: no answer, name taken', lead: 'fo3 not kicked and #music name not saved' })
  }
  assert.deepEqual(words(save('#music', 'server error', 1, 'name'), save('#music', 'not allowed', 2, 'name', 'about')), { text: 'not saved: not allowed', lead: '#music not saved' })
  assert.deepEqual(words(save('#music', 'server error', 1, 'name', 'about'), save('#music', 'not allowed', 2, 'name')), { text: 'not saved: server error, not allowed', lead: '#music not saved' })
  const partly = undone('saved', '#music about', new Error('changed somewhere else'), undefined, true, { n: 2, fields: ['name', 'about'], left: ['about'] })
  assert.deepEqual(words(older, partly), { text: 'not saved: changed somewhere else', lead: '#music about not saved' })
  assert.deepEqual(words(save('#music', 'server error', 1, 'name', 'about'), newer, save('#music', 'too long', 3, 'about')), { text: 'not saved: too long, name taken', lead: '#music about and name not saved' })
  assert.deepEqual(words(save('#music', 'too long', 1, 'about'), save('#music', 'not allowed', 2, 'name')), { text: 'not saved: too long, not allowed', lead: '#music about and name not saved' })
})

test('two saves of one channel name it once, with both parts, whichever was refused first, and a delete beside them stands alone', () => {
  const save = (what: string, doing = 'saved') => undone(doing, what, new Error('no answer'), undefined, true)
  const lead = (...all: ReturnType<typeof save>[]) => refusalWords(all.reduce((now, next) => withMore(now, next)), false).lead
  assert.equal(lead(save('#music about'), save('#music name')), '#music about and name not saved')
  assert.equal(lead(save('#music about'), save('#music name'), save('#music about')), '#music about and name not saved')
  assert.equal(lead(save('music about'), save('music name')), 'music about and name not saved')
  assert.equal(lead(save('#music name'), save('#music about')), '#music about and name not saved')
  assert.equal(lead(save('#music about'), save('#songs name')), '#music about not saved and #songs name not saved')
  assert.equal(lead(save('#music name'), save('#music about'), save('#music name'), save('#songs about')), '#music about and name not saved and #songs about not saved')
  assert.equal(lead(save('#music', 'deleted'), save('#music about'), save('#music name'), save('#songs')), '#music not deleted, #music about not saved, #music name not saved and #songs not saved')
  assert.equal(lead(save('#music about'), save('#songs name'), save('#music name')), '#music about and name not saved and #songs name not saved')
  assert.equal(lead(save('#music name'), save('#music', 'deleted')), '#music name not saved and #music not deleted')
})

test('fields of channels told after settings closed: one channel is named once, two are both named, more parts are changes', () => {
  const save = (channel: string, ...parts: string[]) => namedByChannel({ whats: parts.map((part) => `channel ${part}`), whys: ['not allowed'], alone: true, of: { [channel]: channel } })
  const all = (saves: ReturnType<typeof refused>[]) => saves.reduce((now, next) => withMore(now, next))
  const what = (...saves: ReturnType<typeof refused>[]) => refusalWords(all(saves), false).what
  const away = (...saves: ReturnType<typeof refused>[]) => refusalWords(all(saves), true).what
  assert.equal(what(save('#music', 'visibility', 'cooldown')), '#music visibility and cooldown')
  assert.equal(what(save('#music', 'visibility'), save('#music', 'cooldown')), '#music visibility and cooldown')
  assert.equal(what(save('#music', 'visibility', 'cooldown', 'name')), '#music changes')
  assert.equal(what(save('#music', 'cooldown'), save('#songs', 'name')), '#music cooldown not saved and #songs name')
  assert.equal(what(save('#music', 'cooldown'), save('#songs', 'visibility', 'name')), '#music cooldown not saved and #songs visibility and name')
  assert.equal(what(save('#music', 'cooldown'), refused('about')), '#music cooldown not saved and about')
  assert.equal(what(refused('about'), save('#music', 'cooldown')), 'about not saved and #music cooldown')
  assert.equal(away(save('#music', 'cooldown'), refused('about')), '#music cooldown not saved and about')
  assert.equal(away(save('#music', 'cooldown'), refused('about'), refused('color')), 'changes')
})

test('channels saved from their own windows name their parts, for one channel, for two and for three', () => {
  const save = (channel: string, title: string, what: string, why = 'not allowed') => undone('saved', `${channel} ${what}`, new Error(why), undefined, { [channel]: title })
  const words = (...saves: ReturnType<typeof save>[]) => {
    const { lead, text } = refusalWords(saves.reduce((now, next) => withMore(now, next)), false)
    return [lead, text]
  }
  const [name, about] = [save('u2', '#songs', 'name'), save('u2', '#songs', 'about', 'too long')]
  assert.deepEqual(words(name), ['#songs name not saved', 'not saved: not allowed'])
  assert.deepEqual(words(name, about), ['#songs about and name not saved', 'not saved: too long, not allowed'])
  assert.deepEqual(words(name, save('u3', '#talk', 'about', 'too long')), ['#songs name not saved and #talk about not saved', 'not saved: not allowed; too long'])
  assert.deepEqual(words(name, save('u3', '#talk', 'about'), save('u4', '#news', 'name')), ['#songs name not saved, #talk about not saved and #news name not saved', 'not saved: not allowed'])
})

test('a channel renamed between two saves that are not stored is named once, by the name it has now', () => {
  const part = (title: string, what: string) => namedByChannel({ whats: [`channel ${what}`], whys: ['not allowed'], alone: true, of: { u2: title } })
  const save = (title: string, what: string) => undone('saved', what, new Error('no answer'), undefined, { u2: title })
  const unknown = (title: string) => undone('saved', 'u2', new Unknown('save u2', new Error('no answer')), undefined, { u2: title })
  for (const away of [false, true]) {
    assert.equal(refusalWords(withMore(part('#music', 'cooldown'), part('#songs', 'visibility')), away).what, '#songs visibility and cooldown')
    for (const [first, second, says] of [['cooldown', 'visibility', 'visibility and cooldown'], ['name', 'visibility', 'visibility and name'], ['name', 'cooldown', 'cooldown and name']] as const)
      for (const both of [[first, second], [second, first]] as const) assert.equal(refusalWords(withMore(part('#music', both[0]), part('#music', both[1])), away).what, `#music ${says}`)
    assert.equal(refusalWords(withMore(save('#music', 'u2 name'), save('#music', 'u2 about')), away).lead, '#music about and name not saved')
    assert.equal(refusalWords(withMore(part('#music', 'name'), { ...part('#songs', 'cooldown'), of: { u3: '#songs' }, named: ['u3 cooldown'] }), away).what, '#music name not saved and #songs cooldown')
    assert.equal(refusalWords(withMore(part('#music', 'cooldown'), part('#songs', 'cooldown')), away).what, '#songs cooldown')
    assert.equal(refusalWords(withMore(save('#music', 'u2 about'), save('#songs', 'u2 name')), away).lead, '#songs about and name not saved')
    assert.equal(refusalWords(withMore(save('#music', 'u2 name'), save('#songs', 'u2 about')), away).lead, '#songs about and name not saved')
    assert.equal(refusalWords(withMore(unknown('#music'), unknown('#songs')), away).text, 'save #songs: no answer')
  }
})

test('the reasons of the parts of one channel stand in the order of the parts, whichever save was refused first', () => {
  const part = (what: string, why: string) => namedByChannel({ whats: [`channel ${what}`], whys: [why], alone: true, of: { u2: '#music' } })
  const save = (what: string, why: string) => undone('saved', `u2 ${what}`, new Error(why), undefined, { u2: '#music' })
  for (const away of [false, true]) {
    const parts = refusalWords(withMore(part('name', 'name taken'), part('cooldown', 'not allowed')), away)
    assert.deepEqual([parts.what, parts.text], ['#music cooldown and name', 'not saved: not allowed, name taken'])
    const saves = refusalWords(withMore(save('name', 'name taken'), save('about', 'too long')), away)
    assert.deepEqual([saves.lead, saves.text], ['#music about and name not saved', 'not saved: too long, name taken'])
  }
})

test('a reason that names its part is not named twice, and the other reason of that channel leads with its part', () => {
  const part = (what: string, why: string, uid = 'u2', title = '#music') => namedByChannel({ whats: [`channel ${what}`], whys: [why], alone: true, of: { [uid]: title } })
  const range = part('cooldown', 'cooldown: 0 to 120 seconds')
  const words = (...all: Unsaved[]) => refusalWords(all.reduce<Unsaved | null>(withMore, null)!, false).text
  assert.equal(words(range, part('visibility', 'not allowed')), 'not saved: visibility: not allowed, cooldown: 0 to 120 seconds')
  assert.equal(words(part('name', 'name taken'), range), 'not saved: cooldown: 0 to 120 seconds, name taken')
  assert.equal(words(part('name', 'not allowed'), range), 'not saved: cooldown: 0 to 120 seconds, name: not allowed')
  assert.equal(words(part('visibility', 'not allowed'), part('name', 'name taken')), 'not saved: not allowed, name taken')
  assert.equal(words(range, part('name', 'name taken', 'u3', '#songs')), 'not saved: cooldown: 0 to 120 seconds; name taken')
  assert.equal(words(range), 'not saved: cooldown: 0 to 120 seconds')
})

test('three parts of one channel refused for different reasons are all named, each with its own reason, also when they come in two notices', () => {
  const save = (each: Record<string, string>, uid = 'u2', title = '#music') => {
    const whats = Object.keys(each).map((what) => `channel ${what}`)
    return namedByChannel({ whats, whys: [...new Set(Object.values(each))], each: Object.values(each), alone: false, of: { [uid]: title } })
  }
  const told = (away: boolean, ...saves: Unsaved[]) => {
    const { what, text } = refusalWords(saves.reduce<Unsaved | null>(withMore, null)!, away)
    return [what, text]
  }
  const ALL = ['#music visibility, cooldown and name', 'not saved: not allowed, too long, name taken']
  for (const away of [false, true]) {
    assert.deepEqual(told(away, save({ name: 'name taken', visibility: 'not allowed', cooldown: 'too long' })), ALL)
    assert.deepEqual(told(away, save({ name: 'name taken' }), save({ cooldown: 'too long', visibility: 'not allowed' })), ALL)
    assert.deepEqual(told(away, save({ name: 'name taken', cooldown: 'too long' }), save({ visibility: 'not allowed' }, 'u2', '#songs')), ['#songs visibility, cooldown and name', ALL[1]])
    assert.deepEqual(told(away, save({ name: 'changed', cooldown: 'too long' }), save({ name: 'name taken', visibility: 'not allowed' })), ALL)
    assert.deepEqual(told(away, save({ name: 'no', visibility: 'no', cooldown: 'no' })), ['#music changes', 'not saved: no'])
    assert.deepEqual(told(away, save({ name: 'changed', visibility: 'no', cooldown: 'no' }), save({ name: 'no' })), ['#music changes', 'not saved: no'])
    assert.deepEqual(told(away, save({ name: 'a', cooldown: 'b' }), save({ name: 'c' })), ['#music cooldown and name', 'not saved: b, c'])
    assert.deepEqual(told(away, save({ name: 'a' }), save({ cooldown: 'b' }), save({ name: 'c' })), ['#music cooldown and name', 'not saved: b, c'])
    assert.deepEqual(told(away, save({ name: 'a' }), save({ cooldown: 'b' }, 'u3', '#songs'), save({ name: 'c' })), ['#music name not saved and #songs cooldown', 'not saved: c; b'])
    assert.deepEqual(told(away, save({ name: 'name taken', visibility: 'not allowed', cooldown: 'not allowed' })), ['#music visibility, cooldown and name', 'not saved: not allowed, not allowed, name taken'])
    assert.deepEqual(told(away, save({ name: 'a', cooldown: 'b' }), save({ name: 'c' }, 'u3', '#songs')), ['#music cooldown and name not saved and #songs name', 'not saved: b, a; c'])
    assert.deepEqual(told(away, save({ visibility: 'a', cooldown: 'b' }), save({ name: 'c' }, 'u3')), ['#music visibility and cooldown not saved and #music name', 'not saved: a, b; c'])
    assert.deepEqual(told(away, save({ name: 'a', cooldown: 'b', visibility: 'b' }), save({ name: 'c', cooldown: 'd' }, 'u3', '#songs')), ['#music visibility, cooldown and name not saved and #songs cooldown and name', 'not saved: b, b, a; d, c'])
    assert.deepEqual(told(away, save({ name: 'a' }), save({ cooldown: 'b' }, 'u3', '#songs'), save({ name: 'c' }, 'u4', '#talk')), ['#music name not saved, #songs cooldown not saved and #talk name', 'not saved: a; b; c'])
    assert.deepEqual(told(away, save({ name: 'a' }), save({ cooldown: 'a' }, 'u3', '#songs'), save({ name: 'c' })), ['#music name not saved and #songs cooldown', 'not saved: c; a'])
    const role = { whats: ['role color'], whys: ['c'], alone: false }
    const nameOfRole = (why: string) => ({ whats: ['role name'], whys: [why], alone: false })
    assert.deepEqual(told(away, save({ cooldown: 'c' }), nameOfRole('a'), nameOfRole('b')), ['#music cooldown not saved and role name', 'not saved: c; a, b'])
    assert.deepEqual(told(away, nameOfRole('a'), save({ cooldown: 'c' }), nameOfRole('b')), ['role name not saved and #music cooldown', 'not saved: a, b; c'])
    assert.deepEqual(told(away, save({ cooldown: 'a' }), nameOfRole('a'), nameOfRole('b'), save({ cooldown: 'c' })), ['#music cooldown not saved and role name', 'not saved: c; a, b'])
    assert.deepEqual(told(away, nameOfRole('a'), save({ cooldown: 'a' }), nameOfRole('b'), save({ cooldown: 'c' })), ['role name not saved and #music cooldown', 'not saved: a, b; c'])
    assert.deepEqual(told(away, save({ cooldown: 'a' }), nameOfRole('a'), nameOfRole('b'), save({ name: 'd' }), save({ cooldown: 'c' })), ['changes', 'not saved: c, d; a, b'])
    assert.deepEqual(told(away, save({ cooldown: 'a' }), nameOfRole('b'), nameOfRole('d'), save({ cooldown: 'c' })), ['#music cooldown not saved and role name', 'not saved: c; b, d'])
    assert.deepEqual(told(away, nameOfRole('a'), nameOfRole('b'), save({ cooldown: 'c' }), save({ cooldown: 'd' })), ['role name not saved and #music cooldown', 'not saved: a, b; d'])
    const color = { whats: ['color'], whys: ['a'], alone: false }
    const about = { whats: ['about'], whys: ['b'], alone: false }
    assert.deepEqual(told(away, color, about, save({ cooldown: 'c' }), save({ cooldown: 'd' })), ['changes', 'not saved: a, b; d'])
    assert.deepEqual(told(away, save({ visibility: 'a', name: 'b' }, 'u2', 'role'), role), ['role changes', 'not saved: a, b; c'])
  }
})

test('the line of open settings keeps the order of a channel with its reasons, and leaves a role as it came', () => {
  const line = (whats: string[], each: string[]) => {
    const { whats: inOrder, whys, each: ofEach } = inPartOrder({ whats, whys: [...new Set(each.filter(Boolean))], each, alone: false })
    return [inOrder, whys, ofEach]
  }
  assert.deepEqual(line(['channel name', 'channel visibility', 'channel cooldown'], ['a', 'b', 'a']), [['channel visibility', 'channel cooldown', 'channel name'], ['b', 'a'], ['b', 'a', 'a']])
  assert.deepEqual(line(['channel name', 'channel visibility', 'channel cooldown'], ['a', '', 'b'])[1], ['b', 'a'])
  assert.deepEqual(line(['channel name', 'channel cooldown'], ['a', 'b']), [['channel cooldown', 'channel name'], ['b', 'a'], ['b', 'a']])
  assert.deepEqual(line(['role name', 'role cooldown'], ['a', 'b']), [['role name', 'role cooldown'], ['a', 'b'], ['a', 'b']])
  const two = withMore({ whats: ['channel name'], whys: ['a'], alone: false, of: { u2: '#music' } }, { whats: ['channel cooldown'], whys: ['b'], alone: false, of: { u3: '#songs' } })
  assert.deepEqual(inPartOrder(two), two)
})

test('a field and a press of one group are two notices, in the order they came, on its page and after it', () => {
  const words = () => {
    passes()
    const front = store.get(frontAtom)
    const one = pageRefusalOf(front, 'garden') ?? awayOf(front)
    return one && refusalWords(one.unsaved, one.title !== null).text
  }
  for (const leaves of [false, true])
    for (const pressFirst of [false, true]) {
      nameGroup('garden', 'garden')
      const down = groupPageUp('garden')
      const tells = [() => tellAfterLeaving('garden', refused('about')), () => tellAfterLeaving('garden', not('kicked', 'fo3'))]
            const says = ['not saved: not allowed', 'not kicked: no answer']
      const [first, second] = pressFirst ? [1, 0] : [0, 1]
      tells[first]!()
      tells[second]!()
      if (leaves) down()
      assert.equal(words(), says[first])
      closeFirst('garden')
      assert.equal(words(), says[second])
      closeFirst('garden')
      assert.equal(words(), null)
      if (!leaves) down()
    }
})

const cut = new Error('no answer')
const open = undone('left', undefined, cut, 'leave')
const tried = (tries: string) => undone('kicked', 'moss', new Unknown(tries, cut))
const kick = tried('kick moss')
const mute = not('muted', '#general')
const ban = not('banned', 'fo3', 'not allowed')
const star = not('favorited', undefined)
for (const [what, ends, page, away, together] of [
  ['one nobody knows, one not done', [open, mute], ['leave group: no answer', 'not muted: no answer'], ['leave', '#general not muted']],
  ['one not done, one nobody knows', [mute, open], ['not muted: no answer', 'leave group: no answer'], ['#general not muted', 'leave']],
  ['each with its own reason', [open, ban], ['leave group: no answer', 'not banned: not allowed'], ['leave', 'fo3 not banned']],
  ['three, the third joins its kind', [open, mute, star], ['leave group: no answer', 'not muted and not favorited: no answer'], ['leave', '#general not muted and not favorited']],
  ['three, the third is not put into the open one', [mute, open, ban], ['not muted: no answer', 'leave group: no answer', 'not banned: not allowed'], ['#general not muted', 'leave', 'fo3 not banned'], ['not muted and not banned: no answer, not allowed', 'leave group: no answer']],
  ['a field among them', [open, refused('about'), mute], ['leave group: no answer', 'not saved: not allowed', 'not muted: no answer'], ['leave', undefined, '#general not muted']],
  ['a kick nobody knows, a ban not done', [kick, ban], ['kick moss: no answer', 'not banned: not allowed'], ['kick moss', 'fo3 not banned']],
  ['a leave and a kick nobody knows, a ban not done', [open, ban, kick], ['leave group: no answer', 'not banned: not allowed', 'kick moss: no answer'], ['leave', 'fo3 not banned', 'kick moss'], ['leave group and kick moss: no answer', 'not banned: not allowed']],
  ['four nobody knows and one not done', [kick, mute, tried('ban pal1'), tried('unban pal2'), open], ['kick moss: no answer', 'not muted: no answer', '3 changes: no answer'], ['kick moss', '#general not muted', '3 changes'], ['4 changes: no answer', 'not muted: no answer']],
  ['one nobody knows and three not done', [kick, mute, ban, star], ['kick moss: no answer', 'not saved: no answer, not allowed'], ['kick moss', undefined]]
] as [string, ReturnType<typeof undone>[], string[], (string | undefined)[], string[]?][])
  test(`presses that ended in two ways are never one notice, ${what}`, () => {
    for (const [leaves, apart] of [[false, true], [true, true], [false, false]]) {
      nameGroup('garden', 'garden')
      const down = groupPageUp('garden')
      for (const one of ends) {
        tellAfterLeaving('garden', one)
        if (apart) passes()
      }
      passes()
      if (leaves) down()
      const told = []
      for (let front = store.get(frontAtom); front && told.length < 5; front = store.get(frontAtom)) {
        const one = pageRefusalOf(front, 'garden') ?? awayOf(front)
        assert.ok(one)
        const { text, lead } = refusalWords(one.unsaved, one.title !== null)
        told.push(leaves ? lead : text)
        closeTold(one.id)
      }
      assert.deepEqual(told, leaves ? away : apart ? page : together ?? page)
      if (!leaves) down()
    }
  })

const KINDS = {
  'a field': [refused('about'), refused('badge'), refused('tab title'), 'about not saved', 'badge and tab title not saved'],
  'not done': [mute, ban, star, 'not muted', 'not banned and not favorited'],
  'not known': [open, kick, tried('ban pal1'), 'leave group', 'kick moss and ban pal1']
} as const
const MOVES = {
  'on its page': [true, () => undefined],
  'on another page': [false, () => undefined],
  'the page goes meanwhile': [true, (down: () => void) => down()],
  'the page comes meanwhile': [false, () => void groupPageUp('garden')]
} as const
for (const [kind, [first, second, third, says, later]] of Object.entries(KINDS))
  for (const [other, [between, , , among]] of Object.entries({ nothing: [null, null, null, ''] as const, ...KINDS }))
    for (const [where, [up, moves]] of Object.entries(MOVES))
      if (other !== kind)
        test(`an open notice keeps its words, ${kind} with ${other} waiting, ${where}`, () => {
          const front = () => {
            const now = store.get(frontAtom)
            return pageRefusalOf(now, 'garden') ?? awayOf(now)
          }
          const reads = () => {
            const { text, what } = refusalWords(front()!.unsaved, false)
            return what ? `${what} ${text.split(': ')[0]}` : text.split(': ')[0]
          }
          nameGroup('garden', 'garden')
          const down = groupPageUp('garden')
          if (!up) down()
          tellsAlone('garden', first)
          const { id, unsaved } = front()!
          if (between) tellAfterLeaving('garden', between)
          moves(down)
          tellAfterLeaving('garden', second)
          passes()
          tellAfterLeaving('garden', third)
          passes()
          assert.deepEqual([front()!.id, front()!.unsaved, reads()], [id, unsaved, says])
          const told = [reads()]
          closeTold(id)
          closeTold(id)
          for (; front() && told.length < 5; closeTold(front()!.id)) told.push(reads())
          assert.deepEqual(told, [says, ...(between ? [among] : []), later])
          groupPageUp('garden')()
        })

for (const [kind, [first, second, third]] of Object.entries(KINDS))
  for (const [where, [up, moves]] of Object.entries(MOVES)) {
    const front = () => {
      const now = store.get(frontAtom)
      return pageRefusalOf(now, 'garden') ?? awayOf(now)
    }
    const names = () => {
      const { undone: presses, whats } = front()!.unsaved
      return presses?.length ?? whats.length
    }
    const opens = () => {
      nameGroup('garden', 'garden')
      const down = groupPageUp('garden')
      if (!up) down()
      return down
    }
    test(`ends less than 300 ms apart share the first notice, which comes 300 ms after the first of them, ${kind}, ${where}`, () => {
      const down = opens()
      tellAfterLeaving('garden', first)
      passes(100)
      tellAfterLeaving('garden', second)
      moves(down)
      passes(199)
      assert.equal(front(), null)
      tellAfterLeaving('garden', third)
      passes(1)
      assert.equal(names(), 3)
      const { id, unsaved } = front()!
      tellAfterLeaving('garden', first)
      passes()
      assert.deepEqual([front()!.id, front()!.unsaved], [id, unsaved])
      closeTold(id)
      assert.equal(names(), 1)
      closeTold(front()!.id)
      assert.equal(front(), null)
      groupPageUp('garden')()
    })
    test(`the account changes within the 300 ms: nothing is told, ${kind}, ${where}`, () => {
      store.set(meAtom, 'ann')
      const down = opens()
      const seen: unknown[] = []
      const off = store.sub(frontAtom, () => seen.push(store.get(frontAtom)))
      tellAfterLeaving('garden', first)
      passes(100)
      moves(down)
      store.set(meAtom, 'pal1')
      passes(1000)
      assert.deepEqual([seen.filter(Boolean), told()], [[], []])
      tellAfterLeaving('garden', second)
      passes(299)
      assert.equal(front(), null)
      passes(1)
      assert.equal(names(), 1)
      off()
      store.set(meAtom, undefined)
      groupPageUp('garden')()
    })
  }

test('one that waited behind another for longer than 300 ms is up at once after it, a younger one when its time is over', () => {
  const down = onGarden()
  tellsAlone('garden', mute)
  tellAfterLeaving('garden', open)
  passes(400)
  closeFirst('garden')
  assert.equal(pageRefusalOf(store.get(frontAtom), 'garden')?.unsaved, open)
  tellAfterLeaving('garden', ban)
  passes(100)
  closeFirst('garden')
  assert.equal(store.get(frontAtom), null)
  passes(200)
  assert.equal(pageRefusalOf(store.get(frontAtom), 'garden')?.unsaved, ban)
  down()
})
