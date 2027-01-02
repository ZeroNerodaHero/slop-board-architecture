import assert from 'node:assert/strict'
import { test } from 'node:test'

import './alias.ts'

const { api, ApiError, messageOf } = await import('../src/infra/api.ts')
const { NoAnswer } = await import('../src/infra/ask-beside.ts')
const { Overtaken, press, Unknown } = await import('../src/infra/press.ts')
const { presses, shareRefusal } = await import('../src/infra/atoms/group-presses.ts')
const { roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const { refusalWords, undone } = await import('../src/infra/unsaved.ts')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { SAVE_PAGE } = await import('../src/infra/save-page.ts')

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

test('the same press again while the first is out is one request, told to the last one who asked', async () => {
  const it = row()
  const both = [it.go('on', () => null), it.go('on', () => null)]
  assert.equal(it.ends.length, 1)
  it.ends[0]!(late())
  assert.deepEqual([await Promise.all(both), it.looks()], [['overtaken', 'not kicked: no answer'], 1])
  const again = it.go('on', () => null)
  assert.equal(it.ends.length, 2)
  it.ends[1]!()
  assert.equal(await again, 'answered')
})

test('three presses of the same are done together, and a refusal is told to the last', async () => {
  for (const [end, told] of [[undefined, ['answered', 'answered', 'answered']], [new ApiError('not allowed', 403), ['overtaken', 'overtaken', 'not allowed']]] as const) {
    const it = row()
    const all = [1, 2, 3].map(() => it.go('on', () => null))
    it.ends[0]!(end)
    assert.deepEqual([await Promise.all(all), it.ends.length], [told, 1])
  }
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

test('each press names itself, a look and a call without a press do not', async () => {
  const { fetch } = globalThis
  const named: [string, string | null][] = []
  globalThis.fetch = (async (_: string, init: RequestInit) => {
    named.push([init.method!, new Headers(init.headers).get('x-press')])
    if (init.method === 'POST') throw late()
    return new Response(JSON.stringify({ name: 'pal1' }), { status: 200 })
  }) as typeof fetch
  try {
    for (let i = 0; i < 2; i += 1) await presses.kick('garden', 'pal1').catch(() => undefined)
    await api.kickMember('garden', 'pal1').catch(() => undefined)
  } finally {
    globalThis.fetch = fetch
  }
  assert.deepEqual(named.map(([method, id]) => [method, id !== null]), [['POST', true], ['GET', false], ['POST', true], ['GET', false], ['POST', false]])
  assert.match(named[0]![1]!, /^[0-9a-f-]{36}$/)
  assert.notEqual(named[0]![1], named[2]![1])
})

for (const [how, look, told] of [
  ['done', () => null, null],
  ['not done', () => ({ name: 'pal1' }), 'slow down'],
  ['not known', () => undefined, 'slow down']
] as const)
  test(`a press the browser sent twice, the second one too fast, ${how}`, async () => {
    const { fetch } = globalThis
    globalThis.fetch = (async (_: string, init: RequestInit) => {
      if (init.method === 'POST') return new Response(JSON.stringify({ error: 'slow down' }), { status: 429 })
      const member = look()
      return new Response(JSON.stringify(member ?? { error: 'gone' }), { status: member === undefined ? 500 : member === null ? 404 : 200 })
    }) as typeof fetch
    try {
      assert.equal(await presses.kick('garden', 'pal1').then(() => null, messageOf), told)
    } finally {
      globalThis.fetch = fetch
    }
  })

test('a deleted role names its page and the number of its press, a new one each time', async () => {
  const { fetch } = globalThis
  const sent: { method: string; path: string; turn: Record<string, unknown> }[] = []
  globalThis.fetch = (async (path: string, init: RequestInit) => {
    sent.push({ method: init.method!, path, turn: JSON.parse(init.body as string).turn })
    return new Response(null, { status: 204 })
  }) as typeof fetch
  try {
    await presses.deleteRole('garden', 'r1')
    await presses.deleteRole('garden', 'r1')
  } finally {
    globalThis.fetch = fetch
  }
  assert.deepEqual(sent.map(({ method, path }) => `${method} ${path}`), Array(2).fill('DELETE /api/groups/garden/roles/r1'))
  assert.deepEqual(Object.keys(sent[0]!.turn), ['page', 'n'])
  assert.equal(sent[1]!.turn.page, SAVE_PAGE)
  assert.equal(sent[0]!.turn.page, SAVE_PAGE)
  assert.equal(sent[1]!.turn.n, (sent[0]!.turn.n as number) + 1)
})

const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true }
const ROLE = { name: 'new role', color: '#58a6ff', perms: PERMS, channels: [], cooldown: 0 }
const roomOf = (more: object = {}) => ({ name: 'garden', owner: true, public: true, adult: false, adult_locked: true, member_order: 'name', channels: [{ name: 'general', uid: 'u1' }, { name: 'music', uid: 'u2' }], roles: [{ ...ROLE, id: 'r1', name: 'helpers' }], holders: { r1: ['pal1'] }, shield: { id: 's1', keepers: [] }, ...more })
const page = (...items: object[]) => ({ items, next_cursor: null, total: items.length })
const FLIP = { shield_id: 's2', epoch: {} as never, wraps: [], keepers: [] }
const ROOM = ''
const SOON = Math.floor(Date.now() / 1000)
const DATE = () => ({ date: new Date().toUTCString() })
const timed = (began: number, seconds: number, more: object = {}) => ({
  name: 'pal1',
  by: 'ann',
  reason: '',
  created_at: 5,
  get until() {
    return Math.floor(Date.now() / 1000) + began + seconds
  },
  ...more
})
const invite = (code: string, more: object = {}) => ({ code, created_by: 'ann', auto_approve: false, revoked: false, created_at: 5000, expires_at: 86405000, ...more })
const seated = (more: object) => ({ talk: [{ name: 'pal1', uid: 'u1', since: 1, ...more }] })
const OUT = { mine: false, shield: null, join: null }
const KINDS: [string, () => Promise<unknown>, string, object | null, object | null, string][] = [
  ['public', () => presses.setPublic('garden', false), ROOM, roomOf(), roomOf({ public: false }), 'saved'],
  ['adult', () => presses.setAdult('garden', true), ROOM, roomOf(), roomOf({ adult: true }), 'saved'],
  ['lock', () => presses.liftAdultLock('garden'), ROOM, roomOf(), roomOf({ adult_locked: false }), 'saved'],
  ['member order', () => presses.setMemberOrder('garden', 'newest'), ROOM, roomOf(), roomOf({ member_order: 'newest' }), 'saved'],
  ['delete group', () => presses.deleteGroup('garden'), ROOM, roomOf(), null, 'deleted'],
  ['new channel', () => presses.createChannel('garden', 'extra', 'text'), ROOM, roomOf({ channels: [{ name: 'extra', uid: 'u3', made_by: 'pal1' }] }), roomOf({ channels: [{ name: 'extra', uid: 'u3', made_by: 'ann' }] }), 'added'],
  ['a channel renamed', () => presses.editChannel('garden', { uid: 'u2', name: 'music' }, { name: 'music', about: '' }, { name: 'songs' }), ROOM, roomOf({ channels: [{ name: 'songs', uid: 'u9' }, { name: 'music', uid: 'u2' }] }), roomOf({ channels: [{ name: 'songs', uid: 'u2' }] }), 'saved'],
  ['a channel renamed, without ids', () => presses.editChannel('garden', { name: 'music' }, { name: 'music', about: '' }, { name: 'songs' }), ROOM, roomOf({ channels: [{ name: 'music' }] }), roomOf({ channels: [{ name: 'songs' }] }), 'saved'],
  ['a channel renamed and described', () => presses.editChannel('garden', { uid: 'u2', name: 'music' }, { name: 'music', about: '' }, { name: 'songs', about: 'loud' }), ROOM, roomOf({ channels: [{ name: 'songs', about: '', uid: 'u2' }] }), roomOf({ channels: [{ name: 'songs', about: 'loud', uid: 'u2' }] }), 'saved'],
  ['channel order', () => presses.setChannelOrder('garden', ['music', 'general']), ROOM, roomOf(), roomOf({ channels: [{ name: 'music' }, { name: 'extra' }, { name: 'general' }] }), 'saved'],
  ['delete channel', () => presses.deleteChannel('garden', 'music', 'u2'), ROOM, roomOf(), roomOf({ channels: [{ name: 'music', uid: 'u9' }] }), 'deleted'],
  ['new role', () => presses.createRole('garden', ROLE), ROOM, roomOf(), roomOf({ roles: [{ ...ROLE, id: 'r2' }] }), 'added'],
  ['delete role', () => presses.deleteRole('garden', 'r1'), ROOM, roomOf(), roomOf({ roles: [] }), 'deleted'],
  ['give role', () => presses.holdRole('garden', 'r2', 'pal1', true), ROOM, roomOf(), roomOf({ holders: { r2: ['pal1'] } }), 'saved'],
  ['take role', () => presses.holdRole('garden', 'r1', 'pal1', false), ROOM, roomOf(), roomOf({ holders: {} }), 'saved'],
  ['time out', () => presses.timeout('garden', 'pal1', 60), '/timeouts', page({ name: 'pal10', until: 5, created_at: 5 }), page(timed(0, 60)), 'saved'],
  ['extend', () => presses.timeout('garden', 'pal1', 4200, { was: SOON + 600, add: 3600 }), '/timeouts', page({ name: 'pal1', until: SOON + 600, created_at: 5 }), page(timed(0, 4200)), 'extended'],
  ['lift', () => presses.liftTimeout('garden', 'pal1'), '/timeouts', page({ name: 'pal1', until: 5 }), page({ name: 'pal10', until: 5 }), 'lifted'],
  ['kick', () => presses.kick('garden', 'pal1'), '/members/pal1', { name: 'pal1' }, null, 'kicked'],
  ['ban', () => presses.ban('garden', 'pal1', ' too  loud'), '/bans', page({ name: 'pal10', reason: '' }), page({ name: 'pal1', reason: 'too loud' }), 'banned'],
  ['unban', () => presses.unban('garden', 'pal1'), '/bans', page({ name: 'pal1' }), page({ name: 'pal10' }), 'unbanned'],
  ['voice mute', () => presses.voiceMute('garden', 'pal1', true), ROOM, roomOf({ voice: seated({}) }), roomOf({ voice: seated({ muted: true }) }), 'muted'],
  ['voice unmute', () => presses.voiceMute('garden', 'pal1', false), ROOM, roomOf({ voice: seated({ muted: true }) }), roomOf({ voice: seated({}) }), 'unmuted'],
  ['voice disconnect', () => presses.voiceDisconnect('garden', 'pal1'), ROOM, roomOf({ voice: seated({}) }), roomOf(), 'disconnected'],
  ['transfer', () => presses.transfer('garden', 'pal1'), ROOM, roomOf(), roomOf({ owner: false }), 'transferred'],
  ['remove owner', () => presses.revokeOwner('garden', 'fo3'), '/members/fo3', { name: 'fo3', owner: true }, { name: 'fo3', owner: false }, 'saved'],
  ['rename emote', () => presses.renameEmote('garden', 'e1', 'hello', 'wave'), '/emotes', { emotes: [{ id: 'e1', name: 'wave' }] }, { emotes: [{ id: 'e1', name: 'hello' }] }, 'saved'],
  ['delete emote', () => presses.deleteEmote('garden', 'e1', 'wave'), '/emotes', { emotes: [{ id: 'e1', name: 'wave' }] }, { emotes: [] }, 'deleted'],
  ['remove word', () => presses.removeWord('garden', 'weeds'), '/automod/words', page({ word: 'weeds', normalized: 'weeds' }), page({ word: 'weedsy', normalized: 'weedsy' }), 'removed'],
  ['keepers', () => presses.setKeepers('garden', ['pal1', 'fo3']), ROOM, roomOf(), roomOf({ shield: { id: 's1', keepers: ['fo3', 'pal1'] } }), 'saved'],
  ['make private', () => presses.makePrivate('garden', FLIP), ROOM, roomOf(), roomOf({ shield: { id: 's2', keepers: [] } }), 'saved'],
  ['approve', () => presses.approve('garden', 'fo4', []), '/members/fo4', null, { name: 'fo4' }, 'approved'],
  ['deny', () => presses.deny('garden', 'fo4'), '/join-requests', [{ name: 'fo4' }] as object, [] as object, 'denied'],
  ['new invite', () => presses.invite('garden', { auto_approve: false, expires_in_secs: 86400 }, [invite('old')] as never), '/invites', [invite('old'), invite('theirs', { created_by: 'pal1' }), invite('week', { expires_at: 604805000 }), invite('gone', { revoked: true })], [invite('new')], 'made'],
  ['join', () => presses.join('garden'), ROOM, roomOf(OUT), roomOf({ mine: true }), 'joined'],
  ['ask to join', () => presses.join('garden'), ROOM, roomOf({ ...OUT, join: { pending: false } }), roomOf({ ...OUT, join: { pending: true } }), 'joined'],
  ['cancel an ask', () => presses.cancelJoin('garden'), ROOM, roomOf({ ...OUT, join: { pending: true } }), roomOf({ ...OUT, join: { pending: false } }), 'cancelled'],
  ['cancel an ask that was let in', () => presses.cancelJoin('garden'), ROOM, roomOf({ mine: true }), roomOf(OUT), 'cancelled'],
  ['leave', () => presses.leave('garden'), ROOM, roomOf({ mine: true, told: { id: 't1', to: 'ann' } }), roomOf({ ...OUT, told: { id: 't1', to: 'ann' } }), 'left'],
  ['leave as the last one', () => presses.leave('garden'), ROOM, roomOf({ mine: true }), null, 'left'],
  ['revoke invite', () => presses.revokeInvite('garden', 'abc'), '/invites', [{ code: 'abc', revoked: false }], [{ code: 'abc', revoked: true }], 'revoked']
]
const TRIES: Record<string, string> = {
  public: 'save privacy',
  adult: 'save nsfw',
  lock: 'lift nsfw lock',
  'member order': 'save member order',
  'delete group': 'delete group',
  'new channel': 'add #extra',
  'a channel renamed': 'save #music',
  'a channel renamed, without ids': 'save #music',
  'a channel renamed and described': 'save #music',
  'channel order': 'save channel order',
  'delete channel': 'delete #music',
  'new role': 'add role new role',
  'delete role': 'delete role',
  'give role': 'give role',
  'take role': 'take role',
  'time out': 'time out pal1',
  extend: 'extend timeout pal1',
  lift: 'lift timeout pal1',
  kick: 'kick pal1',
  ban: 'ban pal1',
  unban: 'unban pal1',
  'voice mute': 'mute pal1',
  'voice unmute': 'unmute pal1',
  'voice disconnect': 'disconnect pal1',
  transfer: 'transfer group',
  'remove owner': 'remove owner fo3',
  'rename emote': 'rename emote wave',
  'delete emote': 'delete emote wave',
  'remove word': 'remove filter word',
  keepers: 'save keepers',
  'make private': 'make group private',
  approve: 'approve fo4',
  deny: 'deny fo4',
  'new invite': 'make invite',
  'cancel an ask': 'cancel ask',
  'cancel an ask that was let in': 'cancel ask',
  'revoke invite': 'revoke invite'
}
const DRAWN_LATE = ['join', 'ask to join', 'cancel an ask', 'cancel an ask that was let in', 'leave', 'leave as the last one']
const untried = (what: string, why = 'no answer') => (TRIES[what] ? `${TRIES[what]}: ${why}` : why)
const silent = (): Response => {
  throw late()
}
const webPage = () => new Response('<!doctype html><title>log in</title>', { status: 200, headers: { 'content-type': 'text/html' } })
const UNREACHED = 'could not reach the server'

for (const [what, go, reads, before, after, doing] of KINDS)
  for (const [how, held, status, told, end] of [
    ['no answer, not done', before, 200, DRAWN_LATE.includes(what) ? untried(what) : `not ${doing}: no answer`, silent],
    ['no answer, done', after, 200, null, silent],
    ['no answer, not known', before, 500, untried(what), silent],
    ['a web page, not done', before, 200, UNREACHED, webPage],
    ['a web page, done', after, 200, null, webPage],
    ['a web page, not known', before, 500, untried(what, UNREACHED), webPage]
  ] as const)
    test(`${what}: ${how}`, async () => {
      store.set(auth.meAtom, 'ann')
      const { fetch } = globalThis
      const asked: string[] = []
      globalThis.fetch = (async (path: string, init: RequestInit) => {
        const url = new URL(path, 'http://local')
        asked.push(`${init.method} ${url.pathname}`)
        if (init.method !== 'GET') return end()
        return new Response(JSON.stringify(status === 500 ? { error: 'server trouble' } : (held ?? { error: 'gone' })), { status: status === 200 && held === null ? 404 : status, headers: DATE() })
      }) as typeof fetch
      if (what === 'channel order') store.set(roomAtom, roomOf() as never)
      try {
        const words = await go().then(() => null, messageOf)
        await next()
        assert.equal(words, told)
        assert.deepEqual(asked.slice(1).filter((ask) => ask.includes('/garden')), [`GET /api/groups/garden${reads}`])
        if (told && how === 'no answer, not done' && !DRAWN_LATE.includes(what)) assert.equal(refusalWords(undone(doing, undefined, new Error(told)), false).text, `not ${doing}: no answer`)
      } finally {
        globalThis.fetch = fetch
        store.set(roomAtom, null)
      }
    })

for (const [what, go, held] of [
  ['a page of a list that goes on does not say that a name is gone', () => presses.unban('garden', 'pal1'), { ...page({ name: 'pal10' }), next_cursor: 'more' }],
  ['a role given is not known from a group that no longer shows who has it', () => presses.holdRole('garden', 'r2', 'pal1', true), roomOf({ holders: null })],
  ['a mute of somebody who left the call is not known', () => presses.voiceMute('garden', 'pal1', true), roomOf()],
  ['a channel somebody else described since is not known to be saved', () => presses.editChannel('garden', { uid: 'u2', name: 'music' }, { name: 'music', about: '' }, { about: 'loud' }), roomOf({ channels: [{ name: 'music', about: 'quiet', uid: 'u2' }] })],
  ['a channel that is gone is not known to be saved', () => presses.editChannel('garden', { uid: 'u2', name: 'music' }, { name: 'music', about: '' }, { about: 'loud' }), roomOf({ channels: [] })],
  ['another reason of a ban is not the one asked for', () => presses.ban('garden', 'pal1', 'too loud'), page({ name: 'pal1', reason: '' })],
  ['an invite that is not in the list is not known to be revoked', () => presses.revokeInvite('garden', 'abc'), []],
  ['a leave is not known from what a signed-out tab reads', () => presses.leave('garden'), roomOf({ ...OUT, told: { id: 't1', to: null } })],
  ['a cancelled ask is not known from what another account reads', () => presses.cancelJoin('garden'), roomOf({ ...OUT, join: { pending: false }, told: { id: 't1', to: 'pal1' } })],
  ['a join is not known from what another account reads', () => presses.join('garden'), roomOf({ mine: true, told: { id: 't1', to: 'pal1' } })],
  ['a new invite is not known without the list from before', () => presses.invite('garden', { auto_approve: false, expires_in_secs: 86400 }, null), [invite('new')]]
] as [string, () => Promise<unknown>, object][])
  test(what, async () => {
    store.set(auth.meAtom, 'ann')
    const { fetch } = globalThis
    globalThis.fetch = (async (_: string, init: RequestInit) => {
      if (init.method !== 'GET') throw late()
      return new Response(JSON.stringify(held), { status: 200, headers: DATE() })
    }) as typeof fetch
    try {
      await assert.rejects(go(), (err) => err instanceof NoAnswer || (err instanceof Unknown && err.why === 'no answer'))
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

const answered = async (run: () => Promise<unknown>, answer: (ask: string) => Response) => {
  store.set(auth.meAtom, 'ann')
  const { fetch } = globalThis
  const asked: string[] = []
  globalThis.fetch = (async (path: string, init: RequestInit) => {
    const ask = `${init.method ?? 'GET'} ${new URL(path, 'http://local').pathname}`
    asked.push(ask)
    return answer(ask)
  }) as typeof fetch
  try {
    return [await run().then(() => null, messageOf), asked]
  } finally {
    globalThis.fetch = fetch
    store.set(roomAtom, null)
  }
}
const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: DATE() })
const LINE_ID = '1700000000000-0'
const line = (id: string) => ({ id, from: 'pal1', verified: true, text: 'hello', groups: [] })
const DELETE = `DELETE /api/groups/garden/channels/music/messages/${LINE_ID}`
const AROUND = `GET /chat/garden/music/around/${LINE_ID}`

for (const [how, look, told] of [
  ['the line is still there', () => json({ lines: [line(LINE_ID)] }), 'not deleted: no answer'],
  ['the line is not among its neighbours', () => json({ lines: [line('1700000000001-0')] }), null],
  ['the line is unknown', () => json({ error: 'no such line' }, 404), null],
  ['the chat cannot be read', () => json({ error: 'server trouble' }, 500), 'delete message: no answer']
] as const)
  test(`a deleted message without an answer, ${how}`, async () => {
    const end = await answered(
      () => presses.deleteMessage('garden', 'music', LINE_ID),
      (ask) => {
        if (ask.startsWith('DELETE')) throw late()
        return look()
      }
    )
    assert.deepEqual(end, [told, [DELETE, AROUND]])
  })

test('a message somebody else deleted first is deleted', async () => {
  assert.deepEqual(await answered(() => presses.deleteMessage('garden', 'music', LINE_ID), () => json({ error: 'no such line' }, 404)), [null, [DELETE]])
})

const both = (one: () => Promise<unknown>, two: () => Promise<unknown>) => () => Promise.all([one(), two()])
const TIMED = roomOf({ roster: [{ name: 'pal1', timeout: SOON + 600 }] })
for (const [what, run, sent] of [
  ['a kick', both(() => presses.kick('garden', 'pal1'), () => presses.kick('garden', 'pal1')), 1],
  ['a ban', both(() => presses.ban('garden', 'pal1', ''), () => presses.ban('garden', 'pal1', '')), 1],
  ['a timeout', both(() => presses.timeout('garden', 'pal1', 600), () => presses.timeout('garden', 'pal1', 600, { reason: '' })), 1],
  ['a role', both(() => presses.holdRole('garden', 'r1', 'pal1', false), () => presses.holdRole('garden', 'r1', 'pal1', false)), 1],
  ['a channel', both(() => presses.createChannel('garden', 'extra', 'text'), () => presses.createChannel('garden', 'extra', 'text', '')), 1],
  ['a timeout of another length', both(() => presses.timeout('garden', 'pal1', 600), () => presses.timeout('garden', 'pal1', 60)), 2]
] as const)
  test(`${what} pressed in the chat and in settings goes out ${sent === 1 ? 'once' : 'twice'}`, async () => {
    const [told, asked] = await answered(run, () => json({ name: 'extra' }))
    assert.deepEqual([told, asked!.length], [null, sent])
  })

const NOT_SAVED = 'not saved: no answer'
const NOT_KNOWN = 'time out pal1: no answer'
const OLDER = { by: 'pal2' }
for (const [how, roster, held, told, headers] of [
  ['the old end still stands', TIMED, [{ ...timed(0, 0), until: SOON + 600 }], NOT_SAVED],
  ['the new end is there', TIMED, [timed(1, 600)], null],
  ['the new end is there after a slow answer', roomOf({ roster: [{ name: 'pal1', timeout: SOON + 60 }] }), [timed(-1, 600)], null],
  ['somebody else changed it since', TIMED, [timed(-90, 7200, OLDER)], NOT_KNOWN],
  ['nobody timed them out', null, [], NOT_SAVED],
  ['an older one of the same length by another manager', null, [timed(-300, 600, OLDER)], NOT_SAVED],
  ['an older one of the same length by me', null, [timed(-300, 600)], NOT_SAVED],
  ['an older one of another length', null, [timed(-300, 3600, OLDER)], NOT_SAVED],
  ['mine written over an older one', null, [timed(0, 600)], null],
  ['mine written over an older one, for a reason', null, [timed(0, 600, { reason: 'too loud' })], NOT_KNOWN],
  ['the same length by another manager in the same second', null, [timed(0, 600, OLDER)], NOT_KNOWN],
  ['another manager wrote over mine', null, [timed(0, 3600, { ...OLDER, created_at: SOON + 600 })], NOT_KNOWN],
  ['mine, from a database whose clock is 8 seconds behind', null, [timed(-8, 600, { created_at: Math.floor(Date.now() / 1000) - 8 })], NOT_KNOWN],
  ['a server that does not tell the time', null, [timed(0, 600)], NOT_KNOWN, {}],
  ['a clock of this computer that is an hour off', null, [timed(-3600, 600, { created_at: SOON - 3600 })], null, { date: new Date(Date.now() - 3600_000).toUTCString() }],
  ['an older one while the clock of this computer is 300 seconds off', null, [timed(0, 600, OLDER)], NOT_SAVED, { date: new Date(Date.now() + 300_000).toUTCString() }]
] as [string, object | null, object[], string | null, Record<string, string>?][])
  test(`a timeout without an answer: ${how}`, async () => {
    store.set(roomAtom, roster as never)
    const [words] = await answered(
      () => presses.timeout('garden', 'pal1', 600),
      (ask) => {
        if (ask.startsWith('POST')) throw late()
        return new Response(JSON.stringify(page(...held)), { status: 200, headers: headers ?? DATE() })
      }
    )
    assert.equal(words, told)
  })

const DAY = 86_400_000
const share = (code: string, more: object = {}) => ({ ...invite(code), url: `/join/${code}`, max_uses: null, uses: 0, expires_at: Date.now() + 7 * DAY, ...more })
const NOT_THE_SHARE = [
  share('theirs', { created_by: 'pal1' }),
  share('gone', { revoked: true }),
  share('straight in', { auto_approve: true }),
  share('used up', { max_uses: 2, uses: 2 }),
  share('nearly over', { expires_at: Date.now() + DAY / 2 }),
  share('no end', { expires_at: null })
]
for (const [who, keeper, list, told] of [
  ['a keeper, made', true, [...NOT_THE_SHARE, share('mine')], '/join/mine'],
  ['a keeper, not made', true, NOT_THE_SHARE, 'link not made: no answer'],
  ['a keeper, whose list is as long as the server sends', true, Array.from({ length: 100 }, (_, i) => share(`old${i}`, { revoked: true })), 'link not shown: open the window again'],
  ['a keeper, whose look is not answered', true, null, 'link not shown: open the window again'],
  ['a member, who cannot read the list', false, [share('mine')], 'link not shown: open the window again']
] as const)
  test(`share invite without an answer: ${who}`, async () => {
    store.set(roomAtom, roomOf({ mine: true, shield: { id: 's1', keepers: [], keeper } }) as never)
    store.set(auth.meAtom, 'ann')
    const { fetch } = globalThis
    const asked: string[] = []
    globalThis.fetch = (async (path: string, init: RequestInit) => {
      asked.push(`${init.method} ${path}`)
      if (init.method !== 'GET' || !list) throw late()
      return new Response(JSON.stringify(list), { status: 200 })
    }) as typeof fetch
    try {
      assert.equal(await presses.shareInvite('garden').then(({ url }) => url, shareRefusal), told)
      assert.deepEqual(asked, ['POST /api/groups/garden/invites/share', ...(keeper ? ['GET /api/groups/garden/invites'] : [])])
    } finally {
      globalThis.fetch = fetch
      store.set(roomAtom, null)
    }
  })

for (const [what, keeper, how, told] of [
  ['refused', false, () => new Response(JSON.stringify({ error: 'too many invites' }), { status: 429 }), 'link not made: too many invites'],
  ['cut, a keeper who can look', true, () => { throw new TypeError('Failed to fetch') }, 'link not made: could not reach the server'],
  ['cut, a member who cannot', false, () => { throw new TypeError('Failed to fetch') }, 'link not shown: open the window again'],
  ['a broken server, a keeper who can look', true, () => new Response(JSON.stringify({ error: 'server trouble' }), { status: 500 }), 'link not made: server trouble'],
  ['a broken server, a member who cannot', false, () => new Response(JSON.stringify({ error: 'server trouble' }), { status: 500 }), 'link not shown: open the window again']
] as const)
  test(`the words of a share window without a link: ${what}, also in a window opened again meanwhile`, async (t) => {
    const page = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', { configurable: true, value: new URL('http://local/groups/garden') })
    t.after(() => (page ? Object.defineProperty(globalThis, 'location', page) : Reflect.deleteProperty(globalThis, 'location')))
    store.set(roomAtom, roomOf({ mine: true, shield: { id: 's1', keepers: [], keeper } }) as never)
    const [words] = await answered(
      async () => {
        const first = presses.shareInvite('garden').catch((err: unknown) => err)
        const second = presses.shareInvite('garden').then(() => 'made', shareRefusal)
        assert.ok((await first) instanceof Overtaken)
        throw new Error(await second)
      },
      (ask) => (ask.startsWith('POST') ? how() : json([]))
    )
    assert.equal(words, told)
  })

test('a join says nothing once the person left again', async () => {
  store.set(auth.meAtom, 'ann')
  const { fetch } = globalThis
  const ends: ((err?: Error) => void)[] = []
  globalThis.fetch = (() => new Promise((done, failed) => ends.push((err) => (err ? failed(err) : done(new Response(null, { status: 204 })))))) as typeof fetch
  try {
    const joined = presses.join('garden').then(() => 'joined', (err: unknown) => (err instanceof Overtaken ? 'overtaken' : messageOf(err)))
    const again = presses.join('garden')
    const left = presses.leave('garden')
    assert.equal(ends.length, 2)
    ends[1]!()
    await left
    ends[0]!(late())
    assert.deepEqual([await joined, ends.length], ['overtaken', 2])
    await assert.rejects(again, Overtaken)
  } finally {
    globalThis.fetch = fetch
  }
})

for (const [what, held, pending] of [
  ['in the group', roomOf({ mine: true }), false],
  ['asked', roomOf({ ...OUT, join: { pending: true } }), true]
] as const)
  test(`a join without an answer that finds you ${what} says so`, async () => {
    let found: unknown
    await answered(
      async () => (found = await presses.join('garden')),
      (ask) => {
        if (ask.startsWith('POST')) throw late()
        return json(held)
      }
    )
    assert.deepEqual(found, { pending })
  })

const USED_UP = () => json({ error: 'that invite is used up' }, 410)
const PENDING = roomOf({ ...OUT, join: { pending: true } })
const NOT_IN = roomOf({ ...OUT, join: { pending: false } })
for (const [i, [what, letsIn, first, held, told, looks]] of (
  [
    ['refused at once: told without a look', true, null, roomOf({ mine: true }), 'that invite is used up', 0],
    ['an answer lost, then refused while you are in: joined', true, late, roomOf({ mine: true }), null, 1],
    ['an answer lost, then refused while your ask is in: asked', false, late, PENDING, null, 1],
    ['an answer lost, then refused while you are not in: the refusal', true, late, NOT_IN, 'that invite is used up', 1],
    ['an answer lost, then refused while only an older ask is in: the refusal', true, late, PENDING, 'that invite is used up', 1],
    ['an answer lost, then refused and the group cannot be read: the refusal', true, late, null, 'that invite is used up', 1]
  ] as [string, boolean, (() => Error) | null, object | null, string | null, number][]
).entries())
  test(`an invite, ${what}`, async () => {
    const code = `code${i}`
    if (first)
      assert.equal((await answered(() => presses.joinByCode('garden', code, letsIn), (ask) => {
        if (ask.startsWith('POST')) throw first()
        return json(NOT_IN)
      }))[0], letsIn ? 'no answer' : 'ask to join: no answer')
    const end = await answered(
      () => presses.joinByCode('garden', code, letsIn),
      (ask) => (ask.startsWith('POST') ? USED_UP() : held ? json(held) : json({ error: 'server trouble' }, 500))
    )
    assert.deepEqual([end[0], (end[1] as string[]).filter((ask) => ask.startsWith('GET /api/groups/garden')).length], [told, looks])
  })

const MINE = roomOf({ mine: true })
const ASKED = roomOf({ ...OUT, join: { pending: true } })
const AWAY = roomOf({ ...OUT, join: { pending: false } })
for (const [what, first, second, read] of [
  ['a join and then a leave', 'join', 'leave', AWAY],
  ['a leave and then a join', 'leave', 'join', MINE],
  ['a cancelled ask and then an ask', 'cancelJoin', 'join', ASKED]
] as const)
  for (const firstEnds of ['before', 'after'] as const)
    test(`${what}, both without an answer, the first ends ${firstEnds} the second: only the second is told, by one read`, async () => {
      store.set(auth.meAtom, 'ann')
      const { fetch } = globalThis
      const asked: string[] = []
      const ends: (() => void)[] = []
      globalThis.fetch = ((_: string, init: RequestInit) => {
        asked.push(init.method!)
        if (init.method === 'GET') return Promise.resolve(json(read))
        return new Promise((_done, failed) => ends.push(() => failed(late())))
      }) as typeof fetch
      const end = (going: Promise<unknown>) => going.then(() => 'done', (err: unknown) => (err instanceof Overtaken ? 'overtaken' : messageOf(err)))
      try {
        const both = [end(presses[first]('garden')), end(presses[second]('garden'))]
        assert.equal(ends.length, 2)
        const order = firstEnds === 'before' ? [0, 1] : [1, 0]
        for (const i of order) {
          ends[i]!()
          await both[i]
        }
        assert.deepEqual(await Promise.all(both), ['overtaken', 'done'])
        assert.equal(asked.filter((method) => method === 'GET').length, 1)
      } finally {
        globalThis.fetch = fetch
      }
    })

const broke = () => new ApiError('server trouble', 500)
for (const [what, followed, read, end, words, whole] of [
  ['no answer and not done', AWAY, AWAY, late, 'ask to join: no answer', true],
  ['no answer and not known', AWAY, null, late, 'ask to join: no answer', true],
  ['no answer, the page follows a group that takes no asks', roomOf(OUT), AWAY, late, 'no answer', false],
  ['a cut link and not done', AWAY, AWAY, cut, 'could not reach the server', false],
  ['a cut link and not known', AWAY, null, cut, 'ask to join: could not reach the server', true],
  ['a broken server and not done', AWAY, AWAY, broke, 'server trouble', false],
  ['a broken server and not known', AWAY, null, broke, 'ask to join: server trouble', true],
  ['a broken server, the page follows a group that takes no asks, and not known', roomOf(OUT), null, broke, 'server trouble', false],
  ['too many requests and not known', AWAY, null, () => new ApiError('slow down', 429), 'slow down', false]
] as const)
  test(`ask to join: ${what}: told as "${words}"`, async () => {
    store.set(roomAtom, followed as never)
    let named: unknown
    const [told] = await answered(
      () =>
        presses.join('garden').catch((err: unknown) => {
          named = err instanceof Unknown
          throw err
        }),
      (ask) => {
        if (!ask.startsWith('GET')) throw end()
        return read ? json(read) : json({ error: 'server trouble' }, 500)
      }
    )
    assert.deepEqual([told, named], [words, whole])
  })

for (const [what, go, done, not] of [
  ['join', presses.join, MINE, AWAY],
  ['ask to join', presses.join, ASKED, AWAY],
  ['cancel an ask', presses.cancelJoin, AWAY, ASKED],
  ['leave', presses.leave, AWAY, MINE]
] as const)
  for (const [how, followed, read, reads] of [
    ['the page already shows it and the server would not', done, not, 0],
    ['the page does not show it yet and the server does', not, done, 1]
  ] as const)
    test(`${what}: no answer, ${how}: done`, async () => {
      store.set(roomAtom, not as never)
      const [told, asked] = await answered(
        () => {
          const going = go('garden')
          store.set(roomAtom, followed as never)
          return going
        },
        (ask) => {
          if (!ask.startsWith('GET')) throw late()
          return json(read)
        }
      )
      assert.equal(told, null)
      assert.equal((asked as string[]).filter((ask) => ask === 'GET /api/groups/garden').length, reads)
    })

for (const [kind, tries] of [['text', 'save #music'], ['voice', 'save music']] as const)
  test(`a ${kind} channel saved without an answer is named as in the title of its window`, async () => {
    store.set(auth.meAtom, 'ann')
    store.set(roomAtom, roomOf({ channels: [{ name: 'music', uid: 'u2', about: '', kind }] }) as never)
    const { fetch } = globalThis
    globalThis.fetch = (async () => {
      throw late()
    }) as typeof fetch
    try {
      const err = await presses.editChannel('garden', { uid: 'u2', name: 'music' }, { name: 'music', about: '' }, { about: 'loud' }).then(() => null, (err: unknown) => err)
      assert.deepEqual([err instanceof Unknown, messageOf(err)], [true, `${tries}: no answer`])
      for (const away of [false, true]) assert.equal(refusalWords(undone('saved', '#music', err, undefined, true), away).text, `${tries}: no answer`)
    } finally {
      globalThis.fetch = fetch
      store.set(roomAtom, null)
    }
  })

for (const [kind, shown] of [['text', '#music'], ['voice', 'music']] as const)
  for (const [what, doing, go] of [
    ['add', 'added', () => presses.createChannel('garden', 'music', kind)],
    ['delete', 'deleted', () => presses.deleteChannel('garden', 'music', 'u2')]
  ] as [string, string, () => Promise<unknown>][])
    test(`${what} a ${kind} channel without an answer: it is named as in the title of its window`, async () => {
      store.set(auth.meAtom, 'ann')
      store.set(roomAtom, roomOf({ channels: [{ name: 'music', uid: 'u2', about: '', kind }] }) as never)
      const { fetch } = globalThis
      globalThis.fetch = (async () => {
        throw late()
      }) as typeof fetch
      try {
        const err = await go().then(() => null, (err: unknown) => err)
        assert.deepEqual([err instanceof Unknown, messageOf(err)], [true, `${what} ${shown}: no answer`])
        for (const away of [false, true]) assert.equal(refusalWords(undone(doing, 'channel', err), away).text, `${what} ${shown}: no answer`)
      } finally {
        globalThis.fetch = fetch
        store.set(roomAtom, null)
      }
    })

test('a channel edit names the channel by its uid, so another one with its name is never written', async () => {
  const { fetch } = globalThis
  const sent: unknown[] = []
  globalThis.fetch = (async (_: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)))
    return json({ name: 'songs', uid: 'u2', about: '' })
  }) as typeof fetch
  try {
    await presses.editChannel('garden', { uid: 'u2', name: 'music' }, { name: 'music', about: '' }, { name: 'songs' })
    assert.deepEqual(sent, [{ name: 'songs', uid: 'u2' }])
  } finally {
    globalThis.fetch = fetch
  }
})

