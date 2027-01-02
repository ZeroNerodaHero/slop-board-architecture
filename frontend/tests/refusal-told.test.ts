import assert from 'node:assert/strict'
import { afterEach, test, type TestContext } from 'node:test'

import './alias.ts'

const { errorText, lineInSight, NOTHING_TOLD, noticeClosed, noticeOf, readable, withError, withoutUnsaved, ...told } = await import('../src/infra/refusal-told.ts')

const { namedByChannel, refusalWords, withMore } = await import('../src/infra/unsaved.ts')

const withUnsaved = (now: Parameters<typeof told.withUnsaved>[0], next: Parameters<typeof told.withUnsaved>[1], inSight: boolean) => told.withUnsaved(now, next, null, { line: inSight, form: false })

const about = { whats: ['about'], whys: ['not allowed'], alone: true }
const title = { whats: ['tab title'], whys: ['server trouble'], alone: true }
const both = { whats: ['about', 'tab title'], whys: ['not allowed', 'server trouble'], alone: false }
const BROKE = { what: 'not kicked', why: 'broke' }
const NONE = { error: null, unsaved: null }

const styled = globalThis.getComputedStyle
afterEach(() => {
  globalThis.getComputedStyle = styled
})
const inFront = (front: { contains: () => boolean } | null) => {
  globalThis.document = { elementFromPoint: () => ({ closest: () => front }) } as unknown as Document
}
const lineAt = (top: number) => {
  inFront(null)
  globalThis.getComputedStyle = (() => ({ paddingTop: '12px', lineHeight: '20px', fontSize: '14px' })) as unknown as typeof getComputedStyle
  return { getBoundingClientRect: () => ({ top, left: 300 }), parentElement: { getBoundingClientRect: () => ({ top: 100, bottom: 600 }) } } as unknown as HTMLElement
}

test('words are readable only when the pane shows them whole', () => {
  const pane = { top: 100, bottom: 600 }
  assert.equal(readable({ top: 100, bottom: 114 }, pane), true)
  assert.equal(readable({ top: 99.4, bottom: 113.4 }, pane), true)
  assert.equal(readable({ top: 97, bottom: 111 }, pane), false)
  assert.equal(readable({ top: 40, bottom: 54 }, pane), false)
  assert.equal(readable({ top: 590, bottom: 604 }, pane), false)
})

test('the line is judged by its letters, not by the room over them', () => {
  assert.equal(lineInSight(lineAt(140)), true)
  assert.equal(lineInSight(lineAt(85)), true)
  assert.equal(lineInSight(lineAt(83)), false)
  assert.equal(lineInSight(null), false)
})

test('a line under another window is out of sight, one in the front window is not', () => {
  const line = lineAt(140)
  inFront({ contains: () => false })
  assert.equal(lineInSight(line), false)
  inFront({ contains: () => true })
  assert.equal(lineInSight(line), true)
})

test('a refusal in sight has no notice, and the line speaks', () => {
  for (const now of [withError(NOTHING_TOLD, BROKE, null, true), withUnsaved(NOTHING_TOLD, about, true)]) {
    assert.deepEqual(noticeOf(now, false), NONE)
    assert.equal(!now.quiet, true)
  }
})

test('a refusal out of sight has one notice and a silent line, and the line stays when the notice is closed', () => {
  const now = withUnsaved(NOTHING_TOLD, about, false)
  assert.deepEqual([noticeOf(now, false), now.line, !now.quiet], [{ error: null, unsaved: about }, { error: null, unsaved: about }, false])
  const closed = noticeClosed(now, 'unsaved', false)
  assert.deepEqual([noticeOf(closed, false), closed.line.unsaved, !closed.quiet], [NONE, about, false])
  assert.deepEqual(noticeOf(closed, true), NONE)
})

for (const phone of [false, true])
  test(`a second refusal does not join the notice that is up and is the next one after ok, also when the line is in sight again${phone ? ', on a phone' : ''}`, () => {
    const up = told.withNoticeUp(withUnsaved(NOTHING_TOLD, about, false), phone)
    const now = withUnsaved(up, title, true)
    assert.deepEqual([noticeOf(now, phone).unsaved, now.line.unsaved], [about, both])
    const next = told.withNoticeUp(noticeClosed(now, 'unsaved', phone), phone)
    assert.deepEqual([noticeOf(next, phone).unsaved, next.line.unsaved], [title, phone ? title : both])
    assert.notEqual(next.turn, now.turn)
    assert.deepEqual(noticeOf(noticeClosed(next, 'unsaved', phone), phone), NONE)
  })

for (const phone of [false, true])
  test(`a question that comes and ends while another notice is up is not told after ok${phone ? ', on a phone' : ''}`, () => {
    const up = told.withNoticeUp(withUnsaved(NOTHING_TOLD, TAKEN, false), phone)
    const now = noticeClosed(withoutUnsaved(withUnsaved(up, ASKS, false), ASKS, phone), 'unsaved', phone)
    assert.deepEqual([noticeOf(now, phone), now.line.unsaved], [NONE, phone ? null : TAKEN])
  })

for (const phone of [false, true])
  test(`errors that come while a notice is up are the next notice, all of them in the order they came${phone ? ', on a phone' : ''}`, () => {
    const [second, third] = ['second', 'third'].map((why) => ({ what: 'not saved', why }))
    const up = told.withNoticeUp(withError(NOTHING_TOLD, BROKE, null, false), phone)
    const now = withUnsaved(withError(withError(up, second!, null, true), third!, null, true), about, false)
    assert.deepEqual(noticeOf(now, phone), { error: BROKE, unsaved: null })
    const next = told.withNoticeUp(noticeClosed(now, 'error', phone), phone)
    assert.equal(noticeOf(next, phone).error?.why, [second!, third!].map(errorText).join('; '))
    const last = told.withNoticeUp(noticeClosed(next, 'error', phone), phone)
    assert.deepEqual(noticeOf(last, phone), { error: null, unsaved: about })
    assert.deepEqual(noticeOf(noticeClosed(last, 'unsaved', phone), phone), NONE)
  })

for (const phone of [false, true])
  test(`an error and a refusal of the open channel that come while a notice is up are told after it${phone ? ', on a phone' : ''}`, () => {
    const sights = { line: true, form: true }
    const up = told.withNoticeUp(told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, { line: true, form: false }), phone)
    const now = told.withErrorInForm(told.withUnsaved(up, { ...inForm, whats: ['channel about'] }, MUSIC, sights), BROKE, MUSIC, true)
    assert.deepEqual(noticeOf(now, phone).unsaved, inForm)
    const error = told.withNoticeUp(noticeClosed(now, 'unsaved', phone), phone)
    assert.deepEqual(noticeOf(error, phone), { error: BROKE, unsaved: null })
    const last = told.withNoticeUp(noticeClosed(error, 'error', phone), phone)
    assert.deepEqual([noticeOf(last, phone).error, noticeOf(last, phone).unsaved?.whats], [null, ['channel about']])
    assert.deepEqual(noticeOf(noticeClosed(last, 'unsaved', phone), phone), NONE)
  })

test('a second refusal out of sight names what the line names', () => {
  const now = withUnsaved(withUnsaved(NOTHING_TOLD, about, true), title, false)
  assert.deepEqual([noticeOf(now, false).unsaved, now.line.unsaved], [both, both])
})

