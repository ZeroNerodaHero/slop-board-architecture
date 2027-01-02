import { readdirSync } from 'node:fs'
import { basename } from 'node:path'
import { test as run, type TestContext, type TestOptions } from 'node:test'

type Body = (t: TestContext) => void | Promise<void>

const SHARE = /^(.+)-\d+\.test\.ts$/

export const shareOf = (file: string, files: string[]) => {
  const cases = SHARE.exec(file)?.[1]
  const all = files.filter((one) => cases && SHARE.exec(one)?.[1] === cases).sort()
  return { turn: Math.max(all.indexOf(file), 0), of: Math.max(all.length, 1) }
}

export const dealer = (turn: number, of: number, add: typeof run) => {
  const names = new Set<string>()
  let next = 0
  return (name: string, ...rest: [Body] | [TestOptions, Body]) => {
    const mine = next++ % of === turn
    const twice = names.has(name)
    names.add(name)
    if (!mine) return
    if (twice)
      add(name, () => {
        throw new Error(`two cases are called "${name}"`)
      })
    else if (rest.length === 1) add(name, rest[0])
    else add(name, rest[0], rest[1])
  }
}

const oneProcess = process.execArgv.includes('--test')
const { turn, of } = shareOf(oneProcess ? '' : basename(process.argv[1] ?? ''), readdirSync(import.meta.dirname))
export const test = dealer(turn, of, run)
