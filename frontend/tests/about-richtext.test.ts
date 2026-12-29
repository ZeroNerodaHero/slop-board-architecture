import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { boldHeadsHtml, htmlToMarkdown, levelSize, markdownToHtml, sameSize, SIZE_BASE, SIZE_LEVELS, SIZE_WORDS, sizeLevel, STYLE_SIZES, TEXT_SIZES, textSize } from '../src/infra/about-blocks.ts';

test('sized, italic and struck text survives the editor html', () => {
  const samples = ['{lg|big} and {xs|tiny}', '**{2xl|loud}** *it* ~~gone~~', '{xl|**bold** *it* ~~gone~~}', 'one {sm|two}\n{lg|three}', '{lg|a \\} b}'];
  for (const md of samples) {
    const html = markdownToHtml(md);
    assert.equal(htmlToMarkdown(html), md, md);
    assert.equal(markdownToHtml(htmlToMarkdown(html)), html, md);
  }
});

test('the size syntax becomes a whitelisted span', () => {
  assert.equal(markdownToHtml('{lg|big}'), '<p><span data-size="lg">big</span></p>');
  assert.equal(markdownToHtml('**{sm|x}**'), '<p><strong><span data-size="sm">x</span></strong></p>');
  assert.equal(markdownToHtml('{huge|no} {lg|} {lg|open'), '<p>{huge|no} {lg|} {lg|open</p>');
  assert.equal(markdownToHtml('\\{lg|literal}'), '<p>{lg|literal}</p>');
  assert.equal(markdownToHtml('{lg|<b onclick=x>}'), '<p><span data-size="lg">&lt;b onclick=x&gt;</span></p>');
});

test('plain and bold text is unchanged', () => {
  for (const md of ['plain words', '**just bold**', 'a {b} c', 'snake_case_word and 2 * 3 * 4']) {
    assert.equal(htmlToMarkdown(markdownToHtml(md)), md, md);
  }
  assert.equal(markdownToHtml('**just bold**'), '<p><strong>just bold</strong></p>');
  assert.equal(htmlToMarkdown('<p>hello <b>bold</b></p>'), 'hello **bold**');
});

test('editor html with strike and sizes turns into markdown', () => {
  assert.equal(htmlToMarkdown('<p>a <strike>b</strike> <i>c</i></p>'), 'a ~~b~~ *c*');
  assert.equal(htmlToMarkdown('<p><span data-size="xl"> big </span>end</p>'), '{xl|big} end');
  assert.equal(htmlToMarkdown("<p><b><span data-size='sm'>x</span></b></p>"), '**{sm|x}**');
  assert.equal(htmlToMarkdown('<p>{lg|typed}</p>'), '\\{lg|typed}');
  assert.equal(markdownToHtml(htmlToMarkdown('<p>{lg|typed}</p>')), '<p>{lg|typed}</p>');
});

test('a look the browser wrote as a style on a sized word or a link is kept', () => {
  const sm = (style: string, words = 'c') => `<span data-size="sm" style="${style}">${words}</span>`;
  const xs = '<span data-size="xs" style="">de</span>';
  assert.equal(htmlToMarkdown(`<p>${sm('font-weight: bold;')}${xs}</p>`), '**{sm|c}**{xs|de}');
  assert.equal(htmlToMarkdown(`<p>${sm('font-style: italic;')}${xs}</p>`), '*{sm|c}*{xs|de}');
  assert.equal(htmlToMarkdown(`<p>${sm('text-decoration-line: line-through;')}${xs}</p>`), '~~{sm|c}~~{xs|de}');
  assert.equal(htmlToMarkdown(`<p>${sm('text-decoration: line-through;')}${xs}</p>`), '~~{sm|c}~~{xs|de}');
  assert.equal(htmlToMarkdown(`<p>${sm('font-weight: bold; font-style: italic;')}${xs}</p>`), '***{sm|c}***{xs|de}');
  assert.equal(htmlToMarkdown('<p><a href="https://x.example/a" style="font-weight: bold;">c</a>d</p>'), '**[c](https://x.example/a)**d');
  assert.equal(htmlToMarkdown('<p><em style="font-weight: bold;">c</em>d</p>'), '***c***d');
});

