import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

await import('./alias.ts')

const heard = new EventTarget()
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  innerHeight: 800,
  location: new URL('http://local/groups/garden'),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
})
AbortSignal.timeout = () => new AbortController().signal

const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { roomAtom, setChannelMuted, setPinned } = await import('../src/infra/atoms/room-atoms.ts')
const { groupsAtom, myServersAtom, setGroupFavorite } = await import('../src/infra/atoms/groups-atoms.ts')
const { presses } = await import('../src/infra/atoms/group-presses.ts')
const { meAtom, sameAccount } = await import('../src/infra/atoms/auth-atoms.ts')
const { groupPageUp, nameGroup, tellEnd, waitingAtom } = await import('../src/infra/refusal-told.ts')
const { refusalWords } = await import('../src/infra/unsaved.ts')
const { store } = await import('../src/infra/store.ts')

type Held = { ask: string; body: unknown; ends: (end: Response | Error) => Promise<void> }
type Room = { muted: string[]; favorite: boolean; pins: Record<string, string[]>; channels: { name: string; uid: string }[] }
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const done = () => new Response(null, { status: 204 })
const late = () => new DOMException('The operation timed out.', 'TimeoutError')
const cut = () => new TypeError('Failed to fetch')
const refusal = () => json({ error: 'not allowed' }, 403)

let asks: Held[] = []
globalThis.fetch = ((path: string, init: RequestInit = {}) =>
  new Promise<Response>((answer, fail) => {
    if (path === '/api/errors') return answer(done())
    asks.push({
      ask: `${init.method ?? 'GET'} ${path.replace('/api/groups/garden', '')}`,
      body: init.body,
      ends: async (end) => {
        if (end instanceof Response) answer(end)
        else fail(end)
        await settle()
      }
    })
  })) as typeof fetch
const sent = () => asks.map(({ ask }) => ask)

const CARD = { url: 'https://a.example/', title: 'a page' }
const lineOf = (n: number, more: object = {}) => ({ id: `${n}-0`, from: 'ann', text: `line ${n}`, at: n, channel: 'general', verified: true, groups: [], avatar: null, images: [], embed: n === 3 ? CARD : null, ...more })
const LINES = [1, 2, 3, 4, 5].map((n) => lineOf(n))
const roomOf = (more: Partial<Room> = {}) => ({ name: 'garden', title: 'the garden', mine: true, public: true, perms: {}, roles: [], channels: [{ name: 'general', uid: 'u1' }, { name: 'music', uid: 'u2' }], pins: { general: ['1-0'] }, muted: [], favorite: false, ...more })
const chat = serverChat('garden')
const room = () => store.get(roomAtom) as unknown as Room
const lines = () => store.get(chat.linesAtom)
const flash = () => store.get(chat.noticeAtom)?.words ?? ''
const told = () =>
  store.get(waitingAtom).map((one) => {
    if (!('unsaved' in one)) return one.error
    const { text, lead } = refusalWords(one.unsaved, one.title !== null)
    return one.title === null ? text : `${one.title} · ${lead}: ${text.split(': ')[1]}`
  })
const said = (doing: string, what: string) => {
  const same = sameAccount()
  return (err: unknown) => {
    if (same()) tellEnd('garden', doing, what, err, (why) => chat.showNotice(why))
  }
}

const reset = () => {
  asks = []
  store.set(meAtom, 'ann')
  groupPageUp('garden')
  store.set(waitingAtom, [])
  store.set(roomAtom, roomOf() as never)
  store.set(groupsAtom, [])
  store.set(myServersAtom, undefined)
  chat.seal = null
  chat.clearNotice()
  store.set(chat.channelAtom, 'general')
  ;(chat as unknown as { channel: string }).channel = 'general'
  store.set(chat.linesAtom, LINES as never)
}
beforeEach(reset)