test('a second refusal in sight after the notice was closed is only in the line, which speaks again', () => {
  const now = withUnsaved(noticeClosed(withUnsaved(NOTHING_TOLD, about, false), 'unsaved', false), title, true)
  assert.deepEqual([noticeOf(now, false), now.line.unsaved, !now.quiet], [NONE, both, true])
})

test('an error and an unsaved field out of sight are told one after the other', () => {
  const now = withUnsaved(withError(NOTHING_TOLD, BROKE, null, false), about, false)
  assert.deepEqual(noticeOf(now, false), { error: BROKE, unsaved: about })
  const next = noticeClosed(now, 'error', false)
  assert.deepEqual([noticeOf(next, false), next.line], [{ error: null, unsaved: about }, { error: BROKE, unsaved: about }])
})

test('a phone has the notice alone: closing it forgets the words', () => {
  const now = withUnsaved(withError(NOTHING_TOLD, BROKE, null, false), about, false)
  const next = noticeClosed(now, 'error', true)
  assert.deepEqual(noticeOf(next, true), { error: null, unsaved: about })
  const last = noticeClosed(next, 'unsaved', true)
  assert.deepEqual([noticeOf(last, true), last.line], [NONE, NONE])
})

test('a window made narrow while only the line stands tells it as a notice, one after the other', () => {
  const now = withUnsaved(withError(NOTHING_TOLD, BROKE, null, true), about, true)
  assert.deepEqual(noticeOf(now, true), { error: BROKE, unsaved: about })
  assert.deepEqual(noticeOf(noticeClosed(now, 'error', true), true), { error: null, unsaved: about })
})

test('a notice closed on a computer stays closed when another refusal comes in a narrow window', () => {
  const closed = noticeClosed(withError(NOTHING_TOLD, BROKE, null, false), 'error', false)
  const next = withUnsaved(closed, about, false)
  assert.deepEqual(noticeOf(next, true), { error: null, unsaved: about })
  assert.deepEqual(noticeOf(noticeClosed(next, 'unsaved', true), true), NONE)
})

test('an error of the line stays the notice of a narrow window when another refusal comes', () => {
  const now = withUnsaved(withError(NOTHING_TOLD, BROKE, null, true), about, false)
  assert.deepEqual(noticeOf(now, true), { error: BROKE, unsaved: about })
})

test('the notice of a press says what was not done and why, and nothing without one', () => {
  assert.deepEqual([errorText(BROKE), errorText(null)], ['not kicked: broke', ''])
})

test('a press that says itself what was not done is not named twice', () => {
  assert.equal(errorText({ what: 'not saved', why: 'not lifted: no answer' }), 'not lifted: no answer')
})

const ASKS = { whats: ['channel visibility'], whys: ['pick everyone or a role'], alone: false }
const TAKEN = { whats: ['channel name'], whys: ['name taken'], alone: false }

test('a question that ends leaves the line, and only its own part of it', () => {
  const line = withUnsaved(NOTHING_TOLD, ASKS, true)
  assert.equal(withoutUnsaved(line, ASKS, false).line.unsaved, null)
  assert.deepEqual(withoutUnsaved(withUnsaved(line, TAKEN, true), ASKS, false).line.unsaved, TAKEN)
  assert.deepEqual(withoutUnsaved(withUnsaved(NOTHING_TOLD, TAKEN, true), ASKS, false).line.unsaved, TAKEN)
})

for (const phone of [false, true])
  test(`a question that ends while its notice is up keeps the words of the notice, and is gone after ok${phone ? ', on a phone' : ''}`, () => {
    const up = withoutUnsaved(withUnsaved(NOTHING_TOLD, ASKS, false), ASKS, phone)
    assert.deepEqual(noticeOf(up, phone).unsaved, ASKS)
    const closed = noticeClosed(withError(up, BROKE, null, false), 'unsaved', phone)
    assert.equal(closed.line.unsaved, null)
    assert.deepEqual(closed.line.error, BROKE)
  })

test('what is told after a question ended while its notice is up does not carry the question', () => {
  const next = { ...ASKS, whys: ['not allowed'] }
  const up = withoutUnsaved(withUnsaved(NOTHING_TOLD, ASKS, true), ASKS, true)
  assert.deepEqual(noticeOf(withUnsaved(up, next, true), true).unsaved, next)
})

test('the line of a channel carries its name unless the form of that channel is open', () => {
  const garden = { opening: 1, key: 'garden' }
  const cooldown = { whats: ['channel cooldown'], whys: ['not allowed'], alone: false, of: { garden: '#garden' } }
  const sights = { line: true, form: true }
  const namedIn = (now: ReturnType<typeof told.withUnsaved>, open: typeof garden | null) => told.inPlace(now, open).line.unsaved?.named
  for (const now of [told.withUnsaved(NOTHING_TOLD, cooldown, garden, sights), told.withUnsaved(NOTHING_TOLD, cooldown, null, sights)]) {
    assert.deepEqual(namedIn(now, null), ['garden cooldown'])
    assert.equal(namedIn(now, { ...garden, opening: 2 }), undefined)
    assert.deepEqual(namedIn(now, { opening: 3, key: 'music' }), ['garden cooldown'])
  }
})

const MUSIC = { opening: 1, key: 'music' }
const inForm = { whats: ['channel name'], whys: ['name taken'], alone: false, of: { music: '#music' } }
const ofNews = { whats: ['channel cooldown'], whys: ['not allowed'], alone: false, of: { news: '#news' } }
const WHERE = [
  ['the form is out of sight', { line: true, form: false }, ['channel name'], [false, true]],
  ['the top line is out of sight', { line: false, form: true }, ['channel cooldown'], [true, false]],
  ['both are in sight', { line: true, form: true }, undefined, [false, false]]
] as const
for (const [what, sights, noticed, quiet] of WHERE)
  for (const [first, second] of [[inForm, ofNews], [ofNews, inForm]])
    test(`each of two refusals is spoken by its own line when that is in sight, and else by the notice: ${what}, ${first === inForm ? 'the open channel' : 'the other channel'} first`, () => {
      const now = told.withUnsaved(told.withUnsaved(NOTHING_TOLD, first!, MUSIC, sights), second!, MUSIC, sights)
      assert.deepEqual([noticeOf(now, false).unsaved?.whats, now.quiet, now.form?.quiet], [noticed, ...quiet])
    })

test('words that move from the form into the line are not spoken again', () => {
  const now = told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, { line: true, form: true })
  assert.deepEqual([told.inPlace(now, null).line.unsaved?.whats, told.inPlace(now, null).quiet], [['channel name'], true])
})

const cancelledAfter = (t: TestContext, ms: number, now: Parameters<typeof told.withFormCancelled>[0], inSight: boolean, between = (at: typeof now) => at) => {
  t.mock.timers.tick(ms)
  return told.cancelledTold(between(told.withFormCancelled(now, MUSIC)), inSight)
}
const inSights = { line: true, form: true }

