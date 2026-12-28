import assert from 'node:assert/strict'
import { test } from 'node:test'

import { says, setStage, settle, stage } from './fake-page.ts'

await setStage([], '/', /nothing\.tsx$/)

const { meAtom, nameChanged, onAccountLeft } = await import('../src/infra/atoms/auth-atoms.ts')
const { cropPicture, cropRequestAtom, dropCrop } = await import('../src/infra/atoms/crop-atoms.ts')
const profile = await import('../src/infra/atoms/profile-atoms.ts')
const { store } = await import('../src/infra/store.ts')

let name: string | null = 'ann'
stage.answer = (path) => (path === '/api/me' ? says(200, { id: name && 'id-1', name }) : says(200, {}))

test('an account is left by a log out and by another account, not by a first answer, a log in or a new name', async () => {
  let left = 0
  const stop = onAccountLeft(() => (left += 1))
  const now = async (who: string | null) => {
    name = who
    store.set(meAtom, who)
    await settle()
    return left
  }
  assert.equal(await now(null), 0, 'the first answer: nobody')
  assert.equal(await now('ann'), 0, 'a visitor logs in')
  name = 'anna'
  await nameChanged('anna')
  await settle()
  assert.equal(store.get(meAtom), 'anna')
  assert.equal(left, 0, 'the same account with a new name')
  assert.equal(await now('bob'), 1, 'another account')
  assert.equal(await now(null), 2, 'a log out')
  assert.equal(await now('bob'), 2, 'the log in after it')
  stop()
  assert.equal(await now(null), 2, 'nobody listens any more')
})


const GIF = new File([new Uint8Array([...Buffer.from('GIF89a'), ...Array(7).fill(0), 0x2c, ...Array(9).fill(0), 2, 0, 0x2c])], 'a.gif', { type: 'image/gif' })
const PNG = new File(['x'], 'a.png', { type: 'image/png' })
const PICTURE = { title: 'picture', size: { width: 10, height: 10 }, qualities: [0.9], max: 1000 }
const become = async (who: string | null) => {
  name = who
  store.set(meAtom, who)
  void profile.loadMyProfile()
  await settle()
}
const rename = async (to: string) => {
  name = to
  await nameChanged(to)
  await profile.loadMyProfile()
  await settle()
}
const status = () => store.get(profile.profileBioAtom)
const notes = () => [store.get(profile.profileBioStatusAtom), store.get(profile.profileAvatarStatusAtom)]
const usual = stage.answer
const refuse = () => (stage.answer = (path) => (path.startsWith('/api/users/') ? says(503, { error: 'broke' }) : usual(path, new URLSearchParams())))
const profiles = () =>
  (stage.answer = (path) => {
    if (path.endsWith('/avatar/use')) return says(200, { avatar: null, custom_avatar: null })
    if (path.startsWith('/api/users/')) return says(200, { name: path.split('/').at(-1), bio: `words of ${path.split('/').at(-1)}`, avatar: null })
    return usual(path, new URLSearchParams())
  })

for (const next of ['bob', null])
  test(`a status text that was not saved is gone for ${next ?? 'nobody'}`, async () => {
    profiles()
    await become('ann')
    refuse()
    store.set(profile.profileBioAtom, 'typed by ann')
    await profile.saveMyBio()
    assert.deepEqual([status(), store.get(profile.profileBioDirtyAtom), notes()[0]?.startsWith('not saved')], ['typed by ann', true, true])
    profiles()
    await become(next)
    assert.deepEqual([status(), store.get(profile.profileBioDirtyAtom), notes()], [next ? 'words of bob' : '', false, ['', '']])
    await become('ann')
    assert.deepEqual([status(), store.get(profile.profileBioDirtyAtom)], ['words of ann', false])
  })