test('a size the browser wrote as a style on a mark or a link is kept', () => {
  const classes = readFileSync(new URL('../src/shared-components/about/HtmlView.tsx', import.meta.url), 'utf8');
  assert.deepEqual(Object.values(STYLE_SIZES), [...TEXT_SIZES]);
  for (const [style, size] of Object.entries(STYLE_SIZES)) {
    assert.ok(classes.includes(`[data-size="${size}"]]:text-[length:${style.replaceAll(' ', '')}]`), style);
    for (const [tag, mark] of [
      ['strong', '**'],
      ['em', '*'],
      ['s', '~~']
    ])
      assert.equal(htmlToMarkdown(`<p><${tag} style="font-size: ${style};">c</${tag}>d</p>`), `{${size}|${mark}c${mark}}d`);
    assert.equal(htmlToMarkdown(`<p><a href="https://x.example/a" style="font-size: ${style};">c</a>d</p>`), `{${size}|[c](https://x.example/a)}d`);
  }
  assert.equal(htmlToMarkdown('<p><strong style="font-size: min(1.5em, 8rem); font-style: italic;">c</strong>d</p>'), '*{xl|**c**}*d');
  for (const style of ['0.875rem', '21px', 'inherit']) assert.equal(htmlToMarkdown(`<p><strong style="font-size: ${style};">c</strong>d</p>`), '**c**d');
});

test('a size safari wrote as a style on a plain span is kept', () => {
  const rest = (style: string, words = 'cd') => `<span style="font-size: ${style}; -webkit-tap-highlight-color: transparent;">${words}</span>`;
  for (const [style, size] of Object.entries(STYLE_SIZES)) {
    assert.equal(htmlToMarkdown(`<p><span data-size="lg">nop</span>${rest(style)}</p>`), `{lg|nop}{${size}|cd}`);
    assert.equal(htmlToMarkdown(`<p><span data-size="lg">nop${rest(style)}</span></p>`), `{lg|nop{${size}|cd}}`);
    assert.equal(htmlToMarkdown(`<p>${rest(style, 'c<span data-size="sm">d</span>')}</p>`), `{${size}|c{sm|d}}`);
    assert.equal(htmlToMarkdown(`<ul><li>one ${rest(style, '<em>c</em>d}')}</li></ul>`), `- one {${size}|*c*d\\}}`);
  }
  assert.equal(htmlToMarkdown('<p>a<span style="font-weight: bold; font-style: italic; text-decoration: line-through; font-size: min(1.5em, 8rem);">b</span></p>'), 'a~~***{xl|b}***~~');
  for (const style of ['0.875rem', '21px', '1.5em', 'inherit']) assert.equal(htmlToMarkdown(`<p>a${rest(style)}</p>`), 'acd');
});

test('a look the browser wrote as a style on a plain span is saved as it is shown', () => {
  for (const [css, tag, mark] of [
    ['font-weight: bold;', 'b', '**'],
    ['font-style: italic;', 'i', '*'],
    ['text-decoration-line: line-through;', 'strike', '~~']
  ] as const)
    for (const safari of ['', ' -webkit-tap-highlight-color: transparent;']) {
      const span = (words: string, look = `${css} `) => `<span style="${look}font-size: 0.875rem;${safari}">${words}</span>`;
      const joined = `<p><${tag}>plain words here</${tag}>${span('and ')}${span('moss')}${span(' too', '')}</p>`;
      assert.equal(htmlToMarkdown(joined), `${mark}plain words hereand moss${mark} too`);
      assert.equal(htmlToMarkdown(`<p><span style="${css}">a ${span('b')}</span> c</p>`), `${mark}a b${mark} c`);
      assert.equal(htmlToMarkdown(`<p><${tag}>a ${span('b')}</${tag}> c</p>`), `${mark}a b${mark} c`);
    }
  assert.equal(htmlToMarkdown('<p style="font-weight: bold;">a <i>b</i><br>c</p><p>d</p>'), '**a *b***\n**c**\n\nd');
  assert.equal(htmlToMarkdown('<p><span style="font-weight: bold;"><span style="font-style: italic;">a</span></span> b</p>'), '***a*** b');
  assert.equal(htmlToMarkdown('<p><span style="font-weight: bold;"><a href="https://x.example/a">a</a></span> b</p>'), '**[a](https://x.example/a)** b');
  assert.equal(htmlToMarkdown('<p><span style="color: red; background: blue; font-family: serif; font-weight: normal;">a</span> b</p>'), 'a b');
});

