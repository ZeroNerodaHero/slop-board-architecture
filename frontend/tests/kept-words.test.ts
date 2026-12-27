import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

import { says, setStage, settle, stage } from './fake-page.ts'

const session = new Map<string, string>()
Object.assign(globalThis, { sessionStorage: { getItem: (key: string) => session.get(key) ?? null, setItem: (key: string, value: string) => void session.set(key, value) } })
await setStage([], '/', /nothing\.tsx$/)
stage.answer = () => says(200, { id: 'id-1', name: 'ann' })

const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { dropWords, useKeptWords } = await import('../src/infra/kept-words.ts')
const { readKept, writeKept } = await import('../src/infra/session-kept.ts')
const { tellLogin } = await import('../src/infra/login-mark.ts')
const { store } = await import('../src/infra/store.ts')

let box: [string, (text: string) => void] = ['', () => undefined]
const show = (now: typeof box) => {
  box = now
}
const List = ({ on = true }: { on?: boolean }) => {
  show(useKeptWords('list', on))
  return null
}

async function open(on = true) {
  const router = createMemoryRouter([
    { path: '/list', element: createElement(List, { on }) },
    { path: '/group', element: null }
  ], { initialEntries: ['/group'] })
  const root = createRoot(document.createElement('div'))
  flushSync(() => root.render(createElement(RouterProvider, { router })))
  const go = async (to: string | number) => {
    await router.navigate(to as string)
    await settle()
  }
  await go('/list')
  return { go, end: () => flushSync(() => root.unmount()) }
}

const type = async (text: string) => {
  flushSync(() => box[1](text))
  await settle()
}

test('the words of a list are there on a step back and gone on a new visit', async () => {
  const { go, end } = await open()
  await type('slop')
  await go('/group')
  await go(-1)
  assert.equal(box[0], 'slop')
  await go('/group')
  await go('/list')
  assert.equal(box[0], '')
  await go('/group')
  await go(-1)
  assert.equal(box[0], '')
  end()
})

test('on a computer nothing is kept', async () => {
  const { go, end } = await open(false)
  await type('slop')
  await go('/group')
  await go(-1)
  assert.equal(box[0], '')
  end()
})

test('the words of the account that left are gone', async () => {
  store.set(meAtom, 'ann')
  const { go, end } = await open()
  await type('slop')
  await go('/group')
  store.set(meAtom, null)
  await settle()
  await go(-1)
  assert.equal(box[0], '')
  end()
})

test('what a tab kept is marked as left after a log out somewhere else', () => {
  writeKept('one', ['a'])
  assert.deepEqual(readKept('one'), { list: ['a'], left: false })
  tellLogin('in')
  assert.deepEqual(readKept('one'), { list: ['a'], left: false })
  tellLogin('out')
  assert.deepEqual(readKept('one'), { list: ['a'], left: true })
  for (const broken of ['[["old","shape"]]', '{', 'null', '{"list":3}']) {
    session.set('one', broken)
    assert.deepEqual(readKept('one'), { list: [], left: false })
  }
})

test('dropped words leave nothing in the tab, and those of another list stay', async () => {
  const { end } = await open()
  await type('slop')
  dropWords('home-groups')
  assert.deepEqual(readKept('kept-words').list, [['list', 'slop']])
  dropWords('list')
  assert.deepEqual(readKept('kept-words').list, [])
  end()
})

for (const [when, out, left] of [['the same login', '', [['groups', 'club']]], ['a login that ended', 'long ago', []]] as const)
  test(`words an older page kept for the phone home are gone from the tab, ${when}`, async () => {
    tellLogin('in')
    writeKept('kept-words', [['home-groups', 'den'], ['groups', 'club']])
    if (out) session.set('kept-words', JSON.stringify({ ...JSON.parse(session.get('kept-words')!), out }))
    const again = (await import(`../src/infra/kept-words.ts?${when.length}`)) as typeof import('../src/infra/kept-words.ts')
    again.dropWords('home-groups')
    assert.deepEqual(readKept('kept-words').list, left)
    assert.doesNotMatch(session.get('kept-words')!, /den/)
  })