interface Kind {
  go: () => void
  ask: string
  look: string
  holds: (isDone: boolean) => Response
  shows: () => unknown
  before: unknown
  after: unknown
  says: string
  tries: string
  refused: string
}
const HAS = '/chat/garden/general/around/3-0'
const GROUP = '?roster=1'
const around = (has: boolean) => (has ? json({ lines: LINES }) : json({ error: 'no such line' }, 404))
const KINDS: Record<string, Kind> = {
  'a deleted message': {
    go: () => chat.deleteOwn(lines()[2]!),
    ask: 'DELETE /channels/general/messages/3-0',
    look: HAS,
    holds: (isDone) => around(!isDone),
    shows: () => lines().map(({ at }) => at),
    before: [1, 2, 3, 4, 5],
    after: [1, 2, 4, 5],
    says: 'not deleted',
    tries: 'delete message',
    refused: 'not deleted: not allowed'
  },
  'a hidden preview': {
    go: () => chat.hideEmbed(lines()[2]!),
    ask: 'POST /channels/general/messages/3-0/embed/hide',
    look: HAS,
    holds: (isDone) => json({ lines: LINES.map((line) => (isDone ? { ...line, embed: null } : line)) }),
    shows: () => lines()[2]!.embed ?? null,
    before: CARD,
    after: null,
    says: 'not hidden',
    tries: 'hide link preview',
    refused: 'not allowed'
  },
  'a pin': {
    go: () => void setPinned('garden', 'general', '3-0', true).catch(said('pinned', 'message')),
    ask: 'POST /channels/general/pins/3-0',
    look: GROUP,
    holds: (isDone) => json(roomOf(isDone ? { pins: { general: ['1-0', '3-0'] } } : {})),
    shows: () => room().pins,
    before: { general: ['1-0'] },
    after: { general: ['3-0', '1-0'] },
    says: 'not pinned',
    tries: 'pin message',
    refused: 'not allowed'
  },
  'an unpin': {
    go: () => void setPinned('garden', 'general', '1-0', false).catch(said('unpinned', 'message')),
    ask: 'DELETE /channels/general/pins/1-0',
    look: GROUP,
    holds: (isDone) => json(roomOf(isDone ? { pins: {} } : {})),
    shows: () => room().pins,
    before: { general: ['1-0'] },
    after: {},
    says: 'not unpinned',
    tries: 'unpin message',
    refused: 'not allowed'
  },
  'a mute': {
    go: () => void setChannelMuted('garden', 'music', true).catch(said('muted', '#music')),
    ask: 'PUT /channels/music/mute',
    look: GROUP,
    holds: (isDone) => json(roomOf(isDone ? { muted: ['music'] } : {})),
    shows: () => room().muted,
    before: [],
    after: ['music'],
    says: 'not muted',
    tries: 'mute #music',
    refused: 'not allowed'
  },
  'a star': {
    go: () => void setGroupFavorite('garden', true),
    ask: 'POST /favorite',
    look: GROUP,
    holds: (isDone) => json(roomOf({ favorite: isDone })),
    shows: () => room().favorite,
    before: false,
    after: true,
    says: 'not favorited',
    tries: 'favorite group',
    refused: ''
  }
}

for (const [what, kind] of Object.entries(KINDS)) {
  const look = `GET ${kind.look}`
  test(`${what} that is answered is shown at once, and nothing else is asked or told`, async () => {
    kind.go()
    assert.deepEqual(kind.shows(), kind.after)
    await settle()
    await asks[0]!.ends(done())
    assert.deepEqual([kind.shows(), sent(), told(), flash()], [kind.after, [kind.ask], [], ''])
  })

  for (const [how, lost] of [['no answer', late], ['a cut line', cut], ['a broken server', () => json({ error: 'down' }, 500)]] as const) {
    test(`${what} with ${how}, done: stays as shown, looked at once, nothing told`, async () => {
      kind.go()
      await settle()
      await asks[0]!.ends(lost())
      assert.deepEqual(kind.shows(), kind.after)
      await asks[1]!.ends(kind.holds(true))
      assert.deepEqual([kind.shows(), sent(), told(), flash()], [kind.after, [kind.ask, look], [], ''])
    })

    test(`${what} with ${how}, not done: back to the truth and told once`, async () => {
      kind.go()
      await settle()
      await asks[0]!.ends(lost())
      await asks[1]!.ends(kind.holds(false))
      const why = lost === late ? 'no answer' : lost === cut ? 'could not reach the server' : 'down'
      assert.deepEqual([kind.shows(), sent(), told(), flash()], [kind.before, [kind.ask, look], [`${kind.says}: ${why}`], ''])
    })
  }

  test(`${what} without an answer, and the look has none either: never called done`, async () => {
    kind.go()
    await settle()
    await asks[0]!.ends(late())
    await asks[1]!.ends(late())
    assert.deepEqual([kind.shows(), sent(), told(), flash()], [kind.before, [kind.ask, look], [`${kind.tries}: no answer`], ''])
  })

  test(`${what} that is refused is told as before, without a look`, async () => {
    kind.go()
    await settle()
    await asks[0]!.ends(refusal())
    assert.deepEqual([kind.shows(), sent(), told(), flash()], [kind.before, [kind.ask], [], kind.refused])
  })

  for (const when of ['before the answer', 'during the look'] as const)
    test(`${what}, the account changed ${when}: the next one is told and shown nothing of it`, async () => {
      kind.go()
      await settle()
      if (when === 'during the look') await asks[0]!.ends(late())
      store.set(meAtom, 'bob')
      store.set(roomAtom, { ...roomOf(), pins: { general: ['9-0'] }, muted: ['general'] } as never)
      store.set(chat.linesAtom, [lineOf(9)] as never)
      const asked = when === 'during the look' ? 2 : 1
      await asks.at(-1)!.ends(when === 'during the look' ? kind.holds(false) : late())
      assert.deepEqual([asks.length, told(), flash()], [asked, [], ''])
      assert.deepEqual([room().pins, room().muted, room().favorite, lines().map(({ at }) => at)], [{ general: ['9-0'] }, ['general'], false, [9]])
    })
}