test('a look that is there as a tag and as a style is written once', () => {
  assert.equal(htmlToMarkdown('<p>a <strong style="font-weight: bold;">b</strong></p>'), 'a **b**');
  assert.equal(htmlToMarkdown('<p>a <strong><span data-size="sm" style="font-weight: bold;">b</span></strong></p>'), 'a **{sm|b}**');
});

test('a mark made inside the same mark is saved as one stretch', () => {
  const saves = (html: string, md: string, page: string) => {
    assert.equal(htmlToMarkdown(html), md);
    assert.equal(markdownToHtml(md), page);
  };
  saves('<p><strong>summer sale <b>now</b>\u200b</strong></p>', '**summer sale now**', '<p><strong>summer sale now</strong></p>');
  saves('<p><strong>summer <b>big</b>\u200b sale</strong></p>', '**summer big sale**', '<p><strong>summer big sale</strong></p>');
  saves('<p><em>summer <i>big</i>\u200b sale</em></p>', '*summer big sale*', '<p><em>summer big sale</em></p>');
  saves('<p><s>summer <s>big</s>\u200b sale</s></p>', '~~summer big sale~~', '<p><s>summer big sale</s></p>');
  saves('<p><em><i>now</i>\u200b</em></p>', '*now*', '<p><em>now</em></p>');
  saves('<p><strong>summer <em>big <b>red</b></em> sale</strong></p>', '**summer *big red* sale**', '<p><strong>summer <em>big red</em> sale</strong></p>');
  saves('<p><strong><span data-size="lg">summer <b>big</b></span> sale</strong></p>', '**{lg|summer big} sale**', '<p><strong><span data-size="lg">summer big</span> sale</strong></p>');
});

test('another mark inside a mark, and a bold word in a heading, are saved as they were', () => {
  assert.equal(htmlToMarkdown('<p><strong>summer <i>big</i> sale</strong></p>'), '**summer *big* sale**');
  assert.equal(htmlToMarkdown('<p><em>summer <b>big</b> sale</em></p>'), '*summer **big** sale*');
  assert.equal(htmlToMarkdown('<p><strong>summer</strong> <b>sale</b></p>'), '**summer** **sale**');
  assert.equal(htmlToMarkdown(boldHeadsHtml('# My **best** friends')), '# My **best** friends');
  assert.equal(htmlToMarkdown('<p><strong data-head="1">My <strong>best <b>old</b></strong> friends <b>now</b></strong></p>'), '# My **best old** friends **now**');
});

test('a style that is no look changes nothing', () => {
  assert.equal(htmlToMarkdown('<p><span data-size="sm" style="font-weight: normal; font-size: 14px;">c</span></p>'), '{sm|c}');
});

test('unsafe or unknown spans are dropped', () => {
  assert.equal(htmlToMarkdown('<span style="font-size:90px" onclick="x()">a</span>'), 'a');
  assert.equal(htmlToMarkdown('<span data-size="huge">a</span>'), 'a');
  assert.equal(htmlToMarkdown('<span data-size="lg" onclick="x()" style="color:red">a</span>'), '{lg|a}');
  assert.equal(htmlToMarkdown('<span data-size="lg&quot; onclick=&quot;x">a</span>'), 'a');
  assert.equal(htmlToMarkdown('<font size="7">a</font>'), 'a');
});

