import assert from 'node:assert/strict'
import { test } from 'node:test'

import { says, setStage, settle, stage } from './fake-page.ts'

await setStage([], '/', /nothing\.tsx$/)

const { meAtom, nameChanged, onAccountLeft } = await import('../src/infra/atoms/auth-atoms.ts')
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
