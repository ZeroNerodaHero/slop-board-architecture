import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, FAILURES, focus, hold, leave, link, openPage, pass, release, says, setStage, stage } from './fake-page.ts'

await setStage([], '/')

const { useLayoutEffect } = await import('react')
const { startEvents } = await import('../src/infra/events.ts')
const { forgetMe, meAtom, nameChanged, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { clearFavoriteFailure, setFavorite, useFavoriteFailure, useFavorites } = await import('../src/infra/favorites.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, gcTime: Infinity } })

const LIST = '/api/me/watches'
const thread = (slug: string) => ({ board: 'tech', hue: 200, slug, subject: slug, archived: false, excerpt: null })
const NO_ANSWER: [string, () => Response][] = [...FAILURES, ['a 503', down], ['a 504', () => new Response('', { status: 504 })], ['a 524', () => new Response('', { status: 524 })]]

let who: string | null = 'ann'
let kept: Record<string, string[]> = {}
let lost: ((slug: string) => (() => Response) | null) | null = null
let reaches = true
let failing: (() => Response) | null = null
let starred: string[] = []
let words: string | null = null

let method = 'GET'
let writes: string[] = []
const fakeFetch = globalThis.fetch
globalThis.fetch = ((input: string, init?: RequestInit) => {
  method = init?.method ?? 'GET'
  return fakeFetch(input, init)
}) as typeof fetch

stage.answer = (path) => {
  if (path === '/api/me') return says(200, { id: who && `id-${who}`, name: who })
  if (path === LIST) return failing ?? says(200, { watches: (kept[who ?? ''] ?? []).map((slug) => ({ ...thread(slug), at: 1, unread: 0 })), away: [] })
  if (path.startsWith(`${LIST}/`)) {
    const slug = path.split('/').at(-1)!
    writes.push(`${method} ${slug}`)
    if (reaches && who) kept[who] = [...(kept[who] ?? []).filter((one) => one !== slug), ...(method === 'PUT' ? [slug] : [])]
    return lost?.(slug) ?? new Response(null, { status: 204 })
  }
  return says(200, {})
}

const Page = () => {
  const { threads } = useFavorites()
  const failure = useFavoriteFailure()
  useLayoutEffect(() => {
    starred = threads.map(({ slug }) => slug).toSorted()
    words = failure
  }, [threads, failure])
  return null
}
const asks = () => stage.asks.filter(({ path }) => path === LIST).length
const become = async (name: string | null) => {
  who = name
  tellLogin(name ? 'in' : 'out')
  if (name) store.set(meAtom, name)
  else forgetMe()
  await pass(50)
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(async () => {
  kept = { ann: ['old'], bob: ['bobs'] }
  lost = null
  failing = null
  reaches = true
  stage.line = null
  stage.holds = /^\/api\/me\/watches$/
  store.set(viewerUnsureAtom, false)
  await become('ann')
  await openPage('/', { '/': Page })
  await pass(50)
  assert.deepEqual(starred, ['old'])
  stage.asks.length = 0
  writes = []
})

afterEach(async () => {
  failing = null
  lost = null
  leave()
  clearFavoriteFailure()
  await become(null)
  await pass(60_000)
})

for (const [name, answer] of NO_ANSWER) {
  test(`a star whose answer is ${name} is on within a few seconds`, async () => {
    lost = () => answer
    setFavorite(thread('a'), true)
    await pass(50)
    assert.deepEqual(starred, ['old'])
    assert.ok(words)
    await pass(3_000)
    assert.deepEqual(starred, ['a', 'old'])
    assert.equal(asks(), 1)
    await pass(120_000)
    assert.equal(asks(), 1)
  })

  test(`a star taken off whose answer is ${name} is off within a few seconds`, async () => {
    lost = () => answer
    setFavorite(thread('old'), false)
    await pass(50)
    assert.deepEqual(starred, ['old'])
    await pass(3_000)
    assert.deepEqual(starred, [])
    assert.equal(asks(), 1)
  })
}

test('a press that never reached the server leaves the star as it was', async () => {
  reaches = false
  lost = () => FAILURES[0]![1]
  setFavorite(thread('a'), true)
  await pass(3_000)
  assert.deepEqual(starred, ['old'])
  assert.equal(asks(), 1)
})

for (const status of [400, 401, 403, 404, 409, 429]) {
  test(`a refusal with ${status} asks for nothing`, async () => {
    reaches = false
    lost = () => () => says(status, { error: 'no' })
    setFavorite(thread('a'), true)
    await pass(60_000)
    assert.deepEqual(starred, ['old'])
    assert.equal(words, 'no')
    assert.equal(asks(), 0)
  })
}

test('a press that is answered asks for nothing', async () => {
  setFavorite(thread('a'), true)
  await pass(60_000)
  assert.deepEqual(starred, ['a', 'old'])
  assert.equal(asks(), 0)
})

test('the list is asked for again until the connection is back', async () => {
  lost = () => FAILURES[0]![1]
  failing = FAILURES[0]![1]
  setFavorite(thread('a'), true)
  await pass(3_000)
  assert.deepEqual(starred, ['old'])
  failing = null
  await pass(4_000)
  assert.deepEqual(starred, ['a', 'old'])
})

for (const [name, answer] of NO_ANSWER) {
  test(`a server that stays down with ${name} is asked a few times, then only on a return`, async () => {
    lost = () => answer
    failing = answer
    setFavorite(thread('a'), true)
    await pass(120_000)
    const first = asks()
    assert.ok(first > 3 && first <= 8, `${first} asks`)
    await pass(1_200_000)
    assert.equal(asks(), first)
    assert.deepEqual(starred, ['old'])
    failing = null
    link(false)
    link(true)
    await pass(1_000)
    assert.deepEqual(starred, ['a', 'old'])
    assert.equal(asks(), first + 1)
    await pass(600_000)
    assert.equal(asks(), first + 1)
  })
}

test('coming back to the window asks again too', async () => {
  lost = () => down
  failing = down
  setFavorite(thread('a'), true)
  await pass(120_000)
  failing = null
  focus()
  await pass(1_000)
  assert.deepEqual(starred, ['a', 'old'])
})

for (const [name, come] of [['a focus', focus], ['the link', () => { link(false); link(true) }]] as const) {
  test(`with the server still down ${name} asks twice, not more, and the second ask can bring it`, async () => {
    lost = () => down
    failing = down
    setFavorite(thread('a'), true)
    await pass(120_000)
    for (let i = 0; i < 3; i++) {
      const before = asks()
      come()
      await pass(300_000)
      assert.ok(asks() - before <= 2, `${asks() - before} asks`)
    }
    let refused = false
    failing = () => {
      if (refused) return says(200, { watches: kept.ann!.map((slug) => ({ ...thread(slug), at: 1, unread: 0 })), away: [] })
      refused = true
      return down()
    }
    come()
    await pass(120_000)
    assert.deepEqual(starred, ['a', 'old'])
  })
}

test('an ask that hangs on the lost connection is made anew when the link is back', async () => {
  lost = () => FAILURES[0]![1]
  const held = hold()
  setFavorite(thread('a'), true)
  await pass(3_000)
  assert.equal(asks(), 1)
  stage.line = null
  link(false)
  link(true)
  await pass(500)
  assert.deepEqual(starred, ['a', 'old'])
  assert.equal(asks(), 2)
  await release(held)
  assert.deepEqual(starred, ['a', 'old'])
})

test('a list that was already on its way is not taken for the new one', async () => {
  const held = hold()
  void queryClient.invalidateQueries({ queryKey: ['favorites'] })
  await pass(50)
  assert.equal(held.length, 1)
  stage.line = null
  lost = () => FAILURES[0]![1]
  setFavorite(thread('a'), true)
  await pass(3_000)
  await release(held)
  assert.deepEqual(starred, ['a', 'old'])
})

test('a second answer lost while the list is on its way is asked about too', async () => {
  lost = () => FAILURES[0]![1]
  setFavorite(thread('a'), true)
  await pass(900)
  const held = hold()
  await pass(300)
  assert.equal(held.length, 1)
  setFavorite(thread('b'), true)
  await pass(100)
  await release(held)
  await pass(3_000)
  assert.deepEqual(starred, ['a', 'b', 'old'])
})

test('quick presses on one star with a lost answer in the middle end as the server has it', async () => {
  let sent = 0
  lost = () => (++sent === 2 ? FAILURES[0]![1] : null)
  for (const on of [true, false, true, false, true]) {
    setFavorite(thread('a'), on)
    await pass(50)
  }
  await pass(5_000)
  assert.deepEqual(starred, [...kept.ann!].toSorted())
  assert.ok(writes.length > 2)
})

test('quick presses on several stars with a lost answer in the middle all come right', async () => {
  lost = (slug) => (slug === 'b' ? FAILURES[0]![1] : null)
  for (const slug of ['a', 'b', 'c', 'd']) setFavorite(thread(slug), true)
  setFavorite(thread('old'), false)
  await pass(3_000)
  assert.deepEqual(starred, ['a', 'b', 'c', 'd'])
})

test('a press that works while the list cannot be read brings the lost one too', async () => {
  lost = (slug) => (slug === 'a' ? FAILURES[0]![1] : null)
  failing = down
  setFavorite(thread('a'), true)
  await pass(120_000)
  failing = null
  const before = asks()
  setFavorite(thread('b'), true)
  await pass(500)
  assert.deepEqual(starred, ['a', 'b', 'old'])
  assert.equal(asks(), before + 1)
})

test('leaving the page: the next one that shows stars has it right', async () => {
  lost = () => FAILURES[0]![1]
  setFavorite(thread('a'), true)
  await pass(50)
  leave()
  await pass(10_000)
  await openPage('/', { '/': Page })
  await pass(100)
  assert.deepEqual(starred, ['a', 'old'])
})

for (const [name, next] of [['signing out', null], ['switching accounts', 'bob']] as const) {
  const theirs = next ? ['bobs'] : []

  test(`${name} while the ask waits asks for nothing of the old account`, async () => {
    lost = () => FAILURES[0]![1]
    setFavorite(thread('a'), true)
    await pass(500)
    await become(next)
    stage.asks.length = 0
    await pass(60_000)
    assert.deepEqual(starred, theirs)
    assert.equal(asks(), 0)
  })

  test(`${name} while the ask runs shows nothing of the old account`, async () => {
    lost = () => FAILURES[0]![1]
    const held = hold()
    setFavorite(thread('a'), true)
    await pass(1_500)
    assert.equal(held.length, 1)
    stage.line = null
    await become(next)
    await release(held)
    await pass(60_000)
    assert.deepEqual(starred, theirs)
    assert.equal(words, null)
    await become('ann')
    await pass(200)
    assert.deepEqual(starred, ['a', 'old'])
  })

  test(`${name} while the ask keeps failing ends it`, async () => {
    lost = () => down
    failing = down
    setFavorite(thread('a'), true)
    await pass(3_000)
    failing = null
    await become(next)
    stage.asks.length = 0
    link(false)
    link(true)
    focus()
    await pass(60_000)
    assert.deepEqual(starred, theirs)
    assert.equal(asks(), 0)
  })

  test(`${name} while the press is out asks for nothing more`, async () => {
    lost = () => FAILURES[0]![1]
    stage.holds = /^\/api\/me\/watches\//
    const held = hold()
    setFavorite(thread('a'), true)
    await pass(50)
    stage.line = null
    await become(next)
    stage.asks.length = 0
    await release(held)
    await pass(60_000)
    assert.deepEqual(starred, theirs)
    assert.equal(words, null)
    assert.equal(asks(), 0)
  })
}

test('nothing is asked while it is unsure who is signed in', async () => {
  lost = () => FAILURES[0]![1]
  setFavorite(thread('a'), true)
  await pass(50)
  store.set(viewerUnsureAtom, true)
  await pass(30_000)
  assert.equal(asks(), 0)
  store.set(viewerUnsureAtom, false)
  await pass(500)
  assert.deepEqual(starred, ['a', 'old'])
})

test('a new name of the same account keeps the star right', async () => {
  lost = () => FAILURES[0]![1]
  setFavorite(thread('a'), true)
  await pass(200)
  who = 'anna'
  kept.anna = kept.ann!
  void nameChanged('anna')
  await pass(3_000)
  assert.deepEqual(starred, ['a', 'old'])
})