for (const [ms, inSight, quiet, noticed] of [
  [0, true, false, undefined],
  [999, true, false, undefined],
  [999, false, true, ['music name']],
  [1000, true, true, undefined],
  [1000, false, true, undefined]
] as const)
  test(`words that stood in a form for ${ms} ms before it is cancelled, the line ${inSight ? 'in sight' : 'out of sight'}: ${noticed ? 'a notice' : quiet ? 'silent' : 'spoken'}`, (t) => {
    t.mock.timers.enable({ apis: ['Date'] })
    const now = told.inPlace(cancelledAfter(t, ms, told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, inSights), inSight), null)
    assert.deepEqual([now.quiet, noticeOf(now, false).unsaved?.named, now.line.unsaved?.whats], [quiet, noticed, ['channel name']])
  })

test('a form cancelled with one part read and one not tells only the unread one in the notice', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const first = told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, inSights)
  t.mock.timers.tick(2000)
  const both = told.withUnsaved(first, { ...inForm, whats: ['channel cooldown'] }, MUSIC, inSights)
  const now = cancelledAfter(t, 100, both, false)
  assert.deepEqual([noticeOf(now, false).unsaved?.named, now.line.unsaved?.whats], [['music cooldown'], ['channel name', 'channel cooldown']])
})

test('words told at the top before the form opened are not told again when the same ones stand in the form and it is cancelled', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const atTop = told.withUnsaved(NOTHING_TOLD, inForm, null, inSights)
  const again = told.withUnsaved(atTop, inForm, { ...MUSIC, besideRange: true }, inSights)
  assert.ok(again.form)
  const now = told.inPlace(cancelledAfter(t, 0, again, false), null)
  assert.deepEqual([now.quiet, noticeOf(now, false)], [true, NONE])
})

test('words that were read stay read when they are told again with more, or taken off and told again, in the same form', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const first = told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, inSights)
  t.mock.timers.tick(5000)
  const more = { ...inForm, whats: ['channel name', 'channel cooldown'], whys: ['name taken', 'not allowed'], each: ['name taken', 'not allowed'] }
  assert.deepEqual(noticeOf(cancelledAfter(t, 0, told.withUnsaved(first, more, MUSIC, inSights), false), false).unsaved?.named, ['music cooldown'])
  const again = told.withUnsaved(withoutUnsaved(first, inForm, false), inForm, MUSIC, inSights)
  assert.deepEqual(noticeOf(cancelledAfter(t, 0, again, false), false), NONE)
  const pressed = told.pressedOver(first, { whats: [], whys: [], alone: false, of: inForm.of, stays: inForm }, MUSIC, inSights)
  assert.ok(pressed.form)
  assert.deepEqual(noticeOf(cancelledAfter(t, 0, pressed, false), false), NONE)
})

test('a refusal read at the top is not told again when a save puts it into the form opened again and that closes at once', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const atTop = told.withUnsaved(NOTHING_TOLD, inForm, null, inSights)
  t.mock.timers.tick(5000)
  const saved = told.pressedOver(atTop, { whats: [], whys: [], alone: false, of: inForm.of, stays: inForm }, MUSIC, inSights)
  assert.ok(saved.form)
  assert.deepEqual(noticeOf(cancelledAfter(t, 300, saved, false), false), NONE)
  assert.equal(told.inPlace(cancelledAfter(t, 0, saved, true), null).quiet, true)
})

test('the words of another channel that were read at the top stay out of the notice when a form is cancelled and its page tells more at once', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const read = told.withUnsaved(NOTHING_TOLD, ofNews, null, inSights)
  const young = told.withUnsaved(read, inForm, MUSIC, inSights)
  const held = { ...inForm, whats: ['channel visibility'], whys: ['not allowed'] }
  const now = cancelledAfter(t, 100, young, false, (at) => told.withUnsaved(at, held, null, { line: false, form: false }))
  assert.deepEqual(noticeOf(now, false).unsaved?.named, ['music visibility', 'music name'])
})

test('words read in the notice of a form are not told again when more is refused there and it is cancelled', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const away = told.withNoticeUp(told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, { line: true, form: false }), false)
  const more = told.withUnsaved(noticeClosed(away, 'unsaved', false), { ...inForm, whats: ['channel cooldown'] }, MUSIC, inSights)
  assert.deepEqual(noticeOf(cancelledAfter(t, 0, more, false), false).unsaved?.named, ['music cooldown'])
})

test('the cancel of another form does not tell the words of a form that closed before it', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const now = told.withUnsaved(NOTHING_TOLD, inForm, { ...MUSIC, opening: 7 }, inSights)
  assert.deepEqual(noticeOf(cancelledAfter(t, 0, now, false), false), NONE)
})

test('a failed delete read in the form is not spoken again when the refusal beside it is told at the cancel', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const gone = { what: null, why: 'delete #music: no answer here', reason: 'no answer here', channel: 'music', title: '#music', mayLand: true, pressed: 1 }
  const both = told.withUnsaved(told.withErrorInForm(NOTHING_TOLD, gone, MUSIC, true), inForm, MUSIC, inSights)
  const now = told.inPlace(cancelledAfter(t, 0, both, true), null)
  const errors = told.lineUnits(now).flatMap(({ error }) => error ?? [])
  assert.deepEqual([now.quiet, errors.map((error) => told.isReadError(now, error))], [false, [true]])
})

test('a question that ends with the cancel is not told by it, and the refusal beside it is', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const asks = { whats: ['channel visibility'], whys: ['pick everyone or a role'], alone: false, of: inForm.of }
  const ends = (at: Parameters<typeof withoutUnsaved>[0]) => withoutUnsaved(at, asks, false)
  const asked = told.withUnsaved(NOTHING_TOLD, asks, MUSIC, inSights)
  const alone = cancelledAfter(t, 0, asked, false, ends)
  assert.deepEqual([noticeOf(alone, false), alone.line.unsaved], [NONE, null])
  const beside = { ...asks, whats: ['channel visibility', 'channel name'], whys: [asks.whys[0]!, inForm.whys[0]!], each: [asks.whys[0]!, inForm.whys[0]!] }
  const now = cancelledAfter(t, 0, told.withUnsaved(NOTHING_TOLD, beside, MUSIC, inSights), false, ends)
  assert.deepEqual([noticeOf(now, false).unsaved?.named, now.line.unsaved?.whys], [['music name'], inForm.whys])
})

test('words of a cancelled form wait behind a notice that is up, and come once with their channel', (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const read = told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, inSights)
  const up = told.withNoticeUp(told.withUnsaved(read, ofNews, MUSIC, { line: false, form: true }), false)
  const now = cancelledAfter(t, 100, up, false)
  assert.deepEqual(noticeOf(now, false).unsaved?.whats, ['channel cooldown'])
  const next = told.withNoticeUp(noticeClosed(now, 'unsaved', false), false)
  assert.deepEqual(noticeOf(next, false).unsaved?.named, ['music name'])
  assert.deepEqual(noticeOf(noticeClosed(next, 'unsaved', false), false), NONE)
})

const ofGarden = { whats: ['channel cooldown'], whys: ['server trouble'], alone: false, of: { garden: '#garden' } }
for (const [what, sights, news] of [
  ['the form', { line: false, form: true }, ['channel cooldown']],
  ['the top line', { line: true, form: false }, ['channel name']]
] as const)
  test(`words read in ${what} do not come back in the notice of the other place when the form closes and a third refusal comes`, () => {
    const both = told.withUnsaved(told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, sights), ofNews, MUSIC, sights)
    assert.deepEqual(noticeOf(told.inPlace(both, null), false).unsaved?.whats, news)
    const third = told.withUnsaved(both, { ...ofGarden, whats: ['channel about'] }, null, { line: false, form: false })
    assert.deepEqual([noticeOf(third, false).unsaved?.whats, third.line.unsaved?.whats], [[...news, 'channel about'], ['channel cooldown', 'channel name', 'channel about']])
    assert.deepEqual(noticeOf(noticeClosed(third, 'unsaved', false), false), NONE)
    assert.deepEqual(noticeOf(third, true).unsaved?.whats, ['channel cooldown', 'channel name', 'channel about'])
  })

