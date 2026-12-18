import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

Object.assign(globalThis, { location: new URL('https://nodentity.test/') })

const { previewSocials } = await import('../src/infra/socials.ts')
type Socials = import('../src/infra/socials.ts').Socials

const saved: Socials = { layout: 'row', size: 'medium', links: [{ kind: 'github', url: 'https://github.com/maya', label: '' }] }

test('deleting every link previews no links', () => {
  assert.deepEqual(previewSocials({ ...saved, links: [] }, saved), { ...saved, links: [] })
})

test('rows with no valid url yet keep the saved links', () => {
  assert.equal(previewSocials({ ...saved, links: [{ kind: 'web', url: '', label: '' }] }, saved), saved)
})

test('valid rows are previewed cleaned and bad rows are skipped', () => {
  const draft: Socials = {
    layout: 'grid',
    size: 'large',
    links: [
      { kind: 'web', url: 'maya.dev', label: ' site ' },
      { kind: 'web', url: 'javascript:alert(1)', label: '' }
    ]
  }
  assert.deepEqual(previewSocials(draft, saved), { layout: 'grid', size: 'large', links: [{ kind: 'web', url: 'https://maya.dev/', label: 'site' }] })
})