test('a status text that was not saved stays for the same person', async () => {
  profiles()
  await become('ann')
  refuse()
  store.set(profile.profileBioAtom, 'typed by ann')
  await profile.saveMyBio()
  await profile.loadMyProfile()
  assert.equal(status(), 'typed by ann')
  profiles()
  await profile.loadMyProfile()
  assert.equal(status(), 'typed by ann')
  await rename('anna')
  assert.deepEqual([store.get(meAtom), status(), store.get(profile.profileBioDirtyAtom)], ['anna', 'typed by ann', true])
})

const { peeksAtom } = await import('../src/infra/atoms/follow-atoms.ts')
const bioServer = async (words: Record<string, boolean | 'cut' | 'silent'>, work: (at: { sent: string[]; kept: () => string; answer: (which: 'oldest' | 'newest') => Promise<void> }) => Promise<void>) => {
  profiles()
  await become(null)
  await become('ann')
  const sent: string[] = []
  const out: (() => void)[] = []
  let kept = 'words of ann'
  const inner = globalThis.fetch
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    if (init?.method !== 'PUT') return inner(path, init)
    const { bio } = JSON.parse(String(init.body)) as { bio: string }
    sent.push(bio)
    await new Promise<void>((done) => out.push(done))
    const works = words[bio]
    if (!works) return says(400, { error: 'broke' })
    kept = bio.replace(/ +/g, ' ')
    if (works === 'cut') throw new TypeError('failed to fetch')
    if (works === 'silent') throw new DOMException('signal timed out', 'TimeoutError')
    return says(200, { name: 'ann', bio: kept })
  }) as typeof fetch
  const answer = async (which: 'oldest' | 'newest') => {
    const go = which === 'oldest' ? out.shift() : out.pop()
    assert.ok(go, 'a save waits for its answer')
    go()
    await settle()
  }
  try {
    await work({ sent, kept: () => kept, answer })
  } finally {
    for (const go of out) go()
    await settle()
    globalThis.fetch = inner
  }
}
const notice = () => store.get(profile.profileBioNoticeAtom)

for (const first of ['oldest', 'newest'] as const)
  for (const [older, newer] of [
    [true, true],
    [false, true],
    [true, false],
    [false, false]
  ] as const)
    test(`two saves of the status text, the older ${older ? 'saved' : 'refused'}, the newer ${newer ? 'saved' : 'refused'}, the ${first} answered first`, () =>
      bioServer({ 'one day': older, 'one day we go': newer }, async ({ sent, kept, answer }) => {
        store.set(peeksAtom, { ann: { card: { bio: 'words of ann' } } } as never)
        store.set(profile.profileBioAtom, 'one day')
        void profile.saveMyBio()
        await settle()
        store.set(profile.profileBioAtom, 'one day we go')
        void profile.saveMyBio()
        await settle()
        await answer(first)
        if (first === 'oldest') assert.equal(notes()[0] !== '', !older, 'the older answer is told')
        await answer(first)
        const saved = newer ? 'one day we go' : older ? 'one day' : 'words of ann'
        assert.deepEqual([sent, kept(), store.get(peeksAtom).ann?.card.bio, status(), notes()[0] !== ''], [['one day', 'one day we go'], saved, saved, 'one day we go', !newer])
      }))

test('words asked for twice while a save is out are sent once', () =>
  bioServer({ 'one day': true }, async ({ sent, answer }) => {
    profile.typeMyBio('one day')
    profile.keepMyBio(false)
    await settle()
    profile.keepMyBio(true)
    profile.keepMyBio(true)
    await answer('oldest')
    assert.deepEqual([sent, status(), notice(), profile.myBioWaits()], [['one day'], 'one day', '', false])
  }))

test('words typed back while a save is out are written again', () =>
  bioServer({ 'one day': true, 'words of ann': true }, async ({ sent, kept, answer }) => {
    profile.typeMyBio('one day')
    profile.keepMyBio(false)
    await settle()
    profile.typeMyBio('words of ann')
    profile.keepMyBio(true)
    await answer('oldest')
    await answer('oldest')
    assert.deepEqual([sent, kept(), status()], [['one day', 'words of ann'], 'words of ann', 'words of ann'])
  }))

