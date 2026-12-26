import assert from 'node:assert/strict'
import { mock, test } from 'node:test'

import { setStage } from './fake-page.ts'

await setStage([], '/', /nothing\.tsx$/)

const { meAtom, myIdAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { dropOpened, keepOpened, recentOf } = await import('../src/infra/my-threads.ts')
const { store } = await import('../src/infra/store.ts')

type Thread = Parameters<typeof recentOf>[0]['opened'][number]

const KEY = 'threads:mine:id-1'
const thread = (slug: string, at: number, more: Partial<Thread> = {}): Thread => ({ board: 'tech', hue: 10, slug, subject: slug, archived: false, excerpt: null, at, ...more })
const many = (count: number, name: string, at: number) => Array.from({ length: count }, (_, i) => thread(`${name}${i}`, at - i))
const slugs = (threads: Thread[]) => threads.map(({ slug }) => slug).join(' ')
const kept = (): Parameters<typeof recentOf>[0] => JSON.parse(localStorage.getItem(KEY) ?? '{"opened":[],"posted":[]}')
const open = (slug: string, board = 'tech') => {
  mock.timers.tick(1000)
  keepOpened({ board, hue: 10, slug, subject: slug, archived: false, first: null })
}

mock.timers.enable({ apis: ['Date'], now: 1e12 })
store.set(myIdAtom, 'id-1')
store.set(meAtom, 'ann')

test('the last ten opened threads, the newest visit first, each once', () => {
  for (let i = 0; i < 11; i++) open(`t${i}`)
  assert.equal(slugs(recentOf(kept())), 't10 t9 t8 t7 t6 t5 t4 t3 t2 t1')
  assert.equal(kept().opened.length, 10)
  open('t4')
  assert.equal(slugs(recentOf(kept())), 't4 t10 t9 t8 t7 t6 t5 t3 t2 t1')
  open('t4', 'random')
  assert.deepEqual(
    recentOf(kept())
      .slice(0, 2)
      .map(({ board }) => board),
    ['random', 'tech']
  )
  assert.equal(recentOf(kept()).length, 10)
})

test('a thread that is gone leaves its place', () => {
  dropOpened({ board: 'tech', slug: 't9' })
  assert.doesNotMatch(slugs(recentOf(kept())), /t9/)
  assert.equal(kept().opened.length, 9)
})

test('posted threads only fill the free places, below the visits', () => {
  const opened = [thread('a', 5), thread('b', 9)]
  assert.equal(slugs(recentOf({ opened, posted: [thread('old', 1), thread('new', 99), thread('a', 98)] })), 'b a new old')
  assert.equal(slugs(recentOf({ opened, posted: many(20, 'p', 99) })), 'b a p0 p1 p2 p3 p4 p5 p6 p7')
  assert.equal(slugs(recentOf({ opened: many(10, 'o', 50), posted: many(20, 'p', 99) })), slugs(many(10, 'o', 50)))
  assert.equal(slugs(recentOf({ opened: [], posted: many(3, 'p', 99) })), 'p0 p1 p2')
})

test('a hidden thread gives its place to the next one', () => {
  const shown = ({ slug }: Thread) => slug !== 'o1'
  assert.equal(slugs(recentOf({ opened: many(3, 'o', 50), posted: many(20, 'p', 99) }, shown)), 'o0 o2 p0 p1 p2 p3 p4 p5 p6 p7')
})

test('a list kept before there were ten places shows ten', () => {
  assert.equal(recentOf({ opened: many(20, 'o', 50), posted: [] }).length, 10)
})
