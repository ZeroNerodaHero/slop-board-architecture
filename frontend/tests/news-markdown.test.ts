import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { newsLine } from '../src/app/home/news-line.ts'
import { markdownToHtml, sitePath, siteMarkdownToHtml } from '../src/infra/markdown.ts'
import { here, SHARED, there } from '../scripts/news-to-admin.mjs'

const POST = '# big\n### small\n**bold** and *italic*\nnext line\n\n- one\n- two\n\n1. first\n\n> said\n\nrun `a **b** <i>` or [here](https://x.example/a) or [boards](/board/tech?a=1#p2)'

test('news markdown', () => {
  assert.equal(
    siteMarkdownToHtml(POST),
    '<h2>big</h2><h3>small</h3><p><strong>bold</strong> and <em>italic</em><br>next line</p><ul><li>one</li><li>two</li></ul><ol><li>first</li></ol><blockquote>said</blockquote>' +
      '<p>run <code>a **b** &lt;i&gt;</code> or <a href="https://x.example/a">here</a> or <a href="/board/tech?a=1#p2">boards</a></p>'
  )
})

test('plain news stays as written', () => {
  for (const words of ['i am updating this page a lot. no one is here but me.', 'hi this is test', '5 * 3 is 15, snake_case_name, a lone ` mark'])
    assert.equal(siteMarkdownToHtml(words), `<p>${words}</p>`)
  assert.equal(siteMarkdownToHtml('one\ntwo\n\nthree'), '<p>one<br>two</p><p>three</p>')
  assert.equal(siteMarkdownToHtml(' \n '), '')
})

test('inline code', () => {
  assert.equal(siteMarkdownToHtml('``a ` b``'), '<p><code>a ` b</code></p>')
  assert.equal(siteMarkdownToHtml('`` `a` ``'), '<p><code>`a`</code></p>')
  assert.equal(siteMarkdownToHtml('**run `x`**'), '<p><strong>run <code>x</code></strong></p>')
  assert.equal(siteMarkdownToHtml('``a`'), '<p>``a`</p>')
})

test('unsafe links lose their address', () => {
  const bad = ['javascript:alert`1`', 'JavaScript:alert`1`', 'data:text/html,x', 'vbscript:x', 'file:///etc', '//evil.example', '/\\evil.example', '\\\\evil.example', '/\t/evil.example', '/.//evil.example', '/a/..//evil.example', 'https://a:b@evil.example', 'board/tech', 'mailto:a@b.example', '']
  for (const to of bad) {
    assert.equal(siteMarkdownToHtml(`[words](${to})`), '<p>words</p>', to)
    assert.equal(sitePath(to), null, to)
  }
  assert.doesNotMatch(siteMarkdownToHtml('<a href="javascript:x">y</a><script>z</script>'), /<(a|script)/)
  assert.equal(sitePath('/board/a b"><i>'), '/board/a%20b%22%3E%3Ci%3E')
})

test('a link may end in a bracket', () => {
  const planet = 'https://en.wikipedia.org/wiki/Mercury_(planet)'
  assert.equal(siteMarkdownToHtml(planet), `<p><a href="${planet}">${planet}</a></p>`)
  assert.equal(siteMarkdownToHtml(`[mercury](${planet})`), `<p><a href="${planet}">mercury</a></p>`)
  assert.equal(siteMarkdownToHtml(`(see ${planet}).`), `<p>(see <a href="${planet}">${planet}</a>).</p>`)
  assert.equal(siteMarkdownToHtml('[tech](/board/tech?a=(1))'), '<p><a href="/board/tech?a=(1)">tech</a></p>')
  assert.equal(newsLine(`[mercury](${planet}) now`), 'mercury now')
})

test('a bare news address runs on over a bracket pair', () => {
  const words = 'https://x.example/ab](x2)'
  assert.equal(siteMarkdownToHtml(words), `<p><a href="${words}">${words}</a></p>`)
  assert.equal(siteMarkdownToHtml(`[${words}`), '<p>https://x.example/ab</p>')
})

test('a bare news address keeps the bracket behind it when a word follows', () => {
  const words = 'https://x.example/ab)word'
  assert.equal(siteMarkdownToHtml(`(${words}`), `<p>(<a href="${words}">${words}</a></p>`)
})

test('a bare news address keeps a closing sign that an about page leaves out', () => {
  assert.equal(siteMarkdownToHtml('[https://x.example/ab]'), '<p>[<a href="https://x.example/ab]">https://x.example/ab]</a></p>')
  assert.equal(markdownToHtml('[https://x.example/ab]'), '<p>[<a href="https://x.example/ab">https://x.example/ab</a>]</p>')
})

test('about pages keep their own marks', () => {
  assert.equal(markdownToHtml('3. a'), '<ol start="3"><li>a</li></ol>')
  assert.equal(markdownToHtml('`x` [here](/board/tech)'), '<p>`x` here</p>')
})

test('hostile news is fast', () => {
  const long = (unit: string) => unit.repeat(Math.floor(10_000 / unit.length))
  const runs = Array.from({ length: 140 }, (_, i) => 'x' + '`'.repeat(i + 1)).join('')
  const marks = '{lg|'.repeat(1999) + '`x` [a](/b)' + '}'.repeat(1999)
  for (const md of [long('`'), long('`a'), long('``a'), long('`a``b```c'), runs, long('[`a](/'), marks, long('[a](/b)'), long('[a]((b)'), `${long('[a](')})`, long('https://a@(b)'), `${'https://a@('.repeat(500)}${')'.repeat(4500)}`]) {
    let took = Infinity
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now()
      newsLine(md)
      took = Math.min(took, performance.now() - start)
    }
    assert.ok(took < 100, `${took} ms for ${md.slice(0, 20)}`)
  }
})

test('home shows the words without the marks', () => {
  assert.equal(newsLine(POST), 'big small bold and italic next line one two first said run a **b** <i> or here or boards')
  assert.equal(newsLine('a & b < c &amp; "d"'), 'a & b < c &amp; "d"')
  assert.equal(newsLine('x'.repeat(399) + '😀'), 'x'.repeat(399))
})

test('no news page draws or writes the separate link', () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, '../..', path), 'utf8')
  for (const file of ['NewsPage.tsx', 'NewsLog.tsx', 'NewsPostPage.tsx', 'boards-feed.tsx', 'news-text.tsx']) assert.doesNotMatch(read(`frontend/src/app/home/${file}`), /(item|post)\.href|NewsLink|RiLinkM/, file)
  assert.doesNotMatch(read('frontend/src/contracts/get-site-news.ts'), /href/)
  const form = read('admin/web/src/BoardForms.tsx')
  assert.doesNotMatch(form, /news-link|href/)
  assert.match(form, /<NewsCard heading=\{shown\.title\}/)
  assert.match(read('frontend/src/app/home/NewsLog.tsx'), /<NewsBody/)
})

test('the admin preview is the site component', () => {
  for (const file of SHARED) assert.equal(readFileSync(there(file), 'utf8'), readFileSync(here(file), 'utf8'), `${file}: run node frontend/scripts/news-to-admin.mjs`)
})
