import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, FAILURES, focus, go, hold, leave, link, openPage, pass, release, says, see, setStage, stage } from './fake-page.ts'

await setStage([], '/a', /nothing\.tsx$/)

const { createElement, Fragment, useLayoutEffect } = await import('react')
const { startEvents } = await import('../src/infra/events.ts')
const { accountAtom, meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { knownEmote, useEmotes } = await import('../src/infra/emotes.ts')
const { store } = await import('../src/infra/store.ts')

const LOOKUP = '/api/emotes'
let made = 0
const fresh = (kind: 'a' | 'd') => `${kind}${String((made += 1)).padStart(7, '0')}-1111-4111-8111-111111111111`
const many = (n: number) => Array.from({ length: n }, () => fresh('a'))
const nameOf = (id: string) => `n${id.slice(1, 8)}`

let how: ((ids: string[]) => (() => Response) | null) | null = null
let asked: { ids: string[]; at: number }[] = []
let drawn = new Map<string, string>()

stage.answer = (path, search) => {
  if (path !== LOOKUP) return says(200, {})
  const ids = search.get('ids')!.split(',')
  asked.push({ ids, at: Date.now() })
  const broke = how?.(ids)
  if (broke) return broke
  return says(200, { emotes: ids.filter((id) => id.startsWith('a')).map((id) => ({ id, name: nameOf(id), group: 'club', badge: null })) })
}

const Row = ({ ids }: { ids: readonly string[] }) => {
  const emotes = useEmotes(ids)
  useLayoutEffect(() => {
    for (const id of ids) {
      const now = emotes.get(id.toLowerCase())
      drawn.set(id, now === null ? 'unknown' : (now?.name ?? 'nothing'))
    }
  })
  return null
}
const pageOf =
  (...rows: (readonly string[])[]) =>
  () =>
    createElement(Fragment, null, ...rows.map((ids, key) => createElement(Row, { key, ids })))
const open = async (pages: Record<string, (readonly string[])[]>) => {
  await openPage('/a', { '/b': () => null, ...Object.fromEntries(Object.entries(pages).map(([at, rows]) => [at, pageOf(...rows)])) })
  await pass(50)
}
const fail = (next: () => Response = down, times = Infinity) => {
  let left = times
  how = () => ((left -= 1) >= 0 ? next : null)
}
const up = () => void (how = null)
const times = (id: string) => asked.filter((one) => one.ids.includes(id)).length
const become = async (name: string | null) => {
  store.set(meAtom, name)
  store.set(accountAtom, store.get(accountAtom) + 1)
  await pass(50)
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(async () => {
  up()
  stage.line = null
  stage.holds = /^\/api\/emotes$/
  stage.reports.length = 0
  await become('ann')
  asked = []
  drawn = new Map()
})
afterEach(async () => {
  up()
  stage.line = null
  await pass(60_000)
  leave()
  await see('visible')
})

for (const [why, broke] of FAILURES)
  test(`emotes whose first lookup is ${why} have their names after the wait, a deleted one is unknown`, async () => {
    const live = fresh('a')
    const gone = fresh('d')
    fail(broke, 1)
    await open({ '/a': [[live], [gone], [live, gone]] })
    assert.equal(drawn.get(live), 'nothing')
    assert.equal(asked.length, 1)
    await pass(5_000)
    assert.equal(drawn.get(live), nameOf(live))
    assert.equal(drawn.get(gone), 'unknown')
    assert.equal(knownEmote(gone), null)
    assert.equal(asked.length, 2)
    await pass(120_000)
    focus()
    link(false)
    link(true)
    await pass(5_000)
    assert.equal(asked.length, 2)
  })

test('a long outage is one ask at a time, with growing waits', async () => {
  const ids = many(5)
  fail()
  await open({ '/a': ids.map((id) => [id]) })
  await pass(300_000)
  const at = asked.map((one) => one.at)
  const gaps = at.slice(1).map((time, i) => time - at[i]!)
  assert.ok(at.length >= 6 && at.length <= 16, `asked ${at.length} times`)
  assert.ok(gaps.slice(6).every((gap) => gap >= 15_000), `waits ${gaps}`)
  assert.ok(asked.every((one) => one.ids.length === 5))
  up()
  await pass(60_000)
  assert.deepEqual(ids.map((id) => drawn.get(id)), ids.map(nameOf))
})

test('a returning tab and a returning link ask at once', async () => {
  const linkBack = async () => {
    link(false)
    link(true)
  }
  const tabBack = async () => {
    await see('hidden')
    await see('visible')
  }
  for (const [what, back] of Object.entries({ focus, linkBack, tabBack })) {
    const id = fresh('a')
    fail()
    await open({ '/a': [[id]] })
    await pass(120_000)
    up()
    await back()
    await pass(2_100)
    assert.equal(drawn.get(id), nameOf(id), what)
    leave()
  }
})

test('only what is still on screen is asked again, and the rest when it is seen again', async () => {
  const stays = fresh('a')
  const goes = fresh('a')
  fail()
  await open({ '/a': [[stays], [goes]], '/c': [[stays]] })
  go('/c')
  await pass(50)
  asked = []
  await pass(20_000)
  assert.ok(times(stays) > 0)
  assert.equal(times(goes), 0)
  up()
  await pass(60_000)
  assert.equal(drawn.get(stays), nameOf(stays))
  assert.equal(times(goes), 0)
  go('/a')
  await pass(100)
  assert.equal(drawn.get(goes), nameOf(goes))
})

test('nobody asks once every reader has left, and the next one asks at once', async () => {
  const id = fresh('a')
  fail()
  await open({ '/a': [[id]] })
  await pass(20_000)
  go('/b')
  await pass(50)
  asked = []
  await pass(120_000)
  focus()
  link(false)
  link(true)
  await pass(5_000)
  assert.equal(asked.length, 0)
  up()
  go('/a')
  await pass(100)
  assert.equal(drawn.get(id), nameOf(id))
})

test('rows coming and going during an outage ask at most once in two seconds', async () => {
  const id = fresh('a')
  fail()
  await open({ '/a': [[id]] })
  asked = []
  for (let i = 0; i < 100; i++) {
    go('/b')
    await pass(50)
    go('/a')
    await pass(50)
  }
  assert.ok(asked.length <= 6, `asked ${asked.length} times in ten seconds`)
})

test('a new emote is asked at once during an outage, and its answer brings the others', async () => {
  const old = fresh('a')
  const late = fresh('a')
  fail()
  await open({ '/a': [[old]], '/c': [[old], [late]] })
  await pass(100_000)
  up()
  go('/c')
  await pass(100)
  assert.equal(drawn.get(late), nameOf(late))
  await pass(2_100)
  assert.equal(drawn.get(old), nameOf(old))
  const before = asked.length
  await pass(120_000)
  assert.equal(asked.length, before)
})

test('one part of a long list that fails does not hold or repeat the others', async () => {
  const ids = many(250)
  let broken = true
  how = (part) => (broken && part.includes(ids[120]!) ? down : null)
  await open({ '/a': [ids] })
  assert.equal(drawn.get(ids[0]!), nameOf(ids[0]!))
  assert.equal(drawn.get(ids[240]!), nameOf(ids[240]!))
  assert.equal(drawn.get(ids[120]!), 'nothing')
  await pass(20_000)
  broken = false
  await pass(30_000)
  assert.equal(drawn.get(ids[120]!), nameOf(ids[120]!))
  assert.equal(times(ids[0]!), 1)
  assert.equal(times(ids[240]!), 1)
  assert.ok(asked.every((one) => one.ids.length <= 100))
})

test('a refusal is not asked again until the emote is seen again', async () => {
  const id = fresh('a')
  fail(() => says(403, { error: 'no' }))
  await open({ '/a': [[id]] })
  await pass(120_000)
  focus()
  await pass(5_000)
  assert.equal(asked.length, 1)
  up()
  go('/b')
  await pass(50)
  go('/a')
  await pass(100)
  assert.equal(drawn.get(id), nameOf(id))
})

test('the link coming back during an ask that fails asks at once', async () => {
  const id = fresh('a')
  fail()
  await open({ '/a': [[id]] })
  await pass(100_000)
  const held = hold()
  await pass(40_000)
  assert.equal(held.length, 1)
  link(false)
  link(true)
  up()
  await release(held)
  await pass(2_100)
  assert.equal(drawn.get(id), nameOf(id))
})

test('signing out and another account with an ask still out leave one ask and the same public name', async () => {
  const id = fresh('a')
  fail(down, 1)
  await open({ '/a': [[id]] })
  const held = hold()
  await pass(3_000)
  assert.equal(held.length, 1)
  await become(null)
  await become('bob')
  await pass(1_000)
  assert.equal(held.length, 1)
  await release(held)
  assert.equal(drawn.get(id), nameOf(id))
  assert.equal(asked.length, 2)
})