for (const [what, press, truth, shows] of [
  ['star', (on: boolean) => void setGroupFavorite('garden', on), (on: boolean) => roomOf({ favorite: on }), () => room().favorite],
  ['mute', (on: boolean) => void setChannelMuted('garden', 'music', on).catch(said(on ? 'muted' : 'unmuted', '#music')), (on: boolean) => roomOf({ muted: on ? ['music'] : [] }), () => room().muted.includes('music')],
  ['pin', (on: boolean) => void setPinned('garden', 'general', '3-0', on).catch(said(on ? 'pinned' : 'unpinned', 'message')), (on: boolean) => roomOf({ pins: { general: on ? ['3-0'] : [] } }), () => !!room().pins.general?.includes('3-0')]
] as const) {
  for (const first of ['no answer', 'done late'] as const)
    test(`${what} on and off again quickly, the first ${first}: the last press stays and is all that is told`, async () => {
      press(true)
      press(false)
      await settle()
      assert.deepEqual([shows(), asks.length], [false, 2])
      await asks[1]!.ends(done())
      await asks[0]!.ends(first === 'no answer' ? late() : done())
      assert.deepEqual([shows(), asks.length, told()], [false, 2, []])
    })

  test(`${what} on and off again quickly, neither answered, only the first is done: shown as it is, told once`, async () => {
    press(true)
    press(false)
    await settle()
    await asks[1]!.ends(late())
    await asks[2]!.ends(json(truth(true)))
    assert.deepEqual([shows(), told().length], [true, 1])
    await asks[0]!.ends(late())
    assert.deepEqual([shows(), asks.length, told().length], [true, 3, 1])
  })

  for (const first of ['refused', 'never there'] as const)
    for (const order of [[0, 1], [1, 0]] as const)
      test(`${what} on and off again quickly, ${first === 'refused' ? 'both refused' : 'the first never there and the second refused'}, ${order[0] === 0 ? 'the first' : 'the second'} ends first: shown as before`, async () => {
        press(true)
        press(false)
        await settle()
        for (const at of order) await asks[at]!.ends(at === 0 && first === 'never there' ? late() : refusal())
        assert.deepEqual([shows(), asks.length], [false, 2])
      })
}

for (const order of [[0, 1], [1, 0]] as const)
  test(`unpin and pin again quickly, both refused, ${order[0] === 0 ? 'the first' : 'the second'} ends first: still pinned, told as before`, async () => {
    void setPinned('garden', 'general', '1-0', false).catch(said('unpinned', 'message'))
    void setPinned('garden', 'general', '1-0', true).catch(said('pinned', 'message'))
    await settle()
    for (const at of order) await asks[at]!.ends(refusal())
    assert.deepEqual([room().pins, told(), flash()], [{ general: ['1-0'] }, [], 'not allowed'])
  })

