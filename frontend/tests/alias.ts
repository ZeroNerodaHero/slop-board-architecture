import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

const SRC = new URL('../src/', import.meta.url)

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('?url')) return { url: `data:text/javascript,export default ${encodeURIComponent(JSON.stringify(specifier))}`, shortCircuit: true }
    if (!specifier.startsWith('@/')) return next(specifier, context)
    const base = new URL(specifier.slice(2), SRC).href
    const hit = [base, `${base}.ts`, `${base}.tsx`].find((href) => existsSync(fileURLToPath(href)))
    return next(hit ?? `${base}.ts`, context)
  }
})