test('a refusal closed by the person is told again once, when they leave with other words', () =>
  bioServer({}, async ({ sent, answer }) => {
    const told: boolean[] = []
    const keeps = async (left: boolean) => {
      const before = sent.length
      profile.keepMyBio(left)
      await settle()
      if (sent.length > before) await answer('oldest')
      told.push(notice() !== '')
    }
    profile.typeMyBio('one')
    await keeps(false)
    profile.closeBioNotice()
    await keeps(true)
    profile.typeMyBio('one day')
    await keeps(false)
    await keeps(true)
    profile.closeBioNotice()
    await keeps(true)
    assert.deepEqual([told, sent], [[true, false, false, true, false], ['one', 'one day', 'one day']])
  }))

test('leaving while the save is out tells its refusal, typing on after it does not', () =>
  bioServer({}, async ({ answer }) => {
    const told: boolean[] = []
    profile.typeMyBio('one')
    profile.keepMyBio(false)
    await answer('oldest')
    profile.closeBioNotice()
    for (const goesOn of [true, false]) {
      profile.typeMyBio(goesOn ? 'one day' : 'one day we')
      profile.keepMyBio(false)
      await settle()
      profile.keepMyBio(true)
      if (goesOn) profile.typeMyBio('one day w')
      await answer('oldest')
      if (goesOn) await answer('oldest')
      told.push(notice() !== '')
    }
    assert.deepEqual(told, [false, true])
  }))

test('words typed on beside the notice and refused after it was closed are told when the person leaves', () =>
  bioServer({}, async ({ sent, answer }) => {
    profile.typeMyBio('one')
    profile.keepMyBio(false)
    await answer('oldest')
    profile.typeMyBio('one day')
    profile.closeBioNotice()
    profile.keepMyBio(false)
    await answer('oldest')
    assert.equal(notice(), '')
    profile.keepMyBio(true)
    await answer('oldest')
    assert.deepEqual([notice(), sent], ['not saved: broke', ['one', 'one day', 'one day']])
  }))

test('words refused before are sent and told again once settings is opened again', () =>
  bioServer({}, async ({ sent, answer }) => {
    profile.typeMyBio('one')
    profile.keepMyBio(true)
    await answer('oldest')
    profile.closeBioNotice()
    profile.keepMyBio(true)
    assert.equal(sent.length, 1)
    profile.openMyBio()
    await profile.loadMyProfile()
    assert.deepEqual([notice(), sent], ['not saved: broke', ['one']])
    profile.closeBioNotice()
    profile.keepMyBio(false)
    await answer('oldest')
    assert.deepEqual([notice(), sent], ['not saved: broke', ['one', 'one']])
  }))

for (const [lost, why] of [
  ['cut', 'could not reach the server'],
  ['silent', 'no answer']
] as const)
  test(`words typed back after a save whose answer was lost (${lost}) are written again`, () =>
    bioServer({ one: lost, 'words of ann': true }, async ({ sent, kept, answer }) => {
      profile.typeMyBio('one')
      profile.keepMyBio(false)
      await answer('oldest')
      assert.deepEqual([kept(), notice()], ['one', `not saved: ${why}`])
      profile.typeMyBio('words of ann')
      profile.keepMyBio(false)
      await answer('oldest')
      profile.keepMyBio(true)
      assert.deepEqual([sent, kept(), notice()], [['one', 'words of ann'], 'words of ann', ''])
    }))

test('words typed back while a save is refused are saved words: nothing is sent or told', () =>
  bioServer({}, async ({ sent, answer }) => {
    profile.typeMyBio('one')
    profile.keepMyBio(false)
    await settle()
    profile.typeMyBio('words of ann')
    profile.keepMyBio(true)
    await answer('oldest')
    assert.deepEqual([sent, notice(), notes()[0]], [['one'], '', ''])
  }))