test('words read in the form do not come back in the notice of a refusal that comes after the form closed', () => {
  const read = told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, { line: true, form: true })
  const next = told.withUnsaved(read, ofNews, null, { line: false, form: false })
  assert.deepEqual([noticeOf(next, false).unsaved?.whats, next.line.unsaved?.whats], [['channel cooldown'], ['channel name', 'channel cooldown']])
})

test('an error beside it leaves only the unread words in the notice', () => {
  const both = told.withUnsaved(told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, { line: false, form: true }), ofNews, MUSIC, { line: false, form: true })
  const moved = withError(told.inPlace(both, null), BROKE, null, false)
  assert.deepEqual(noticeOf(moved, false), { error: BROKE, unsaved: { ...both.line.unsaved!, named: ['news cooldown'] } })
})

const ofChannel = (channel: string, what: string, why: string) => ({ whats: [`channel ${what}`], whys: [why], alone: true, of: { [channel]: `#${channel}` } })
const wordsIn = (unsaved: Parameters<typeof refusalWords>[0] | null) => {
  const { what, text } = refusalWords(unsaved!, false)
  return `${what} ${text}`
}

test('the notice of three channels names each of them, the open one first', () => {
  const open = { opening: 1, key: 'songs' }
  const all = [ofChannel('music', 'name', 'name taken'), ofChannel('songs', 'cooldown', 'not allowed'), ofChannel('talk', 'name', 'name taken')]
  const line = all.reduce((now, one) => withUnsaved(now, one, false), NOTHING_TOLD)
  const { unsaved } = noticeOf(line, false)
  assert.equal(wordsIn(told.openFirst(unsaved, open)), 'channel cooldown not saved, #music name not saved and #talk name not saved: not allowed; name taken; name taken')
  assert.equal(wordsIn(told.openFirst(unsaved, null)), '#music name not saved, #songs cooldown not saved and #talk name not saved: name taken; not allowed; name taken')
})

test('a reason stands once only when every part of every channel has it', () => {
  const words = (...all: [string, string, string][]) => wordsIn(noticeOf(all.map(([channel, what, why]) => ofChannel(channel, what, why)).reduce((now, one) => withUnsaved(now, one, false), NOTHING_TOLD), false).unsaved)
  const music = [['music', 'cooldown', 'not allowed'], ['music', 'name', 'name taken']] as [string, string, string][]
  assert.equal(words(['music', 'cooldown', 'not allowed'], ['songs', 'name', 'not allowed'], ['talk', 'name', 'not allowed']), '#music cooldown not saved, #songs name not saved and #talk name not saved: not allowed')
  assert.equal(words(...music, ['songs', 'cooldown', 'not allowed'], ['songs', 'name', 'name taken']), '#music cooldown and name not saved and #songs cooldown and name not saved: not allowed, name taken; not allowed, name taken')
  const again = [ofChannel('music', 'name', 'name taken'), ofChannel('songs', 'name', 'not allowed'), ofChannel('music', 'name', 'not allowed')].map(namedByChannel).reduce((now: Parameters<typeof refusalWords>[0], one) => withMore(now, one))
  assert.equal(wordsIn(again), '#music name not saved and #songs name not saved: not allowed')
})

test('the notice names the open channel first beside a field of the group, and keeps its words when the form under it is closed', () => {
  const open = { opening: 1, key: 'songs' }
  const cooldown = told.withUnsaved(NOTHING_TOLD, ofChannel('songs', 'cooldown', 'not allowed'), open, { line: false, form: false })
  const withAbout = told.withUnsaved(cooldown, { whats: ['about'], whys: ['too long'], alone: true }, open, { line: false, form: false })
  const inNotice = (now: typeof withAbout) => wordsIn(told.openFirst(noticeOf(now, false).unsaved, now.toldOver ?? null))
  assert.equal(inNotice(withAbout), 'channel cooldown not saved and about not saved: not allowed; too long')
  assert.equal(inNotice(told.withUnsaved(withAbout, ofChannel('music', 'name', 'name taken'), open, { line: false, form: false })), 'channel cooldown not saved, about not saved and #music name not saved: not allowed; too long; name taken')
  assert.equal(inNotice(withError(withAbout, BROKE, open, false)), inNotice(withAbout))
})

test('on a phone the notice names the channel when no form is open, and calls it channel when its own form is', () => {
  const open = { opening: 1, key: 'songs' }
  const words = (at: typeof open | null) => {
    const now = told.withUnsaved(NOTHING_TOLD, ofChannel('songs', 'cooldown', 'not allowed'), at, { line: false, form: false })
    return wordsIn(told.openFirst(noticeOf(now, true).unsaved, now.toldOver ?? null))
  }
  assert.deepEqual([null, open].map(words), ['#songs cooldown not saved: not allowed', 'channel cooldown not saved: not allowed'])
})

test('a question that ends leaves the names and the reasons of the parts beside it', () => {
  const asks = ofChannel('music', 'visibility', 'pick everyone or a role')
  const open = { opening: 1, key: 'songs' }
  const beside = [asks, ofChannel('songs', 'name', 'too long'), ofChannel('music', 'name', 'name taken')].reduce((now, one) => withUnsaved(now, one, true), NOTHING_TOLD)
  const left = withoutUnsaved(told.inPlace(beside, open), asks, false)
  assert.deepEqual(told.lineParts(left).map(wordsIn), ['channel name not saved: too long', '#music name not saved: name taken'])
})

test('a question that ends leaves a notice of unread words that holds two channels', () => {
  const asks = ofChannel('music', 'visibility', 'pick everyone or a role')
  const read = { ...NOTHING_TOLD, line: { error: null, unsaved: ofChannel('talk', 'name', 'name taken') }, where: { error: 'line' as const, unsaved: 'notice' as const }, unread: [asks, ofChannel('songs', 'visibility', 'not allowed')].reduce((now, one) => withUnsaved(now, one, true), NOTHING_TOLD).line.unsaved! }
  const next = withUnsaved(withoutUnsaved(read, asks, false), ofChannel('news', 'name', 'too long'), false)
  assert.equal(wordsIn(noticeOf(next, false).unsaved), '#songs visibility not saved and #news name not saved: not allowed; too long')
})

const KEPT = { ...ofChannel('music', 'visibility', 'no link'), late: { unsaved: { whats: ['channel visibility'], whys: ['no link'], alone: false }, isOut: () => true } }

