import assert from 'node:assert/strict'
import { test } from 'node:test'

await import('./alias.ts')

Object.assign(globalThis, { location: new URL('https://nodentity.test/') })

const { savedLink } = await import('../src/infra/socials.ts')
type SocialLink = import('../src/infra/socials.ts').SocialLink

test('a link with no label saves with an empty label', () => {
  const link = { kind: 'github', url: 'github.com/maya' } as unknown as SocialLink
  assert.deepEqual(savedLink(link), { kind: 'github', url: 'https://github.com/maya', label: '' })
})

test('spaces inside a label are folded as the api folds them', () => {
  assert.equal(savedLink({ kind: 'web', url: 'https://shop.example/', label: ' my   shop ' })?.label, 'my shop')
})

test('a label is trimmed and a bad url is refused', () => {
  assert.deepEqual(savedLink({ kind: 'web', url: 'https://maya.dev', label: '  site ' }), { kind: 'web', url: 'https://maya.dev/', label: 'site' })
  assert.equal(savedLink({ kind: 'web', url: 'javascript:alert(1)', label: '' }), null)
})
