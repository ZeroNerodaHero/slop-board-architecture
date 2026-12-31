import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

await import('./alias.ts')

const { parseInline, parseLine, parsePost, plainPost, plainSnippet, postLinks, quoteIds, renderInline, safeHref } = await import('../src/app/board/post-format.ts')
type Inline = ReturnType<typeof parseInline>[number]

const ORIGIN = 'https://nodentity.xyz'

function show(parts: Inline[]): string {
  return parts
    .map((part) => {
      switch (part.kind) {
        case 'text':
        case 'bare':
          return part.text
        case 'quote':
          return `q(${part.id})`
        case 'link':
          return `link(${part.label} → ${part.href})`
        default:
          return `${part.kind}(${show(part.children)})`
      }
    })
    .join('')
}

const fmt = (line: string) => show(parseInline(line, ORIGIN))

function line(text: string): string {
  const parsed = parseLine(text, ORIGIN)
  const body = show(parsed.parts)
  return parsed.kind === 'plain' ? body : `${parsed.kind === 'green' ? 'green' : 'h'}[${body}]`
}

const html = (text: string) =>
  renderToStaticMarkup(
    createElement(
      'div',
      null,
      ...renderInline(parseInline(text, ORIGIN), {
        link: (href, label, key) => createElement('a', { key, href }, label),
        quote: (id, key) => createElement('button', { key }, `>>${id}`)
      })
    )
  )

const same = (text: string) => assert.equal(fmt(text), text, text)
const noLink = (text: string) => assert.ok(!parseInline(text, ORIGIN).some((part) => part.kind === 'link'), text)

test('old posts keep their text exactly', () => {
  const cases = [
    'hello world',
    '#hashtag',
    '#',
    '# ',
    '## big',
    ' # indented',
    'issue #12 and C#',
    '2*3*4',
    '2 * 3 * 4',
    '2**10',
    '5*5=25',
    'a*b*c',
    'f*ck',
    'f**k',
    's***',
    'p***word',
    'what the f**k',
    '* item one',
    '- item',
    '1. item',
    'snake_case_word',
    '_x_',
    '__x__',
    '~~x~~',
    '`x`',
    '| a | b |',
    '---',
    '¯\\_(ツ)_/¯',
    'C:\\Users\\x',
    '\\\\server\\share',
    'int *p = *q;',
    '*args, **kwargs',
    '/* c */',
    '/*c*/',
    'src/*/index.*',
    '*.txt *.jpg',
    '**/*.ts',
    '(*^_^*)',
    '(*≧▽≦*)',
    '*_*',
    ':*',
    ':pog:',
    '<:pog:0b7c>',
    '*',
    '**',
    '***',
    '*****',
    '* * *',
    '*** note ***',
    '[1] source',
    '[sic]',
    'f[i](x)',
    '[a](b)',
    '[text](not a url)',
    'https://a.example/x*y*z and www.a.example',
    '*a',
    'a*',
    '** a**',
    '**a **',
    '**bold**text'
  ]
  for (const text of cases) same(text)
})

test('lines keep their kind for old posts', () => {
  assert.equal(line('#1 rule'), '#1 rule')
  assert.equal(line('## big'), '## big')
  assert.equal(line('#'), '#')
  assert.equal(line('# '), '# ')
  assert.equal(line(' # indented'), ' # indented')
  assert.equal(line('>be me'), 'green[>be me]')
  assert.equal(line('>>123 nice'), 'q(123) nice')
  assert.equal(line('>implying 2*2=5'), 'green[>implying 2*2=5]')
  assert.equal(line('> # x'), 'green[> # x]')
})

test('emphasis never crosses a line', () => {
  const post = parsePost('the best* board\n*not really', ORIGIN)
  assert.deepEqual(
    post[0]?.map((l) => show(l.parts)),
    ['the best* board', '*not really']
  )
  assert.equal(plainPost('*a\nb*'), '*a\nb*')
})

test('html in a post is text, never markup', () => {
  const out = html('<b>hi</b> <script>alert(1)</script> <img src=x onerror=alert(1)> &lt;')
  assert.doesNotMatch(out, /<b>|<script|<img/)
  assert.match(out, /&lt;b&gt;hi&lt;\/b&gt;/)
})