test('words the server tidies up are sent once', () =>
  bioServer({ 'one  two': true }, async ({ sent, answer }) => {
    profile.typeMyBio('one  two')
    profile.keepMyBio(false)
    await settle()
    profile.keepMyBio(true)
    await answer('oldest')
    assert.deepEqual([sent, status(), profile.myBioWaits()], [['one  two'], 'one two', false])
  }))

test('the bio in hand keeps the spaces its save takes away, and shows what is saved once it is left', () =>
  bioServer({ one: true, 'one  day': true, day: true }, async ({ sent, answer }) => {
    profile.holdMyBio()
    const seen: string[][] = []
    for (const [typed, saves] of [
      ['one ', true],
      ['one  ', false],
      ['one  day', true],
      ['one  day ', false],
      [' day', true],
      ['  day', false]
    ] as const) {
      profile.typeMyBio(typed)
      profile.keepMyBio(false)
      await settle()
      if (saves) await answer('oldest')
      seen.push([typed, status()])
      profile.keepMyBio(false)
      await settle()
      assert.deepEqual([store.get(profile.profileBioDirtyAtom), profile.myBioWaits(), notice()], [false, false, ''], typed)
    }
    assert.deepEqual(seen.map(([, now]) => now), seen.map(([typed]) => typed))
    profile.letGoOfMyBio()
    profile.keepMyBio(true)
    await settle()
    assert.deepEqual([status(), sent, notice()], ['day', ['one', 'one  day', 'day'], ''])
  }))

test('letters typed while the save of a word and a space is out stay behind the space', () =>
  bioServer({ one: true, 'one day': true }, async ({ sent, kept, answer }) => {
    profile.holdMyBio()
    profile.typeMyBio('one ')
    profile.keepMyBio(false)
    await settle()
    profile.typeMyBio('one d')
    await answer('oldest')
    profile.typeMyBio('one day ')
    profile.keepMyBio(false)
    await settle()
    profile.letGoOfMyBio()
    profile.keepMyBio(true)
    await answer('oldest')
    assert.deepEqual([sent, kept(), status(), notice()], [['one', 'one day'], 'one day', 'one day', ''])
  }))

test('a bio left and taken up again before its answer comes keeps its space', () =>
  bioServer({ one: true }, async ({ sent, answer }) => {
    profile.holdMyBio()
    profile.typeMyBio('one ')
    profile.keepMyBio(false)
    await settle()
    profile.letGoOfMyBio()
    profile.keepMyBio(true)
    profile.holdMyBio()
    await answer('oldest')
    assert.equal(status(), 'one ')
    profile.letGoOfMyBio()
    assert.deepEqual([status(), sent], ['one', ['one']])
  }))

test('a refused bio keeps its space when it is left, and a space more is no news', () =>
  bioServer({}, async ({ sent, answer }) => {
    profile.holdMyBio()
    profile.typeMyBio('one ')
    profile.keepMyBio(false)
    await answer('oldest')
    profile.closeBioNotice()
    profile.typeMyBio('one  ')
    profile.keepMyBio(false)
    await answer('oldest')
    profile.letGoOfMyBio()
    profile.keepMyBio(true)
    await settle()
    assert.deepEqual([status(), sent, notice()], ['one  ', ['one', 'one'], ''])
  }))

test('a save that hangs for one account does not hold back the next one', () =>
  bioServer({ 'typed by bob': true }, async ({ sent, answer }) => {
    profile.typeMyBio('typed by ann')
    profile.keepMyBio(false)
    await settle()
    await become('bob')
    profile.typeMyBio('typed by bob')
    profile.keepMyBio(false)
    await settle()
    await answer('oldest')
    assert.deepEqual([sent, status(), notice(), profile.myBioWaits()], [['typed by ann', 'typed by bob'], 'typed by bob', '', true])
    await answer('oldest')
    assert.deepEqual([store.get(profile.profileBioDirtyAtom), notice(), profile.myBioWaits()], [false, '', false])
  }))

