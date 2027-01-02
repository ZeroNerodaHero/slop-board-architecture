import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { dealer, shareOf } from './shares.ts'

const files = readdirSync(import.meta.dirname)
const read = (file: string) => readFileSync(join(import.meta.dirname, file), 'utf8')
const written = files.filter((file) => file.endsWith('.cases.ts'))

test('the cases of the late windows are on the list', () => {
  assert.ok(written.includes('late-window.cases.ts'))
})

for (const file of written) {
  const name = file.slice(0, -'.cases.ts'.length)

  test(`${file} runs in files numbered from 1, each with the same one line`, () => {
    const shares = files.filter((one) => one.endsWith('.test.ts') && (one.startsWith(`${name}-`) || read(one).includes(file)) && one !== 'shares.test.ts')
    assert.ok(shares.length > 1, `no files run ${file}`)
    assert.deepEqual(shares.sort(), shares.map((_, i) => `${name}-${i + 1}.test.ts`).sort())
    for (const one of shares) assert.equal(read(one), `import './${file}'\n`, one)
  })

  test(`${name}.test.ts is not there beside ${file}`, () => {
    assert.ok(!files.includes(`${name}.test.ts`), `${name}.test.ts runs the cases a second time: move its new cases into ${file}, then delete ${name}.test.ts`)
  })

  test(`${file} takes test from shares.ts`, () => {
    assert.match(read(file), /^import \{ test \} from '\.\/shares\.ts'$/m)
    assert.doesNotMatch(read(file), /^import [^\n]*\btest\b[^\n]* from 'node:test'$/m)
  })
}

const deal = (names: string[], turn: number, of: number) => {
  const got: [string, () => void][] = []
  const add = dealer(turn, of, ((name: string, body: () => void) => void got.push([name, body])) as unknown as typeof test)
  for (const name of names) add(name, () => undefined)
  return got
}

test('the shares together hold every case once', () => {
  const names = Array.from({ length: 100 }, (_, i) => `case ${i}`)
  for (const count of [1, 2, 7, 12]) {
    const shares = Array.from({ length: count }, (_, turn) => deal(names, turn, count).map(([name]) => name))
    assert.deepEqual(shares.flat().sort(), [...names].sort())
    assert.ok(Math.max(...shares.map((one) => one.length)) - Math.min(...shares.map((one) => one.length)) <= 1)
  }
})

test('the second of two cases with one name is red', () => {
  const [first, second] = deal(['a', 'a'], 0, 1)
  first![1]()
  assert.throws(second![1], /two cases are called "a"/)
})

test('every share file has its own turn, and any other file runs all cases', () => {
  const list = ['a-1.test.ts', 'a-10.test.ts', 'a-2.test.ts', 'a.cases.ts', 'b-1.test.ts', 'b.test.ts']
  assert.deepEqual(['a-1.test.ts', 'a-10.test.ts', 'a-2.test.ts'].map((file) => shareOf(file, list)), [0, 1, 2].map((turn) => ({ turn, of: 3 })))
  for (const file of ['a.cases.ts', 'b.test.ts', 'b-1.test.ts', '']) assert.deepEqual(shareOf(file, list), { turn: 0, of: 1 })
})

test('the turn of a share file does not hang on the order the folder is read in', () => {
  const list = Array.from({ length: 12 }, (_, i) => `a-${i + 1}.test.ts`)
  const turns = (order: string[]) => list.map((file) => shareOf(file, order).turn)
  const first = turns(list)
  assert.equal(new Set(first).size, list.length)
  for (const order of [list.toReversed(), list.toSorted(), [...list.slice(5), ...list.slice(0, 5)]]) assert.deepEqual(turns(order), first)
})
