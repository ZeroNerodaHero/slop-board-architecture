import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

import { linesCovered } from '../src/infra/lines-covered.ts'

registerHooks({
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true }
  }
})
const { createElement } = await import('react')
const { renderToStaticMarkup } = await import('react-dom/server')
const { ChatEmpty } = await import('../src/shared-components/ChatEmpty.tsx')

const lines = (html: string) => ({
  parentElement: null,
  dataset: { channel: 'memes' },
  getBoundingClientRect: () => ({ left: 0, top: 60, right: 390, bottom: 760 }),
  querySelectorAll: () => [],
  querySelector: (selector: string) => {
    const name = selector.match(/^\[([\w-]+)\]$/)?.[1]
    assert.ok(name, `${selector} is not one attribute`)
    return new RegExp(`<[^>]* ${name}[=\\s>]`).test(html) ? {} : null
  }
})
Object.assign(globalThis, {
  window: { innerWidth: 390, innerHeight: 844 },
  document: { fullscreenElement: null, querySelectorAll: () => [] },
  getComputedStyle: () => ({ zIndex: 'auto', visibility: 'visible' })
})
const covered = (html: string) => linesCovered(() => lines(html) as unknown as HTMLElement, 'memes')

test('the words of an empty channel, as they are drawn, count as seen', () => {
  assert.equal(covered(renderToStaticMarkup(createElement(ChatEmpty, null, 'nothing yet'))), false)
})