for (const works of [true, false])
  test(`a status text and a picture ${works ? 'saved' : 'refused'} late leave the next account as it is`, async () => {
    profiles()
    await become('ann')
    const land: (() => void)[] = []
    const inner = globalThis.fetch
    globalThis.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method !== 'PUT') return inner(path, init)
      await new Promise<void>((done) => land.push(done))
      if (!works) return says(400, { error: 'broke' })
      return says(200, path.endsWith('/use') ? { avatar: 9, custom_avatar: 9 } : { bio: 'typed by ann' })
    }) as typeof fetch
    store.set(profile.profileBioAtom, 'typed by ann')
    const sent = [profile.saveMyBio(), profile.pickMyAvatar('custom')]
    await settle()
    assert.equal(land.length, 2)
    await become('bob')
    for (const go of land) go()
    await Promise.all(sent)
    await settle()
    globalThis.fetch = inner
    assert.deepEqual([status(), store.get(profile.profileBioDirtyAtom), store.get(profile.myAvatarVersionAtom), store.get(profile.myCustomAvatarAtom), notes()], ['words of bob', false, null, null, ['', '']])
  })

for (const next of ['bob', null])
  test(`a picture being cropped is dropped for ${next ?? 'nobody'}`, async () => {
    profiles()
    await become('ann')
    const cut = cropPicture(PNG, PICTURE)
    await settle()
    assert.ok(store.get(cropRequestAtom))
    await become(next)
    assert.equal(store.get(cropRequestAtom), null)
    assert.equal(await cut, null)
  })

test('a picture still being read when the account changes is dropped', async () => {
  profiles()
  await become('ann')
  for (const [file, animates] of [
    [PNG, false],
    [GIF, true]
  ] as const) {
    const cut = cropPicture(file, { ...PICTURE, animates })
    await become(store.get(meAtom) === 'ann' ? 'bob' : 'ann')
    assert.equal(store.get(cropRequestAtom), null)
    assert.equal(await Promise.race([cut, settle().then(() => 'open')]), null)
  }
})

test('a picture being cropped stays for the same person with a new name', async () => {
  profiles()
  await become('ann')
  void cropPicture(PNG, PICTURE)
  await settle()
  const before = store.get(cropRequestAtom)
  assert.ok(before)
  await rename('anna')
  assert.equal(store.get(cropRequestAtom), before)
  dropCrop()
})

const presence = await import('../src/infra/atoms/presence-atoms.ts')
const { serverChat } = await import('../src/infra/atoms/chat-atoms.ts')
const { roomAtom, setPinned } = await import('../src/infra/atoms/room-atoms.ts')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const shield = await import('../src/infra/atoms/shield-state.ts')
const passkeys = await import('../src/infra/atoms/shield-atoms.ts')

const heldBack = async (slow: RegExp, answer: () => Response, start: () => Promise<unknown>, meanwhile: () => Promise<unknown>) => {
  const inner = globalThis.fetch
  const land: (() => void)[] = []
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    if (!slow.test(`${init?.method ?? 'GET'} ${path}`)) return inner(path, init)
    await new Promise<void>((done) => land.push(done))
    return answer()
  }) as typeof fetch
  try {
    const sent = start()
    await settle()
    assert.equal(land.length, 1)
    await meanwhile()
    land[0]!()
    const done = await sent
    await settle()
    return done
  } finally {
    globalThis.fetch = inner
  }
}
const broke = () => says(400, { error: 'broke' })
const stays = async () => undefined
const AFTER = [
  ['the same person', stays, true],
  ['the same person with a new name', () => rename('anna'), true],
  ['the next account', () => become('bob'), false],
  ['nobody', () => become(null), false]
] as const