test('a star pressed in a list is told with the name of the group', async () => {
  groupPageUp('garden')()
  store.set(roomAtom, null)
  store.set(myServersAtom, [roomOf()] as never)
  void setGroupFavorite('garden', true)
  await settle()
  await asks[0]!.ends(late())
  await asks[1]!.ends(json(roomOf()))
  assert.deepEqual([told(), store.get(myServersAtom)?.[0]?.favorite], [['the garden · not favorited: no answer'], false])
})

test('told by name after the group was left', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const down = groupPageUp('garden')
  nameGroup('garden', 'the garden')
  chat.deleteOwn(lines()[2]!)
  void setGroupFavorite('garden', true)
  await settle()
  down()
  store.set(roomAtom, null)
  await asks[0]!.ends(late())
  await asks[2]!.ends(json({ lines: LINES }))
  await asks[1]!.ends(late())
  await asks[3]!.ends(json(roomOf()))
  assert.deepEqual(told(), ['the garden · message not deleted and not favorited: no answer'])
})

test('a channel renamed while a press is out is looked at under its new name', async () => {
  void setChannelMuted('garden', 'music', true).catch(said('muted', '#music'))
  void setPinned('garden', 'music', '3-0', true).catch(said('pinned', 'message'))
  await settle()
  const channels = [{ name: 'general', uid: 'u1' }, { name: 'songs', uid: 'u2' }]
  for (const one of asks.slice(0, 2)) await one.ends(late())
  for (const one of asks.slice(2)) await one.ends(json(roomOf({ channels, muted: ['songs'], pins: { songs: ['3-0'] } })))
  assert.deepEqual([asks.length, told()], [4, []])
})

test('an own message heard as deleted meanwhile is not asked about', async () => {
  chat.deleteOwn(lines()[2]!)
  await settle()
  chat.removeLine('3-0', 'general')
  await asks[0]!.ends(late())
  assert.deepEqual([asks.length, lines().map(({ at }) => at), told()], [1, [1, 2, 4, 5], []])
})

test('a line that came back with a page while its delete was out goes once the look finds it deleted', async () => {
  chat.deleteOwn(lines()[2]!)
  await settle()
  store.set(chat.linesAtom, LINES as never)
  await asks[0]!.ends(late())
  await asks[1]!.ends(around(false))
  assert.deepEqual([lines().map(({ at }) => at), told()], [[1, 2, 4, 5], []])
})

test('a delete from the menu of a moderator and the own one are one request', async () => {
  chat.deleteOwn(lines()[2]!)
  void presses.deleteMessage('garden', 'general', '3-0')
  await settle()
  assert.equal(asks.length, 1)
  await asks[0]!.ends(done())
})

const SEALED = [1, 2, 3].map((n) => ({ ...lineOf(n), id: `s${n}`, text: 'a secret', sealed: {}, embed: n === 3 ? CARD : null }))
for (const [how, wire, isDone] of [
  ['still there', { lines: SEALED, next: null }, false],
  ['gone', { lines: SEALED.slice(0, 2), next: null }, true],
  ['not to be read', null, false]
] as const)
  test(`an encrypted message deleted without an answer, the group left, it is ${how}: only its id is used`, async () => {
    const looks: string[] = []
    chat.seal = { around: async (channel: string, id: string) => (looks.push(`${channel} ${id}`), wire ?? Promise.reject(late())) } as never
    store.set(chat.linesAtom, SEALED as never)
    chat.deleteOwn(lines()[2]!)
    await settle()
    chat.seal = null
    await asks[0]!.ends(late())
    assert.deepEqual([sent(), asks[0]!.body, looks], [['DELETE /channels/general/messages/s3'], undefined, ['general s3']])
    assert.deepEqual(told(), isDone ? [] : [wire ? 'not deleted: no answer' : 'delete message: no answer'])
    assert.doesNotMatch(JSON.stringify(store.get(waitingAtom)), /secret/)
  })

for (const hidden of [true, false])
  test(`the preview of an encrypted message hidden without an answer, it is ${hidden ? '' : 'not '}hidden`, async () => {
    chat.seal = { around: async () => ({ lines: SEALED.map((line) => ({ ...line, embed: undefined, embedHidden: hidden })), next: null }) } as never
    store.set(chat.linesAtom, SEALED as never)
    chat.hideEmbed(lines()[2]!)
    await settle()
    await asks[0]!.ends(late())
    assert.deepEqual(told(), hidden ? [] : ['not hidden: no answer'])
  })