test('size levels step around the base size', () => {
  assert.equal(SIZE_LEVELS.length, SIZE_WORDS.length);
  assert.equal(sizeLevel(null), SIZE_BASE);
  assert.equal(levelSize(SIZE_BASE), null);
  assert.equal(levelSize(sizeLevel(null) + 1), 'lg');
  assert.equal(levelSize(sizeLevel('lg') - 1), null);
  assert.equal(levelSize(sizeLevel('2xl') + 1), '2xl');
  assert.equal(levelSize(sizeLevel('xs') - 1), 'xs');
  assert.equal(textSize('md'), null);
  assert.equal(textSize('xl'), 'xl');
});

test('a selection has one size only when every run agrees', () => {
  assert.equal(sameSize(['lg', 'lg']), 'lg');
  assert.equal(sameSize(['lg', null]), null);
  assert.equal(sameSize([null, null]), null);
  assert.equal(sameSize([]), null);
});

const MIXED: readonly [string, string][] = [
  ['***x***', '<p><strong><em>x</em></strong></p>'],
  ['***~~x~~***', '<p><strong><em><s>x</s></em></strong></p>'],
  ['{lg|***x***}', '<p><span data-size="lg"><strong><em>x</em></strong></span></p>'],
  ['***x** y*', '<p><em><strong>x</strong> y</em></p>'],
  ['***x* y**', '<p><strong><em>x</em> y</strong></p>'],
  ['gu**es***s*', '<p>gu<strong>es</strong><em>s</em></p>'],
  ['gu*es***s**', '<p>gu<em>es</em><strong>s</strong></p>'],
  ['**ab*c***', '<p><strong>ab<em>c</em></strong></p>'],
  ['*a**b***c', '<p><em>a<strong>b</strong></em>c</p>']
];

const LEGACY: readonly [string, string][] = [
  ['plain', '<p>plain</p>'],
  ['**bold**', '<p><strong>bold</strong></p>'],
  ['*it*', '<p><em>it</em></p>'],
  ['_it_', '<p><em>it</em></p>'],
  ['snake_case_words', '<p>snake_case_words</p>'],
  ['2*3*4', '<p>2<em>3</em>4</p>'],
  ['2 * 3 * 4', '<p>2 * 3 * 4</p>'],
  ['**a*b**', '<p><strong>a*b</strong></p>'],
  ['*a **b** c*', '<p><em>a <strong>b</strong> c</em></p>']
];

const EDITOR: readonly [string, string][] = [
  ['<b><i>x</i></b>', '<strong><em>x</em></strong>'],
  ['<i><b>x</b></i>', '<strong><em>x</em></strong>'],
  ['<b><i><strike>guess</strike></i></b>', '<strong><em><s>guess</s></em></strong>'],
  ['gu<b>ess</b>', 'gu<strong>ess</strong>'],
  ['g<b>u</b><i>e</i>ss', 'g<strong>u</strong><em>e</em>ss'],
  ['g<i>u</i><b>e</b>ss', 'g<em>u</em><strong>e</strong>ss'],
  ['<b>ab<i>c</i></b>', '<strong>ab<em>c</em></strong>'],
  ['<i>a<b>b</b></i>c', '<em>a<strong>b</strong></em>c'],
  ['g<b>u<i>e<strike>s</strike></i></b>s', 'g<strong>u<em>e<s>s</s></em></strong>s'],
  ['g<strike>u<b>e</b></strike><i>ss</i>', 'g<s>u<strong>e</strong></s><em>ss</em>']
];

test('mixed bold and italic markdown renders without stray marks', () => {
  for (const [md, html] of MIXED) assert.equal(markdownToHtml(md), html, md);
  for (const [md, html] of LEGACY) assert.equal(markdownToHtml(md), html, md);
});

test('mixed editor marks survive a markdown round trip', () => {
  for (const [html, want] of EDITOR) {
    const md = htmlToMarkdown(`<p>${html}</p>`);
    assert.equal(markdownToHtml(md), `<p>${want}</p>`, md);
  }
});