const shownPresence = () => [store.get(presence.presenceChoiceAtom), store.get(presence.myPresenceAtom), store.get(presence.presenceChoiceNoteAtom)]
for (const [who, move, own] of AFTER) {
  test(`a presence choice answered late is for the account that chose: ${who}`, async () => {
    for (const works of [true, false]) {
      profiles()
      await become('ann')
      presence.identifiedAs('ann', 'online', 'online')
      presence.clearPresenceNote()
      await heldBack(/^PUT .*presence/, () => (works ? says(200, { status: 'dnd', presence: 'dnd' }) : broke()), () => presence.setPresenceChoice('ann', 'dnd'), async () => {
        await move()
        if (!own) presence.identifiedAs('bob', 'offline', 'invisible')
      })
      assert.deepEqual(shownPresence(), !own ? ['invisible', 'offline', ''] : works ? ['dnd', 'dnd', ''] : ['online', 'online', 'not saved: broke'])
    }
  })

  test(`a presence choice that was not saved is told only to the account that chose: ${who}`, async () => {
    profiles()
    await become('ann')
    await heldBack(/^PUT .*presence/, broke, () => presence.setPresenceChoice('ann', 'dnd'), stays)
    assert.equal(store.get(presence.presenceChoiceNoteAtom), 'not saved: broke')
    await move()
    assert.equal(store.get(presence.presenceChoiceNoteAtom), own ? 'not saved: broke' : '')
    presence.clearPresenceNote()
  })

  test(`a new name refused late is told only to the account that asked: ${who}`, async () => {
    profiles()
    await become('ann')
    await heldBack(/^POST .*\/api\/name$/, broke, () => auth.renameMe('annie', 'password1'), move)
    assert.equal(store.get(auth.renameStatusAtom), own ? 'broke' : '')
    await become('cat')
    assert.equal(store.get(auth.renameStatusAtom), '')
  })

  test(`a link preview whose hiding is refused late comes back only for the account that hid it: ${who}`, async () => {
    profiles()
    await become('ann')
    const chat = serverChat('club')
    const line = { id: 'm1', from: 'ann', text: 'words', at: 1, images: [], reactions: [], channel: 'general', embed: { url: 'https://a.b', title: 'a' } }
    store.set(chat.linesAtom, [line] as never)
    chat.clearNotice()
    await heldBack(/embed/, broke, async () => chat.hideEmbed(line as never), async () => {
      await move()
      if (!own) store.set(chat.linesAtom, [{ ...line, embed: null }] as never)
    })
    assert.deepEqual([!!store.get(chat.linesAtom)[0]?.embed, store.get(chat.noticeAtom)?.words ?? ''], own ? [true, 'broke'] : [false, ''])
    store.set(chat.linesAtom, [])
    chat.clearNotice()
  })

  test(`a pin refused late puts the pins back only for the account that pinned: ${who}`, async () => {
    profiles()
    await become('ann')
    const room = { name: 'club', channels: [], pins: { general: ['m1'] } }
    store.set(roomAtom, room as never)
    const pinned = heldBack(/\/pin/, broke, () => setPinned('club', 'general', 'm2', true).catch((err: Error) => err.message), async () => {
      await move()
      if (!own) store.set(roomAtom, { ...room, pins: { general: ['m1', 'm3'] } } as never)
    })
    await pinned
    assert.deepEqual(store.get(roomAtom)?.pins, { general: own ? ['m1'] : ['m1', 'm3'] })
    store.set(roomAtom, null)
  })

  test(`encryption keys asked for before a log out stay with their account: ${who}`, async () => {
    for (const ask of [shield.lastDeviceWarning, shield.logoutWarning]) {
      profiles()
      await become('ann')
      await heldBack(/shield\/me/, () => says(200, { key: null, history: [], logins: 7 }), () => {
        store.set(shield.shieldConfigAtom, null)
        store.set(shield.shieldStateAtom, 'ready')
        return ask()
      }, async () => {
        await move()
        if (!own) store.set(shield.shieldMeAtom, { key: null, history: [], logins: 2 })
      })
      assert.equal(store.get(shield.shieldMeAtom)?.logins, own ? 7 : 2)
      store.set(shield.shieldMeAtom, null)
      store.set(shield.shieldStateAtom, 'hidden')
    }
  })

  test(`a passkey changed late stays with its account: ${who}`, async () => {
    const key = (cred: string, label: string) => ({ cred_hash: cred, cred_id: cred, label })
    for (const [works, run, left] of [
      [true, () => passkeys.renameShieldPasskey('a', 'new'), [key('a', 'new')]],
      [true, () => passkeys.removeShieldPasskey('a'), []],
      [false, () => passkeys.renameShieldPasskey('a', 'new'), [key('a', 'old')]],
      [false, () => passkeys.removeShieldPasskey('a'), [key('a', 'old')]]
    ] as const) {
      profiles()
      await become('ann')
      store.set(passkeys.shieldErrorAtom, '')
      store.set(shield.shieldPasskeysAtom, [key('a', 'old')] as never)
      await heldBack(/passkeys/, () => (works ? says(200, { passkey: key('a', 'new') }) : broke()), run, async () => {
        await move()
        if (!own) store.set(shield.shieldPasskeysAtom, null)
      })
      assert.deepEqual([store.get(shield.shieldPasskeysAtom), store.get(passkeys.shieldErrorAtom)], own ? [left, works ? '' : 'broke'] : [null, ''])
      await become('cat')
      assert.equal(store.get(passkeys.shieldErrorAtom), '')
    }
  })
}

