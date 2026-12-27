import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, FAILURES, focus, go, hold, leave, link, openPage, pass, release, says, see, setStage, stage } from './fake-page.ts'

await setStage([], '/club', /nothing\.tsx$/)

const { createElement, Fragment, useLayoutEffect } = await import('react')
const { startEvents } = await import('../src/infra/events.ts')
const { accountAtom, meAtom, myIdAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { loadMyEmotes, usableEmotes, useEmoteSections, useMyEmoteGroup, useUsableEmotes } = await import('../src/infra/emotes.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { store } = await import('../src/infra/store.ts')

const MINE = '/api/emotes/mine'
const CLUB = `${MINE}?group=club`
const ID = '11111111-1111-4111-8111-111111111111'

let who: string | null = 'ann'
let made = ''
let how: (() => Response) | null = null
let left = Infinity
let asked: { path: string; at: number }[] = []
const drawn = { offered: '', picker: '' as string | null, group: null as string | null }
const everDrawn = new Set<string>()

stage.answer = (path, search) => {
  if (path !== MINE) return says(200, path === '/api/me' ? { id: who && `id-${who}`, name: who } : {})
  const group = search.get('group')
  asked.push({ path: group ? `${MINE}?group=${group}` : MINE, at: Date.now() })
  if (how && asked.length <= left) return how
  if (!who) return says(200, { emotes: [], group: null, sections: [] })
  const own = { id: ID, name: `${who}${made}`, group: 'home', badge: null }
  const there = { id: ID, name: `${who}club${made}`, group: 'club', badge: null }
  const sections = [...(group ? [{ group: 'club', badge: null, emotes: [there] }] : []), { group: 'home', badge: null, emotes: [own] }]
  return says(200, { emotes: [own], group: 'home', sections })
}

const names = (list: readonly { name: string }[]) => list.map(({ name }) => name).join()
const Row = ({ group }: { group: string | null }) => {
  useUsableEmotes(group)
  return null
}
const pageOf = (group: string | null) => () => {
  const offered = names(useUsableEmotes(group))
  const sections = useEmoteSections(group)
  const own = useMyEmoteGroup()
  useLayoutEffect(() => {
    Object.assign(drawn, { offered, picker: sections && names(sections.flatMap((one) => one.emotes)), group: own })
    everDrawn.add(offered)
  })
  return createElement(Fragment, null, ...Array.from({ length: 20 }, (_, key) => createElement(Row, { key, group })))
}
const Nothing = () => null
const open = async (at: string) => {
  await openPage(at, { '/club': pageOf('club'), '/dm': pageOf(null), '/away': Nothing })
  await pass(50)
}
const fail = (next: () => Response = down, times = Infinity) => {
  how = next
  left = asked.length + times
}
const up = () => void (how = null)
const become = async (name: string | null) => {
  who = name
  store.set(myIdAtom, name && `id-${name}`)
  store.set(meAtom, name)
  store.set(accountAtom, store.get(accountAtom) + 1)
  await pass(50)
}
const count = (path: string) => asked.filter((one) => one.path === path).length
const PLACES = [
  { at: '/club', group: 'club', path: CLUB, full: (name: string) => `${name}club,${name}` },
  { at: '/dm', group: null, path: MINE, full: (name: string) => name }
]

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(async () => {
  up()
  made = ''
  stage.line = null
  stage.holds = /^\/api\/emotes\/mine/
  stage.reports.length = 0
  store.set(viewerUnsureAtom, false)
  await become('ann')
  asked = []
  everDrawn.clear()
})
afterEach(async () => {
  stage.line = null
  leave()
  await become(null)
  await see('visible')
})

for (const { at, group, full } of PLACES) {
  for (const [why, broke] of FAILURES)
    test(`${at}: emotes whose first answers are ${why} are there after the wait`, async () => {
      fail(broke, group ? 2 : 1)
      await open(at)
      assert.equal(names(usableEmotes(group)), '')
      assert.equal(drawn.picker, null)
      await pass(5_000)
      assert.equal(names(usableEmotes(group)), full('ann'))
      assert.deepEqual(drawn, { offered: full('ann'), picker: full('ann'), group: 'home' })
      const before = asked.length
      await pass(120_000)
      focus()
      link(true)
      await pass(5_000)
      assert.equal(asked.length, before)
    })

  test(`${at}: a long outage is asked one at a time, with growing waits, and told once`, async () => {
    fail(() => says(500, { error: 'broke' }))
    await open(at)
    await pass(300_000)
    for (const path of new Set(asked.map((one) => one.path))) {
      const times = asked.filter((one) => one.path === path).map((one) => one.at)
      const gaps = times.slice(1).map((time, i) => time - times[i]!)
      assert.ok(times.length >= 6 && times.length <= 16, `${path} asked ${times.length} times`)
      assert.ok(gaps.slice(6).every((gap) => gap >= 15_000), `${path} waits ${gaps}`)
    }
    assert.ok(stage.reports.length <= 1, `${stage.reports.length} reports`)
    up()
    await pass(60_000)
    assert.equal(drawn.offered, full('ann'))
  })

  test(`${at}: a returning tab and a returning link ask at once`, async () => {
    const linkBack = async () => {
      link(false)
      link(true)
    }
    const tabBack = async () => {
      await see('hidden')
      await see('visible')
    }
    for (const [what, back] of Object.entries({ focus, linkBack, tabBack })) {
      fail()
      await open(at)
      await pass(120_000)
      const before = asked.length
      await back()
      await pass(2_100)
      assert.ok(asked.length > before, what)
      up()
      await back()
      await pass(2_100)
      assert.equal(drawn.offered, full('ann'), what)
      leave()
      await become(null)
      await become('ann')
    }
  })

  test(`${at}: nobody asks once the readers have left, and the next one asks at once`, async () => {
    fail()
    await open(at)
    await pass(20_000)
    go('/away')
    await pass(50)
    const before = asked.length
    await pass(120_000)
    focus()
    link(true)
    await pass(5_000)
    assert.equal(asked.length, before)
    up()
    go(at)
    await pass(100)
    assert.equal(drawn.offered, full('ann'))
  })

  test(`${at}: a refusal is not asked again until somebody comes back`, async () => {
    fail(() => says(403, { error: 'no' }))
    await open(at)
    const before = asked.length
    assert.equal(before, group ? 2 : 1)
    await pass(120_000)
    focus()
    await pass(5_000)
    assert.equal(asked.length, before)
    up()
    go('/away')
    await pass(50)
    go(at)
    await pass(100)
    assert.equal(drawn.offered, full('ann'))
  })

  test(`${at}: signing out while the list is down stops the asks and shows nothing`, async () => {
    fail()
    await open(at)
    await pass(3_000)
    await become(null)
    const before = asked.length
    up()
    await pass(120_000)
    focus()
    await pass(5_000)
    assert.equal(asked.length, before)
    assert.equal(drawn.offered, '')
    await become('ann')
    assert.equal(drawn.offered, full('ann'))
  })

  test(`${at}: another account never gets the answer of a repeated ask still out`, async () => {
    fail(down, group ? 2 : 1)
    await open(at)
    const held = hold()
    await pass(5_000)
    assert.equal(held.length, group ? 2 : 1)
    stage.line = null
    everDrawn.clear()
    await become('bob')
    assert.equal(drawn.offered, full('bob'))
    await release(held)
    await pass(60_000)
    assert.equal(names(usableEmotes(group)), full('bob'))
    assert.deepEqual([...everDrawn].filter((one) => one.includes('ann')), [])
  })

  test(`${at}: the failure of a left account's ask does not start one for the next`, async () => {
    fail()
    const held = hold()
    await open(at)
    stage.line = null
    up()
    await become('bob')
    const before = asked.length
    await release(held)
    await pass(120_000)
    assert.equal(asked.length, before)
    assert.equal(names(usableEmotes(group)), full('bob'))
  })

  test(`${at}: ann, bob and ann again: the first answer is not taken twice`, async () => {
    const held = hold()
    await open(at)
    stage.line = null
    made = '2'
    await become('bob')
    await become('ann')
    const now = names(usableEmotes(group))
    await release(held)
    await pass(50)
    assert.equal(names(usableEmotes(group)), now)
    assert.match(now, /2/)
  })

  test(`${at}: while it is unsure who is here nothing is asked again or taken`, async () => {
    fail(down, group ? 2 : 1)
    await open(at)
    const held = hold()
    await pass(3_000)
    who = 'bob'
    tellLogin('in')
    store.set(viewerUnsureAtom, true)
    stage.line = null
    const before = asked.length
    await release(held)
    await pass(120_000)
    focus()
    await pass(5_000)
    assert.equal(asked.length, before)
    assert.equal(names(usableEmotes(group)), '')
    who = 'ann'
    store.set(viewerUnsureAtom, false)
    await pass(3_000)
    assert.equal(names(usableEmotes(group)), full('ann'))
  })
}

test('a kept list whose refresh fails stays and is new after the wait', async () => {
  await open('/club')
  assert.equal(drawn.offered, 'annclub,ann')
  made = '2'
  fail(down, 2)
  await loadMyEmotes()
  await pass(50)
  assert.equal(drawn.offered, 'annclub,ann')
  await pass(5_000)
  assert.equal(drawn.offered, 'annclub2,ann2')
  assert.equal(store.get(meAtom), 'ann')
  assert.equal(count(CLUB), 3)
  assert.equal(count(MINE), 3)
})

test('a late older answer does not replace a newer one', async () => {
  const held = hold()
  await open('/club')
  stage.line = null
  made = '2'
  await loadMyEmotes()
  await release(held)
  await pass(50)
  assert.equal(names(usableEmotes(null)), 'ann2')
})

for (const [what, misses] of [['first', 0], ['repeated', 2]] as const)
  for (const reads of [true, false])
    test(`emotes changed while a group's ${what} ask is out are there, ${reads ? 'read' : 'left'}`, async () => {
      if (misses) fail(down, misses)
      const held = hold()
      if (misses) stage.line = null
      await open('/club')
      if (misses) {
        stage.line = held
        await pass(3_000)
      }
      assert.equal(count(CLUB), misses ? 2 : 1)
      assert.equal(held.length, 2)
      if (!reads) go('/away')
      stage.line = null
      made = '2'
      await loadMyEmotes()
      await release(held)
      await pass(50)
      if (!reads) go('/club')
      await pass(60_000)
      assert.equal(names(usableEmotes('club')), 'annclub2,ann2')
      assert.equal(drawn.offered, 'annclub2,ann2')
      assert.equal(count(CLUB), misses ? 3 : 2)
    })

test('emotes changed while a group waits to be asked again are asked for at once', async () => {
  fail(down, 2)
  await open('/club')
  made = '2'
  await loadMyEmotes()
  await pass(50)
  assert.equal(drawn.offered, 'annclub2,ann2')
  await pass(60_000)
  assert.equal(count(CLUB), 2)
})

test('changed emotes do not ask for a refused group or one nobody asked for', async () => {
  for (const status of [403, 404]) {
    fail(() => says(status, { error: 'no' }))
    await open('/club')
    const before = count(CLUB)
    up()
    await loadMyEmotes()
    await pass(60_000)
    assert.equal(count(CLUB), before, `${status}`)
    leave()
    await become(null)
    await become('ann')
  }
  await open('/dm')
  const before = count(CLUB)
  await loadMyEmotes()
  await pass(60_000)
  assert.equal(count(CLUB), before)
})

test('changed emotes do not ask for a failing group nobody reads', async () => {
  fail()
  await open('/club')
  go('/away')
  for (const wait of [50, 60_000]) {
    await pass(wait)
    const before = count(CLUB)
    await loadMyEmotes()
    await pass(1_000)
    assert.equal(count(CLUB), before)
  }
})
