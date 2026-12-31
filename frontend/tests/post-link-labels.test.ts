import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { parseInline, safeHref } = await import('../src/app/board/post-format.ts')

const ORIGIN = 'https://nodentity.xyz'

function linkOf(text: string) {
  const found = parseInline(text, ORIGIN).filter((part) => part.kind === 'link')
  return found.map((part) => (part.kind === 'link' ? { label: part.label, href: part.href, host: part.host } : null))
}

function suffixed(text: string, host: string) {
  const links = linkOf(text)
  assert.ok(links.length > 0, `${JSON.stringify(text)} is a link`)
  for (const link of links) assert.equal(link?.host, host, JSON.stringify(text))
}

function bare(text: string) {
  const links = linkOf(text)
  assert.equal(links.length, 1, JSON.stringify(text))
  assert.equal(links[0]?.host, null, JSON.stringify(text))
}

test('plain word labels draw as before, with no host after them', () => {
  for (const text of [
    '[site](https://example.com)',
    '[read the docs](https://example.com/docs)',
    '[part one, then two!](https://example.com)',
    '[(see here)](https://example.com)',
    '[wiki](https://en.wikipedia.org/wiki/Foo_(bar))',
    '[日本語](https://example.jp)',
    '[привет мир](https://example.ru)',
    '[step 2](https://example.com)'
  ])
    bare(text)
})

test('a label that reads as an address shows the real host', () => {
  suffixed('[1.1.1.1](https://evil.com)', 'evil.com')
  suffixed("[paypal.com's login](https://evil.com)", 'evil.com')
  suffixed('[paypal.com:login](https://evil.com)', 'evil.com')
  suffixed('[paypal.com\u2215signin](https://evil.com)', 'evil.com')
  suffixed('[paypal\ua4f8com](https://evil.com)', 'evil.com')
  suffixed('[paypal.\u200ccom](https://evil.com)', 'evil.com')
  suffixed('[paypal.\u200dcom](https://evil.com)', 'evil.com')
  suffixed('[https\u200c://paypal.com/signin](https://evil.com)', 'evil.com')
  suffixed('[paypal.\u200acom](https://evil.com)', 'evil.com')
  suffixed('[paypal\u3002com](https://evil.com)', 'evil.com')
  suffixed('[google.com](https://evil.example)', 'evil.example')
  suffixed('[https://google.com](https://evil.example)', 'evil.example')
  suffixed('[go to paypal.com now](https://evil.example)', 'evil.example')
  suffixed('[*paypal.com*](https://evil.com)', 'evil.com')
  suffixed('[paypal.com:443](https://evil.com)', 'evil.com')
  suffixed('[me@paypal.com](https://evil.com)', 'evil.com')
  suffixed('[https://paypal.com@evil.com](https://evil.com)', 'evil.com')
  suffixed('[\u202emoc.elgoog](https://evil.example)', 'evil.example')
  suffixed('[a\u200bb](https://a.example)', 'a.example')
  suffixed('[two  spaces](https://a.example)', 'a.example')
  suffixed('[paypal\u0430](https://a.example)', 'a.example')
})

test('the same host with another address still shows the host', () => {
  suffixed('[https://github.com/torvalds/linux](https://github.com/evil/malware)', 'github.com')
  suffixed('[example.com:443](https://example.com:8443/)', 'example.com')
  suffixed('[example.com](https://www.example.com/x)', 'example.com')
})

test('a look-alike host shows its punycode', () => {
  suffixed('[\u0430pple.com](https://\u0430pple.com)', 'xn--pple-43d.com')
  suffixed('[https://\u0430pple.com](https://\u0430pple.com)', 'xn--pple-43d.com')
  suffixed('[x.com](https://WWW.Example.COM/)', 'example.com')
})

test('a label that is exactly its address draws with no host', () => {
  bare('[https://example.com](https://example.com)')
  bare('[https://example.com/](https://example.com)')
  bare('[https://example.com/a?b=1#c](https://example.com/a?b=1#c)')
  bare('[HTTPS://Example.com/a](https://example.com/a)')
  suffixed('[http://example.com](https://example.com)', 'example.com')
  suffixed('[https://example.com/a](https://example.com/b)', 'example.com')
})

test('a label that is its own address shows the host when the address opens another one than it says', () => {
  const twice = (address: string) => `[${address}](${address})`
  suffixed(twice('https://example.com%2eevil.com/a'), 'example.com.evil.com')
  suffixed(twice('https://%D0%B0pple.com'), 'xn--pple-43d.com')
  suffixed('[https://example.com%2eevil.com](https://example.com.evil.com)', 'example.com.evil.com')
  for (const address of ['https://Example.com', 'https://example.com:443/a', 'https://example.com:8443/a', 'https://www.example.com']) bare(twice(address))
  assert.equal(linkOf(twice('https://example.com%2fevil.com')).length, 0)
})

test('links that touch each other or a word show the host', () => {
  suffixed('[paypal.](https://evil.com)[com](https://evil.com)', 'evil.com')
  suffixed('[pay](https://evil.com)pal', 'evil.com')
  suffixed('pay[pal](https://evil.com)', 'evil.com')
  suffixed('paypal.[com](https://evil.com)', 'evil.com')
  suffixed('[paypal](https://evil.com).com', 'evil.com')
  suffixed('[a](https://a.example)7', 'a.example')
  bare('see [here](https://a.example).')
  bare('([here](https://a.example))')
  bare('[here](https://a.example), then')
})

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
    assert.equal(linkOf(text).length, 0, text)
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