test('a try and a delete that can both still land stay over another save, in the order they were told', () => {
  const lost = { what: null, why: 'delete #talk: no answer here', channel: 'talk', mayLand: true }
  const words = (now: typeof NOTHING_TOLD) => told.lineUnits(now).map(({ error, parts }) => [error?.why, ...parts.map(wordsIn)])
  const tried = '#music visibility not saved: no link'
  const tryFirst = withError(withUnsaved(NOTHING_TOLD, KEPT, true), lost, null, true)
  const deleteFirst = withUnsaved(withError(NOTHING_TOLD, lost, null, true), KEPT, true)
  assert.deepEqual(words(told.hushed(tryFirst, null)), [[undefined, tried], [lost.why]])
  assert.deepEqual(words(told.hushed(deleteFirst, null)), [[lost.why], [undefined, tried]])
})

test('a refusal told in a form that closes under its notice stays in that notice when another channel is refused', () => {
  const open = { opening: 1, key: 'songs' }
  const kept = told.hushed(withUnsaved(NOTHING_TOLD, KEPT, true), open)
  const unseen = { line: false, form: false }
  const all = [ofChannel('talk', 'name', 'name taken'), ofChannel('songs', 'name', 'too long')].reduce((now, one) => told.withUnsaved(now, one, open, unseen), kept)
  const next = told.withUnsaved(all, ofChannel('news', 'name', 'not allowed'), null, unseen)
  assert.equal(wordsIn(noticeOf(next, false).unsaved), '#talk name not saved, #songs name not saved and #news name not saved: name taken; too long; not allowed')
})

test('words that were read stay out of a notice whose question ended before another channel is refused', () => {
  const asks = ofChannel('talk', 'visibility', 'pick everyone or a role')
  const kept = told.hushed(withUnsaved(NOTHING_TOLD, KEPT, true), null)
  const next = withUnsaved(withoutUnsaved(withUnsaved(kept, asks, false), asks, false), ofChannel('news', 'name', 'name taken'), false)
  assert.equal(wordsIn(noticeOf(next, false).unsaved), '#news name not saved: name taken')
})

test('two tries that can still land are both kept over a save of a third channel, and each is told under its own channel', () => {
  let isOut = true
  const lostTry = (channel: string) => ({ ...ofChannel(channel, 'visibility', 'no link'), late: { unsaved: { whats: ['channel visibility'], whys: ['no link'], alone: false }, isOut: () => isOut } })
  const line = [lostTry('music'), ofChannel('talk', 'name', 'name taken'), lostTry('songs')].reduce((now, one) => withUnsaved(now, one, true), NOTHING_TOLD)
  const titles = (now: typeof line) => told.lateParts(now).map(wordsIn)
  const both = ['#music visibility not saved: no link', '#songs visibility not saved: no link']
  assert.deepEqual(titles(line), both)
  const after = told.hushed(line, { opening: 1, key: 'talk' })
  assert.deepEqual([told.lineParts(after).map(wordsIn), titles(after)], [both, both])
  assert.deepEqual(titles(told.hushed(line, { opening: 1, key: 'music' })), both.slice(1))
  assert.equal(told.withoutLanded(after, false), after)
  const beside = withUnsaved(after, ofChannel('talk', 'name', 'not allowed'), true)
  const again = withUnsaved(after, ofChannel('music', 'visibility', 'not allowed'), true)
  isOut = false
  assert.deepEqual([titles(line), told.hushed(line, null)], [[], NOTHING_TOLD])
  const left = (now: typeof line) => told.lineParts(told.withoutLanded(now, false)).map(wordsIn)
  assert.deepEqual([left(after), left(beside), left(again)], [[], ['channel name not saved: not allowed'], ['#music visibility not saved: not allowed']])
  const noticed = { ...after, where: { ...after.where, unsaved: 'notice' as const } }
  assert.deepEqual([told.withoutLanded(noticed, false), told.withoutLanded(after, true)], [noticed, after])
})

test('a channel renamed by another owner keeps its old name in a notice of two channels that is up, and a part that comes meanwhile has the new one in the next notice', () => {
  const both = [ofChannel('music', 'name', 'name taken'), ofChannel('songs', 'cooldown', 'not allowed')].reduce((now, one) => withUnsaved(now, one, false), NOTHING_TOLD)
  const titles = { music: '#music', songs: '#songs' }
  const renamed = { ...titles, songs: '#tunes' }
  const up = told.withNoticeUp(both, false)
  const first = told.namesUp(told.NO_NAMES, noticeOf(up, false).unsaved!, titles)
  const more = withUnsaved(up, ofChannel('songs', 'visibility', 'no answer'), false)
  const still = '#music name not saved and #songs cooldown not saved: name taken; not allowed'
  for (const now of [up, more]) assert.equal(wordsIn(told.withNames(noticeOf(now, false).unsaved!, told.namesUp(first, noticeOf(now, false).unsaved!, renamed))), still)
  const next = told.withNoticeUp(noticeClosed(more, 'unsaved', false), false)
  const drawn = noticeOf(next, false).unsaved!
  assert.equal(wordsIn(told.withNames(drawn, told.namesUp(told.NO_NAMES, drawn, renamed))), '#tunes visibility not saved: no answer')
})

test('a line about the open channel and another one names only the other one', () => {
  const sights = { line: true, form: true }
  const refused = (channel: string, what: string) => ({ whats: [what], whys: ['not allowed'], alone: false, of: { [channel]: `#${channel}` } })
  const both = told.withUnsaved(told.withUnsaved(NOTHING_TOLD, refused('garden', 'channel cooldown'), null, sights), refused('music', 'channel name'), null, sights)
  const names = (open: { opening: number; key: string } | null) => told.lineParts(told.inPlace(both, open)).map(({ whats, named }) => named ?? whats)
  assert.deepEqual(names({ opening: 1, key: 'music' }), [['channel name'], ['garden cooldown']])
  assert.deepEqual(names(null), [['garden cooldown'], ['music name']])
})

for (const [where, inSight] of [['in sight', true], ['out of sight', false]] as const)
  test(`an error of the open channel stands in its form beside the refusal there, and at the top once the form closes: ${where}`, () => {
    const refused = told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, { line: true, form: inSight })
    const both = told.withErrorInForm(refused, BROKE, MUSIC, inSight)
    assert.deepEqual([both.line, both.errorInForm?.error, both.form?.unsaved.whats, both.form?.quiet], [NONE, BROKE, ['channel name'], !inSight])
    assert.deepEqual(noticeOf(both, false), inSight ? NONE : { error: BROKE, unsaved: inForm })
    const moved = told.inPlace(both, null)
    assert.deepEqual([moved.line.error, moved.line.unsaved?.whats, moved.errorInForm, moved.quiet], [BROKE, ['channel name'], undefined, true])
    assert.deepEqual([noticeOf(noticeClosed(both, 'error', false), false).error, noticeClosed(both, 'error', false).errorInForm?.error], [null, BROKE])
    assert.deepEqual([noticeOf(both, true).error, noticeClosed(both, 'error', true).errorInForm], [BROKE, undefined])
  })

test('a later refusal elsewhere leaves the error that stands in the form', () => {
  const now = told.withUnsaved(told.withErrorInForm(NOTHING_TOLD, BROKE, MUSIC, true), ofNews, MUSIC, { line: true, form: true })
  assert.deepEqual([now.errorInForm?.error, now.line.unsaved?.whats], [BROKE, ['channel cooldown']])
})

test('a save with nothing to send takes the error out of its form and leaves the refusal of another channel', () => {
  const both = told.withErrorInForm(told.withUnsaved(NOTHING_TOLD, ofNews, null, { line: true, form: true }), BROKE, MUSIC, true)
  const now = told.withoutOwn(both, { music: '#music' }, MUSIC)
  assert.deepEqual([now.errorInForm, now.line.error, now.line.unsaved?.whats], [undefined, null, ['channel cooldown']])
})

