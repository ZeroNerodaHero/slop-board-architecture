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

for (const [name, answers, last] of [
  ['refused after a newer one was saved says nothing', [[1, true], [0, false]], false],
  ['saved after a newer one was refused leaves the notice', [[1, false], [0, true]], true],
  ['refused leaves the notice until the next one is saved', [[0, false], [1, true]], false],
  ['refused twice keeps the notice', [[0, false], [1, false]], true]
] as [string, [number, boolean][], boolean][])
  test(`a save of the status text ${name}`, async () => {
    profiles()
    await become(null)
    await become('ann')
    const land: ((works: boolean) => void)[] = []
    const inner = globalThis.fetch
    globalThis.fetch = (async (path: string, init?: RequestInit) => {
      if (init?.method !== 'PUT') return inner(path, init)
      const { bio } = JSON.parse(String(init.body)) as { bio: string }
      const works = await new Promise<boolean>((done) => land.push(done))
      return works ? says(200, { name: 'ann', bio }) : says(400, { error: 'broke' })
    }) as typeof fetch
    try {
      const told = () => notes()[0] !== ''
      const seen: boolean[] = []
      store.set(profile.profileBioAtom, 'one day')
      const sent = [profile.saveMyBio()]
      await settle()
      store.set(profile.profileBioAtom, 'one day we go')
      sent.push(profile.saveMyBio())
      await settle()
      for (const [at, works] of answers) {
        land[at]?.(works)
        await sent[at]
        seen.push(told())
      }
      assert.deepEqual([status(), land.length, seen], ['one day we go', 2, [!answers[0]?.[1], last]])
    } finally {
      globalThis.fetch = inner
    }
  })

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
