import assert from 'node:assert/strict'
import { test } from 'node:test'

import './alias.ts'

const { api, ApiError, messageOf } = await import('../src/infra/api.ts')
const { NoAnswer } = await import('../src/infra/ask-beside.ts')
const { Overtaken, press } = await import('../src/infra/press.ts')
const { presses } = await import('../src/infra/atoms/group-presses.ts')
const { roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { refusalWords, undone } = await import('../src/infra/unsaved.ts')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

Object.assign(globalThis, { window: new EventTarget(), document: new EventTarget() })

const late = () => new DOMException('The operation timed out.', 'TimeoutError')
const cut = () => new TypeError('Failed to fetch')
const next = () => new Promise((done) => setImmediate(done))

let turn = 0
const row = () => {
  const at = ['garden', (turn += 1)]
  const ends: ((end?: Error) => void)[] = []
  let looks = 0
  return {
    ends,
    looks: () => looks,
    go: (wants: unknown, held: (() => string | null) | null) =>
      press<string>({
        at,
        wants,
        doing: 'kicked',
        send: () => new Promise((done, failed) => ends.push((end) => (end ? failed(end) : done('answered')))),
        look: async () => {
          looks += 1
          if (!held) throw new Error('down')
          return held()
        }
      }).catch((err: unknown) => (err instanceof Overtaken ? 'overtaken' : messageOf(err)))
  }
}

for (const [what, end, held, told, reads] of [
  ['an answer', undefined, () => null, 'answered', 0],
  ['a refusal', new ApiError('not allowed', 403), () => 'done', 'not allowed', 0],
  ['a broken server, done', new ApiError('server trouble', 500), () => 'done', 'done', 1],
  ['a broken server, not done', new ApiError('server trouble', 500), () => null, 'server trouble', 1],
  ['no answer, done', late(), () => 'done', 'done', 1],
  ['no answer, not done', late(), () => null, 'not kicked: no answer', 1],
  ['no answer, not known', late(), null, 'no answer', 1],
  ['a cut link, done', cut(), () => 'done', 'done', 1],
  ['a cut link, not done', cut(), () => null, 'could not reach the server', 1],
  ['a cut link, not known', cut(), null, 'could not reach the server', 1]
] as const)
  test(`a press that gets ${what}`, async () => {
    const it = row()
    const told1 = it.go(true, held as (() => string | null) | null)
    it.ends[0]!(end)
    assert.deepEqual([await told1, it.ends.length, it.looks()], [told, 1, reads])
  })

test('the same press again while the first is out is one request with one end', async () => {
  const it = row()
  const both = [it.go('on', () => null), it.go('on', () => null)]
  assert.equal(it.ends.length, 1)
  it.ends[0]!(late())
  assert.deepEqual([await Promise.all(both), it.looks()], [['not kicked: no answer', 'not kicked: no answer'], 1])
  const again = it.go('on', () => null)
  assert.equal(it.ends.length, 2)
  it.ends[1]!()
  assert.equal(await again, 'answered')
})

for (const [what, end] of [['stored', undefined], ['refused', new ApiError('not allowed', 403)]] as const)
  test(`a press without an answer says nothing once a newer one was ${what}`, async () => {
    const it = row()
    const first = it.go('on', () => null)
    const second = it.go('off', () => null)
    assert.equal(it.ends.length, 2)
    it.ends[1]!(end)
    assert.equal(await second, end ? 'not allowed' : 'answered')
    it.ends[0]!(late())
    assert.equal(await first, 'overtaken')
    assert.equal(it.looks(), 0)
  })

test('after the account changed nothing is looked up', async () => {
  const it = row()
  store.set(auth.meAtom, 'ann')
  const told = it.go('on', () => 'done')
  auth.forgetMe()
  it.ends[0]!(late())
  await told
  assert.equal(it.looks(), 0)
})

test('a press is given up after 20 seconds, a look after 10, a call without a press never', async () => {
  const limits: number[] = []
  const { timeout } = AbortSignal
  const { fetch } = globalThis
  AbortSignal.timeout = (ms) => (limits.push(ms), new AbortController().signal)
  globalThis.fetch = (async (path: string, init: RequestInit) => {
    if (init.method === 'POST') throw late()
    return new Response(JSON.stringify({ name: 'pal1' }), { status: 200 })
  }) as typeof fetch
  try {
    await assert.rejects(presses.kick('garden', 'pal1'), /^Error: not kicked: no answer$/)
    assert.deepEqual(limits.splice(0), [20_000, 10_000])
    await api.kickMember('garden', 'pal1').catch(() => undefined)
    assert.deepEqual(limits, [])
  } finally {
    AbortSignal.timeout = timeout
    globalThis.fetch = fetch
  }
})

const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true }
const ROLE = { name: 'new role', color: '#58a6ff', perms: PERMS, channels: [], cooldown: 0 }
const roomOf = (more: object = {}) => ({ name: 'garden', owner: true, public: true, adult: false, adult_locked: true, member_order: 'name', channels: [{ name: 'general', uid: 'u1' }, { name: 'music', uid: 'u2' }], roles: [{ ...ROLE, id: 'r1', name: 'helpers' }], holders: { r1: ['pal1'] }, shield: { id: 's1', keepers: [] }, ...more })
const page = (...items: object[]) => ({ items, next_cursor: null, total: items.length })
const FLIP = { shield_id: 's2', epoch: {} as never, wraps: [], keepers: [] }
const ROOM = ''
const SOON = Math.floor(Date.now() / 1000)
const invite = (code: string, more: object = {}) => ({ code, created_by: 'ann', auto_approve: false, revoked: false, created_at: 5000, expires_at: 86405000, ...more })
const KINDS: [string, () => Promise<unknown>, string, object | null, object | null, string][] = [
  ['public', () => presses.setPublic('garden', false), ROOM, roomOf(), roomOf({ public: false }), 'saved'],
  ['adult', () => presses.setAdult('garden', true), ROOM, roomOf(), roomOf({ adult: true }), 'saved'],
  ['lock', () => presses.liftAdultLock('garden'), ROOM, roomOf(), roomOf({ adult_locked: false }), 'saved'],
  ['member order', () => presses.setMemberOrder('garden', 'newest'), ROOM, roomOf(), roomOf({ member_order: 'newest' }), 'saved'],
  ['delete group', () => presses.deleteGroup('garden'), ROOM, roomOf(), null, 'deleted'],
  ['new channel', () => presses.createChannel('garden', 'extra', 'text'), ROOM, roomOf({ channels: [{ name: 'extra', uid: 'u3', made_by: 'pal1' }] }), roomOf({ channels: [{ name: 'extra', uid: 'u3', made_by: 'ann' }] }), 'added'],
  ['channel order', () => presses.setChannelOrder('garden', ['music', 'general']), ROOM, roomOf(), roomOf({ channels: [{ name: 'music' }, { name: 'extra' }, { name: 'general' }] }), 'saved'],
  ['delete channel', () => presses.deleteChannel('garden', 'music', 'u2'), ROOM, roomOf(), roomOf({ channels: [{ name: 'music', uid: 'u9' }] }), 'deleted'],
  ['new role', () => presses.createRole('garden', ROLE), ROOM, roomOf(), roomOf({ roles: [{ ...ROLE, id: 'r2' }] }), 'added'],
  ['delete role', () => presses.deleteRole('garden', 'r1'), ROOM, roomOf(), roomOf({ roles: [] }), 'deleted'],
  ['give role', () => presses.holdRole('garden', 'r2', 'pal1', true), ROOM, roomOf(), roomOf({ holders: { r2: ['pal1'] } }), 'saved'],
  ['take role', () => presses.holdRole('garden', 'r1', 'pal1', false), ROOM, roomOf(), roomOf({ holders: {} }), 'saved'],
  ['time out', () => presses.timeout('garden', 'pal1', 60), '/timeouts', page({ name: 'pal10', until: 5, created_at: 5 }), page({ name: 'pal1', until: 66, created_at: 5 }), 'saved'],
  ['extend', () => presses.timeout('garden', 'pal1', 4200, { was: SOON + 600, add: 3600 }), '/timeouts', page({ name: 'pal1', until: SOON + 600, created_at: 5 }), page({ name: 'pal1', until: SOON + 4203, created_at: 5 }), 'extended'],
  ['lift', () => presses.liftTimeout('garden', 'pal1'), '/timeouts', page({ name: 'pal1', until: 5 }), page({ name: 'pal10', until: 5 }), 'lifted'],
  ['kick', () => presses.kick('garden', 'pal1'), '/members/pal1', { name: 'pal1' }, null, 'kicked'],
  ['ban', () => presses.ban('garden', 'pal1', ' too  loud'), '/bans', page({ name: 'pal10', reason: '' }), page({ name: 'pal1', reason: 'too loud' }), 'banned'],
  ['unban', () => presses.unban('garden', 'pal1'), '/bans', page({ name: 'pal1' }), page({ name: 'pal10' }), 'unbanned'],
  ['transfer', () => presses.transfer('garden', 'pal1'), ROOM, roomOf(), roomOf({ owner: false }), 'transferred'],
  ['remove owner', () => presses.revokeOwner('garden', 'fo3'), '/members/fo3', { name: 'fo3', owner: true }, { name: 'fo3', owner: false }, 'saved'],
  ['rename emote', () => presses.renameEmote('garden', 'e1', 'hello'), '/emotes', { emotes: [{ id: 'e1', name: 'wave' }] }, { emotes: [{ id: 'e1', name: 'hello' }] }, 'saved'],
  ['delete emote', () => presses.deleteEmote('garden', 'e1'), '/emotes', { emotes: [{ id: 'e1', name: 'wave' }] }, { emotes: [] }, 'deleted'],
  ['remove word', () => presses.removeWord('garden', 'weeds'), '/automod/words', page({ word: 'weeds', normalized: 'weeds' }), page({ word: 'weedsy', normalized: 'weedsy' }), 'removed'],
  ['keepers', () => presses.setKeepers('garden', ['pal1', 'fo3']), ROOM, roomOf(), roomOf({ shield: { id: 's1', keepers: ['fo3', 'pal1'] } }), 'saved'],
  ['make private', () => presses.makePrivate('garden', FLIP), ROOM, roomOf(), roomOf({ shield: { id: 's2', keepers: [] } }), 'saved'],
  ['approve', () => presses.approve('garden', 'fo4', []), '/members/fo4', null, { name: 'fo4' }, 'approved'],
  ['deny', () => presses.deny('garden', 'fo4'), '/join-requests', [{ name: 'fo4' }] as object, [] as object, 'denied'],
  ['new invite', () => presses.invite('garden', { auto_approve: false, expires_in_secs: 86400 }, [invite('old')] as never), '/invites', [invite('old'), invite('theirs', { created_by: 'pal1' }), invite('week', { expires_at: 604805000 }), invite('gone', { revoked: true })], [invite('new')], 'made'],
  ['revoke invite', () => presses.revokeInvite('garden', 'abc'), '/invites', [{ code: 'abc', revoked: false }], [{ code: 'abc', revoked: true }], 'revoked']
]
for (const [what, go, reads, before, after, doing] of KINDS)
  for (const [how, held, status, told] of [
    ['not done', before, 200, `not ${doing}: no answer`],
    ['done', after, 200, null],
    ['not known', before, 500, 'no answer']
  ] as const)
    test(`${what}: no answer, ${how}`, async () => {
      store.set(auth.meAtom, 'ann')
      const { fetch } = globalThis
      const asked: string[] = []
      globalThis.fetch = (async (path: string, init: RequestInit) => {
        const url = new URL(path, 'http://local')
        asked.push(`${init.method} ${url.pathname}`)
        if (init.method !== 'GET') throw late()
        return new Response(JSON.stringify(status === 500 ? { error: 'server trouble' } : (held ?? { error: 'gone' })), { status: status === 200 && held === null ? 404 : status })
      }) as typeof fetch
      if (what === 'channel order') store.set(roomAtom, roomOf() as never)
      try {
        const words = await go().then(() => null, messageOf)
        await next()
        assert.equal(words, told)
        assert.deepEqual(asked.slice(1).filter((ask) => ask.includes('/garden')), [`GET /api/groups/garden${reads}`])
        if (told) assert.equal(refusalWords(undone(doing, undefined, new Error(told)), false).text, `not ${doing}: no answer`)
      } finally {
        globalThis.fetch = fetch
        store.set(roomAtom, null)
      }
    })