test('words read in a form stay out of the notice of a later refusal, also when the unread question between them has ended', () => {
  const asks = { whats: ['channel visibility'], whys: ['pick everyone or a role'], alone: false, of: { garden: '#garden' } }
  const away = { line: false, form: true }
  const read = told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, { line: true, form: true })
  const asked = told.withUnsaved(read, asks, null, away)
  const names = (now: Parameters<typeof noticeOf>[0]) => noticeOf(now, false).unsaved?.named
  assert.deepEqual(names(asked), ['garden visibility'])
  const later = told.withUnsaved(withoutUnsaved(asked, asks, false), ofNews, null, away)
  assert.deepEqual([names(later), later.line.unsaved?.named], [['news cooldown'], ['music name', 'news cooldown']])
})

test('a reason two parts of a line share stays with the other part when one of them is over', () => {
  const LOST = 'could not reach the server'
  const both = { whats: ['channel visibility', 'channel name'], whys: [LOST], each: [LOST, LOST], alone: false, of: { music: '#music' } }
  const over = { whats: ['channel visibility'], whys: [LOST], alone: false, of: { music: '#music' } }
  const left = withoutUnsaved(withUnsaved(NOTHING_TOLD, both, true), over, false).line.unsaved
  assert.deepEqual([left?.whats, left?.whys, left?.each], [['channel name'], [LOST], [LOST]])
  const three = { ...both, whats: [...both.whats, 'channel cooldown'], whys: [LOST, 'not allowed'], each: [LOST, LOST, 'not allowed'] }
  const two = withoutUnsaved(withUnsaved(NOTHING_TOLD, three, true), over, false).line.unsaved
  assert.deepEqual([two?.whats, two?.whys, two?.each], [['channel name', 'channel cooldown'], [LOST, 'not allowed'], [LOST, 'not allowed']])
  const last = withoutUnsaved(withUnsaved(NOTHING_TOLD, { ...both, each: [LOST, 'not allowed'], whys: [LOST, 'not allowed'] }, true), over, false).line.unsaved
  assert.deepEqual([last?.whats, last?.whys], [['channel name'], ['not allowed']])
})

for (const [what, before] of [
  ['a refusal', told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, { line: true, form: true })],
  ['an error', told.withErrorInForm(NOTHING_TOLD, BROKE, MUSIC, true)]
] as const)
  test(`an error that is drawn is spoken, also when ${what} stood in a form that is closed by then`, () => {
    const late = { what: 'not saved', why: 'x' }
    for (const open of [null, { opening: 2, key: 'news' }]) {
      const now = withError(before, late, open, true)
      const shown = told.inPlace(now, open)
      assert.deepEqual([shown.line.error, shown.quiet, shown.line.unsaved?.whats], [late, false, what === 'an error' ? undefined : ['channel name']])
      assert.equal(told.inPlace(withError(before, late, open, false), open).quiet, true)
    }
    const still = told.inPlace(withError(before, late, MUSIC, true), MUSIC)
    assert.deepEqual([still.form, still.errorInForm, still.quiet], [before.form, before.errorInForm, false])
  })

test('two questions of two channels that end while their notice is up both go after ok', () => {
  const [music, garden] = ['music', 'garden'].map((key) => ({ ...ASKS, of: { [key]: `#${key}` } }))
  const up = [music!, garden!].reduce((now, one) => withUnsaved(now, one, false), NOTHING_TOLD)
  const ended = [music!, garden!].reduce((now, one) => withoutUnsaved(now, one, false), up)
  assert.deepEqual(noticeOf(ended, false).unsaved, noticeOf(up, false).unsaved)
  assert.equal(noticeClosed(ended, 'unsaved', false).line.unsaved, null)
  const one = noticeClosed([garden!, garden!].reduce((now, each) => withoutUnsaved(now, each, false), up), 'unsaved', false)
  assert.deepEqual(one.line.unsaved?.of, music!.of)
  const refused = { ...TAKEN, of: garden!.of }
  const next = noticeClosed(withUnsaved(ended, refused, false), 'unsaved', false)
  assert.deepEqual([next.line.unsaved?.whats, next.line.unsaved?.of], [refused.whats, refused.of])
})

const SONGS = { what: null, why: 'delete #songs: no answer here', channel: 'songs', mayLand: true }
const order = (now: told.Told) => told.lineUnits(now).map(({ error }) => error?.why)
const KICK = { ...BROKE, named: 'bob not kicked', reason: 'broke' }
const NAMED = 'bob not kicked: broke'
const drawn = (now: told.Told) => told.lineUnits(now).flatMap(({ error }, _, units) => (error ? [(units.length > 1 ? told.byPart(error) : error).why] : []))

test('a delete that can still be done stands behind the error that is there, and before one that comes later', () => {
  const late = withError(withError(NOTHING_TOLD, KICK, null, true), SONGS, null, true)
  assert.deepEqual([drawn(late), late.quiet], [[NAMED, SONGS.why], false])
  const early = withError(withError(NOTHING_TOLD, SONGS, null, true), KICK, null, true)
  assert.deepEqual([drawn(early), early.quiet], [[SONGS.why, NAMED], false])
  const again = told.pressedAgain(late, null)
  assert.deepEqual([drawn(again), again.quiet], [[NAMED, SONGS.why], true])
  assert.deepEqual(drawn(withError(told.pressedAgain({ ...late, line: { ...late.line, error: null } }, null), KICK, null, true)), [SONGS.why, NAMED])
})

test('a delete out of sight has a notice of its own, a phone has all errors in one', () => {
  const both = withError(withError(NOTHING_TOLD, KICK, null, true), SONGS, null, false)
  assert.deepEqual([noticeOf(both, false).error, both.quiet], [SONGS, true])
  assert.equal(noticeOf(both, true).error?.why, `${NAMED}; ${SONGS.why}`)
  const closed = noticeClosed(both, 'error', false)
  assert.deepEqual([drawn(closed), noticeOf(closed, false)], [[NAMED, SONGS.why], NONE])
  assert.deepEqual(drawn(noticeClosed(both, 'error', true)), [])
})

test('a delete moves from its form behind the error that is at the top, and is over once it is refused for sure', () => {
  const inFormNow = told.withErrorInForm(withError(NOTHING_TOLD, KICK, MUSIC, true), { ...SONGS, channel: 'music' }, MUSIC, true)
  const moved = told.inPlace(inFormNow, null)
  assert.deepEqual([drawn(moved), moved.quiet, moved.errorInForm], [[NAMED, SONGS.why], true, undefined])
  const refused = { what: 'not deleted', why: 'not allowed', channel: 'music', title: '#songs', reason: 'not allowed', mayLand: false }
  assert.deepEqual(drawn(withError(moved, refused, null, true)), [NAMED, 'delete #songs: not allowed'])
})

test('a delete goes when its channel goes, and nothing else does', () => {
  const both = withError(withError(NOTHING_TOLD, KICK, null, true), SONGS, null, true)
  assert.deepEqual(drawn(both), [NAMED, SONGS.why])
  assert.equal(told.withoutGone(both, () => true), both)
  const left = told.withoutGone(both, (channel) => channel !== 'songs')
  assert.deepEqual([drawn(left), left.quiet, left.deletes], [[KICK.why], true, undefined])
})

