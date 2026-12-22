import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'

const page = Object.assign(new EventTarget(), { nodeType: 9, nodeName: '#document', activeElement: null })
const box = Object.assign(new EventTarget(), { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: page, textContent: '' })
Object.assign(globalThis, { window: globalThis, document: page, HTMLIFrameElement: class {} })

const { Component, createElement, useLayoutEffect } = await import('react')
const { createRoot } = await import('react-dom/client')
const { codePart, CodePartGate } = await import('../src/infra/code-part.ts')

const HELD_MS = 300
const warned: string[] = []
console.error = (...said: unknown[]) => void warned.push(said.map(String).join(' '))
const seen: { what: string; at: number }[] = []
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
const words = () => seen.map((entry) => entry.what)
const at = (what: string) => {
  const entry = seen.find((item) => item.what === what)
  assert.ok(entry, `${what} never showed`)
  return entry.at
}

function Say({ what }: { what: string }) {
  useLayoutEffect(() => void seen.push({ what, at: performance.now() }), [what])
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
  createElement(Catch, { key: what }, createElement(CodePartGate, { fallback: createElement(Say, { what: `waiting for ${what}` }) }, createElement(part, { what })))

let root = createRoot(box as unknown as Element, { onCaughtError() {} })

afterEach(async () => {
  root.unmount()
  await sleep(20)
  root = createRoot(box as unknown as Element, { onCaughtError() {} })
  seen.length = 0
  assert.deepEqual(warned.splice(0), [])
})

test('a page whose file is already here is drawn at once, with no placeholder', async () => {
  const Page = codePart(async () => Say)
  await Page.load()
  root.render(gate(Page, 'page'))
  await sleep(50)
  assert.deepEqual(words(), ['page'])
})

test('files that arrive just after their placeholders show at once, one after another', async () => {
  const landed: Record<string, number> = {}
  const file = (name: string, ms: number) =>
    codePart(async () => {
      await sleep(ms)
      landed[name] = performance.now()
      return Say
    })
  root.render([gate(file('rail', 40), 'rail'), gate(file('page', 80), 'page')])
  await sleep(HELD_MS * 3)
  assert.deepEqual(words(), ['waiting for rail', 'waiting for page', 'rail', 'page'])
  for (const name of ['rail', 'page']) assert.ok(at(name) - landed[name]! < HELD_MS / 2, `${name} was held for ${Math.round(at(name) - landed[name]!)} ms`)
})

test('a file that fails shows its error, and is asked for again only by a new load', async () => {
  let asks = 0
  const Page = codePart(async (): Promise<typeof Say> => {
    asks += 1
    throw new Error('gone')
  })
  root.render(gate(Page, 'page'))
  await sleep(HELD_MS * 2)
  assert.equal(words().at(-1), 'failed: gone')
  assert.equal(asks, 1)
  await assert.rejects(Page.load(), /gone/)
  assert.equal(asks, 2)
})

test('a file that failed early gets one more try when the page is drawn', async () => {
  let asks = 0
  const Page = codePart(async () => {
    asks += 1
    if (asks === 1) throw new Error('gone')
    return Say
  })
  await assert.rejects(Page.load(), /gone/)
  root.render(gate(Page, 'page'))
  await sleep(HELD_MS * 2)
  assert.equal(words().at(-1), 'page')
  assert.equal(asks, 2)
})

test('every page, and the friends list, skips the wait and starts loading before the first draw', () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  const router = read('router.tsx')
  const pages = [...router.matchAll(/^const (\w+(?:Page|Stage|Index)) = (\w+)\(/gm)]
  assert.equal(pages.length, 16)
  for (const [, name, how] of pages) {
    assert.equal(how, 'codePart', name)
    assert.match(router, new RegExp(`handle: ${name}\\.load,`), name)
  }
  assert.match(router, /<CodePartGate>\s*<Outlet \/>/)
  assert.match(router, /handle: loadFriends,\s*element: <Shell \/>/)
  for (const [file, name] of [['UserPanel', 'Friends'], ['PhoneAccount', 'PhoneFriends']]) {
    const rail = read(`shared-components/${file}.tsx`)
    assert.match(rail, new RegExp(`const ${name} = codePart\\(`))
    assert.doesNotMatch(rail, /\blazy\(/)
  }
  assert.match(read('main.tsx'), /const firstPage = loadFirstPage\(\)/)
})