for (const [what, go, held] of [
  ['a page of a list that goes on does not say that a name is gone', () => presses.unban('garden', 'pal1'), { ...page({ name: 'pal10' }), next_cursor: 'more' }],
  ['another length of a timeout is not the one asked for', () => presses.timeout('garden', 'pal1', 86400), page({ name: 'pal1', until: 605, created_at: 5 })],
  ['another reason of a ban is not the one asked for', () => presses.ban('garden', 'pal1', 'too loud'), page({ name: 'pal1', reason: '' })],
  ['an invite that is not in the list is not known to be revoked', () => presses.revokeInvite('garden', 'abc'), []],
  ['a new invite is not known without the list from before', () => presses.invite('garden', { auto_approve: false, expires_in_secs: 86400 }, null), [invite('new')]]
] as [string, () => Promise<unknown>, object][])
  test(what, async () => {
    store.set(auth.meAtom, 'ann')
    const { fetch } = globalThis
    globalThis.fetch = (async (_: string, init: RequestInit) => {
      if (init.method !== 'GET') throw late()
      return new Response(JSON.stringify(held), { status: 200 })
    }) as typeof fetch
    try {
      await assert.rejects(go(), (err) => err instanceof NoAnswer)
    } finally {
      globalThis.fetch = fetch
    }
  })

test('what the page already shows needs no read', async () => {
  const { fetch } = globalThis
  const asked: string[] = []
  store.set(roomAtom, roomOf({ adult: true }) as never)
  globalThis.fetch = (async (_: string, init: RequestInit) => {
    asked.push(init.method!)
    throw late()
  }) as typeof fetch
  try {
    await presses.setAdult('garden', true)
    assert.deepEqual(asked, ['PUT'])
  } finally {
    globalThis.fetch = fetch
    store.set(roomAtom, null)
  }
})