const WORN: readonly [string, readonly string[], (words: string) => string][] = [
  ['font-weight: 600', ['b', 'strong'], (w) => `**${w}**`],
  ['font-style: italic', ['i', 'em'], (w) => `*${w}*`],
  ['text-decoration: line-through', ['s', 'strike', 'del'], (w) => `~~${w}~~`]
];
const AROUND: readonly [string, string][] = [
  ['', ''],
  ['one ', ' two'],
  ['q', 'z']
];

const PLAINS: readonly [readonly string[], string, readonly string[], (words: string) => string][] = [
  [['font-weight: normal', 'font-weight: 400', 'font-weight:500', 'font-weight: 50', 'font-weight: lighter'], 'font-weight: bold', ['b', 'strong'], (w) => `**${w}**`],
  [['font-style: normal'], 'font-style: italic', ['i', 'em'], (w) => `*${w}*`]
];

test('a word whose style takes a look away is saved plain', () => {
  for (const [offs, on, tags, mark] of PLAINS)
    for (const off of offs) {
      const saves = (html: string, md: string) => assert.equal(htmlToMarkdown(html), md, html);
      const plain = `<span style="${off}; color: red;">elk</span>`;
      for (const tag of tags) {
        saves(`<p><${tag}>moss ${plain} fern</${tag}></p>`, `${mark('moss')} elk ${mark('fern')}`);
        saves(`<p><${tag}>${plain} fern</${tag}></p>`, `elk ${mark('fern')}`);
        saves(`<p><${tag}>${plain}</${tag}></p>`, 'elk');
        saves(`<p><${tag} style="${off}">elk</${tag}> ox</p>`, 'elk ox');
        saves(`<p><${tag}>moss <span style="${off}">elk <${tag}>ox</${tag}></span></${tag}></p>`, `${mark('moss')} elk ${mark('ox')}`);
        saves(`<p><${tag}>moss <span data-size="lg" style="${off}">elk</span></${tag}></p>`, `${mark('moss')} {lg|elk}`);
        saves(`<p><${tag}>moss <a href="https://x.example/a" style="${off}">elk</a></${tag}></p>`, `${mark('moss')} [elk](https://x.example/a)`);
      }
      saves(`<p>a <span style="${on}">moss ${plain} fern</span></p>`, `a ${mark('moss')} elk ${mark('fern')}`);
      saves(`<p style="${on}">moss ${plain} fern</p><p>end</p>`, `${mark('moss')} elk ${mark('fern')}\n\nend`);
    }
  assert.equal(htmlToMarkdown('<p><b><i>moss <span style="font-weight: normal;">elk</span></i></b></p>'), '***moss** elk*');
  assert.equal(htmlToMarkdown('<p><s><b>moss <span style="font-weight: normal;">elk</span></b></s></p>'), '~~**moss** elk~~');
});

test('a word stays bold, slanted or struck when its style takes nothing away', () => {
  for (const style of ['font-weight: 550', 'font-weight: 600', 'font-weight: bolder', 'font-weight: inherit']) assert.equal(htmlToMarkdown(`<p><b>moss <span style="${style}">elk</span></b></p>`), '**moss elk**', style);
  assert.equal(htmlToMarkdown('<p>a <span style="font-weight: 550">elk</span></p>'), 'a **elk**');
  assert.equal(htmlToMarkdown('<p><i>moss <span style="font-style: inherit">elk</span></i></p>'), '*moss elk*');
  for (const style of ['text-decoration: none', 'text-decoration-line: none', 'text-decoration: underline']) {
    for (const tag of ['s', 'strike', 'del']) {
      assert.equal(htmlToMarkdown(`<p><${tag}>moss <span style="${style}">elk</span></${tag}></p>`), '~~moss elk~~', style);
      assert.equal(htmlToMarkdown(`<p><${tag} style="${style}">elk</${tag}> ox</p>`), 'elk ox', style);
    }
    assert.equal(htmlToMarkdown(`<p><span style="text-decoration: line-through">moss <span style="${style}">elk</span></span></p>`), '~~moss elk~~', style);
    assert.equal(htmlToMarkdown(`<p style="text-decoration: line-through">moss <span style="${style}">elk</span></p>`), '~~moss elk~~', style);
  }
});

