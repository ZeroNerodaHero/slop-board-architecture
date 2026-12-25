import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { down, event, FAILURES, hold, leave, link, openPage, pass, release, says, setStage, stage } from './fake-page.ts'

await setStage(
  [
    [/\/Tooltip\.tsx$/, `export const Tooltip = ({ content }) => shows('button: ' + content)`],
    [/\/Button\.tsx$/, `export const Button = ({ id, children }) => shows(id === 'profile-friend' ? 'phone: ' + children : '')`]
  ],
  '/',
  /\/(FollowButton|PhoneProfile)\.tsx$/
)

const { createElement, useLayoutEffect } = await import('react')
const { startEvents } = await import('../src/infra/events.ts')
const { asksChanged } = await import('../src/infra/atoms/ask-atoms.ts')
const { nameChanged, reloadMe, meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { followingAtom, followingFailedAtom, follow, followNoteAtom, forgetFollowing, loadFollowing, peeksAtom, searchResultsAtom, unfollow } = await import('../src/infra/atoms/follow-atoms.ts')
const { forgetNotifications, loadNotifications, notificationsAtom } = await import('../src/infra/atoms/notification-atoms.ts')
const { addedYouWords } = await import('../src/infra/friend-words.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
const { incomingAsks, outgoingAsks } = await import('../src/contracts/ask.ts')
const { useAsks } = await import('../src/infra/use-asks.ts')
const { FollowButton } = await import('../src/shared-components/FollowButton.tsx')
const { PhoneProfile } = await import('../src/app/profile/PhoneProfile.tsx')

const FOLLOWING = '/api/following'
const ASKS = '/api/anon-requests'
const START = 1_800_000_000_000

let who: string | null = 'ann'
let accepted = false
let removed = false
let added = false
let failing: (() => Response) | null = null
let asksFailing: (() => Response) | null = null
let bellFailing: (() => Response) | null = null
let lost: (() => Response) | null = null
let reaches = true
let requests: string[] = []
let sent: string[] = []
let rowless: string[] = []
let oldApi = false
let known: string | null = null
let manage: number | undefined
let waits: number | undefined
const row = (name: string, mutual: boolean) => ({ name, verified: true, avatar: null, bio: '', presence: 'online', followed_at: new Date(START - 60_000).toISOString(), mutual })
const lists = () => (who === 'ann' || who === 'anna' ? [...(removed ? [] : [row('bob', accepted)]), ...(added ? [row('dan', false)] : [])] : who ? [row(`${who}pal`, true)] : [])
stage.answer = (path) => {
  if (path === '/api/me') return says(200, { name: who, account: true, ...(known && { id: known }) })
  if (path === FOLLOWING) return failing ?? says(200, lists())
  if (path === '/api/notifications') return bellFailing ?? says(200, { settings: {}, items: requests.map((id, i) => ({ id: 900 + i, kind: 'friend_ask', name: 'eve', actor: 'id-eve', verified: true, avatar: null, at: START, read: false, text: id, session: null, channel: null })), ...(!oldApi && { asks_wait: requests.length + rowless.length > 0 }) })
  if (path === ASKS) return asksFailing ?? says(200, { requests: [...requests, ...rowless, ...sent].map((id) => ({ id, board: 'tech', slug: 'a', postId: 1, status: 'pending', incoming: !sent.includes(id) })) })
  if (path.endsWith('/unfollow')) {
    if (reaches) removed = true
    return lost ?? new Response(null, { status: 204 })
  }
  if (path.endsWith('/follow')) {
    if (reaches) added = true
    return lost ?? new Response(null, { status: 204 })
  }
  return says(200, path === '/api/dms' ? [] : {})
}
const Page = () => {
  const asks = useAsks().data
  useLayoutEffect(() => {
    manage = asks && incomingAsks(asks).length
    waits = asks && outgoingAsks(asks).length
  }, [asks])
  const phone = { name: 'bob', mine: false, editing: false, peek: { card: { name: 'bob', follows_you: accepted } } as never, children: null }
  return [createElement(FollowButton, { key: 'button', id: 'b', name: 'bob' }), createElement(PhoneProfile, { key: 'phone', ...phone })]
}
const count = (path: string) => stage.asks.filter((ask) => ask.path === path).length
const names = () => store.get(followingAtom)?.map((f) => `${f.name} ${f.mutual}`)
const shown = () => stage.shown.filter((what) => /^(button|phone): /.test(what)).sort()
const SENT = ['button: cancel friend request to bob', 'phone: request sent']
const FRIENDS = ['button: unfriend bob', 'phone: friends ✓']
let id = 0
const notice = (kind = 'follow', name = 'bob') => event({ kind: 'frame', frame: { type: 'notification', id: ++id, kind, name, actor: `id-${name}`, verified: true, avatar: null, at: Date.now(), text: '', session: null } })
const changed = (to = 'ann', to_id?: string, by?: number) => event({ kind: 'frame', frame: { type: 'follows_changed', to, ...(to_id && { to_id }), ...(by !== undefined && { by }) } })
const pageOf = (path: string) => stage.asks.filter((ask) => ask.path === path).map((ask) => Number(ask.headers.get('x-page') ?? undefined))
const sendOne = async () => {
  sent = ['s1']
  asksChanged()
  await pass(1_000)
  assert.equal(waits, 1)
  stage.asks.length = 0
}
const taken = (gone: number) => event({ kind: 'frame', frame: { type: 'notify_removed', name: who, id: gone } })
const words = () => {
  const list = store.get(followingAtom)
  return addedYouWords(START, list?.find((f) => f.name === 'bob'), list !== undefined)
}
const become = async (name: string | null) => {
  who = name
  tellLogin(name ? 'in' : 'out')
  store.set(meAtom, name)
  forgetFollowing()
  forgetNotifications()
  if (name) {
    void loadFollowing()
    void loadNotifications()
  }
  await pass(50)
}
const rename = async () => {
  who = 'anna'
  void nameChanged('anna')
  forgetFollowing()
  forgetNotifications()
  void loadFollowing()
  void loadNotifications()
  await pass(50)
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: START })
startEvents()
link(true)

beforeEach(async () => {
  asksFailing = null
  bellFailing = null
  accepted = false
  removed = false
  added = false
  failing = null
  lost = null
  reaches = true
  requests = []
  sent = []
  rowless = []
  oldApi = false
  known = null
  stage.line = null
  stage.holds = /^\/api\/following$/
  store.set(viewerUnsureAtom, false)
  await become('ann')
  await openPage('/', { '/': Page })
  await pass(100)
  assert.deepEqual(names(), ['bob false'])
  assert.deepEqual(shown(), SENT)
  stage.asks.length = 0
})
afterEach(async () => {
  leave()
  await become(null)
  await pass(5_000)
  queryClient.clear()
})

test('a friend who accepts is read as a friend on the open page', async () => {
  accepted = true
  notice()
  await pass(3_000)
  assert.equal(count(FOLLOWING), 1)
  assert.deepEqual(shown(), FRIENDS)
  assert.equal(words(), 'accepted your friend request')
})

test('many notices at once make one ask', async () => {
  accepted = true
  for (let i = 0; i < 40; i++) notice('follow', i ? `fan${i}` : 'bob')
  await pass(10_000)
  assert.equal(count(FOLLOWING), 1)
  assert.deepEqual(shown(), FRIENDS)
})

test('a notice during a slow ask is followed by one more ask', async () => {
  notice()
  const held = hold()
  await pass(1_500)
  assert.equal(count(FOLLOWING), 1)
  accepted = true
  for (let i = 0; i < 10; i++) {
    notice()
    await pass(500)
  }
  assert.equal(count(FOLLOWING), 1)
  await release(held)
  await pass(3_000)
  assert.equal(count(FOLLOWING), 2)
  assert.deepEqual(shown(), FRIENDS)
})

test('other notices ask for no friends', async () => {
  for (const kind of ['dm', 'chat', 'mention', 'shield']) notice(kind)
  await pass(10_000)
  assert.equal(count(FOLLOWING), 0)
})

test('a link that comes back reads the friends once', async () => {
  accepted = true
  link(false)
  link(true)
  await pass(10_000)
  assert.equal(count(FOLLOWING), 1)
  assert.deepEqual(shown(), FRIENDS)
})

test('a link that comes back after failed asks makes one ask, not two', async () => {
  accepted = true
  failing = down
  notice()
  await pass(30_000)
  failing = null
  const missed = count(FOLLOWING)
  link(false)
  link(true)
  await pass(10_000)
  assert.equal(count(FOLLOWING), missed + 1)
  assert.deepEqual(shown(), FRIENDS)
})

test('a refresh that fails keeps the list and is made again', async () => {
  accepted = true
  failing = down
  notice()
  await pass(5_000)
  const missed = count(FOLLOWING)
  assert.ok(missed >= 1)
  assert.equal(store.get(followingFailedAtom), true)
  assert.deepEqual(names(), ['bob false'])
  failing = null
  await pass(30_000)
  assert.equal(count(FOLLOWING), missed + 1)
  assert.deepEqual(shown(), FRIENDS)
})

test('a friend removed during the refresh stays removed', async () => {
  accepted = true
  notice()
  const held = hold()
  await pass(1_500)
  assert.equal(count(FOLLOWING), 1)
  await unfollow('bob')
  await release(held)
  await pass(3_000)
  assert.deepEqual(names(), [])
})

for (const to of ['cat', null, 'ann'] as const)
  for (const late of ['waits', 'lands', 'fails'] as const)
    test(`a refresh of ann's that ${late} after ${to ? `signing in as ${to}` : 'signing out'} shows nothing of hers`, async () => {
      accepted = true
      if (late === 'fails') failing = down
      const held = hold()
      notice()
      await pass(late === 'waits' ? 500 : 1_500)
      assert.equal(count(FOLLOWING), late === 'waits' ? 0 : 1)
      failing = null
      await become(null)
      assert.deepEqual(names(), [])
      if (to) await become(to)
      await release(held)
      const mine = to === 'cat' ? ['catpal true'] : to ? ['bob true'] : []
      assert.deepEqual(names(), mine)
      await pass(20_000)
      assert.deepEqual(names(), mine)
      assert.equal(count(FOLLOWING), (late === 'waits' ? 0 : 1) + (to ? 1 : 0))
    })

test('while it is not known who is signed in nothing is asked', async () => {
  accepted = true
  store.set(viewerUnsureAtom, true)
  notice()
  await pass(10_000)
  assert.equal(count(FOLLOWING), 0)
  store.set(viewerUnsureAtom, false)
  await pass(3_000)
  assert.equal(count(FOLLOWING), 1)
  assert.deepEqual(shown(), FRIENDS)
})

test('cancelled requests leave the number of requests with one ask', async () => {
  requests = ['r1', 'r2', 'r3']
  void loadNotifications()
  notice('friend_ask', 'eve')
  await pass(1_000)
  assert.equal(manage, 3)
  const before = count(ASKS)
  requests = []
  for (const gone of [900, 901, 902]) taken(gone)
  await pass(5_000)
  assert.equal(manage, 0)
  assert.equal(count(ASKS), before + 1)
})

test('another row taken from the bell asks for no requests', async () => {
  notice()
  await pass(3_000)
  const before = count(ASKS)
  taken(id)
  await pass(5_000)
  assert.equal(count(ASKS), before)
})

test('a new follow with no notice is read on the open page and adds no row', async () => {
  accepted = true
  changed()
  await pass(3_000)
  assert.equal(count(FOLLOWING), 1)
  assert.deepEqual(shown(), FRIENDS)
  assert.deepEqual(store.get(notificationsAtom), [])
})

test('a new follow and its notice make one ask of each list', async () => {
  await sendOne()
  accepted = true
  sent = []
  for (let i = 0; i < 20; i++) {
    changed()
    notice('follow', i ? `fan${i}` : 'bob')
  }
  await pass(10_000)
  assert.deepEqual([count(FOLLOWING), count(ASKS)], [1, 1])
  assert.deepEqual(shown(), FRIENDS)
  assert.equal(waits, 0)
})

test('a new follow for another account asks for nothing', async () => {
  await sendOne()
  changed('cat')
  await pass(10_000)
  assert.deepEqual([count(FOLLOWING), count(ASKS)], [0, 0])
})

test('the account id decides whose new follow it is', async () => {
  known = 'id-ann'
  await reloadMe()
  stage.asks.length = 0
  changed('ann', 'id-cat')
  await pass(5_000)
  assert.equal(count(FOLLOWING), 0)
  changed('anna', 'id-ann')
  await pass(5_000)
  assert.equal(count(FOLLOWING), 1)
})

for (const [what, tell] of [['notice', () => notice()], ['new follow', () => changed()]] as const)
  test(`a sent request leaves the list when a ${what} says it was accepted`, async () => {
    await sendOne()
    accepted = true
    sent = []
    tell()
    await pass(5_000)
    assert.equal(waits, 0)
    assert.equal(count(ASKS), 1)
  })

test('a follow asks for no requests when none was sent', async () => {
  requests = ['r1']
  asksChanged()
  await pass(1_000)
  assert.equal(manage, 1)
  stage.asks.length = 0
  notice()
  changed()
  await pass(5_000)
  assert.deepEqual([count(FOLLOWING), count(ASKS)], [1, 0])
})

test('a request read that is under way when the follow lands is made again', async () => {
  asksChanged()
  await pass(1_000)
  stage.asks.length = 0
  stage.holds = /^\/api\/anon-requests$/
  const held = hold()
  sent = ['s1']
  asksChanged()
  await pass(100)
  assert.equal(count(ASKS), 1)
  sent = []
  accepted = true
  changed()
  await pass(1_000)
  await release(held)
  await pass(3_000)
  assert.equal(waits, 0)
  assert.equal(count(ASKS), 2)
})

const OTHER = 12345

test('a friend added or removed on another device shows here without a reload', async () => {
  added = true
  changed('ann', undefined, OTHER)
  await pass(3_000)
  assert.equal(count(FOLLOWING), 1)
  assert.deepEqual(names(), ['bob false', 'dan false'])
  removed = true
  changed('ann', undefined, OTHER)
  await pass(3_000)
  assert.equal(count(FOLLOWING), 2)
  assert.deepEqual(names(), ['dan false'])
  assert.deepEqual(store.get(notificationsAtom), [])
})

for (const [what, press, reads] of [['adds', () => follow('dan'), 1], ['removes', () => unfollow('bob'), 0]] as const)
  test(`the page that ${what} a friend reads the list no second time when it hears of it`, async () => {
    await press()
    const [page] = pageOf(what === 'adds' ? '/api/users/dan/follow' : '/api/users/bob/unfollow')
    changed('ann', undefined, page)
    await pass(10_000)
    assert.equal(count(FOLLOWING), reads)
    assert.deepEqual(names(), what === 'adds' ? ['bob false', 'dan false'] : [])
    changed('ann', undefined, OTHER)
    await pass(10_000)
    assert.equal(count(FOLLOWING), reads + 1)
  })

test('every press on a page names the same page, and never none', async () => {
  await follow('dan')
  await unfollow('bob')
  const [one, two] = [...pageOf('/api/users/dan/follow'), ...pageOf('/api/users/bob/unfollow')]
  assert.ok(Number.isSafeInteger(one) && one! > 0)
  assert.equal(two, one)
})

for (const to of ['cat', null, 'ann'] as const)
  for (const late of ['waits', 'lands', 'fails'] as const)
    test(`another device's change that ${late} after ${to ? `signing in as ${to}` : 'signing out'} shows nothing of the old login`, async () => {
      added = true
      if (late === 'fails') failing = down
      const held = hold()
      changed('ann', undefined, OTHER)
      await pass(late === 'waits' ? 500 : 1_500)
      assert.equal(count(FOLLOWING), late === 'waits' ? 0 : 1)
      failing = null
      await become(null)
      assert.deepEqual(names(), [])
      if (to) await become(to)
      await release(held)
      const mine = to === 'cat' ? ['catpal true'] : to ? ['bob false', 'dan false'] : []
      assert.deepEqual(names(), mine)
      await pass(20_000)
      assert.deepEqual(names(), mine)
      assert.equal(count(FOLLOWING), (late === 'waits' ? 0 : 1) + (to ? 1 : 0))
    })

const PRESSES = [
  { what: 'add', press: () => follow('dan'), path: '/api/users/dan/follow', after: ['bob false', 'dan false'], refused: 'not added: ' },
  { what: 'remove', press: () => unfollow('bob'), path: '/api/users/bob/unfollow', after: [] as string[], refused: 'not removed: ' }
]
const GONE_WRONG: [string, () => Response][] = [...FAILURES, ['a 504', () => new Response('', { status: 504 })], ['a 524', () => new Response('', { status: 524 })]]
const mine = (path: string) => changed('ann', undefined, pageOf(path)[0])
const note = () => store.get(followNoteAtom)

for (const { what, press, path, after, refused } of PRESSES) {
  for (const [how, failure] of GONE_WRONG)
    test(`${what}: an answer lost to ${how} is made up for by one read, and the line goes`, async () => {
      lost = failure
      assert.equal(await press(), false)
      assert.ok(note().startsWith(refused))
      await pass(10_000)
      assert.equal(count(FOLLOWING), 1)
      assert.deepEqual(names(), after)
      assert.equal(note(), '')
    })

  for (const when of ['before', 'just after'] as const)
    test(`${what}: a lost answer and the frame ${when} it make one read`, async () => {
      lost = down
      stage.holds = /follow$/
      const held = hold()
      const pressed = press()
      await pass(100)
      if (when === 'before') mine(path)
      await pass(2_000)
      assert.equal(count(FOLLOWING), 0)
      await release(held)
      assert.equal(await pressed, false)
      if (when !== 'before') mine(path)
      await pass(10_000)
      assert.equal(count(FOLLOWING), 1)
      assert.deepEqual(names(), after)
    })

  test(`${what}: a press the server finishes long after the failure is read when the frame comes`, async () => {
    lost = down
    reaches = false
    await press()
    await pass(10_000)
    assert.equal(count(FOLLOWING), 1)
    assert.deepEqual(names(), ['bob false'])
    assert.ok(note().startsWith(refused))
    if (what === 'add') added = true
    else removed = true
    mine(path)
    await pass(10_000)
    assert.equal(count(FOLLOWING), 2)
    assert.deepEqual(names(), after)
    assert.equal(note(), '')
  })

  for (const [status, error] of [[400, 'that is you'], [403, '500 is the max. remove one'], [429, 'too many changes. wait an hour']] as const)
    test(`${what}: a refusal with ${status} reads nothing and keeps its line`, async () => {
      lost = () => says(status, { error })
      reaches = false
      assert.equal(await press(), false)
      await pass(10_000)
      assert.equal(count(FOLLOWING), 0)
      assert.equal(note(), refused + error)
    })

  for (const to of ['cat', null, 'ann'] as const)
    for (const late of ['before', 'after'] as const)
      test(`${what}: an answer lost ${late} ${to ? `signing in as ${to}` : 'signing out'} leaves the right list`, async () => {
        lost = down
        stage.holds = /follow$/
        const held = hold()
        const pressed = press()
        await pass(100)
        if (late === 'before') {
          await release(held)
          await pressed
          await pass(500)
        }
        await become(null)
        if (to) await become(to)
        if (late === 'after') {
          await release(held)
          await pressed
        }
        await pass(20_000)
        assert.deepEqual(names(), to === 'cat' ? ['catpal true'] : to ? after : [])
        assert.equal(count(FOLLOWING), to === 'ann' && late === 'after' ? 2 : to ? 1 : 0)
      })

  test(`${what}: a lost answer while the list is on its way is read after it`, async () => {
    await become(null)
    stage.asks.length = 0
    const held = hold()
    await become('ann')
    assert.equal(names(), undefined)
    assert.equal(count(FOLLOWING), 1)
    lost = down
    await press()
    await pass(3_000)
    await release(held)
    await pass(10_000)
    assert.equal(count(FOLLOWING), 2)
    assert.deepEqual(names(), after)
  })

  test(`${what}: a press made again after a lost answer costs no more than a normal one`, async () => {
    lost = down
    reaches = false
    await press()
    await pass(10_000)
    stage.asks.length = 0
    lost = null
    reaches = true
    assert.equal(await press(), true)
    mine(path)
    await pass(10_000)
    assert.equal(count(FOLLOWING), what === 'add' ? 1 : 0)
    assert.deepEqual(names(), after)
    assert.equal(note(), '')
  })
}

test('the line of a later refused press stays when an earlier lost one went through', async () => {
  lost = down
  await follow('dan')
  lost = () => says(429, { error: 'too many changes. wait an hour' })
  reaches = false
  await unfollow('bob')
  await pass(10_000)
  assert.deepEqual(names(), ['bob false', 'dan false'])
  assert.equal(note(), 'not removed: too many changes. wait an hour')
})

test('a lost press that never went through costs later presses no read once its frame can no longer come', async () => {
  lost = down
  reaches = false
  await follow('dan')
  await pass(150_000)
  stage.asks.length = 0
  lost = null
  reaches = true
  await unfollow('bob')
  mine('/api/users/bob/unfollow')
  await pass(10_000)
  assert.equal(count(FOLLOWING), 0)
})

const asked = (to = 'ann', to_id?: string) => event({ kind: 'frame', frame: { type: 'asks_changed', to, ...(to_id && { to_id }) } })
const relink = () => {
  link(false)
  link(true)
}
const receive = async (...ids: string[]) => {
  requests = ids
  void loadNotifications()
  asksChanged()
  await pass(1_000)
  assert.equal(manage, ids.length)
  stage.asks.length = 0
}

test('a request that went while the link was down leaves the number when it comes back', async () => {
  await receive('r1')
  link(false)
  requests = []
  await pass(5_000)
  assert.equal(manage, 1)
  link(true)
  await pass(3_000)
  assert.equal(manage, 0)
  assert.equal(count(ASKS), 1)
})

test('a link that flaps reads the requests once', async () => {
  await receive('r1', 'r2')
  requests = ['r2']
  for (let i = 0; i < 20; i++) relink()
  await pass(5_000)
  assert.equal(manage, 1)
  assert.equal(count(ASKS), 1)
})

test('a link that comes back asks for no requests when none was received', async () => {
  await sendOne()
  relink()
  await pass(10_000)
  assert.equal(count(ASKS), 0)
  await receive()
  relink()
  await pass(10_000)
  assert.equal(count(ASKS), 0)
})

test('a request read cut off with the link is made again', async () => {
  await receive('r1')
  stage.holds = /^\/api\/anon-requests$/
  const held = hold()
  asksChanged()
  await pass(100)
  requests = []
  relink()
  await pass(1_000)
  await release(held)
  await pass(3_000)
  assert.equal(manage, 0)
})

const away = async (then: () => void) => {
  link(false)
  await pass(1_000)
  then()
  link(true)
}

test('a request with no bell row that came while the link was down shows when it is back', async () => {
  await receive()
  await away(() => (rowless = ['q1']))
  await pass(5_000)
  assert.equal(manage, 1)
  assert.equal(count(ASKS), 1)
  relink()
  await pass(5_000)
  rowless = []
  relink()
  await pass(5_000)
  assert.equal(manage, 0)
  assert.equal(count(ASKS), 3)
  relink()
  await pass(5_000)
  assert.equal(count(ASKS), 3)
})

test('a request with a bell row of its own that came while the link was down makes one ask', async () => {
  await receive()
  await away(() => (requests = ['r1']))
  await pass(5_000)
  assert.equal(manage, 1)
  assert.equal(count(ASKS), 1)
})

test('a request told as the link comes back makes one ask', async () => {
  await receive()
  await away(() => (rowless = ['q1']))
  asked()
  await pass(5_000)
  assert.equal(manage, 1)
  assert.equal(count(ASKS), 1)
})

test('an api that says nothing about waiting requests costs no ask', async () => {
  oldApi = true
  await receive()
  await away(() => (rowless = ['q1']))
  await pass(10_000)
  assert.equal(manage, 0)
  assert.equal(count(ASKS), 0)
  oldApi = false
  relink()
  await pass(5_000)
  assert.equal(manage, 1)
  assert.equal(count(ASKS), 1)
})

test('a missed request is shown after its read, or the read of the bell, failed once', async () => {
  await receive()
  asksFailing = () => {
    asksFailing = null
    return down()
  }
  await away(() => (rowless = ['q1']))
  await pass(10_000)
  assert.equal(manage, 1)
  assert.equal(count(ASKS), 2)
  rowless = []
  relink()
  await pass(5_000)
  assert.equal(manage, 0)
  bellFailing = () => {
    bellFailing = null
    return down()
  }
  await away(() => (rowless = ['q2']))
  await pass(60_000)
  assert.equal(manage, 1)
})

for (const to of ['cat', null, 'ann'] as const)
  for (const [what, path] of [['bell', /^\/api\/notifications$/], ['requests', /^\/api\/anon-requests$/]] as const)
    for (const late of ['lands', 'fails'] as const)
      test(`a missed request whose read of the ${what} ${late} after ${to ? `signing in as ${to}` : 'signing out'} shows nothing of ann's`, async () => {
        await receive()
        stage.holds = path
        if (late === 'fails') bellFailing = asksFailing = down
        if (what === 'requests') bellFailing = null
        const held = hold()
        await away(() => (rowless = ['q1', 'q2']))
        await pass(1_000)
        assert.equal(count(ASKS), what === 'bell' ? 0 : 1)
        bellFailing = asksFailing = null
        rowless = to === 'cat' ? ['c1', 'c2', 'c3'] : to ? ['q1'] : []
        const mine = rowless.length
        await become(null)
        assert.ok(!manage)
        if (to) await become(to)
        assert.notEqual(manage, 2)
        await release(held)
        await pass(20_000)
        assert.equal(manage ?? 0, mine)
      })

test('a request whose bell row was dismissed leaves the number when it ends', async () => {
  await receive('r1')
  requests = []
  asked()
  await pass(3_000)
  assert.equal(manage, 0)
  assert.deepEqual([count(ASKS), count(FOLLOWING)], [1, 0])
})

test('the end of requests and their bell rows make one ask', async () => {
  await receive('r1', 'r2')
  requests = []
  for (const gone of [900, 901]) {
    taken(gone)
    asked()
  }
  await pass(5_000)
  assert.equal(manage, 0)
  assert.equal(count(ASKS), 1)
})

test('the end of a request sent to another account asks for nothing', async () => {
  known = 'id-ann'
  await reloadMe()
  await receive('r1')
  asked('cat')
  asked('ann', 'id-cat')
  await pass(5_000)
  assert.equal(count(ASKS), 0)
  asked('anna', 'id-ann')
  await pass(5_000)
  assert.equal(count(ASKS), 1)
})

for (const [what, tell] of [['the link is back', relink], ['a request ends', () => asked()]] as const) {
  test(`a read after ${what} that fails once is made again`, async () => {
    await receive('r1')
    requests = []
    asksFailing = () => {
      asksFailing = null
      return down()
    }
    tell()
    await pass(5_000)
    assert.equal(manage, 0)
    assert.equal(count(ASKS), 2)
  })

  test(`a read after ${what} that keeps failing keeps the number until the link comes back`, async () => {
    await receive('r1')
    requests = []
    asksFailing = down
    tell()
    await pass(10_000)
    assert.equal(manage, 1)
    asksFailing = null
    relink()
    await pass(3_000)
    assert.equal(manage, 0)
  })

  for (const to of ['cat', null, 'ann'] as const)
    for (const late of ['waits', 'lands', 'fails'] as const)
      test(`a read when ${what} that ${late} after ${to ? `signing in as ${to}` : 'signing out'} shows nothing of ann's`, async () => {
        await receive('r1', 'r2')
        stage.holds = /^\/api\/anon-requests$/
        if (late === 'fails') asksFailing = down
        const held = hold()
        tell()
        await pass(late === 'waits' ? 100 : 1_000)
        assert.equal(count(ASKS), late === 'waits' ? 0 : 1)
        asksFailing = null
        requests = to === 'ann' ? ['r2'] : to ? ['c1', 'c2', 'c3'] : []
        const mine = requests.length
        await become(null)
        assert.ok(!manage)
        if (to) await become(to)
        assert.notEqual(manage, 2)
        await release(held)
        await pass(20_000)
        assert.equal(manage ?? 0, mine)
      })
}

for (const { what, press, refused } of PRESSES) {
  for (const to of ['cat', null, 'ann'] as const) {
    const then = to ? `signing in as ${to}` : 'signing out'
    for (const [how, failure] of [['lost answer', down], ['refusal', () => says(429, { error: 'too many changes' })]] as const)
      test(`${what}: a ${how} that comes after ${then} shows no line`, async () => {
        lost = failure
        stage.holds = /follow$/
        const held = hold()
        const pressed = press()
        await pass(100)
        await become(null)
        if (to) await become(to)
        await release(held)
        assert.equal(await pressed, false)
        assert.equal(note(), '')
        await pass(10_000)
        assert.equal(note(), '')
      })

    test(`${what}: a line on screen goes with ${then}`, async () => {
      lost = () => says(429, { error: 'too many changes' })
      await press()
      assert.equal(note(), `${refused}too many changes`)
      await become(null)
      if (to) await become(to)
      assert.equal(note(), '')
    })
  }
}

test('a newer line stays when an older press fails late', async () => {
  lost = down
  stage.holds = /follow$/
  const held = hold()
  const pressed = follow('dan')
  await pass(100)
  await become('cat')
  stage.line = null
  lost = () => says(429, { error: 'too many changes' })
  await unfollow('catpal')
  assert.equal(note(), 'not removed: too many changes')
  lost = down
  await release(held)
  await pressed
  await pass(10_000)
  assert.equal(note(), 'not removed: too many changes')
})

for (const { what, press, path, after, refused } of PRESSES) {
  const lands = () => {
    if (what === 'add') added = true
    else removed = true
  }
  const pressAround = async (when: 'before' | 'after', answered = () => undefined as void) => {
    reaches = false
    stage.holds = /follow$/
    const held = hold()
    const pressed = press()
    await pass(100)
    if (when === 'after') await rename()
    answered()
    await release(held)
    const done = await pressed
    if (when === 'before') await rename()
    return done
  }

  for (const when of ['before', 'after'] as const) {
    test(`${what}: a refusal ${when} a new name of the same account keeps its line`, async () => {
      lost = () => says(429, { error: 'too many changes' })
      assert.equal(await pressAround(when), false)
      assert.equal(note(), `${refused}too many changes`)
      await pass(10_000)
      assert.equal(note(), `${refused}too many changes`)
      assert.equal(count(FOLLOWING), 1)
      await become('cat')
      assert.equal(note(), '')
    })

    test(`${what}: an answer lost ${when} a new name keeps its line until the press is seen to go through`, async () => {
      lost = down
      assert.equal(await pressAround(when), false)
      assert.equal(note(), `${refused}down`)
      await pass(10_000)
      assert.equal(note(), `${refused}down`)
      assert.deepEqual(names(), ['bob false'])
      const reads = count(FOLLOWING)
      lands()
      changed('anna', undefined, pageOf(path)[0])
      await pass(10_000)
      assert.equal(count(FOLLOWING), reads + 1)
      assert.deepEqual(names(), after)
      assert.equal(note(), '')
    })
  }

  test(`${what}: an answer lost after a new name and then another account shows no line`, async () => {
    lost = down
    stage.holds = /follow$/
    const held = hold()
    const pressed = press()
    await pass(100)
    await rename()
    await become('cat')
    await release(held)
    await pressed
    await pass(10_000)
    assert.equal(note(), '')
    assert.deepEqual(names(), ['catpal true'])
  })

  for (const card of ['older', 'newer'] as const)
    test(`${what}: a press that succeeds after a new name ends right with a card ${card} than the press`, async () => {
      const name = what === 'add' ? 'dan' : 'bob'
      const adds = what === 'add'
      const were = adds ? 3 : 4
      const are = adds ? 4 : 3
      const done = await pressAround('after', () => {
        const following = card === 'newer' ? adds : !adds
        store.set(peeksAtom, { [name]: { card: { name, bio: '', verified: true, avatar: null, presence: 'online', followers: card === 'newer' ? are : were, following }, at: Date.now() } })
        store.set(searchResultsAtom, { hits: [{ name, bio: '', verified: true, avatar: null, presence: 'online', following: !adds }], settled: true })
        lands()
      })
      assert.equal(done, true)
      const right = () => {
        assert.deepEqual(names(), after)
        assert.equal(store.get(searchResultsAtom).hits[0]?.following, adds)
        assert.deepEqual([store.get(peeksAtom)[name]?.card.following, store.get(peeksAtom)[name]?.card.followers], [adds, are])
        assert.equal(note(), '')
      }
      await pass(100)
      right()
      await pass(10_000)
      right()
    })
}