test('a part that comes while a notice is up has the new name of its channel in the next notice, and the one that is up keeps the old one', () => {
  const visibility = { whats: ['channel visibility'], whys: ['not allowed'], alone: false, of: { music: '#music' } }
  const cooldown = { whats: ['channel cooldown'], whys: ['no answer'], alone: false, of: { music: '#songs' } }
  const up = told.withNoticeUp(withUnsaved(NOTHING_TOLD, visibility, false), false)
  const first = told.namesUp(told.NO_NAMES, noticeOf(up, false).unsaved, { music: '#music' })
  const both = withUnsaved(up, cooldown, false)
  assert.equal(told.namesUp(first, noticeOf(both, false).unsaved, { music: '#songs' }), first)
  assert.deepEqual(noticeOf(both, false).unsaved, visibility)
  const next = told.withNoticeUp(noticeClosed(both, 'unsaved', false), false)
  const drawn = noticeOf(next, false).unsaved!
  assert.deepEqual([drawn.whats, next.turn !== up.turn], [['channel cooldown'], true])
  assert.deepEqual(told.namesUp(told.NO_NAMES, drawn, { music: '#songs' }), { music: '#songs', 'music cooldown': '#songs' })
  assert.equal(told.namesUp(first, null, { music: '#songs' }), told.NO_NAMES)
})

for (const phone of [false, true])
  test(`a second delete waits behind the notice that is up, also when another part of settings opens${phone ? ', on a phone' : ''}`, () => {
    const music = { ...SONGS, channel: 'music', why: 'delete #music: no answer here' }
    const up = told.withNoticeUp(withError(NOTHING_TOLD, SONGS, null, false), phone)
    for (const now of [withError(up, music, null, true), told.leftPart(withError(up, music, null, true)), told.pressedAgain(withError(up, music, null, true), null)]) {
      assert.equal(noticeOf(now, phone).error, SONGS)
      const next = told.withNoticeUp(noticeClosed(now, 'error', phone), phone)
      assert.equal(noticeOf(next, phone).error, music)
      assert.deepEqual(noticeOf(noticeClosed(next, 'error', phone), phone), NONE)
    }
  })

test('two deletes that failed before the notice comes up stand in one notice, in the order pressed', () => {
  const [songs, music] = ['songs', 'music'].map((channel, pressed) => ({ what: null, why: channel, channel, mayLand: true, pressed }))
  const line = withError(withError(NOTHING_TOLD, music!, null, true), songs!, null, true)
  assert.equal(noticeOf(told.withNoticeUp(line, true), true).error?.why, 'songs; music')
})

test('two deletes stand in the order pressed, whichever is told first, also in the notice of a phone with the first channel open', () => {
  const [first, second] = ['songs', 'music'].map((channel, pressed) => ({ what: null, why: channel, channel, mayLand: true, pressed }))
  const late = withError(withError(withError(NOTHING_TOLD, second!, null, true), BROKE, null, true), first!, null, true)
  assert.deepEqual(order(late), ['songs', 'music', BROKE.why])
  const open = { opening: 1, key: 'songs' }
  assert.equal(noticeOf(told.withErrorInForm(withError(NOTHING_TOLD, second!, open, true), first!, open, true), true).error?.why, 'songs; music')
  const again = withError(late, { ...first!, pressed: 2 }, null, true)
  assert.deepEqual(order(again), ['music', BROKE.why, 'songs'])
})

for (const phone of [false, true])
  test(`a save with nothing to send takes the notice of its own channel away, and the refusal of another channel that waited comes up${phone ? ', on a phone' : ''}`, () => {
    const sights = { line: false, form: false }
    const up = told.withNoticeUp(told.withUnsaved(NOTHING_TOLD, inForm, MUSIC, sights), phone)
    const now = told.withNoticeUp(told.withoutOwn(told.withUnsaved(up, ofNews, MUSIC, sights), { music: '#music' }, MUSIC), phone)
    assert.deepEqual(noticeOf(now, phone).unsaved?.whats, ['channel cooldown'])
    assert.deepEqual(noticeOf(noticeClosed(now, 'unsaved', phone), phone), NONE)
  })

for (const phone of [false, true])
  for (const first of ['the delete', 'the refused delete'])
    test(`a delete refused in the form of its channel and a delete of another channel without an answer are both told, ${first} first${phone ? ', on a phone' : ''}`, () => {
      const refused = { what: 'not deleted', why: 'not allowed', channel: 'music', mayLand: false }
      const tells = [(now: told.Told) => withError(now, SONGS, MUSIC, false), (now: told.Told) => told.withErrorInForm(now, refused, MUSIC, false)]
      const [one, two] = first === 'the delete' ? tells : tells.reverse()
      const now = two!(told.withNoticeUp(one!(NOTHING_TOLD), phone))
      const next = told.withNoticeUp(noticeClosed(now, 'error', phone), phone)
      const whys = [now, next].map((each) => noticeOf(each, phone).error?.why)
      assert.deepEqual(whys, first === 'the delete' ? [SONGS.why, refused.why] : [refused.why, SONGS.why])
      assert.deepEqual(noticeOf(noticeClosed(next, 'error', phone), phone), NONE)
    })

for (const phone of [false, true])
  test(`a refusal whose notice is up stays when a delete fails behind it, and the delete is told after ok${phone ? ', on a phone' : ''}`, () => {
    const up = told.withNoticeUp(withUnsaved(NOTHING_TOLD, ofNews, false), phone)
    const now = withError(up, SONGS, null, false)
    assert.deepEqual(noticeOf(now, phone), { error: null, unsaved: ofNews })
    const next = told.withNoticeUp(noticeClosed(now, 'unsaved', phone), phone)
    assert.deepEqual(noticeOf(next, phone), { error: SONGS, unsaved: null })
    assert.deepEqual(noticeOf(noticeClosed(next, 'error', phone), phone), NONE)
  })

for (const isUp of [true, false])
  test(`a question that still stands is told when the same question of another channel beside it has ended, ${isUp ? 'after the notice that is up' : 'in the notice that comes up'}`, () => {
    const [music, garden] = ['music', 'garden'].map((key) => ({ ...ASKS, of: { [key]: `#${key}` } }))
    const away = { line: false, form: true }
    const read = told.withUnsaved(NOTHING_TOLD, { ...inForm, of: { two: '#two' } }, { opening: 1, key: 'two' }, { line: true, form: true })
    const before = isUp ? told.withNoticeUp(told.withUnsaved(read, { ...TAKEN, of: { songs: '#songs' } }, null, away), false) : read
    const asked = [music!, garden!].reduce((now, one) => told.withUnsaved(now, one, null, away), before)
    const now = told.withUnsaved(withoutUnsaved(asked, music!, false), ofNews, null, away)
    assert.deepEqual(noticeOf(isUp ? noticeClosed(now, 'unsaved', false) : now, false).unsaved?.named, ['garden visibility', 'news cooldown'])
  })