test('a look inside the same look as a style is saved once', () => {
  const link = '(https://x.example/a)';
  for (const [style, tags, mark] of WORN)
    for (const [before, after] of AROUND) {
      const saves = (html: string, md: string) => assert.equal(htmlToMarkdown(`<p>${before}${html}${after}</p>`), `${before}${md}${after}`, html);
      const a = (inner: string) => `<a style="${style}" href="https://x.example/a">${inner}</a>`;
      const sized = `<span data-size="sm" style="${style}">x</span>`;
      saves(a(`${sized}y`), mark(`[{sm|x}y]${link}`));
      saves(`<span data-size="lg" style="${style}">y${sized}</span>`, mark('{lg|y{sm|x}}'));
      for (const tag of tags) {
        const styled = `<${tag} style="${style}">shop</${tag}>`;
        saves(a(`the <${tag}>shop</${tag}> now`), mark(`[the shop now]${link}`));
        saves(a(`<u><${tag}>shop</${tag}></u> now`), mark(`[__shop__ now]${link}`));
        saves(a(`the ${styled} now`), mark(`[the shop now]${link}`));
        saves(`<${tag} style="${style}">the ${styled} now</${tag}>`, mark('the shop now'));
        saves(`<${tag} style="${style}">the <${tag}>shop</${tag}> now</${tag}>`, mark('the shop now'));
        saves(`<${tag}>the ${styled} now</${tag}>`, mark('the shop now'));
        saves(`<${tag}>the ${a(`<${tag}>shop</${tag}>`)} now</${tag}>`, mark(`the [shop]${link} now`));
        saves(`<u style="${style}">the <${tag}>shop</${tag}></u> <${tag}>now</${tag}>`, `${mark('__the shop__')} ${mark('now')}`);
      }
    }
});

test('all three looks inside the same three as a style are saved once', () => {
  const style = WORN.map(([look]) => look).join('; ');
  const link = (inner: string) => `<a href="https://x.example/a" style="${style}">${inner}</a>`;
  const want = '~~***[the shop now](https://x.example/a)***~~';
  for (const shop of ['<b><i><s>shop</s></i></b>', '<del><em><strong>shop</strong></em></del>', `<b style="${style}">shop</b>`]) assert.equal(htmlToMarkdown(`<p>${link(`the ${shop} now`)}</p>`), want, shop);
});

const letterLooks = (html: string): string => {
  const open: { tag: string; looks: string }[] = [];
  let out = '';
  for (const [, end, tag = '', attrs = '', text = ''] of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/g)) {
    const looks = open.map((o) => o.looks).join('');
    if (text) for (const c of text.replace(/\s/g, '')) out += `${c}${['b', 'i', 's', 'u', 'a'].filter((l) => looks.includes(l)).join('')} `;
    else if (end) open.length = open.map((o) => o.tag).lastIndexOf(tag);
    else {
      const own = WORN.map(([style, tags], i) => (tags.includes(tag) || attrs.includes(style) ? 'bis'[i] : '')).join('');
      open.push({ tag, looks: own + (tag === 'u' || tag === 'a' ? tag : '') });
    }
  }
  return out;
};

test('random styled words show every letter as the html did', () => {
  let seed = 7;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const words = (depth: number, tagged: string, linked: boolean): string =>
    Array.from({ length: 1 + pick(3) }, () => {
      const word = 'abcdefgh'.slice(pick(4), 5 + pick(3));
      if (depth > 3 || !pick(3)) return word;
      const kind = pick(linked ? 5 : 6);
      const style = WORN.filter(() => !pick(3)).map(([look]) => look);
      const attrs = style.length ? ` style="${style.join('; ')}"` : '';
      if (kind < 3) {
        const [look, tags] = WORN[kind]!;
        if (tagged.includes(String(kind)) && !style.includes(look)) return word;
        const tag = tags[pick(tags.length)];
        return `<${tag}${attrs}>${words(depth + 1, tagged + kind, linked)}</${tag}>`;
      }
      if (kind === 5) return `<a href="https://x.example/a"${attrs}>${words(depth + 1, tagged, true)}</a>`;
      return `<span data-size="${['sm', 'lg'][pick(2)]}"${attrs}>${words(depth + 1, tagged, linked)}</span>`;
    }).join(' ');
  for (let i = 0; i < 1000; i += 1) {
    const html = `<p>${words(0, '', false)}</p>`;
    const md = htmlToMarkdown(html);
    assert.equal(letterLooks(markdownToHtml(md)), letterLooks(html), `${html}\n${md}`);
  }
});

