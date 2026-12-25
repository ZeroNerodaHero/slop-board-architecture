import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'

import { setStage } from './fake-page.ts'

await setStage([[/\/shared-components\/ConfirmDialog\.tsx$/, 'export const ConfirmDialog = () => null']], '/')

const { Component, createElement, useLayoutEffect } = await import('react')
const { createRoot } = await import('react-dom/client')
const { lazyPage, lazyPart, PartGate } = await import('../src/shared-components/lazy-part.tsx')

const HELD_MS = 300
const seen: { what: string; at: number }[] = []
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
const words = () => seen.map((entry) => entry.what)
const at = (what: string) => {
  const entry = seen.find((item) => item.what === what)
  assert.ok(entry, `${what} never showed`)
  return entry.at
}

function Say({ what }: { what: string }) {
  useLayoutEffect(() => {
    seen.push({ what, at: performance.now() })
    return () => void seen.push({ what: `${what} left`, at: performance.now() })
  }, [what])
  return null
}

class Catch extends Component<{ children?: React.ReactNode }, { failed: string | null }> {
  state = { failed: null }
  static getDerivedStateFromError(err: Error) {
    return { failed: err.message }
  }
  render() {
    return this.state.failed ? createElement(Say, { what: `failed: ${this.state.failed}` }) : this.props.children
  }
}

const gate = (part: React.ComponentType<{ what: string }>, what: string) =>
  createElement(Catch, { key: what }, createElement(PartGate, { fallback: createElement(Say, { what: `waiting for ${what}` }) } as never, createElement(part, { what })))

const boxOf = () => document.createElement('div')
let root = createRoot(boxOf(), { onCaughtError() {} })

afterEach(async () => {
  root.unmount()
  await sleep(20)
  root = createRoot(boxOf(), { onCaughtError() {} })
  seen.length = 0
})

for (const [kind, make] of [['page', lazyPage], ['part', lazyPart]] as const) {
  test(`a ${kind} whose file is already here is drawn at once, with no placeholder`, async () => {
    const Part = make(async () => ({ default: Say }))
    await Part.load()
    root.render(gate(Part, 'it'))
    await sleep(50)
    root.render(gate(Part, 'it'))
    await sleep(50)
    assert.deepEqual(words(), ['it'])
  })

  test(`a ${kind} asked for ahead is loaded once, also when it is drawn while on its way`, async () => {
    let asks = 0
    const Part = make(async () => {
      asks += 1
      await sleep(60)
      return { default: Say }
    })
    void Part.load()
    root.render(gate(Part, 'it'))
    await sleep(HELD_MS)
    assert.deepEqual(words(), ['waiting for it', 'waiting for it left', 'it'])
    assert.equal(asks, 1)
  })

  test(`a ${kind} that failed ahead is asked for again when it is drawn`, async () => {
    let asks = 0
    const Part = make(async () => {
      asks += 1
      if (asks === 1) throw new Error('gone')
      return { default: Say }
    })
    await assert.rejects(Part.load(), /gone/)
    root.render(gate(Part, 'it'))
    await sleep(HELD_MS)
    assert.equal(words().at(-1), 'it')
    assert.equal(asks, 2)
  })

  test(`a ${kind} that fails shows its error`, async () => {
    const Part = make(async (): Promise<{ default: typeof Say }> => {
      throw new Error('gone')
    })
    root.render(gate(Part, 'it'))
    await sleep(HELD_MS * 2)
    assert.equal(words().at(-1), 'failed: gone')
  })
}

test('files that arrive just after their placeholders show at once, one after another', async () => {
  const landed: Record<string, number> = {}
  const file = (name: string, ms: number) => async () => {
    await sleep(ms)
    landed[name] = performance.now()
    return { default: Say }
  }
  root.render([gate(lazyPart(file('rail', 40)), 'rail'), gate(lazyPage(file('page', 80)), 'page')])
  await sleep(HELD_MS * 3)
  assert.deepEqual(words().filter((what) => !what.endsWith(' left')), ['waiting for rail', 'waiting for page', 'rail', 'page'])
  for (const name of ['rail', 'page']) assert.ok(at(name) - landed[name]! < HELD_MS / 2, `${name} was held for ${Math.round(at(name) - landed[name]!)} ms`)
})

test('every page, and the friends list, starts loading before the first draw and skips the wait', () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  const router = read('router.tsx')
  const pages = [...router.matchAll(/^const (\w+) = lazyPage\(/gm)].map((found) => found[1]!)
  assert.equal(pages.length, 16)
  for (const name of pages) assert.match(router, new RegExp(`handle: ${name}\\.load,`), name)
  assert.equal([...router.matchAll(/<PartGate fallback=\{<PageGap \/>\}>\s*<Outlet \/>/g)].length, 2)
  assert.match(router, /handle: loadFriends,\s*element: <Shell \/>/)
  for (const [file, name] of [['UserPanel', 'Friends'], ['PhoneAccount', 'PhoneFriends']]) assert.match(read(`shared-components/${file}.tsx`), new RegExp(`<PartGate fallback=\\{[^\\n]+\\}>\\s*<${name} `))
  assert.match(read('main.tsx'), /^loadFirstParts\(\);\nconst waits/m)
})
