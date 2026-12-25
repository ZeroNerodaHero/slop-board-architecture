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