const SHOP = 'https://x.example/a';
const FAIR = 'https://x.example/b';
const linked = (words: string, href = SHOP) => `<a href="${href}">${words}</a>`;

test('a link the browser put inside a link is saved beside it, and each word keeps its address', () => {
  for (const [html, md] of [
    [linked(`one <br><br>${linked('two')}`), `[one](${SHOP})\n[two](${SHOP})`],
    [linked(`one <br><a href="${SHOP}" style="font-size: 0.875rem;">two</a>`), `[one](${SHOP})\n[two](${SHOP})`],
    [linked(`one <br>${linked('two', FAIR)}`), `[one](${SHOP})\n[two](${FAIR})`],
    [linked(`one ${linked('two', FAIR)} six`), `[one](${SHOP}) [two](${FAIR}) [six](${SHOP})`],
    [linked(`<b>one ${linked('two', FAIR)}</b> six`), `[**one**](${SHOP}) **[two](${FAIR})** [six](${SHOP})`],
    [`<span data-size="lg">${linked(`one ${linked('two', FAIR)}`)}</span>`, `{lg|[one](${SHOP}) [two](${FAIR})}`],
    [linked(linked('two')), `[two](${SHOP})`],
    [`<a name="top">one ${linked('two')}</a>`, `one [two](${SHOP})`],
    [linked('one <b>two</b> six'), `[one **two** six](${SHOP})`]
  ] as const) {
    assert.equal(htmlToMarkdown(`<p>${html}</p>`), md);
    assert.equal(htmlToMarkdown(markdownToHtml(md)), md);
  }
  assert.equal(htmlToMarkdown(`<ul><li>${linked(`one<br>${linked('two', FAIR)}`)}</li></ul>`), `- [one](${SHOP}) [two](${FAIR})`);
});

const letterLinks = (html: string): string => {
  const open: string[] = [];
  let out = '';
  for (const [all, end, tag, attrs, words = ''] of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/g)) {
    const at = open.findLast((href) => href) ?? '';
    if (!tag) out += [...words].filter((c) => c.trim()).map((c) => `${c}${at.at(-1) ?? '-'}`).join('');
    else if (end) open.pop();
    else if (all !== '<br>') open.push(tag === 'a' ? (/href="([^"]*)"/.exec(attrs ?? '')?.[1] ?? '') : '');
  }
  return out;
};

test('random links inside links show every letter with the address the html gave it', () => {
  let seed = 11;
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  let letter = 0;
  const word = () => Array.from({ length: 1 + pick(3) }, () => String.fromCodePoint(0x4e00 + (letter += 1))).join('');
  const make = (depth: number): string =>
    Array.from({ length: 1 + pick(3) }, () => {
      const kind = depth > 3 ? 0 : pick(6);
      if (kind === 1 || kind === 2) return linked(make(depth + 1), kind === 1 ? SHOP : FAIR);
      if (kind === 3) return `<strong>${make(depth + 1)}</strong>`;
      if (kind === 4) return `<span data-size="lg">${make(depth + 1)}</span>`;
      return word();
    }).join(['', ' ', '<br>'][pick(3)]);
  for (let round = 0; round < 3000; round += 1) {
    letter = 0;
    const html = `<p>${make(0)}</p>`;
    const page = markdownToHtml(htmlToMarkdown(html));
    assert.equal(letterLinks(page), letterLinks(html), html);
  }
});