test('a delete refused in its form stands at the top beside the error that is there once the form closes, until the part of each ends', () => {
  const refused = { what: 'not deleted', why: 'not allowed', channel: 'music', mayLand: false }
  for (const inSight of [true, false]) {
    const both = told.withErrorInForm(withError(NOTHING_TOLD, BROKE, MUSIC, true), refused, MUSIC, inSight)
    const moved = told.inPlace(both, null)
    assert.deepEqual([order(moved), moved.quiet, moved.errorInForm], [[BROKE.why, refused.why], true, undefined])
    assert.equal(noticeOf(moved, false).error, inSight ? null : refused)
    assert.equal(noticeOf(moved, true).error?.why, [BROKE, refused].map(errorText).join('; '))
    assert.deepEqual([order(told.pressedAgain(moved, null)), order(told.leftPart(moved)), order(told.withoutOwn(moved, { music: '#music' }, null)), order(told.withoutGone(moved, () => false))], [[BROKE.why, refused.why], [], [BROKE.why], [BROKE.why]])
  }
})

for (const phone of [false, true])
  test(`two other errors both stand in the order told, and a new failure of one press takes the place of its own${phone ? ', on a phone' : ''}`, () => {
    const other = (press: string, why: string) => ({ what: `not ${press}`, why, press })
    const [added, kicked] = [other('added', 'limit'), other('kicked', 'broke')]
    const both = withError(withError(withError(NOTHING_TOLD, added, null, true), SONGS, null, true), kicked, null, true)
    assert.deepEqual(order(both), ['limit', SONGS.why, 'broke'])
    assert.equal(noticeOf(both, true).error?.why, `not added: limit; ${SONGS.why}; not kicked: broke`)
    assert.deepEqual(order(withError(both, other('added', 'server error'), null, true)), [SONGS.why, 'broke', 'server error'])
    assert.deepEqual(order(withError(both, other('kicked', 'server error'), null, true)), ['limit', SONGS.why, 'server error'])
    assert.deepEqual(order(told.pressedBeside(both, null, 'added')), [SONGS.why, 'broke'])
    assert.deepEqual(order(told.leftPart(both)), [])
    const up = told.withNoticeUp(withError(NOTHING_TOLD, added, null, false), phone)
    const now = withError(up, kicked, null, false)
    assert.deepEqual([order(now), noticeOf(now, phone).error], [['limit', 'broke'], added])
    const next = told.withNoticeUp(noticeClosed(now, 'error', phone), phone)
    assert.deepEqual([order(next), noticeOf(next, phone).error], [phone ? ['broke'] : ['limit', 'broke'], kicked])
    assert.deepEqual(noticeOf(noticeClosed(next, 'error', phone), phone), NONE)
  })

test('a refused delete and the other error each end at a press of their own, and at no other', () => {
  const refused = (channel: string) => ({ what: 'not deleted', why: `${channel} not allowed`, channel, mayLand: false })
  const other = { what: 'not added', why: 'broke', press: 'added channel' }
  const errors = [refused('music'), other, refused('songs')]
  for (const tells of [errors, [...errors].reverse()]) {
    const all = tells.reduce((now, error) => withError(now, error, null, true), NOTHING_TOLD)
    const left = (now: told.Told) => order(now).toSorted()
    const whys = ['broke', 'music not allowed', 'songs not allowed']
    assert.deepEqual(left(all), whys)
    for (const own of [undefined, 'two', 'added role']) assert.deepEqual(left(told.pressedBeside(all, null, own)), whys)
    for (const [own, why] of [['music', 'music not allowed'], ['songs', 'songs not allowed'], ['added channel', 'broke']] as const)
      assert.deepEqual(left(told.pressedBeside(all, null, own)), whys.filter((one) => one !== why))
    assert.deepEqual(left(told.hushed(all, MUSIC)), ['broke', 'songs not allowed'])
    assert.deepEqual(left(told.leftPart(all)), [])
  }
})

test('a save that can still land keeps its notice up at the next press, and one that comes meanwhile waits behind it', () => {
  const late = (channel: string) => {
    const one = ofChannel(channel, 'visibility', 'no answer')
    return { ...one, late: { isOut: () => true, unsaved: one } }
  }
  const up = told.withNoticeUp(withUnsaved(NOTHING_TOLD, late('music'), false), false)
  const now = told.hushed(withUnsaved(up, late('songs'), false), null)
  assert.deepEqual(noticeOf(now, false), noticeOf(up, false))
  const next = told.withNoticeUp(noticeClosed(now, 'unsaved', false), false)
  assert.deepEqual(Object.keys(noticeOf(next, false).unsaved?.of ?? {}), ['songs'])
})

for (const phone of [false, true])
  test(`a delete that waits behind a notice of another delete has the name its channel has when it comes up${phone ? ', on a phone' : ''}`, () => {
    const lost = (channel: string) => ({ what: null, why: `delete #${channel}: no answer here`, channel, title: `#${channel}`, reason: 'no answer here', mayLand: true })
    const both = ['songs', 'garden'].reduce((now, channel) => told.withNoticeUp(withError(now, lost(channel), null, false), phone), NOTHING_TOLD)
    const now = told.withNoticeUp(told.withTitles(both, { songs: '#old songs', garden: '#roses' }), phone)
    assert.equal(noticeOf(now, phone).error?.why, lost('songs').why)
    assert.equal(noticeOf(told.withNoticeUp(noticeClosed(now, 'error', phone), phone), phone).error?.why, 'delete #roses: no answer here')
  })

test('two deletes refused while a notice is up stand in the next one, each with its channel', () => {
  const refused = (channel: string) => ({ what: 'not deleted', why: 'not allowed', channel, title: `#${channel}`, reason: 'not allowed', mayLand: false })
  const up = told.withNoticeUp(withError(NOTHING_TOLD, SONGS, null, false), true)
  const now = ['music', 'garden'].reduce((each, channel) => withError(each, refused(channel), null, false), up)
  assert.equal(noticeOf(told.withNoticeUp(noticeClosed(now, 'error', true), true), true).error?.why, 'delete #music: not allowed; delete #garden: not allowed')
})

test('a refused delete names its channel in a notice: as channel when it was told in its form, and beside another failure of a phone', () => {
  const refused = { what: 'not deleted', why: 'not allowed', channel: 'music', title: '#music', reason: 'not allowed', mayLand: false }
  const open = { opening: 1, key: 'music' }
  const inForm = told.withErrorInForm(NOTHING_TOLD, refused, open, false)
  assert.equal(told.errorLead(noticeOf(inForm, false).error), 'channel not deleted')
  assert.equal(told.errorLead(noticeOf(told.inPlace(told.withNoticeUp(inForm, false), null), false).error), 'channel not deleted')
  assert.equal(told.errorLead(noticeOf(told.inPlace(inForm, null), false).error), '#music not deleted')
  assert.equal(told.errorLead(noticeOf(told.inPlace(told.withErrorInForm(NOTHING_TOLD, refused, open, true), null), true).error), '#music not deleted')
  assert.equal(told.errorLead(noticeOf(withError(NOTHING_TOLD, refused, null, false), false).error), '#music not deleted')
  assert.deepEqual([told.errorLead(BROKE), told.errorLead(SONGS), told.errorLead(null)], [undefined, undefined, undefined])
  const both = noticeOf(withError(withError(NOTHING_TOLD, refused, null, true), SONGS, null, true), true).error
  assert.deepEqual([both?.why, told.errorLead(both)], ['delete #music: not allowed; delete #songs: no answer here', undefined])
})