test('the same person with a new name nobody told the page about stays, another account does not', async () => {
  for (const [id, stay] of [['id-1', true], ['id-2', false]] as const) {
    name = 'ann'
    stage.answer = (path) => (path === '/api/me' ? says(200, { id: 'id-1', name: 'ann' }) : says(200, {}))
    store.set(meAtom, undefined)
    await auth.reloadMe()
    await settle()
    let left = 0
    const stop = onAccountLeft(() => (left += 1))
    stage.answer = (path) => (path === '/api/me' ? says(200, { id, name: 'anna' }) : says(200, {}))
    const changed = await auth.viewerChanged()
    await settle()
    assert.deepEqual([changed, left, store.get(meAtom)], stay ? [false, 0, 'anna'] : [true, 0, 'ann'])
    stop()
  }
  stage.answer = usual
})

test('a name that now belongs to another account is another account', async () => {
  stage.answer = (path) => (path === '/api/me' ? says(200, { id: 'id-1', name: 'ann' }) : says(200, {}))
  store.set(meAtom, undefined)
  await auth.reloadMe()
  stage.answer = (path) => (path === '/api/me' ? says(200, { id: 'id-9', name: 'ann' }) : says(200, {}))
  assert.equal(await auth.viewerChanged(), true)
  stage.answer = usual
})

test('a press before the name is known is for the account that turns up', async () => {
  store.set(meAtom, undefined)
  const same = auth.sameAccount()
  store.set(meAtom, 'ann')
  assert.equal(same(), true)
  store.set(meAtom, 'bob')
  assert.equal(same(), false)
})

test('a bio put in one line keeps the cursor behind what was put in', () => {
  const at = (marked: string) => {
    const { words, caret } = profile.bioInOneLine(marked.replace('|', ''), marked.indexOf('|'))
    return `${words.slice(0, caret)}|${words.slice(caret)}`
  }
  assert.equal(at('one two\nlines| day'), 'one two lines| day')
  assert.equal(at('\n\n two\r\n\r\nlines\n|one day'), '  two lines |one day')
  assert.equal(at('one day two\nlines|'), 'one day two lines|')
  assert.equal(at('one\n|\nday'), 'one |day', 'in the middle of a row of breaks')
  assert.equal(at('one|\nday'), 'one| day', 'in front of a break')
  assert.equal(at('one 🐸\n🐸| day'), 'one 🐸 🐸| day')
  assert.equal(at('one  two| day'), 'one  two| day', 'no break: nothing moves')
  profile.typeMyBio('one two\r\nlines day')
  assert.equal(status(), profile.bioInOneLine('one two\r\nlines day', 0).words, 'the same words as typed')
  profile.typeMyBio('')
})