for (const [what, go, name, tries] of [
  ['a role given', () => presses.holdRole('garden', 'r1', 'fo3', true), 'mods', 'give role mods'],
  ['a role taken', () => presses.holdRole('garden', 'r1', 'pal1', false), 'mods', 'take role mods'],
  ['a role deleted', () => presses.deleteRole('garden', 'r1'), 'mods', 'delete role mods'],
  ['a role with a colon in its name', () => presses.deleteRole('garden', 'r1'), 'mods: day', 'delete role mods:\u00a0day']
] as const)
  test(`${what} nobody can know the end of names the role, without a verdict`, async () => {
    store.set(auth.meAtom, 'ann')
    store.set(roomAtom, roomOf({ roles: [{ ...ROLE, id: 'r1', name }] }) as never)
    const { fetch } = globalThis
    globalThis.fetch = (async () => {
      throw late()
    }) as typeof fetch
    try {
      const err = await go().then(() => null, (err: unknown) => err)
      assert.deepEqual([err instanceof Unknown, messageOf(err)], [true, `${tries}: no answer`])
      assert.deepEqual(refusalWords(undone('saved', undefined, err), true), { text: `${tries}: no answer`, lead: tries })
    } finally {
      globalThis.fetch = fetch
      store.set(roomAtom, null)
    }
  })