test('italic, bold and both', () => {
  assert.equal(fmt('*it*'), 'em(it)')
  assert.equal(fmt('**bold**'), 'strong(bold)')
  assert.equal(fmt('***both***'), 'strong(em(both))')
  for (const text of ['a *b* c', '(*b*)', '"*b*"', '*b*.', '*what?!*', '*I*']) assert.match(fmt(text), /em\(/, text)
  assert.equal(fmt('**a *b* c**'), 'strong(a em(b) c)')
  assert.equal(fmt('*a **b** c*'), 'em(a strong(b) c)')
  assert.equal(fmt('**a*b**'), 'strong(a*b)')
  assert.equal(fmt('**a *b***'), 'strong(a em(b))')
  assert.equal(fmt('***a* b**'), 'strong(em(a) b)')
  assert.equal(fmt('a *b* and *c*'), 'a em(b) and em(c)')
  assert.equal(fmt('*sigh*'), 'em(sigh)')
  assert.equal(fmt('**WARNING**'), 'strong(WARNING)')
})

test('nesting stops at bold and italic', () => {
  assert.equal(fmt('**a **b** c**'), 'strong(a **b) c**')
  assert.equal(fmt('*a *b* c*'), 'em(a *b) c*')
  const deep = parseInline('*a **b *c* d** e*', ORIGIN)
  const depth = (parts: Inline[]): number => Math.max(0, ...parts.map((p) => ('children' in p ? 1 + depth(p.children) : 0)))
  assert.ok(depth(deep) <= 2)
})

test('a backslash is kept and stops a mark from forming', () => {
  for (const text of ['\\*not it\\*', 'a\\*b', 'x \\[y] z', '\\#1', 'C:\\*.txt']) same(text)
  assert.equal(line('\\# not header'), '\\# not header')
})

test('a bare address leaves the closing mark outside it', () => {
  assert.equal(fmt('*see https://x.com*'), 'em(see https://x.com)')
  assert.equal(fmt('**bold https://x.com/a**'), 'strong(bold https://x.com/a)')
  assert.equal(fmt('(https://en.wikipedia.org/wiki/Foo_(bar))'), '(https://en.wikipedia.org/wiki/Foo_(bar))')
  const bare = parseInline('see https://a.example/x. ok', ORIGIN).find((p) => p.kind === 'bare')
  assert.equal(bare && 'text' in bare ? bare.text : '', 'https://a.example/x')
})

const LONG = 'https://www.example.com/r/words/comments/1yy1ibt/some_long_title_of_a_page_that_never_ends_here/'
const pieces = (parts: Inline[]): string =>
  parts.map((part) => (part.kind === 'bare' ? `<${part.text}>` : part.kind === 'link' ? `<${part.label}|${part.href}>` : part.kind === 'quote' ? `q${part.id}` : 'children' in part ? `${part.kind}(${pieces(part.children)})` : part.text)).join('')
const drawnAs = (text: string, want: string) => assert.equal(pieces(parseLine(text, ORIGIN).parts), want, text)

test('a plain address is a link to itself with the words as typed', () => {
  drawnAs(LONG, `<${LONG}>`)
  drawnAs('see http://example.com ok', 'see <http://example.com> ok')
  drawnAs('HTTPS://Example.com/A', '<HTTPS://Example.com/A>')
  drawnAs('>see https://example.com/a', '>see <https://example.com/a>')
  drawnAs('>https://example.com/a', '><https://example.com/a>')
  drawnAs('# https://example.com/a', '<https://example.com/a>')
  drawnAs('*https://example.com/a*', 'em(<https://example.com/a>)')
  drawnAs('**see https://example.com/a**', 'strong(see <https://example.com/a>)')
  drawnAs('www.example.com/a and WWW.example.com', '<www.example.com/a> and <WWW.example.com>')
  drawnAs('awww.example.com xhttps://example.com', 'awww.example.com xhttps://example.com')
  drawnAs('awww. www. www www.', 'awww. www. www www.')
  assert.deepEqual(
    postLinks('www.example.com/a?b=1 https://example.com', ORIGIN).map((part) => part.href),
    ['https://www.example.com/a?b=1', 'https://example.com/']
  )
})

test('the shape Billy typed is two links with the brackets around them as text', () => {
  drawnAs(`[${LONG}]${LONG})`, `[<${LONG}>]<${LONG}>)`)
  drawnAs(`[${LONG}](${LONG})`, `<${LONG}|${LONG}>`)
})

test('an address ends before a bracket or a sign that is never part of it', () => {
  const at = 'https://example.com/a'
  for (const [open, close] of ['()', '[]', '<>', '{}', '""', '``', "''", '\u201c\u201d', '\u2018\u2019', '\u300c\u300d', '\uff08\uff09'].map((pair) => pair.split(''))) drawnAs(`${open}${at}${close} x`, `${open}<${at}>${close} x`)
  for (const end of ['.', ',', '!', '?', ':', ';', '...', '?!', ').', '\\', '\u3002', '\uff0c']) drawnAs(`${at}${end}`, `<${at}>${end}`)
  for (const mid of ['[', ']', '<', '>', '"', '`', '\\']) drawnAs(`${at}${mid}b`, `<${at}>${mid}b`)
  for (const wiki of ['https://en.wikipedia.org/wiki/Foo_(bar)', 'https://en.wikipedia.org/wiki/Foo_(bar)_(baz)']) {
    drawnAs(wiki, `<${wiki}>`)
    drawnAs(`(${wiki})`, `(<${wiki}>)`)
    drawnAs(`(see ${wiki}).`, `(see <${wiki}>).`)
  }
  drawnAs('https://example.com/>>123', '<https://example.com/>q123')
  drawnAs('www.example.com>>45 ok', '<www.example.com>q45 ok')
})

test('a refused address stays plain text, whole and unchanged', () => {
  const refused = [
    'https://nodentity.xyz/api/oauth/github/start?link=1',
    'https://nodentity.xyz/link#*abc*',
    'www.nodentity.xyz/api/x',
    'https://127.0.0.1/x',
    'http://192.168.1.1/reboot',
    'http://localhost:8080/',
    'https://user:password@example.com/x',
    'https://user:password@www.example.com/x',
    'www.example.com:pw@evil.example',
    'https://example.com/\u200bx',
    'https://',
    `https://example.com/${'a'.repeat(500)}`,
    `https://example.com/${'(*a*)'.repeat(400)}`
  ]
  for (const text of refused) {
    assert.deepEqual(parseInline(text, ORIGIN), [{ kind: 'text', text }], text)
    assert.deepEqual(postLinks(`>see ${text} ok`, ORIGIN), [], text)
  }
})

test('an address with a look-alike host shows the real one behind it, as a written link does', () => {
  const host = (text: string) => postLinks(text, ORIGIN)[0]?.host
  assert.equal(host('https://\u0430pple.com/a'), 'xn--pple-43d.com')
  assert.equal(host('www.\u0430pple.com'), 'xn--pple-43d.com')
  assert.equal(host('https://example.com/\u65e5\u672c'), null)
  assert.equal(host('https://WWW.example.com'), null)
})

test('an address that opens another host than the typed one shows the real one behind it', () => {
  const host = (text: string) => postLinks(text, ORIGIN)[0]?.host
  for (const [text, want] of [
    ['https://example.com%2eevil.com/a', 'example.com.evil.com'],
    ['https://%D0%B0pple.com', 'xn--pple-43d.com'],
    ['www.example.com%2Eevil.com', 'example.com.evil.com'],
    ['HTTPS://%65xample.com:443/a', 'example.com'],
    ['http://example.com%2eevil.com:8080?a#b', 'example.com.evil.com'],
    ['https://boo\u212a.com', 'book.com']
  ] as const)
    assert.equal(host(text), want, text)
  for (const text of ['https://Example.com', 'www.example.com', 'WWW.Example.COM/A', 'https://example.com:443/a', 'http://example.com:80', 'https://example.com:80/a', 'https://example.com:8443/a', 'https://example.com:0443/a', 'https://xn--pple-43d.com', 'https://example.com?a=%2e', 'https://example.com#x:1', 'https://example.com/%2e%2e/b'])
    assert.equal(host(text), null, text)
  for (const text of ['https://example.com%2fevil.com/a', 'https://example.com%3a443/a', 'https://example.com%40evil.com', 'https://example.com%00.evil.com']) assert.deepEqual(parseInline(text, ORIGIN), [{ kind: 'text', text }], text)
})

test('the links of a post come in the order they are drawn', () => {
  const text = 'a https://example.com/1 **b [two](https://example.com/2) www.example.com/3**\r\n\r\n>[x](https://127.0.0.1) https://example.com/4\n# *https://example.com/1*'
  assert.deepEqual(
    postLinks(text, ORIGIN).map((part) => `${part.kind} ${part.href}`),
    ['bare https://example.com/1', 'link https://example.com/2', 'bare https://www.example.com/3', 'bare https://example.com/4', 'bare https://example.com/1']
  )
})

test('plain words keep an address as it was typed', () => {
  for (const text of [LONG, `[${LONG}]${LONG})`, 'www.example.com.', '(https://example.com)']) assert.equal(plainPost(text), text)
})

test('a header is one level on its own line', () => {
  assert.equal(line('# title'), 'h[title]')
  assert.equal(line('#  title '), 'h[title]')
  assert.equal(line('# **t**'), 'h[strong(t)]')
  assert.deepEqual(
    parsePost('# a\n# b', ORIGIN)[0]?.map((l) => l.kind),
    ['header', 'header']
  )
})

test('marks inside a greentext line keep it green', () => {
  assert.equal(line('>*tips fedora*'), 'green[>em(tips fedora)]')
  assert.equal(line('>be **me**'), 'green[>be strong(me)]')
  assert.equal(line('>see [x](https://a.example)'), 'green[>see link(x → https://a.example/)]')
})

test('links', () => {
  assert.equal(fmt('[site](https://example.com)'), 'link(site → https://example.com/)')
  assert.equal(fmt('[x](http://example.com)'), 'link(x → http://example.com/)')
  assert.equal(fmt('[x](HTTPS://EXAMPLE.COM/Path)'), 'link(x → https://example.com/Path)')
  assert.equal(fmt('[wiki](https://en.wikipedia.org/wiki/Foo_(bar))'), 'link(wiki → https://en.wikipedia.org/wiki/Foo_(bar))')
  assert.equal(fmt('(see [wiki](https://en.wikipedia.org/wiki/Foo_(bar)))'), '(see link(wiki → https://en.wikipedia.org/wiki/Foo_(bar)))')
  assert.equal(fmt('**[x](https://a.example)**'), 'strong(link(x → https://a.example/))')
  assert.equal(fmt('[**x**](https://a.example)'), 'link(**x** → https://a.example/)')
  assert.equal(fmt('[a](https://a.example) [b](https://b.example)'), 'link(a → https://a.example/) link(b → https://b.example/)')
  assert.equal(fmt('[>>12](https://a.example)'), 'link(>>12 → https://a.example/)')
  assert.equal(fmt('![alt](https://a.example/a.png)'), '!link(alt → https://a.example/a.png)')
  assert.equal(fmt('[example.com](https://www.example.com/x)'), 'link(example.com → https://www.example.com/x)')
  assert.equal(fmt('[x](https://a.example/?token=abc)'), 'link(x → https://a.example/?token=abc)')
  assert.equal(fmt('[x](https://nodentity.xyz/board/tech)'), 'link(x → https://nodentity.xyz/board/tech)')
  assert.doesNotMatch(html('![alt](https://a.example/a.png)'), /<img/)
})

test('only absolute http and https addresses become links', () => {
  const hostile = [
    '[x](javascript:alert(1))',
    '[x](JaVaScRiPt:alert(1))',
    '[x](java\tscript:alert(1))',
    '[x]( javascript:alert(1))',
    '[x](\u0001javascript:alert(1))',
    '[x](javascript&colon;alert(1))',
    '[x](data:text/html,<script>alert(1)</script>)',
    '[x](vbscript:msgbox(1))',
    '[x](file:///etc/passwd)',
    '[x](blob:https://a.example/1)',
    '[x](about:blank)',
    '[x](mailto:a@b.c)',
    '[x](tel:1)',
    '[x](ftp://a.example)',
    '[x](steam://run/1)',
    '[x](//evil.example)',
    '[x](/api/logout)',
    '[x](evil.example)',
    '[x](www.evil.example)',
    '[x](?a=1)',
    '[x](#p1)',
    '[x]( https://evil.example)',
    '[x](https://evil.example )',
    '[x](https://evil .example)',
    '[x](ht\ntps://evil.example)',
    '[x](https://evil.example/\tpath)',
    '[x](https://evil.example/\npath)',
    '[x](https:evil.example)',
    '[x](https:/evil.example)',
    '[x](https:\\\\evil.example)',
    '[x](https://evil.example\\@a.example)',
    '[x](https://)',
    '[x](https://user:pw@evil.example)',
    '[x](https://nodentity.xyz@evil.example)',
    '[x](https://a.example/"onmouseover="alert(1))',
    '[x](https://nodentity.xyz/api/oauth/github/start?link=1)',
    '[x](https://nodentity.xyz/api/admin-site/enter)',
    '[x](https://nodentity.xyz/link#abc)',
    '[x](https://nodentity.xyz/oauth?error=hi)',
    '[x](https://nodentity.xyz/chat/x/y)',
    '[x](http://localhost:8080/)',
    '[x](http://127.0.0.1/)',
    '[x](http://2130706433/)',
    '[x](http://0x7f.1/)',
    '[x](http://[::1]/)',
    '[x](http://192.168.1.1/reboot)',
    '[x](http://router/)',
    `[x](https://a.example/${'a'.repeat(490)})`,
    `[${'a'.repeat(121)}](https://a.example)`,
    '[](https://a.example)',
    '[ ](https://a.example)',
    '[a [b] c](https://a.example)',
    '[go](https://a..com)'
  ]
  for (const text of hostile) {
    noLink(text)
    for (const part of postLinks(text, ORIGIN)) assert.ok(part.kind === 'bare' && safeHref(part.text.replace(/^www/, 'https://www'), ORIGIN) === part.href && text.includes(part.text), text)
    assert.doesNotMatch(html(text), /href="(?!https:\/\/)|<img|<script/, text)
  }
  for (const text of ['[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))', '[x](data:text/html,hi)', '[x](//evil.example)']) same(text)
})

test('a spoofing label still links but shows where it goes', () => {
  for (const text of ['[www.google.com](https://evil.example)', '[`paypal.com`](https://evil.com)', '[paypal.com\u2026](https://evil.com)', '[paypal.com\u2122](https://evil.com)', '[\uff50\uff41\uff59\uff50\uff41\uff4c\uff0e\uff43\uff4f\uff4d](https://evil.com)']) {
    const link = parseInline(text, ORIGIN).find((part) => part.kind === 'link')
    assert.ok(link && link.kind === 'link' && link.host !== null, text)
  }
})

test('a link label never carries a hidden character, and a bidi trick outside the label still links', () => {
  assert.equal(fmt('\u202e[x](https://a.example)'), '\u202elink(x → https://a.example/)')
  assert.equal(fmt('[x](https://аpple.com)'), 'link(x → https://xn--pple-43d.com/)')
})

test('nested brackets and parentheses fall back to text or link the inner one', () => {
  assert.equal(fmt('[a [b](https://b.example)]'), '[a link(b → https://b.example/)]')
  assert.equal(fmt('[[x]](https://a.example)'), '[[x]](https://a.example)')
  assert.equal(fmt('[x](https://a.example/((a)))'), 'link(x → https://a.example/((a)))')
  assert.equal(fmt('[x](https://a.example/(a)'), '[x](https://a.example/(a)')
  noLink('[x](https://a.example/(a)')
})

test('safeHref refuses what is not plain http or https', () => {
  assert.equal(safeHref('https://a.example/p?q=1#h'), 'https://a.example/p?q=1#h')
  assert.equal(safeHref('javascript:alert(1)'), null)
  assert.equal(safeHref(' https://a.example'), null)
  assert.equal(safeHref('https://a.example\u0000'), null)
  assert.equal(safeHref('https://u@a.example'), null)
})

test('quote links work as before and only count outside links', () => {
  assert.equal(fmt('>>123 and >>45'), 'q(123) and q(45)')
  assert.equal(fmt('*>>12 yes*'), '*q(12) yes*')
  assert.equal(fmt('**hi** >>9'), 'strong(hi) q(9)')
  assert.deepEqual(quoteIds('>>1 [>>2](https://a.example) >>3'), [1, 3])
  assert.equal(fmt('https://example.com/>>123'), 'https://example.com/q(123)')
  assert.equal(fmt('see https://example.com>>45 ok'), 'see https://example.comq(45) ok')
  assert.deepEqual(quoteIds('https://example.com/>>123 and http://a.example/x>>9'), [123, 9])
  assert.ok(!parseInline('https://example.com/>>123', ORIGIN).some((part) => part.kind === 'link'))
  assert.match(html('>>7'), /<button>&gt;&gt;7<\/button>/)
})

test('plain text drops the marks and keeps the words', () => {
  assert.equal(plainPost('**a** [b](https://a.example) # c'), 'a b # c')
  assert.equal(plainPost('# title'), 'title')
  assert.equal(plainPost('>be *me*'), '>be me')
  assert.equal(plainPost('2*3*4 and f**k'), '2*3*4 and f**k')
  assert.equal(plainPost('see [label](https://exam', true), 'see label')
  assert.equal(plainPost('see [label](', true), 'see label')
  assert.equal(plainPost('see [lab', true), 'see [lab')
  assert.equal(plainPost('hey **bol', true), 'hey **bol')
  assert.equal(plainPost('hey **bol'), 'hey **bol')
  assert.equal(plainPost('**read this https://example.com/very', true), '**read this https://example.com/very')
  assert.equal(plainPost('*see >>12 and', true), '*see >>12 and')
  assert.equal(plainPost('**bold [a](https://a.com) and', true), '**bold a and')
  assert.equal(plainPost('2*3*4 \\*x', true), '2*3*4 \\*x')
  assert.equal(plainPost('**done** and *x', true), 'done and *x')
  assert.equal(plainSnippet('x'.repeat(10) + ' *a', 13), 'xxxxxxxxxx *a')
  assert.equal(plainSnippet('short *a', 140), 'short *a')
})

test('hostile lengths stay linear', () => {
  const shapes = ['*a ', '*', '**a ', '[', '[a](', '*a **b ', '[x](https://', '](', '>>1', '\\*', '[a](https://a.example/', 'www.a.co ', '*www.a.co ', 'https://a.example/b ', '(https://a.example)', '[https://a.example]', 'https://', 'www.', 'https://a.example/)', 'https://127.0.0.1/ ']
  for (const shape of shapes) {
    const text = shape.repeat(Math.ceil(100_000 / shape.length))
    let best = Infinity
    for (let k = 0; k < 3; k++) {
      const start = performance.now()
      const parts = parseInline(text, ORIGIN)
      plainPost(text, true)
      best = Math.min(best, performance.now() - start)
      assert.ok(parts.length <= 2 * text.length + 1)
    }
    assert.ok(best < 3000, `${JSON.stringify(shape)} took ${best} ms for 100,000 characters`)
  }
  assert.ok(parseInline(`[x](https://a.example/${'('.repeat(10_000)}`).length >= 1)
})

test('no html string sinks in the formatter or the places it draws', () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8')
  for (const path of ['app/board/post-format.ts', 'app/board/quotes.tsx', 'app/board/thread-preview.tsx', 'app/board/format-help.tsx']) {
    assert.doesNotMatch(read(path), /dangerouslySetInnerHTML|innerHTML/, path)
  }
  for (const path of ['app/board/catalog.tsx', 'app/board/thread-row.tsx', 'app/home/boards-feed.tsx', 'app/board/thread-preview.tsx']) {
    assert.doesNotMatch(read(path), /ExternalLink|PostLink/, path)
  }
})
