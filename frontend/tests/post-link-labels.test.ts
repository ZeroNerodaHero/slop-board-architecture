import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { postLinks, safeHref } = await import('../src/app/board/post-format.ts')

const ORIGIN = 'https://nodentity.xyz'

test("this site's acting pages stay plain text however they are written", () => {
  const refused = [
    'https://nodentity.xyz/LINK#abc',
    'https://nodentity.xyz/%6Cink#abc',
    'https://nodentity.xyz/%6cINK#abc',
    'https://nodentity.xyz/OAUTH?error=your%20session%20expired',
    'https://nodentity.xyz//oauth?error=x',
    'http://nodentity.xyz/api/oauth/discord/start?link=1',
    'http://nodentity.xyz/api/admin-site/enter',
    'https://nodentity.xyz/API/admin-site/enter',
    'https://nodentity.xyz/%61pi/admin-site/enter',
    'https://nodentity.xyz:443/api/x',
    'https://www.nodentity.xyz/api/x',
    'https://NODENTITY.XYZ/api/x',
    'https://nodentity.xyz/api',
    'https://nodentity.xyz/chat/x',
    'https://nodentity.xyz/voice'
  ]
  for (const dest of refused) {
    assert.equal(safeHref(dest, ORIGIN), null, dest)
    const text = `[x](${dest})`
    assert.equal(postLinks(text, ORIGIN).length, 0, text)
  }
  assert.equal(safeHref('https://nodentity.xyz/board/tech', ORIGIN), 'https://nodentity.xyz/board/tech')
  assert.equal(safeHref('https://other.example/api/x', ORIGIN), 'https://other.example/api/x')
})

test('a poster link and its leave dialog both carry ugc', () => {
  const source = readFileSync(join(import.meta.dirname, '../src/shared-components/ExternalLink.tsx'), 'utf8')
  assert.match(source, /id: 'leave-site-go',[\s\S]*?rel: ugc \? `\$\{EXTERNAL_REL\} ugc` : EXTERNAL_REL,/)
  assert.match(source, /const link = useExternalLink\(href, from, ugc\)/)
  const words = readFileSync(join(import.meta.dirname, '../src/shared-components/LinkWords.tsx'), 'utf8')
  assert.match(words, /<bdi dir="ltr" className="text-textTertiary">\{` \(\$\{host\}\)`\}<\/bdi>/)
})
