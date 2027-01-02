import assert from 'node:assert/strict';
import { test } from 'node:test';

import fs from 'node:fs';
import path from 'node:path';

import { keepFingers } from '../src/shared-components/about/two-fingers.ts';
import { AFTER_DRAG, STRAY_TAP, tapOpens } from '../src/shared-components/about/gesture.ts';
import {
  type AboutBlock,
  ADD_KINDS,
  PICK_COLS,
  PICK_GRID,
  OLD_KINDS,
  dayShows,
  filesOf,
  shownBlocks,
  isVideo,
  pickCols,
  boldHeadsHtml,
  htmlToMarkdown,
  BLOCK_KINDS,
  GRID_PRESETS,
  NEW_COLS,
  biggest,
  blankBlock,
  cellAtPoint,
  cellPx,
  colsOf,
  covering,
  editRows,
  rowWithin,
  solidRows,
  spanned,
  SPARE_ROWS,
  firstEmpty,
  freeAreas,
  fits,
  fitsIn,
  occupancy,
  occupant,
  freeRun,
  freeSpot,
  gapFor,
  gridded,
  hMax,
  onGrid,
  overlaps,
  presetOf,
  rescaled,
  startRows,
  rowsFor,
  rowsMax,
  rowsToFill,
  starterBlock,
  unitPx,
  withCols,
  readingOrder,
  usedRows,
  blockWord,
  cleanHex,
  cleanColor,
  splitColor,
  joinColor,
  colorText,
  blockStyle,
  hexToHsv,
  hsvToHex,
  inkOn,
  cleanLink,
  heldLink,
  httpUrl,
  LINK_MAX,
  linkFault,
  ownDrop, shownLink,
  isBlank,
  kindWord,
  markdownToHtml,
  moved,
  newId,
  WANTS,
  wireBlock,
  asFilled,
  fillOf,
  painted,
  withSentLink,
  grown,
  reach
} from '../src/infra/about-blocks.ts';
import { decoded, inLetters } from '../src/infra/coded-name.ts';

test('markdown becomes the same tags the server allows', () => {
  assert.equal(
    markdownToHtml("### hi i'm wolf\nvtuber rigger, late night\n**just chatting**"),
    "<h3>hi i'm wolf</h3><p>vtuber rigger, late night<br><strong>just chatting</strong></p>"
  );
  assert.equal(markdownToHtml('# big'), '<h2>big</h2>');
  assert.equal(markdownToHtml('1. be nice\n2. no spoilers'), '<ol><li>be nice</li><li>no spoilers</li></ol>');
  assert.equal(markdownToHtml('- **cam** iphone\n- mic'), '<ul><li><strong>cam</strong> iphone</li><li>mic</li></ul>');
  assert.equal(markdownToHtml('> quoted\n> more'), '<blockquote>quoted<br>more</blockquote>');
  assert.equal(markdownToHtml('one\n\ntwo'), '<p>one</p><p>two</p>');
  assert.equal(markdownToHtml('*i* _e_ __u__ ~~s~~'), '<p><em>i</em> <em>e</em> <u>u</u> <s>s</s></p>');
  assert.equal(markdownToHtml('snake_case_word and 2 * 3 * 4'), '<p>snake_case_word and 2 * 3 * 4</p>');
  assert.equal(markdownToHtml('  \n '), '');
});

test('markdown links are http or plain words', () => {
  assert.equal(markdownToHtml('[kit](https://kit.co/wolf)'), '<p><a href="https://kit.co/wolf">kit</a></p>');
  assert.equal(markdownToHtml('[bad](javascript:alert(1))'), '<p>bad</p>');
  assert.equal(markdownToHtml('see https://wolfhours.art.'), '<p>see <a href="https://wolfhours.art/">https://wolfhours.art</a>.</p>');
  assert.equal(
    markdownToHtml('[a [b](https://x.example)](https://y.example)'),
    '<p><a href="https://x.example/">a [b</a>](<a href="https://y.example/">https://y.example</a>)</p>'
  );
});

test('markdown cannot smuggle html', () => {
  assert.equal(markdownToHtml('<script>alert(1)</script>'), '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
  assert.equal(markdownToHtml('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(markdownToHtml('[x](https://a.example/"onclick="y)'), '<p><a href="https://a.example/%22onclick=%22y">x</a></p>');
  assert.equal(markdownToHtml('\\*not em\\*'), '<p>*not em*</p>');
});

test('links are http or https only', () => {
  assert.equal(httpUrl('https://kit.co/wolf'), 'https://kit.co/wolf');
  assert.equal(httpUrl('javascript:alert(1)'), null);
  assert.equal(httpUrl('https://user:pw@x.example'), null);
  assert.equal(httpUrl('ftp://x.example'), null);
  assert.equal(cleanLink(''), '');
  assert.equal(cleanLink('kit.co/wolf'), 'https://kit.co/wolf');
  assert.equal(cleanLink('data:text/html,hi'), null);
});

const longLink = (n: number, start = 'https://shop.example/item?track=', end = 'THE-END') => start + 'k'.repeat(n - start.length - end.length) + end;

test('a block link that is too long says so and is never cut', () => {
  const stored = (raw: string) => wireBlock(blankBlock('text', { md: 'hi', href: raw })).href;
  const good = (raw: string, href = raw) => assert.deepEqual([linkFault(raw), stored(raw)], [null, href], raw.slice(0, 60));
  const bad = (raw: string, fault: string) => assert.deepEqual([linkFault(raw), cleanLink(raw), stored(raw)], [fault, null, ''], raw.slice(0, 60));
  for (const n of [LINK_MAX - 1, LINK_MAX]) {
    good(longLink(n));
    good(longLink(n, 'https://shop.example/#'));
    good(longLink(n, 'http://shop.example/a/'));
    good(`  ${longLink(n)}\n`, longLink(n));
    good(longLink(n - 8, 'shop.example/item?id='), longLink(n, 'https://shop.example/item?id='));
  }
  for (const n of [LINK_MAX + 1, 521, 5000, 200_000]) {
    bad(longLink(n), 'long');
    bad(longLink(n, 'https://shop.example/#'), 'long');
    bad(` ${longLink(n)} `, 'long');
    bad(longLink(n - 8, 'shop.example/item?id='), 'long');
    bad(longLink(n, 'ann@shop.example/'), 'start');
    bad(longLink(n, 'ftp://shop.example/'), 'start');
    bad(longLink(n, 'javascript:alert(1)//'), 'start');
    bad(longLink(n, 'https://ann:pw@shop.example/'), 'user');
  }
});

test('a block link is measured as it is written on the web', () => {
  const start = 'https://ja.example/';
  const most = Math.floor((LINK_MAX - start.length) / 9);
  for (const [sign, web] of [['あ', 9], ['م', 6], ['🐺', 12]] as const) {
    const fits = Math.floor((LINK_MAX - start.length) / web);
    assert.deepEqual([linkFault(start + sign.repeat(fits)), linkFault(start + sign.repeat(fits + 1))], [null, 'long'], sign);
  }
  assert.equal(cleanLink(start + 'あ'.repeat(most))?.length, start.length + most * 9);
  assert.equal(linkFault('https://日本語.example/'), null);
});

test('a block link whose coded site name does not decode is marked and saved as no link', () => {
  const broken = ['xn--a.example', 'xn--.example', 'xn---.example', 'xn--abc.example', 'xn--abc-.example', 'xn--0.pt', 'xn--a-ecp.ru', 'XN--A.example', 'shop.xn--55555555', 'xn--mnchen-3y.example', 'xn--mnchen-3ya.xn--a', `xn--${'9'.repeat(400)}.example`];
  for (const name of broken) {
    for (const raw of [name, `https://${name}/`, `http://${name}:8080/a?b#c`]) {
      assert.deepEqual([linkFault(raw), cleanLink(raw), wireBlock(blankBlock('text', { md: 'hi', href: raw })).href], ['site', null, ''], raw.slice(0, 60));
    }
  }
  const good = ['xn--mnchen-3ya.example', 'xn--wgv71a119e.example', 'xn--mgbh0fb.example', 'xn--ls8h.example', 'xn--zca.example', 'xn--mnchen-3ya.xn--wgv71a119e', 'xn--mnchen-3ya.example.', 'ab--c.example', 'xn-a.example'];
  for (const name of good) assert.deepEqual([linkFault(name), cleanLink(`https://${name}/a`)], [null, `https://${name}/a`], name);
  assert.equal(cleanLink('https://shop.example/xn--a?u=https://xn--a.example/'), 'https://shop.example/xn--a?u=https://xn--a.example/');
  for (const name of ['m\u00fcnchen', '\u65e5\u672c\u8a9e', '\u05d0\u05d1\u05d2', '\u{1f43a}', 'a'.repeat(40) + '\u00fc']) {
    const web = new URL(`https://${name}.example/`).href;
    assert.deepEqual([linkFault(web), cleanLink(web), cleanLink(`https://${name}.example/`)], [null, web, web], name);
  }
  assert.deepEqual(ownDrop('https://mnchen-3y.example/', 8, 'xn--'), { words: 'xn--', href: 'https://xn--mnchen-3y.example/', held: 'https://mnchen-3y.example/', faulty: true });
});

const typedLink = (raw: string) => {
  const [clean, shown] = [cleanLink(raw), shownLink(raw)];
  if (clean === null || !clean.includes('xn--')) assert.equal(shown, clean ?? raw, raw.slice(0, 60));
  if (clean !== null) assert.deepEqual([linkFault(shown), cleanLink(shown), shownLink(shown), shownLink(clean)], [null, clean, shown, shown], raw.slice(0, 60));
  const block = blankBlock('text', { md: 'hi', href: raw, held: heldLink(raw) });
  const saved = wireBlock(block).href;
  assert.deepEqual([withSentLink(block), block.href], [{ ...block, href: saved }, raw], raw.slice(0, 60));
  return [linkFault(raw), clean, saved];
};

test('a sign nobody sees in the start of a block link is left out, and the link is saved as it is seen', () => {
  const dropped = ['\t', '\n', '\r', '\u200b', '\u00ad', '\u2060', '\ufeff', '\ufe00', '\ufe0f', '\u{e0100}', '\u180b', '\u180e', '\u034f', '\u115f', '\u3164', '\u2061', '\u2063', '\u2064', '\u206a'];
  const refused = ['\u200c', '\u200d', '\u200e', '\u200f', '\u202a', '\u202c', '\u202e', '\u2066', '\u2069', '\u061c', '\u{e0020}', '\x01', '\x7f', '\x85'];
  const site = 'https://shop.example/';
  for (const sign of [...dropped, ...refused]) {
    const code = sign.codePointAt(0)!.toString(16);
    for (const raw of [`${sign}${site}`, `ht${sign}tps://shop.example/`, `https${sign}://shop.example/`, `https:${sign}//shop.example/`, `https:/${sign}/shop.example/`, `${sign} ${sign}h${sign}ttps${sign}:${sign}/${sign}/shop.example/`]) {
      assert.deepEqual(typedLink(raw), [null, site, site], `${code} at ${raw.indexOf(sign)}`);
    }
    assert.deepEqual(typedLink(`${sign}ftp://shop.example/`), ['start', null, ''], code);
    assert.deepEqual(typedLink(`${sign}https//shop.example/`), ['begin', null, ''], code);
    assert.deepEqual(typedLink(`${sign}https://ann@shop.example/`), ['user', null, ''], code);
  }
  for (const sign of dropped) for (const raw of [`https://${sign}shop.example/`, `https://sh${sign}op.example/`, `${sign}shop.example`]) assert.deepEqual(typedLink(raw), [null, site, site], raw);
  for (const sign of refused) for (const raw of [`https://${sign}shop.example/`, `https://sh${sign}op.example/`, `${sign}shop.example`]) assert.deepEqual(typedLink(raw), ['site', null, ''], raw);
  assert.equal(cleanLink(`${site}\u200b`), `${site}%E2%80%8B`);
  assert.deepEqual(typedLink('java\u200bscript:alert(1)'), ['start', null, '']);
});

test('a start of a block link that is typed wrong never becomes the site name', () => {
  const begin = [
    ['https//shop.example', 'http//shop.example', 'HTTPS//shop.example', 'https/shop.example', 'https\\\\shop.example', 'https/', 'https?a', 'https#a', 'https//ann@shop.example'],
    [';', '.', ',', '-', '_', "'", '"', '+', '=', '|', '\uff1a', '\u2236'].map((sign) => `https${sign}//shop.example`),
    ['https;shop.example/a', 'https,shop.example', 'https=shop.example', 'https:;shop.example/a', 'https:.shop.example', 'https;/shop.example', 'https:;//shop.example', 'https:.//shop.example', ';//shop.example', './/shop.example', '\uff48\uff54\uff54\uff50\uff53://shop.example'],
    ['htps//shop.example', 'ttp//shop.example', 'httpss//shop.example', 'ftp//shop.example', 'www//shop.example', 'www.https//shop.example', 'localhost//a'],
    ['"', '\u201c', '(', '<', '-', '\u2022', '\u{1f517}', 'url=', '1', '1.'].map((front) => `${front}https://shop.example`)
  ].flat();
  const twice = [
    ['https://https://shop.example', 'https:https://shop.example', 'http://https://shop.example', 'https://http://shop.example', 'https://https://https://shop.example', 'https://https://ann@shop.example'],
    ['https://https//shop.example', 'https://http//shop.example', 'https://https;//shop.example', 'https://https;shop.example', 'https//https://shop.example', 'https://https/shop.example', 'https://https/', 'https://https:8080/', 'https://www.https://shop.example', 'https://ftp://shop.example']
  ].flat();
  for (const raw of begin) assert.deepEqual(typedLink(raw), ['begin', null, ''], raw);
  for (const raw of twice) assert.deepEqual(typedLink(raw), ['twice', null, ''], raw);
  const told = { empty: ['https::/shop.example', 'https:://shop.example', '://shop.example'], space: ['https ://shop.example', 'https: //shop.example', 'https //shop.example'], long: [longLink(LINK_MAX + 1, 'https//shop.example/'), longLink(LINK_MAX + 1, 'https://https://shop.example/')], port: ['https://https:shop.example'] };
  for (const [fault, all] of Object.entries(told)) for (const raw of all) assert.deepEqual(typedLink(raw), [fault, null, ''], raw.slice(0, 60));
  for (const raw of ['https://web.example/https://shop.example', 'https://localhost//a', 'https://[::]/', 'https://[::1]//a', 'https://xn--fp8h/']) assert.deepEqual(typedLink(raw), [null, raw, raw], raw);
  for (const raw of ['shop\u3002example//a', 'shop\uff61example//a', 'shop\uff0eexample//a']) assert.deepEqual(typedLink(raw), [null, 'https://shop.example//a', 'https://shop.example//a'], raw);
  assert.equal(linkFault(`https://${'|'.repeat(200_000)}a/`), 'site');
});

test('a pair of quotes or brackets around a whole good block link is left out of the saved link', () => {
  const site = 'https://shop.example/';
  const pairs = ['""', "''", '``', '()', '[]', '{}', '<>', '\u201c\u201d', '\u2018\u2019', '\u201e\u201c', '\u201e\u201d', '\u201a\u2018', '\u201a\u2019', '\u201d\u201d', '\u2019\u2019', '\u00ab\u00bb', '\u00bb\u00ab', '\u2039\u203a', '\u203a\u2039', '\u300c\u300d', '\u300e\u300f', '\u3010\u3011', '\u300a\u300b', '\u3008\u3009', '\uff08\uff09', '\uff3b\uff3d', '\uff1c\uff1e', '\uff02\uff02'];
  for (const [open, close] of pairs) {
    for (const whole of ['https://shop.example', site, 'shop.example', ' https://shop.example ', '\u200bhttps://shop.example']) {
      for (const raw of [`${open}${whole}${close}`, ` \u200b${open}${whole}${close}\u200b `]) assert.deepEqual(typedLink(raw), [null, site, site], raw);
    }
    assert.deepEqual(typedLink(`${open}https://shop.example`), ['begin', null, ''], open);
    assert.deepEqual(typedLink(`${open}https//shop.example${close}`), ['begin', null, ''], open);
  }
  const kept = {
    '(https://moss.example/wiki/Fern_(plant))': 'https://moss.example/wiki/Fern_(plant)',
    'https://moss.example/wiki/Fern_(plant)': 'https://moss.example/wiki/Fern_(plant)',
    'https://moss.example/wiki/(plant)': 'https://moss.example/wiki/(plant)',
    'https://shop.example/"a"': 'https://shop.example/%22a%22',
    'https://shop.example/a)': 'https://shop.example/a)',
    '[::1]': 'https://[::1]/',
    '[::1]:80': 'https://[::1]:80/',
    '(https://[::1]/)': 'https://[::1]/',
    '[shop.example:8080]': 'https://shop.example:8080/',
    '("https://shop.example")': site,
    '(((https://shop.example)))': site,
    '("shop.example")': site,
    '"(shop.example)"': site,
    '("shop.example/a")': 'https://shop.example/a',
    '(shop.example/a)': 'https://shop.example/a',
    '(\u201cshop.example\u201d)': site,
    '\u201c(shop.example)\u201d': site,
    '[("shop.example")]': site,
    '("[::1]")': 'https://[::1]/',
    '("https://moss.example/wiki/Fern_(plant)")': 'https://moss.example/wiki/Fern_(plant)'
  };
  for (const [raw, href] of Object.entries(kept)) assert.deepEqual(typedLink(raw), [null, href, href], raw);
  const marked = {
    begin: ['(https://moss.example/wiki/Fern_(plant)', '(https://shop.example]', '"https://shop.example/"a"', '"https://shop.example",', 'url="https://shop.example"', '<https://shop.example|shop>', '"https://ann@shop.example"', '"ftp://shop.example"', '"https://"', '((((https://shop.example))))'],
    start: ['(mailto:ann@shop.example)'],
    port: ['"javascript:alert(1)"', '(data:text/html,hi)'],
    space: ['"my shop.example"', '( )', '(see https://shop.example)'],
    long: [`"${longLink(LINK_MAX + 1)}"`, '('.repeat(100_000) + 'a' + ')'.repeat(100_000)]
  };
  for (const [fault, all] of Object.entries(marked)) for (const raw of all) assert.deepEqual(typedLink(raw), [fault, null, ''], raw.slice(0, 60));
  const longest = longLink(LINK_MAX);
  assert.deepEqual(typedLink(`"${longest}"`), [null, longest, longest]);
  for (const raw of ['"shop.example"', '(shop.example/a)', '("shop.example")']) for (let n = 1; n <= raw.length; n += 1) assert.equal(linkFault(raw.slice(0, n)), n < raw.length ? 'site' : null, raw.slice(0, n));
  for (let n = 1; n <= 14; n += 1) assert.equal(linkFault('\u201cshop.example\u201d'.slice(0, n)), null);
});

test('a closing sign right behind the site name of a block link is left out of the saved link', () => {
  const closers = ['"', "'", '`', ')', ']', '}', '>', '\u201d', '\u2019', '\u201c', '\u2018', '\u00bb', '\u00ab', '\u203a', '\u2039', '\u300d', '\u300f', '\u3011', '\u300b', '\u3009', '\uff09', '\uff3d', '\uff1e', '\uff02'];
  for (const sign of closers) {
    for (const [site, href] of [['https://shop.example', 'https://shop.example/'], ['shop.example', 'https://shop.example/'], ['http://shop.example:8080', 'http://shop.example:8080/'], ['shop.example:8080', 'https://shop.example:8080/']] as const) {
      assert.deepEqual(typedLink(site + sign), [null, href, href], site + sign);
      assert.deepEqual(typedLink(` ${site}${sign}\u200b `), [null, href, href], site + sign);
    }
  }
  const good = {
    'https://shop.example")': 'https://shop.example/',
    'https://shop.example\u201d)': 'https://shop.example/',
    'https://shop.example)))': 'https://shop.example/',
    '"https://shop.example)"': 'https://shop.example/',
    'https://[::1])': 'https://[::1]/',
    'https://[::1]': 'https://[::1]/',
    'shop.example.)': 'https://shop.example./',
    'https://shop.example/a)': 'https://shop.example/a)',
    'https://shop.example/)': 'https://shop.example/)',
    'https://shop.example?a)': 'https://shop.example/?a)',
    'https://moss.example/wiki/Fern_(plant)': 'https://moss.example/wiki/Fern_(plant)'
  };
  for (const [raw, href] of Object.entries(good)) assert.deepEqual(typedLink(raw), [null, href, href], raw);
  for (const raw of ['https://shop.example)/', 'https://shop.example)/a', 'https://shop.example)?a', 'https://shop.example),', 'https://shop.example).', 'https://shop.example))))', '((((shop.example))))', 'https://)']) assert.deepEqual(typedLink(raw), ['site', null, ''], raw);
  for (const raw of ['https)', '(https://shop.example', '"https://shop.example']) assert.deepEqual(typedLink(raw), ['begin', null, ''], raw);
  assert.deepEqual(typedLink('https://shop.example:8080)/'), ['port', null, '']);
});

test('a block link whose site name holds a sign no site can have is marked, and stays where it was saved before', () => {
  for (const sign of '!"$&\'()*+,;=`{}~') {
    for (const raw of [`https://sh${sign}op.example/`, `http://${sign}shop.example/a`, `sh${sign}op.example/a`]) assert.deepEqual(typedLink(raw), ['site', null, ''], raw);
    const old = `https://sh${sign}op.example/a`;
    assert.equal(wireBlock(blankBlock('text', { md: 'hi', href: old })).href, old);
    assert.equal(heldLink(`${old}b`), '');
  }
  for (const raw of ['""', '()', '"', ')', '"shop.example', '(shop.example', '(shop.example)/wiki_(plant)', '*.shop.example', 'https://shop.example,', 'shop.example!', 'https://sh%21op.example/', 'https://sh\uff0cop.example/']) assert.deepEqual(typedLink(raw), ['site', null, ''], raw);
  for (const old of ['https://shop.example)/', 'https://shop.example"/', 'https://"shop.example"/']) {
    assert.deepEqual([linkFault(old), wireBlock(blankBlock('text', { md: 'hi', href: old })).href, ownDrop(old, old.length, 'moss')?.held], ['site', old, old], old);
  }
  const sites = { 'shop_a.example': 'shop_a.example', '_a.shop.example': '_a.shop.example', 'my-shop.example': 'my-shop.example', 'shop.example.': 'shop.example.', localhost: 'localhost', '1.2.3.4': '1.2.3.4', '2130706433': '127.0.0.1', '[::ffff:1.2.3.4]': '[::ffff:102:304]', 'm\u00fcnchen.example': 'xn--mnchen-3ya.example', '\u{1f43a}.example': 'xn--fp8h.example' };
  for (const [name, host] of Object.entries(sites)) assert.deepEqual(typedLink(`https://${name}/`), [null, `https://${host}/`, `https://${host}/`], name);
});

test('a block link that was left shows the address that is saved, and a marked one what was typed', () => {
  const site = 'https://shop.example/';
  const rows = {
    'https://shop.example)': site,
    '"https://shop.example"': site,
    '(shop.example)': site,
    '\u200bhttps://shop.example/': site,
    'ht\u00adtps://shop.example/': site,
    'shop.example': site,
    'shop.example:8080/a': 'https://shop.example:8080/a',
    'https://shop.example': site,
    'HTTPS://Shop.Example/A': 'https://shop.example/A',
    'https://shop.example/a b': 'https://shop.example/a%20b',
    '  ': ''
  };
  for (const [raw, shown] of Object.entries(rows)) {
    typedLink(raw);
    const saved = wireBlock(blankBlock('text', { md: 'hi', href: raw })).href;
    assert.deepEqual([shownLink(raw), saved], [shown, shown], raw);
  }
  for (const raw of ['https://shop.example)/a', 'https//shop.example', '"https://shop.example', 'https://sh,op.example/ ', 'ftp://shop.example', longLink(LINK_MAX + 1)]) assert.equal(shownLink(raw), raw);
  for (const old of ['https://https//shop.example/', 'https://shop.example)/']) assert.equal(shownLink(old), old);
});

test('a block link that was left shows its site name in letters and saves the coded one', () => {
  const rows = [
    ['m\u00fcnchen.example', 'm\u00fcnchen.example', 'xn--mnchen-3ya.example'],
    ['M\u00dcNCHEN.example', 'm\u00fcnchen.example', 'xn--mnchen-3ya.example'],
    ['mu\u0308nchen.example', 'm\u00fcnchen.example', 'xn--mnchen-3ya.example'],
    ['xn--mnchen-3ya.example', 'm\u00fcnchen.example', 'xn--mnchen-3ya.example'],
    ['XN--MNCHEN-3YA.example', 'm\u00fcnchen.example', 'xn--mnchen-3ya.example'],
    ['stra\u00dfe.example', 'stra\u00dfe.example', 'xn--strae-oqa.example'],
    ['\u65e5\u672c\u8a9e.example', '\u65e5\u672c\u8a9e.example', 'xn--wgv71a119e.example'],
    ['\u043c\u043e\u0441\u043a\u0432\u0430.example', '\u043c\u043e\u0441\u043a\u0432\u0430.example', 'xn--80adxhks.example'],
    ['\u03b5\u03bb\u03bb\u03ac\u03b4\u03b1.example', '\u03b5\u03bb\u03bb\u03ac\u03b4\u03b1.example', 'xn--hxakic4aa.example'],
    ['\u{1f43a}.example', '\u{1f43a}.example', 'xn--fp8h.example'],
    ['sh\u201dop.example', 'sh\u201dop.example', 'xn--shop-hb7a.example'],
    ['sh\u043ep.example', 'xn--shp-ted.example', 'xn--shp-ted.example'],
    ['sh\u03bfp.example', 'xn--shp-bzc.example', 'xn--shp-bzc.example'],
    ['m\u00fcnchen.sh\u043ep.example', 'm\u00fcnchen.xn--shp-ted.example', 'xn--mnchen-3ya.xn--shp-ted.example'],
    ['\u0646\u0627\u0645\u0647\u200c\u0627\u06cc.example', '\u0646\u0627\u0645\u0647\u200c\u0627\u06cc.example', 'xn--mgba3gch31f060k.example'],
    ['\u043c\u043e\u0441\u043a\u0432\u0430.shop.example', '\u043c\u043e\u0441\u043a\u0432\u0430.shop.example', 'xn--80adxhks.shop.example']
  ] as const;
  for (const [typed, name, host] of rows) {
    for (const [before, behind, end] of [['', '', '/'], ['https://', ')', '/'], ['http://', ':8080/a b?m\u00fc#xn--a', ':8080/a%20b?m%C3%BC#xn--a']] as const) {
      const raw = before + typed + behind;
      const start = before === 'http://' ? before : 'https://';
      typedLink(raw);
      assert.deepEqual([shownLink(raw), cleanLink(raw), cleanLink(shownLink(raw))], [start + name + end, start + host + end, start + host + end], raw);
    }
    const old = blankBlock('text', { md: 'hi', href: `https://${host}/` });
    assert.deepEqual([shownLink(old.href), wireBlock(old).href], [`https://${name}/`, old.href], host);
  }
});

test('the preview gets the link a save sends, and an unchanged block stays the same one', () => {
  const lead = (href: string, held?: string) => {
    const block = blankBlock('text', { md: 'hi', href, held });
    return [withSentLink(block).href, withSentLink(block) === block];
  };
  const site = 'https://shop.example/';
  assert.deepEqual([lead(''), lead(site), lead('shop.example')], [['', true], [site, true], [site, false]]);
  assert.deepEqual([lead('https//shop.example', site), lead('https//shop.example', ''), lead('https//shop.example')], [[site, false], ['', false], ['', false]]);
  assert.deepEqual([lead('https://https//shop.example/'), lead('https://shop.example)/')], [['https://https//shop.example/', true], ['https://shop.example)/', true]]);
});

test('a start alone is a link with no site, and a start behind a start is marked with and without its last slash', () => {
  for (const raw of ['https', 'http', 'https:', 'http:', 'https:/', 'https://', 'http://', 'HTTPS', ' https ', '\u200bhttp', '\uff48\uff54\uff54\uff50\uff53', '//https', '@https']) assert.deepEqual([typedLink(raw), shownLink(raw)], [['empty', null, ''], raw], raw);
  for (const raw of ['https://https', 'https://http', 'http://https', 'http://http', 'https:https', 'https:@https']) {
    for (const whole of [raw, `${raw}/`]) assert.deepEqual([typedLink(whole), shownLink(whole)], [['twice', null, ''], whole], whole);
  }
  for (const old of ['https://https/', 'http://https/', 'https://http/', 'http://http/']) {
    const block = blankBlock('text', { md: 'hi', href: old });
    assert.deepEqual([linkFault(old), shownLink(old), wireBlock(block).href, withSentLink(block) === block, heldLink(`${old}a`)], ['twice', old, old, true, ''], old);
  }
  assert.deepEqual([wireBlock(blankBlock('text', { md: 'hi', href: 'https', held: heldLink('https') })).href, heldLink('https', 'https://shop.example/')], ['', 'https://shop.example/']);
});

test('every text the page writes into the link field reads back with the same mark and the same address', () => {
  const parts = ['https', 'http', 'https:', 'https://', 'http://', 'shop', '.example', '.', '-', '_', '/', '//', '?', '#', ':', '8080', '@', '"', ')', ';', '%', ' ', '\u200b', '\uff48ttps', '\u3002', '\u00b7', 'l', '.cat', '\u30fb', '\u30a2', '\u2215', '\u{1f43a}', '\\', '\u03b8', '\u00fe', '\u0259', '.is', '\u0e01', '\u30fc', '\u30fd', '\u4e00', '\u0301', '\u0130', '\u3099'];
  const wrong: string[] = [];
  const look = (raw: string, more: number) => {
    const [clean, shown] = [cleanLink(raw), shownLink(raw)];
    const again = clean === null ? shown === raw : linkFault(shown) === null && cleanLink(shown) === clean && shownLink(shown) === shown;
    if (!again) wrong.push(`${raw} => ${shown}`);
    if (more) for (const part of parts) look(raw + part, more - 1);
  };
  look('', 3);
  assert.deepEqual(wrong.slice(0, 20), []);
});

test('a site name with a sign that reads as a part of an address stays coded', () => {
  const coded = (name: string) => {
    const web = new URL(`https://${name}.example/`).href;
    for (const raw of [`${name}.example`, web]) {
      typedLink(raw);
      assert.deepEqual([shownLink(raw), cleanLink(raw)], [web, web], name);
    }
  };
  const signs = {
    slash: '\u2215\u2044\u29f8\u2571\u2041\u27cb\u1735\u31d3',
    backslash: '\u2216\u2572\u27cd\u29f5\u29f9',
    colon: '\ua789\u02d0\u02f8\u2236\u205a\u0589',
    question: '\u0294\u0242\u2e2e',
    hash: '\u266f\u2317\u29e3',
    percent: '\u2030\u2052',
    exclamation: '\u01c3',
    stop: '\ua60e\u166e',
    middleDot: '\u00b7\u30fb\u2027\u2219\u22c5\u2022',
    strokeOver: '\u0335\u0336\u0337\u0338\u20d2'
  };
  for (const all of Object.values(signs)) for (const sign of all) coded(`ab${sign}cd`);
  for (const name of ['ab\u30cecd', 'ab\u0903', 'ab\u06f0cd', 'ab\u13aecd', 'l\u00b7a', 'a\u00b7l', 'l\u00b7', '\u00b7l', 'l\u00b7l\u00b7a', 'l\u00b7l', 'col\u00b7lecci\u00f3', '\u30a2\u30fbb', 'a\u30fb\u30a4', '\u30fb\u30a2', '\u30a2\u30fb', '\u30a2\u30fb\u30fb\u30a4', '\ud55c\u30fb\u30a2', '\u30a2\u30fb1', '\u043c\u2215\u043e', '\u65e5\u2215\u672c', '\u05d0\u05c3\u05d1', '\u0628\u061f\u0628', '\u0628\u06d4\u0628', '\u0628\u066a\u0628', 'ab\u00bdcd']) coded(name);
  assert.equal(shownLink('xn--ab-6bv.example'), 'https://xn--ab-6bv.example/');
  const letters = ['\u30a2\u30fb\u30a4', '\u30b3\u30fc\u30d2\u30fc\u30fb\u30df\u30eb\u30af', '\u4eba\u3005\u30fb\u6728', '\u65e5\u30fb\u672c', '\u30ce\u30fc\u30c8', 'b6\u30ce\u30fc\u30c8', '\u0926\u0941\u0903\u0916', '\u0628\u06f0\u06f1', '\u13ae\u13a0', '\u{1f43a}', 'sh\u201dop', 'ab\u2757cd'];
  for (const name of letters) assert.equal(shownLink(new URL(`https://${name}.example/`).href), `https://${name}.example/`, name);
  for (const name of ['col\u00b7lecci\u00f3.cat', 'www.col\u00b7lecci\u00f3.cat', 'l\u00b7l.moss.cat']) {
    const web = new URL(`https://${name}/`).href;
    for (const raw of [name, web]) {
      typedLink(raw);
      assert.deepEqual([shownLink(raw), cleanLink(raw)], [`https://${name}/`, web], name);
    }
  }
  for (const sign of '\u30ce\u30bd\u30be\u30f3\u4e36\u4e3f\u4e40\u4e41') {
    for (const name of [`ab${sign}cd`, `ab${sign}`, `${sign}cd`, sign, `1${sign}-2`]) coded(name);
    const stroke = sign === '\u4e36';
    const beside = [`ab\u30ab${sign}cd`, `ab${sign}\u30abcd`];
    const long = `b6${sign}\u30fc\u30c8`;
    for (const name of [...(stroke ? beside : []), ...(/\p{Script=Han}/u.test(sign) ? [long] : [])]) coded(name);
    for (const name of [`\u65e5${sign}`, ...(stroke ? [] : beside), ...(/\p{Script=Katakana}/u.test(sign) ? [long] : [])]) assert.equal(shownLink(new URL(`https://${name}.example/`).href), `https://${name}.example/`, name);
  }
  for (const name of ['a\u00b7l.cat', '\u00b7l.cat', 'l\u00b7.cat', 'l\u00b7l.cat.example', 'l\u00b7l.mycat', 'l\u00b7l.cat.']) assert.equal(shownLink(name), new URL(`https://${name}/`).href, name);
  assert.equal(shownLink('m\u00fcnchen.a\u2215b.example'), `https://m\u00fcnchen.xn--ab-6bv.example/`);
});

test('a site name that looks like another one stays coded, as in chrome', () => {
  const looksLike = {
    digits: ['\u0968\u09ea', '\u0437\u0437', '1\u0437', '\u03b8', '\u0577\u0577', '4\u4e29'],
    latinOfOneCountry: ['\u00feing', 'la\u00f0y', 'l\u0259ng', 'a\u00fe\u65e5', '\u00feing.is.shop'],
    twoAlphabets: ['a\u0e01b', '\u03b1\u0436', 'a\u13a0', 'a\u10d0', '\ud55c\u30a2', '\u304b\u3105', '\u0e01\u1781\u03bb', '\uab70\u2c81', '\ud55c\u3105'],
    outOfPlace: ['a\u30fc', '\u30fc\u30a2', '\u65e5\u30fc', '\u30fd\u30a2', '\u65e5\u30fd', 'a\u30fe', '\u30ab\u3078\u30ab', '\u304b\u30d8\u304b', '\u4e00b', 'b\u4e00', '1\u4e00b', '\u5de5x', 'x\u4e03', 'a\u4e36\u30ab'],
    accents: ['\u0915\u0301', '\u65e5\u0301', '\u30a2\u0301', '\u0131\u0301', 'i\u0307stanbul', '\u0130stanbul', 'j\u0307a', 'a\u30a2\u3099\u30a2']
  };
  for (const names of Object.values(looksLike)) {
    for (const name of names) {
      const web = new URL(`https://${name}.example/`).href;
      for (const raw of [`${name}.example`, web]) {
        typedLink(raw);
        assert.deepEqual([shownLink(raw), cleanLink(raw)], [web, web], name);
      }
    }
  }
  const letters = ['\u00feing.is', 'la\u00f0y.fo', 'l\u0259ng.az', '\u00fe.example', '\u0259.example', '\u03b8\u03b1.example', '\u0437-1.example', '2024.example', '\u0441\u0430\u0445\u043e.example', '\u0585\u057d\u0578.example', '\u0138a.example', '\u00e9\u65e5\u672c.example', '\u00fc\u30ab.example', 'a\u{1f4a7}.example', 'a\u65e5.example', 'a\u304b\u30ab\u65e5.example', 'a\u3105\u65e5.example', 'a\ud55c\u65e5.example', '\u30a2\u30fd.example', '\u30ab\u30fe.example', 'a\u30ab\u30fc.example', '\u3078\u3078.example', '\u30ab\u30d8\u30ab.example', '\u30ab\u3078\u304b.example', 'b\u65e5\u4e00.example', '\u4e00.example', '\u5341\u65e5.example', '\u4e8c1.example', '\u30a2\u3099\u30a4.example', 'b\u0301c.example', '\u0436\u0301.example', 'istanbul.example', 'a\u01f9.example', '\u{11107}\u09e7.example', '\u{1108d}\u0967.example', '\u0936\u092c\u094d\u0926\u0964.example', '\u13a0\u13a1.example'];
  for (const host of letters) {
    const web = new URL(`https://${host}/`).href;
    for (const raw of [host, web]) {
      typedLink(raw);
      assert.deepEqual([shownLink(raw), cleanLink(raw)], [`https://${host}/`, web], host);
    }
  }
  assert.equal(shownLink('\u00fe\u00edng.is.'), 'https://xn--ng-mja1e.is./');
});

test('a coded site name is read as its standard says', () => {
  const samples = {
    egbpdaj6bu4bxfgehfvwxn: '\u0644\u064a\u0647\u0645\u0627\u0628\u062a\u0643\u0644\u0645\u0648\u0634\u0639\u0631\u0628\u064a\u061f',
    ihqwcrb4cv8a8dqg056pqjye: '\u4ed6\u4eec\u4e3a\u4ec0\u4e48\u4e0d\u8bf4\u4e2d\u6587',
    ihqwctvzc91f659drss3x8bo0yb: '\u4ed6\u5011\u7232\u4ec0\u9ebd\u4e0d\u8aaa\u4e2d\u6587',
    n8jok5ay5dzabd5bym9f0cm5685rrjetr6pdxa: '\u306a\u305c\u307f\u3093\u306a\u65e5\u672c\u8a9e\u3092\u8a71\u3057\u3066\u304f\u308c\u306a\u3044\u306e\u304b',
    b1abfaaepdrnnbgefbadotcwatmq2g4l: '\u043f\u043e\u0447\u0435\u043c\u0443\u0436\u0435\u043e\u043d\u0438\u043d\u0435\u0433\u043e\u0432\u043e\u0440\u044f\u0442\u043f\u043e\u0440\u0443\u0441\u0441\u043a\u0438',
    '2-u9tlzr9756bt3uc0v': '\u3072\u3068\u3064\u5c4b\u6839\u306e\u4e0b2',
    'de-jg4avhby1noc0d': '\u30d1\u30d5\u30a3\u30fcde\u30eb\u30f3\u30d0',
    d9juau41awczczp: '\u305d\u306e\u30b9\u30d4\u30fc\u30c9\u3067',
    '-> $1.00 <--': '-> $1.00 <-'
  };
  for (const [code, name] of Object.entries(samples)) assert.equal(decoded(code), name, code);
  assert.deepEqual(['shop.example', '[::1]', 'xn--a.example', 'a.xn--shp-ted'].map(inLetters), ['shop.example', '[::1]', 'xn--a.example', 'a.xn--shp-ted']);
  assert.deepEqual(['xn--shop-y76a.example', 'xn--mgba3gch31f060k.example'].map(inLetters), ['xn--shop-y76a.example', '\u0646\u0627\u0645\u0647\u200c\u0627\u06cc.example']);
});

test('no letter on the way of a right block link is marked, but for the empty site name', () => {
  for (const whole of ['https://shop.example/a', 'http://shop.example', 'shop.example:8080/page', 'https.example/a', 'https-shop.example/a', 'https://https.example/a', 'https://http-shop.example/a', 'www.shop.example/a//b']) {
    for (let n = 1; n <= whole.length; n += 1) {
      const raw = whole.slice(0, n);
      assert.equal(linkFault(raw), raw === 'https://https' || raw === 'https://http' ? 'twice' : /^https?(?::\/{0,2})?$/.test(raw) ? 'empty' : null, raw);
    }
  }
});

test('a page that was saved with the start as the site name keeps that link until it is changed', () => {
  for (const [old, fault] of [['https://https//shop.example/', 'twice'], ['https://https;//shop.example', 'twice'], ['http://https//shop.example', 'twice'], ['https://xn--https-uj6b//shop.example', null], ['https://ftp//shop.example', null], ['https://;//shop.example', 'begin']] as const) {
    const block = blankBlock('text', { md: 'hi', href: old });
    assert.deepEqual([linkFault(old), wireBlock(block).href, wireBlock(wireBlock(block)).href], [fault, old, old], old);
  }
  const old = 'https://https//shop.example/';
  const changed = (href: string) => wireBlock(blankBlock('text', { md: 'hi', href, held: heldLink(href) })).href;
  assert.equal(ownDrop(old, old.length, 'moss')?.held, old);
  assert.equal(ownDrop(old, old.length, 'moss', '')?.held, '');
  assert.deepEqual([changed(`${old}a`), changed(''), changed('https://shop.example/')], ['', '', 'https://shop.example/']);
  assert.equal(wireBlock(blankBlock('text', { md: 'hi', href: 'https://https//shop.example/a^b' })).href, 'https://https//shop.example/a%5Eb');
  assert.equal(wireBlock(blankBlock('text', { md: 'hi', href: old, held: 'https://fern.example/' })).href, 'https://fern.example/');
});

test('a block link that cannot be an address keeps its own words', () => {
  for (const raw of ['', '   ', 'kit.co/wolf', 'http://kit.co']) assert.equal(linkFault(raw), null, raw);
  const why = {
    start: ['ftp://x.example', 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,hi', 'VBScript:x', 'file:///a', 'mailto:ann@shop.example', 'shop.example://page', 'com.fern.app://open', 'see:https://shop.example', 'www.https://shop.example', 'htps://shop.example', 'localhost:3000', 'ann@shop.example', '//ann@shop.example', 'ann@my shop.example', 'ann@xn--a.example'],
    user: ['https://ann:pw@shop.example/', 'https://ann@x.example', 'https://:pw@shop.example/', 'https://ann:pw@my shop.example:99999/', 'https:\\\\ann@shop.example', 'HTTPS://ann@shop.example/', 'https:/ann@shop.example', 'https:ann@shop.example'],
    port: ['https://shop.example:99999/', 'https://shop.example:65536', 'http://shop.example:x/', 'https://shop.example:-1/', 'https://[::1]:99999/', 'https://shop.example: 80/', 'https://shop.example:80 /', 'https://shop.example: 99999/', 'https://shop.example:80:80/', 'https://[::1]:80:80/', 'https://my shop.example:99999/', 'https://::1/', '1.2.3.4:99999', 'shop.example:99999', 'shop.example:x'],
    space: ['my shop.example', 'https://my shop.example/', 'https://my%20shop.example/', 'https://my\u00a0shop.example/', 'https://my\u2003shop.example/', 'https://my shop.example:80/'],
    empty: ['https://', 'https:///', 'https://?a', 'http://', 'https:', 'https://:80/', 'https://@/'],
    site: ['xn--a.example', '1.2.3.999', 'https://1.2.3.999/', 'https://a|b.example/', 'https://[::1/', 'https://xn--a.example/', 'https://shop%09.example/', 'https://shop%0A.example/', 'https://shop%0D.example/']
  };
  for (const [fault, all] of Object.entries(why)) for (const raw of all) assert.deepEqual([linkFault(raw), cleanLink(raw)], [fault, null], raw);
  const clear = [
    ['https://shop.example:65535/', 'https://@shop.example/', 'https://:@shop.example/', 'https://shop.example:/', 'https://[::1]:80/', 'https://shop.example/a b@c:99999'],
    ['https://shop.example/?to=ann@shop.example', 'https://shop.example?ann@fern.example', 'https://shop.example/#ann@fern.example', 'https://shop.example#ann@fern.example'],
    ['//shop.example', 'https:shop.example', 'HTTPS://shop.example/', 'https:\\\\shop.example', 'https:////shop.example/', 'https://shop\n.example/', 'https://shop\u3002example/', 'https://shop\uff0eexample/', '\u00a0https://shop.example/\u00a0']
  ].flat();
  for (const raw of clear) assert.equal(linkFault(raw), null, raw);
  assert.equal(cleanLink('//shop.example'), 'https://shop.example/');
  assert.deepEqual(['shop.example:8080', 'shop.example:8080/page', 'shop.example:/page', '\u200bshop.example:8080'].map(typedLink), ['https://shop.example:8080/', 'https://shop.example:8080/page', 'https://shop.example/page', 'https://shop.example:8080/'].map((href) => [null, href, href]));
  assert.equal(httpUrl(longLink(LINK_MAX)), longLink(LINK_MAX));
  assert.equal(httpUrl(longLink(LINK_MAX + 1)), null);
});

test('wire blocks drop html and bad links', () => {
  const b = blankBlock('text', {
    html: '<p>x</p>',
    href: 'javascript:alert(1)'
  });
  const w = wireBlock(b);
  assert.equal('html' in w, false);
  assert.equal(w.href, '');
});

test('ids fit the server rule', () => {
  for (let i = 0; i < 50; i++) assert.match(newId(), /^b[a-z0-9]{10}$/);
});

test('moving keeps every block', () => {
  assert.deepEqual(moved(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
  assert.deepEqual(moved(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(moved(['a', 'b'], 5, 0), ['a', 'b']);
});

test('blank blocks stay off the viewer page', () => {
  assert.equal(isBlank(blankBlock('text'), 0), true);
  assert.equal(isBlank(blankBlock('text', { md: 'hi' }), 0), false);
  assert.equal(isBlank(blankBlock('socials'), 0), true);
  assert.equal(isBlank(blankBlock('socials'), 2), false);
  assert.equal(isBlank(blankBlock('image'), 0), true);
  assert.equal(blockWord(blankBlock('text', { md: '### hi there' })), 'text · hi there');
  assert.equal(blockWord(blankBlock('text', { md: '\\_\\_init__ and *this*' })), 'text · __init and this');
  assert.equal(blockWord(blankBlock('text', { md: '¯\\\\\\_(ツ)\\_/¯ C:\\\\_old' })), 'text · ¯\\_(ツ)_/¯ C:\\old');
  assert.equal(kindWord('socials'), 'socials');
  assert.equal(kindWord('image'), 'media');
  assert.equal(blankBlock('image').kind, 'image');
});

test('an image block has no caption, even an old saved one', () => {
  assert.equal(blockWord(blankBlock('image', { file: 3, title: 'my desk' })), 'media');
  assert.equal(blockWord(blankBlock('socials', { title: 'find me' })), 'socials · find me');
});

test('colors are #rrggbb in lowercase or nothing', () => {
  assert.equal(cleanHex('#FF00AA'), '#ff00aa');
  assert.equal(cleanHex(' 1fa58c '), '#1fa58c');
  for (const bad of ['', '#fff', 'red', '#12345g', '#1234567', 'url(x)']) assert.equal(cleanHex(bad), null);
  for (const hex of ['#000000', '#ffffff', '#5b3ea6', '#1fa58c', '#c4772b', '#ff0000', '#00ff00', '#0000ff', '#808080']) assert.equal(hsvToHex(hexToHsv(hex)), hex);
  assert.deepEqual(hexToHsv('#ff0000'), { h: 0, s: 1, v: 1 });
  assert.equal(hsvToHex({ h: 120, s: 1, v: 1 }), '#00ff00');
  assert.equal(inkOn('#ffffff'), '#000000');
  assert.equal(inkOn('#0d1530'), '#ffffff');
});

test('a block on the wire carries only good colors', () => {
  const b = wireBlock(blankBlock('heading', { accent: '#ABCDEF', paint: 'nope', ink: '#ffffff', from: '#0D1530', to: '#fff' }));
  assert.deepEqual([b.accent, b.paint, b.ink, b.edge, b.tint, b.from, b.to], ['#abcdef', '', '#ffffff', '', '', '#0d1530', '']);
});

test('a border color can be see through', () => {
  assert.equal(cleanColor('#123ABC', true), '#123abc');
  assert.equal(cleanColor('123abc80', true), '#123abc80');
  assert.equal(cleanColor(' #123ABC80 ', true), '#123abc80');
  assert.equal(cleanColor('#123abcff', true), '#123abc');
  assert.equal(cleanColor('#123abc00', true), 'transparent');
  assert.equal(cleanColor(' Transparent ', true), 'transparent');
  for (const bad of ['', '#fff', 'red', '#123abc8', '#123abc800', '#12345g80', 'none']) assert.equal(cleanColor(bad, true), null);
  assert.equal(cleanColor('#123abc80'), null);
  assert.equal(cleanColor('transparent'), null);
  assert.equal(cleanColor('#123ABC'), '#123abc');
  assert.deepEqual(splitColor('#123abc'), { hex: '#123abc', alpha: 100 });
  assert.deepEqual(splitColor('#123ABC80'), { hex: '#123abc', alpha: 50 });
  assert.deepEqual(splitColor('#123abcff'), { hex: '#123abc', alpha: 100 });
  assert.deepEqual(splitColor('#123abc00'), { hex: '#123abc', alpha: 0 });
  assert.deepEqual(splitColor('#123abc01'), { hex: '#123abc', alpha: 1 });
  assert.deepEqual(splitColor('#123abcfe'), { hex: '#123abc', alpha: 99 });
  assert.deepEqual(splitColor('transparent'), { hex: '', alpha: 0 });
  assert.equal(splitColor('#123abc8'), null);
  assert.equal(joinColor('#123abc', 100), '#123abc');
  assert.equal(joinColor('#123abc', 50), '#123abc80');
  assert.equal(joinColor('#123abc', 0), 'transparent');
  assert.equal(colorText('#123abc', 100), '#123abc');
  assert.equal(colorText('#123abc', 0), '#123abc00');
  for (let a = 0; a <= 100; a += 1) {
    const s = splitColor(colorText('#123abc', a));
    assert.deepEqual(s, { hex: '#123abc', alpha: a });
    assert.equal(cleanColor(joinColor('#123abc', a), true), joinColor('#123abc', a));
  }
  const w = wireBlock(blankBlock('text', { edge: '#123ABC80', paint: '#123abc80', ink: 'transparent' }));
  assert.deepEqual([w.edge, w.paint, w.ink], ['#123abc80', '', '']);
  assert.equal(wireBlock(blankBlock('text', { edge: 'TRANSPARENT' })).edge, 'transparent');
  assert.equal(wireBlock(blankBlock('text', { edge: '#123abc00' })).edge, 'transparent');
  assert.equal(wireBlock(blankBlock('text', { edge: '#123abcff' })).edge, '#123abc');
});

test('a see through border keeps its width', () => {
  const card = blankBlock('text', { fill: 'card', edge: 'transparent' });
  const style = blockStyle(card, true, true);
  assert.equal(style.borderColor, 'transparent');
  assert.equal(
    Object.keys(style).some((k) => /^border(Width|Style)?$|^border.*Width$/.test(k)),
    false
  );
  assert.equal(blockStyle(blankBlock('text', { edge: '#123abc80' }), true, true).borderColor, '#123abc80');
  assert.equal(blockStyle(card, false, true).borderColor, undefined);
  const view = aboutSrc('BlockView.tsx');
  assert.match(view, /const CARD = 'rounded-card border /);
  assert.match(view, /style: blockStyle\(b, boxed, paint\)/);
});

const at = (id: string, col: number, row: number, w: number, h: number) => blankBlock('socials', { id, col, row, w, h });
const rect = (b: { col: number; row: number; w: number; h: number }) => [b.col, b.row, b.w, b.h];

const L = 10;

test('the grid constants match the server', () => {
  const rs = fs.readFileSync(path.join(import.meta.dirname, '../../api/src/about_blocks.rs'), 'utf8');
  const num = (name: string) => Number(new RegExp(`const ${name}: i64 = (\\d+);`).exec(rs)?.[1]);
  for (const cols of Object.values(GRID_PRESETS)) {
    assert.equal(Math.floor((num('ROWS_MAX') * cols) / num('SCALE_COLS')), rowsMax(cols));
    assert.equal(Math.floor((num('H_MAX') * cols) / num('SCALE_COLS')), hMax(cols));
  }
  const presets = /GRID_PRESETS: \[\(&str, i64\); 3\] = \[(.*)\];/.exec(rs)?.[1] ?? '';
  const theirs = Object.fromEntries([...presets.matchAll(/\("(\w+)", (\d+)\)/g)].map((m) => [m[1], Number(m[2])]));
  assert.deepEqual(theirs, { ...GRID_PRESETS });
  assert.equal(NEW_COLS, GRID_PRESETS.normal);
});

test('the caps scale with the columns', () => {
  assert.deepEqual([rowsMax(L), hMax(L)], [100, 20]);
  assert.deepEqual([rowsMax(GRID_PRESETS.large), hMax(GRID_PRESETS.large)], [320, 64]);
  assert.deepEqual([rowsMax(GRID_PRESETS.small), hMax(GRID_PRESETS.small)], [80, 16]);
  assert.equal(onGrid({ col: 30, row: 1, w: 3, h: 1 }, GRID_PRESETS.large), true);
  assert.equal(onGrid({ col: 31, row: 1, w: 3, h: 1 }, GRID_PRESETS.large), false);
  assert.equal(onGrid({ col: 1, row: 318, w: 1, h: 3 }, GRID_PRESETS.large), true);
  assert.equal(onGrid({ col: 1, row: 79, w: 1, h: 3 }, GRID_PRESETS.small), false);
  assert.equal(onGrid({ col: 1, row: 1, w: 1, h: 64 }, GRID_PRESETS.large), true);
  assert.equal(onGrid({ col: 1, row: 1, w: 1, h: 21 }, L), false);
  assert.equal(editRows([], GRID_PRESETS.large), 10);
  assert.equal(editRows([at('z', 1, 300, 1, 3)], GRID_PRESETS.large), 312);
  assert.equal(editRows([at('z', 1, 315, 1, 3)], GRID_PRESETS.large), 320);
});

test('presets are named, and anything else reads as the normal grid', () => {
  assert.equal(presetOf(GRID_PRESETS.small), 'small');
  assert.equal(presetOf(GRID_PRESETS.normal), 'normal');
  assert.equal(presetOf(GRID_PRESETS.large), 'large');
  assert.equal(presetOf(10), null);
  assert.equal(colsOf(GRID_PRESETS.large), GRID_PRESETS.large);
  for (const bad of [undefined, null, 0, 10, 12, '16']) assert.equal(colsOf(bad), NEW_COLS);
  assert.equal(withCols({ blocks: [] } as unknown as Parameters<typeof withCols>[0]).cols, NEW_COLS);
  assert.equal(starterBlock('text', GRID_PRESETS.large).w, GRID_PRESETS.large);
});

test('the gap tightens on the large grid and cells stay square', () => {
  assert.equal(gapFor(GRID_PRESETS.small), 8);
  assert.equal(gapFor(GRID_PRESETS.normal), 8);
  assert.equal(gapFor(L), 8);
  assert.equal(gapFor(GRID_PRESETS.large), 4);
  assert.equal(cellPx(732, L), 66);
  assert.equal(cellPx(1000, GRID_PRESETS.large), (1000 - 31 * 4) / 32);
  assert.equal(unitPx(L), 66);
  assert.equal(unitPx(GRID_PRESETS.normal) * GRID_PRESETS.normal, unitPx(L) * L);
});

test('text height keeps its size across densities', () => {
  const b = blankBlock('text', { md: 'word '.repeat(60) });
  assert.equal(rowsFor(b, 5, L), 3);
  assert.equal(rowsFor(b, 8, GRID_PRESETS.normal), 5);
  assert.equal(rowsFor(b, 16, GRID_PRESETS.large), 9);
  assert.equal(rowsFor(b, 4, GRID_PRESETS.small), 3);
});

test('rescaling keeps sizes, never drops below a cell, and pushes clashes down', () => {
  const ten = [at('a', 1, 1, 5, 2), at('b', 6, 1, 5, 2), at('c', 1, 3, 10, 4)];
  const up = rescaled(ten, L, GRID_PRESETS.large);
  assert.deepEqual(up.map(rect), [
    [1, 1, 16, 6],
    [17, 1, 16, 6],
    [1, 7, 32, 13]
  ]);
  assert.ok(up.every((b) => onGrid(b, GRID_PRESETS.large)));
  const sixteen = [at('a', 1, 1, 8, 4), at('b', 9, 1, 8, 4), at('c', 1, 5, 16, 2)];
  const there = rescaled(rescaled(sixteen, GRID_PRESETS.normal, GRID_PRESETS.large), GRID_PRESETS.large, GRID_PRESETS.normal);
  assert.deepEqual(there.map(rect), sixteen.map(rect));
  const tiny = rescaled([at('a', 1, 1, 1, 1), at('b', 2, 1, 1, 1), at('c', 3, 1, 1, 1)], GRID_PRESETS.large, GRID_PRESETS.small);
  assert.ok(tiny.every((b) => b.w >= 1 && b.h >= 1));
  assert.deepEqual(tiny.map(rect), [
    [1, 1, 1, 1],
    [2, 1, 1, 1],
    [3, 1, 1, 1]
  ]);
  for (let i = 0; i < tiny.length; i++) for (let j = i + 1; j < tiny.length; j++) assert.equal(overlaps(tiny[i]!, tiny[j]!), false);
  const wide = rescaled([at('a', 1, 1, 32, 64)], GRID_PRESETS.large, GRID_PRESETS.small);
  assert.deepEqual(wide.map(rect), [[1, 1, 8, 16]]);
  const order = rescaled([at('late', 1, 5, 2, 1), at('early', 1, 1, 2, 1)], L, GRID_PRESETS.normal);
  assert.deepEqual(
    order.map((b) => b.id),
    ['late', 'early']
  );
  assert.deepEqual(rescaled(ten, L, L), ten);
});

const strip = (...widths: number[]) => {
  let col = 1;
  return widths.map((w, i) => {
    col += w;
    return at(`s${i}`, col - w, 1, w, 3);
  });
};

test('boxes side by side stay side by side on the small grid when they still fit there', () => {
  for (const [from, to] of [
    [[5, 4, 7], [3, 2, 3]],
    [[9, 7], [5, 3]],
    [[7, 9], [4, 4]],
    [[5, 6, 5], [3, 3, 2]],
    [[5, 3, 3, 5], [2, 2, 2, 2]],
    [[13, 3], [6, 2]],
    [[1, 1, 1, 13], [1, 1, 1, 5]]
  ] as const) {
    const out = rescaled(strip(...from), GRID_PRESETS.normal, GRID_PRESETS.small);
    assert.deepEqual([out.map((b) => b.w), out.map((b) => b.row)], [to, to.map(() => 1)], `${from}: a box is pushed under its neighbour, whose words are then cut in the editor`);
    out.slice(1).forEach((b, i) => assert.equal(overlaps(out[i]!, b), false));
  }
});

test('a row that fits as it is keeps every width, and moves aside before it gets narrower', () => {
  const small = (...blocks: ReturnType<typeof at>[]) => rescaled(blocks, GRID_PRESETS.normal, GRID_PRESETS.small).map(rect);
  assert.deepEqual(small(at('a', 2, 1, 5, 2)), [[2, 1, 3, 1]]);
  assert.deepEqual(small(at('a', 1, 1, 4, 2), at('b', 5, 1, 4, 2), at('c', 9, 1, 8, 2)), [
    [1, 1, 2, 1],
    [3, 1, 2, 1],
    [5, 1, 4, 1]
  ]);
  assert.deepEqual(small(at('a', 2, 1, 3, 2), at('b', 5, 1, 5, 2)), [
    [2, 1, 2, 1],
    [4, 1, 3, 1]
  ]);
});

test('a row with more boxes than the small grid has columns still loses none', () => {
  const out = rescaled(strip(...Array.from({ length: 16 }, () => 1)), GRID_PRESETS.normal, GRID_PRESETS.small);
  assert.equal(out.length, 16);
  assert.ok(out.every((b, i) => onGrid(b, GRID_PRESETS.small) && out.slice(i + 1).every((c) => !overlaps(b, c))));
});

test('rescaling a crowded page still leaves every block on the grid without overlaps', () => {
  const page = Array.from({ length: 60 }, (_, i) => at(`b${i}`, (i % 16) + 1, Math.floor(i / 16) * 3 + 1, 1, 3));
  for (const to of [GRID_PRESETS.small, GRID_PRESETS.large, L]) {
    const out = rescaled(page, GRID_PRESETS.normal, to);
    assert.equal(out.length, page.length);
    assert.ok(
      out.every((b) => onGrid(b, to)),
      String(to)
    );
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) assert.equal(overlaps(out[i]!, out[j]!), false, `${to} ${i} ${j}`);
  }
});

test('clashes move down', () => {
  const out = gridded([at('a', 1, 1, 4, 2), at('b', 2, 2, 3, 3), at('c', 9, 1, 5, 1), at('d', 1, 0, 2, 30)], L);
  assert.deepEqual(out.map(rect), [
    [1, 1, 4, 2],
    [2, 3, 3, 3],
    [6, 1, 5, 1],
    [1, 6, 2, 20]
  ]);
  const wide = gridded([at('a', 30, 1, 3, 1), at('b', 1, 1, 40, 70)], GRID_PRESETS.large);
  assert.deepEqual(wide.map(rect), [
    [30, 1, 3, 1],
    [1, 2, 32, 64]
  ]);
});

test('blocks overlap only when they share a cell', () => {
  assert.equal(overlaps({ col: 1, row: 1, w: 4, h: 2 }, { col: 4, row: 2, w: 2, h: 1 }), true);
  assert.equal(overlaps({ col: 1, row: 1, w: 4, h: 2 }, { col: 5, row: 1, w: 2, h: 2 }), false);
  assert.equal(overlaps({ col: 1, row: 1, w: 4, h: 2 }, { col: 1, row: 3, w: 4, h: 1 }), false);
  const list = [at('a', 1, 1, 4, 2)];
  assert.equal(fits(list, { col: 5, row: 1, w: 6, h: 2 }, L), true);
  assert.equal(fits(list, { col: 5, row: 1, w: 7, h: 2 }, L), false);
  assert.equal(fits(list, { col: 5, row: 1, w: 7, h: 2 }, GRID_PRESETS.normal), true);
  assert.equal(fits(list, { col: 1, row: 1, w: 4, h: 2 }, L, 'a'), true);
  assert.equal(fits(list, { col: 4, row: 2, w: 2, h: 1 }, GRID_PRESETS.normal), false);
  assert.equal(fits([], { col: 1, row: 99, w: 1, h: 3 }, L), false);
  assert.equal(fits([], { col: 1, row: 1, w: 1, h: 21 }, L), false);
});

test('a new block fills the free run of its row', () => {
  const list = [at('a', 1, 1, 3, 2), at('b', 9, 1, 2, 1)];
  assert.deepEqual(freeRun(list, 5, 1, L, 2), { col: 4, row: 1, w: 5, h: 2 });
  assert.deepEqual(freeRun(list, 9, 2, L, 3), { col: 4, row: 2, w: 7, h: 3 });
  assert.deepEqual(freeRun([at('a', 1, 1, 3, 2), at('c', 6, 3, 1, 1)], 5, 2, L, 3), { col: 4, row: 2, w: 7, h: 1 });
  assert.equal(freeRun(list, 2, 1, L, 1), null);
  assert.deepEqual(freeRun([], 3, 5, L, 2), { col: 1, row: 5, w: 10, h: 2 });
  assert.deepEqual(freeRun([], 3, 5, GRID_PRESETS.large, 2), { col: 1, row: 5, w: 32, h: 2 });
});

test('resizing stops at a neighbour, and spare rows follow the last row', () => {
  const list = [at('a', 1, 1, 3, 2), at('b', 7, 1, 2, 1), at('c', 1, 5, 2, 1)];
  assert.deepEqual(biggest(list, list[0]!, L), { w: 6, h: 4 });
  assert.equal(usedRows(list), 5);
  assert.equal(editRows([], L), 10);
  assert.equal(editRows(list, L), 15);
  assert.equal(editRows([at('z', 1, 40, 1, 3)], L), 52);
  assert.equal(editRows([at('z', 1, 95, 1, 3)], L), rowsMax(L));
  assert.deepEqual(freeSpot(list, 4, 1, L), { col: 4, row: 2, w: 4, h: 1 });
  assert.deepEqual(freeSpot(list, 4, 1, GRID_PRESETS.normal), { col: 9, row: 1, w: 4, h: 1 });
  assert.deepEqual(
    readingOrder([at('x', 5, 2, 1, 1), at('y', 1, 3, 1, 1), at('z', 1, 2, 1, 1)]).map((b) => b.id),
    ['z', 'x', 'y']
  );
});

test('the occupancy map answers like covering and fits', () => {
  const list = [at('a', 1, 1, 3, 2), at('b', 5, 2, 2, 4), at('c', 9, 9, 2, 1)];
  const occ = occupancy(list, L);
  assert.equal(occ.at.length, L * rowsMax(L));
  for (let row = 1; row <= 12; row += 1) for (let col = 1; col <= L; col += 1) assert.equal(occupant(occ, col, row), covering(list, col, row), `${col}:${row}`);
  assert.equal(occupant(occ, 5, 3, 'b'), null);
  assert.equal(occupant(occ, 0, 1), null);
  assert.equal(occupant(occ, L + 1, 1), null);
  assert.equal(occupant(occ, 1, rowsMax(L) + 1), null);
  const tries = [
    { col: 3, row: 1, w: 2, h: 1 },
    { col: 4, row: 1, w: 1, h: 1 },
    { col: 4, row: 2, w: 2, h: 2 },
    { col: 7, row: 1, w: 4, h: 8 },
    { col: 9, row: 1, w: 3, h: 1 },
    { col: 1, row: rowsMax(L), w: 1, h: 2 }
  ];
  for (const r of tries) {
    assert.equal(fitsIn(occ, r), fits(list, r, L), JSON.stringify(r));
    assert.equal(fitsIn(occ, r, 'b'), fits(list, r, L, 'b'), JSON.stringify(r));
  }
  assert.deepEqual(firstEmpty(occ, 10), { col: 4, row: 1 });
  assert.deepEqual(firstEmpty(occupancy([at('a', 1, 1, L, 1)], L), 10), { col: 1, row: 2 });
  assert.equal(firstEmpty(occupancy([at('a', 1, 1, L, 1)], L), 1), null);
  assert.deepEqual(firstEmpty(occupancy([at('a', 1, 1, L, 1)], L), 1, 'a'), { col: 1, row: 1 });
});

test('a point in the grid lands in its cell, gap included', () => {
  assert.deepEqual(cellAtPoint(0, 0, 74, L, 30), { col: 1, row: 1 });
  assert.deepEqual(cellAtPoint(73.9, 73.9, 74, L, 30), { col: 1, row: 1 });
  assert.deepEqual(cellAtPoint(74, 148, 74, L, 30), { col: 2, row: 3 });
  assert.deepEqual(cellAtPoint(-5, -5, 74, L, 30), { col: 1, row: 1 });
  assert.deepEqual(cellAtPoint(10_000, 10_000, 74, L, 30), { col: L, row: 30 });
  assert.deepEqual(cellAtPoint(5, 5, 0, L, 30), { col: 6, row: 6 });
});

test('gridded keeps a block that needs no change as the same object', () => {
  const list = [at('a', 1, 1, 3, 2), at('b', 1, 2, 2, 1)];
  const out = gridded(list, L);
  assert.equal(out[0], list[0]);
  assert.notEqual(out[1], list[1]);
  assert.deepEqual(rect(out[1] ?? list[1]!), [1, 3, 2, 1]);
});

test('new blocks start at the same physical height at every density', () => {
  assert.equal(startRows('image', 10), 3);
  assert.equal(startRows('text', 10), 2);
  assert.equal(startRows('image', GRID_PRESETS.normal), 5);
  assert.equal(startRows('image', GRID_PRESETS.large), 10);
  assert.equal(startRows('socials', GRID_PRESETS.small), 1);
});

test('every old kind reads back, and the picker offers text, image and socials', () => {
  assert.deepEqual(BLOCK_KINDS, ['heading', 'text', 'panel', 'image', 'gallery', 'buttons', 'socials', 'schedule', 'clip', 'sound', 'stats', 'quote', 'divider']);
  assert.deepEqual(ADD_KINDS, ['text', 'image', 'socials']);
  assert.deepEqual([...OLD_KINDS].sort(), ['buttons', 'clip', 'divider', 'gallery', 'panel', 'quote', 'schedule', 'sound', 'stats']);
  const rs = fs.readFileSync(path.join(import.meta.dirname, '../../api/src/about_blocks.rs'), 'utf8');
  const line = rs.split('\n').find((l) => l.startsWith('pub(crate) const KINDS'));
  assert.deepEqual(JSON.parse(line!.slice(line!.indexOf('= [') + 2, line!.lastIndexOf(']') + 1)), [...BLOCK_KINDS]);
});

test('old blocks keep their gallery files and read blank the old way', () => {
  const gallery = blankBlock('gallery', { items: [{ file: 4, label: 'a', href: '' }, { file: 0, label: 'b', href: '' }], bg: 2 });
  assert.deepEqual(filesOf([gallery, blankBlock('sound', { file: 9 }), blankBlock('clip', { file: 8 })]), [0, 2, 4, 9, 8].filter((n) => n > 0));
  assert.equal(isBlank(blankBlock('gallery'), 0), true);
  assert.equal(isBlank(gallery, 0), false);
  assert.equal(isBlank(blankBlock('buttons', { items: [{ file: 0, label: ' ', href: '' }] }), 0), true);
  assert.equal(isBlank(blankBlock('quote', { md: 'q' }), 0), false);
  assert.equal(isBlank(blankBlock('stats'), 0), false);
  assert.equal(isBlank(blankBlock('panel', { label: 'go' }), 0), false);
  assert.equal(dayShows({ md: 'all week', days: [] }, 2), 'md');
  assert.equal(dayShows({ md: 'all week', days: ['mon', '', '', '', '', '', ''] }, 0), 'day');
  assert.equal(dayShows({ md: 'all week', days: ['mon', '', '', '', '', '', ''] }, 1), 'none');
});

test('every kind has a renderer and an icon', () => {
  const view = aboutSrc('BlockView.tsx');
  const parts = aboutSrc('GridParts.tsx');
  for (const kind of BLOCK_KINDS) {
    assert.match(view, new RegExp(`case '${kind}':`), kind);
    assert.match(parts, new RegExp(`\\b${kind}: <Ri`), kind);
  }
});

test('shown blocks skip empty blocks and links with no links', () => {
  const blocks = [blankBlock('socials', { id: 'a' }), blankBlock('text', { id: 'b' }), blankBlock('text', { id: 'c', md: 'hi' }), blankBlock('heading', { id: 'd' })];
  assert.deepEqual(
    shownBlocks(blocks, 0).map((b) => b.id),
    ['c', 'd']
  );
  assert.deepEqual(
    shownBlocks(blocks, 2).map((b) => b.id),
    ['a', 'c', 'd']
  );
});

test('existing heading blocks still start with rows', () => {
  assert.ok(BLOCK_KINDS.includes('heading'));
  assert.ok(startRows('heading', NEW_COLS) >= 1);
});

const aboutSrc = (f: string) => fs.readFileSync(path.join(import.meta.dirname, '../src/shared-components/about', f), 'utf8');

test('a touch chrome gets no container unit on screen, because one slows enter in a long text', () => {
  const src = (f: string) => fs.readFileSync(path.join(import.meta.dirname, '../src', f), 'utf8');
  const home = src('app/home/PhoneHome.tsx');
  const [, touch, others] = /WORD_SIZES = SLOW_CONTAINER_UNIT\s+\? ('.*')\s+: ('.*')/.exec(home) ?? [];
  assert.doesNotMatch(touch, /\dcq/);
  assert.match(others, /4\.71cqw.*12cqw/);
  assert.doesNotMatch(home.replace(others, '').replace('print:![--tabs-width:100cqw]', ''), /\dcq/);
  assert.match(aboutSrc('AboutEditor.tsx'), /width=\{scaled \? DESIGN_WIDTH : openWidth\}/);
  assert.match(aboutSrc('AboutGrid.tsx'), /cellSize\(cols, SLOW_CONTAINER_UNIT \? width : undefined\)/);
});

test('pickers list kinds from ADD_KINDS', () => {
  assert.match(aboutSrc('GridParts.tsx'), /ADD_KINDS\.map/);
  assert.doesNotMatch(aboutSrc('GridParts.tsx'), /BLOCK_KINDS\.map/);
});

test('block settings live in the modal with duplicate and no layout', () => {
  const tools = aboutSrc('BlockTools.tsx');
  assert.doesNotMatch(tools, /'layout'|'style'|PHONES|ToolPop|about-tool-/);
  assert.match(tools, /about-duplicate/);
  assert.match(tools, /about-change-image/);
  const cellAndDock = aboutSrc('EditorCell.tsx') + aboutSrc('BlockActions.tsx') + aboutSrc('BlockDock.tsx');
  assert.doesNotMatch(cellAndDock, /about-copy|<BlockTools|<BlockSettings|about-change-image/);
  assert.match(aboutSrc('BlockActions.tsx'), /<Tooltip content="duplicate"/);
  assert.doesNotMatch(aboutSrc('EditorCell.tsx'), /about-delete|about-cell-duplicate|role="toolbar"/);
  assert.match(aboutSrc('AboutEditor.tsx'), /\{blockNodes\}\s*\{actions\}/);
  assert.doesNotMatch(aboutSrc('EditorCell.tsx'), /about-grip|RiDraggable/);
  assert.match(aboutSrc('BlockModal.tsx'), /<BlockSettings/);
});

test('the free areas cover every empty cell once and no block', () => {
  const blocks = [blankBlock('text', { id: 'a', col: 1, row: 1, w: 8, h: 3 }), blankBlock('text', { id: 'b', col: 6, row: 5, w: 4, h: 2 }), blankBlock('text', { id: 'c', col: 16, row: 4, w: 1, h: 9 })];
  const occ = occupancy(blocks, 16);
  const seen = new Map<string, number>();
  for (const r of freeAreas(occ, 20)) for (let row = r.row; row < r.row + r.h; row += 1) for (let col = r.col; col < r.col + r.w; col += 1) seen.set(`${col}:${row}`, (seen.get(`${col}:${row}`) ?? 0) + 1);
  for (let row = 1; row <= 20; row += 1) for (let col = 1; col <= 16; col += 1) assert.equal(seen.get(`${col}:${row}`) ?? 0, occupant(occ, col, row) === null ? 1 : 0, `${col}:${row}`);
  assert.equal(seen.size, 20 * 16 - 24 - 8 - 9);
  assert.deepEqual(freeAreas(occupancy([], 16), 20), [{ col: 1, row: 1, w: 16, h: 20 }]);
});

test('a drawn area keeps the cell it began at, in every direction and past the largest height', () => {
  const from = { col: 5, row: 50 };
  assert.deepEqual(spanned(from, { col: 8, row: 52 }, 32), { col: 5, row: 50, w: 4, h: 3 });
  assert.deepEqual(spanned(from, { col: 2, row: 49 }, 32), { col: 2, row: 49, w: 4, h: 2 });
  assert.deepEqual(spanned(from, from, 32), { col: 5, row: 50, w: 1, h: 1 });
  assert.deepEqual(spanned(from, { col: 5, row: 2 }, 32), { col: 5, row: 19, w: 1, h: 32 });
  assert.deepEqual(spanned(from, { col: 5, row: 99 }, 32), { col: 5, row: 50, w: 1, h: 32 });
});

const fingersOn = (wide: number) => {
  const lands = new Set<(e: unknown) => void>();
  Object.assign(globalThis, { window: { innerWidth: wide, addEventListener: (_: string, fn: (e: unknown) => void) => lands.add(fn), removeEventListener: (_: string, fn: (e: unknown) => void) => lands.delete(fn) } });
  const heard = new Map<string, (e: unknown) => void>();
  const moved: number[][] = [];
  const press = { ends: false, zoomed: false, top: 0 };
  const el = { addEventListener: (type: string, fn: (e: unknown) => void) => heard.set(type, fn), removeEventListener: (type: string) => heard.delete(type) };
  const off = keepFingers(el as unknown as HTMLElement, { scroll: (dx, dy) => (moved.push([dx, dy]), (press.top += dy)), top: () => press.top, zoomed: () => press.zoomed, endsPress: () => press.ends });
  let timeStamp = 0;
  const tell = (type: string, spots: number[][], cancelable = true) => {
    let stopped = false;
    timeStamp += 16;
    const e = { touches: spots.map(([clientX, clientY]) => ({ clientX, clientY })), cancelable, timeStamp, preventDefault: () => (stopped = true) };
    if (type === 'touchstart') for (const fn of lands) fn(e);
    heard.get(type)?.(e);
    return stopped;
  };
  return { tell, moved, press, off, heard, lands };
};

test('one finger on the dots never scrolls, and the edge of the screen keeps it for the page', () => {
  const { tell, moved, press, off, heard, lands } = fingersOn(390);
  assert.equal(tell('touchstart', [[100, 100]]), false);
  assert.equal(tell('touchmove', [[101, 100]]), true);
  assert.equal(tell('touchend', []), false);
  press.ends = true;
  assert.equal(tell('touchend', []), true);
  assert.equal(tell('touchstart', [[6, 100]]), true);
  assert.equal(tell('touchstart', [[385, 100]]), true);
  assert.deepEqual(moved, []);
  off();
  assert.equal(heard.size + lands.size, 0);
});

test('two fingers scroll by hand only where the browser does not', () => {
  const pair = (y: number, wide = 60) => [[100, y], [100 + wide, y]];
  const safari = fingersOn(390);
  safari.tell('touchstart', pair(300));
  assert.deepEqual([300, 285, 270, 250].map((y) => safari.tell('touchmove', pair(y))), [false, false, true, true]);
  assert.deepEqual(safari.moved, [[0, 30], [0, 20]]);
  const chrome = fingersOn(390);
  chrome.tell('touchstart', pair(300));
  [300, 285].forEach((y) => chrome.tell('touchmove', pair(y)));
  [270, 250].forEach((y) => assert.equal(chrome.tell('touchmove', pair(y), false), false));
  assert.deepEqual(chrome.moved, []);
  const dropped = fingersOn(390);
  dropped.tell('touchstart', [[100, 300]]);
  dropped.tell('touchmove', [[100, 320]]);
  [320, 335, 350].forEach((y) => dropped.tell('touchmove', pair(y), false));
  assert.deepEqual(dropped.moved, [[0, -15], [0, -15]]);
  const zoomed = fingersOn(390);
  zoomed.press.zoomed = true;
  zoomed.tell('touchstart', pair(300));
  assert.equal(zoomed.tell('touchmove', pair(285)), true);
  zoomed.tell('touchmove', pair(270), false);
  assert.deepEqual(zoomed.moved, [[0, 15], [0, 15]]);
  const aside = fingersOn(390);
  aside.press.zoomed = true;
  aside.tell('touchstart', pair(300));
  assert.equal(aside.tell('touchmove', pair(303)), false);
  for (const y of [309, 318, 330]) aside.tell('touchmove', [[120, y], [180, y]], false);
  assert.deepEqual(aside.moved, [[0, -9], [0, -9], [0, -12]]);
  aside.press.top += 40;
  aside.tell('touchmove', [[120, 350], [180, 350]], false);
  assert.equal(aside.moved.length, 3);
  const pinch = fingersOn(390);
  pinch.tell('touchstart', pair(300));
  for (const wide of [60, 90, 130, 180]) assert.equal(pinch.tell('touchmove', pair(300, wide)), false);
  assert.deepEqual(pinch.moved, []);
});

test('a tap opens the block modal unless a drag or stray tap just ended', () => {
  assert.equal(tapOpens(1000, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, false), true);
  assert.equal(tapOpens(1000, 900, Number.NEGATIVE_INFINITY, false), false);
  assert.equal(tapOpens(1000, 1000 - AFTER_DRAG, Number.NEGATIVE_INFINITY, false), true);
  assert.equal(tapOpens(1000, Number.NEGATIVE_INFINITY, 700, true), false);
  assert.equal(tapOpens(1000, Number.NEGATIVE_INFINITY, 700, false), true);
  assert.equal(tapOpens(1000, Number.NEGATIVE_INFINITY, 1000 - STRAY_TAP, true), true);
});

test('cells open the modal on click and drags stamp the end time', () => {
  const editor = aboutSrc('AboutEditor.tsx');
  const click = editor.slice(editor.indexOf('const cellClick'), editor.indexOf('const sizeTo'));
  assert.match(click, /tapOpens\(e\.timeStamp, dragged\.current, stray\.current, scaled\)/);
  assert.match(click, /openModal\(b\.id\)/);
  assert.doesNotMatch(click, /pickPicture|changePicture/);
  assert.match(editor, /if \(p\.live\) dragged\.current = ev\.timeStamp;/);
  assert.doesNotMatch(editor, /cellDoubleClick/);
  assert.match(aboutSrc('EditorCell.tsx'), /editable: false/);
});

test('the block modal stacks, traps focus and closes on escape', () => {
  const modal = aboutSrc('BlockModal.tsx');
  assert.match(modal, /useStackedWindow\(root, 'about-block'\)/);
  assert.match(modal, /aria-modal="true"/);
  assert.match(modal, /e\.key === 'Escape'/);
  assert.match(modal, /e\.key !== 'Tab'/);
  assert.match(modal, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(modal, /z-\[|zIndex/);
});

test('text rich text round trips bold and regular', () => {
  const md = '**hi** there\nsecond line';
  const html = markdownToHtml(md);
  assert.equal(html, '<p><strong>hi</strong> there<br>second line</p>');
  assert.equal(htmlToMarkdown(html), md);
  assert.equal(htmlToMarkdown('<p><b>bold</b> and plain</p>'), '**bold** and plain');
  assert.equal(htmlToMarkdown(markdownToHtml('')), '');
});

test('a copied large letter keeps its named size, whatever size the page drew it in', () => {
  const copied = (style: string, size = ' data-size="2xl"') => `<blockquote><p><span${size} style="${style}">W</span> moss</p></blockquote>`;
  assert.equal(htmlToMarkdown(copied('font-size: 19.3px;')), '> {2xl|W} moss');
  assert.equal(htmlToMarkdown(copied('color: rgb(1, 2, 3); font-size: 11px; font-weight: 400; display: inline;')), '> {2xl|W} moss');
  assert.equal(htmlToMarkdown(copied('font-size: 19.3px;', '')), '> W moss');
});

test('text rich text never passes raw html through', () => {
  const html = markdownToHtml('<img src=x onerror=alert(1)> **ok** <script>x</script>');
  assert.doesNotMatch(html, /<img|<script/);
  assert.match(html, /<strong>ok<\/strong>/);
  assert.doesNotMatch(aboutSrc('HtmlView.tsx') + aboutSrc('BlockView.tsx'), /dangerouslySetInnerHTML/);
});

test('a heading without marks is drawn as a bold line', () => {
  assert.equal(boldHeadsHtml('### hi\na few words about you.'), '<p><strong>hi</strong></p><p>a few words about you.</p>');
  assert.equal(boldHeadsHtml('## big\n\nbody\n### next'), '<p><strong>big</strong></p><p>body</p><p><strong>next</strong></p>');
  assert.equal(boldHeadsHtml('plain **text**'), markdownToHtml('plain **text**'));
  assert.equal(htmlToMarkdown(boldHeadsHtml('### hi\nbody')), '**hi**\n\nbody');
});

test('new text blocks start empty for the placeholder', () => {
  assert.equal(starterBlock('text', NEW_COLS).md, '');
  assert.match(aboutSrc('BlockView.tsx'), /placeholder="text"/);
});

test('picker arrow keys step by the rendered column count', () => {
  assert.equal(pickCols(8), 4);
  assert.equal(pickCols(7), 4);
  assert.equal(pickCols(6), 3);
  assert.equal(pickCols(5), 5);
  assert.equal(PICK_COLS, pickCols(ADD_KINDS.length));
  assert.ok(PICK_GRID[PICK_COLS]);
  assert.ok(ADD_KINDS.length > PICK_COLS * (Math.ceil(ADD_KINDS.length / PICK_COLS) - 1));
  const src = aboutSrc('GridParts.tsx');
  assert.match(src, /e\.key === 'ArrowDown' \? PICK_COLS : e\.key === 'ArrowUp' \? -PICK_COLS/);
  assert.match(src, /id="about-cell-picker"[\s\S]*?PICK_GRID\[PICK_COLS\]\s*\)\}\s*>\s*\{ADD_KINDS\.map/);
  assert.doesNotMatch(src, /const PICK_COLS =/);
  assert.equal(PICK_COLS, 3);
  assert.equal(Math.ceil(ADD_KINDS.length / PICK_COLS), 1);
});

test('image blocks play a video when the file is one', () => {
  const base = blankBlock('image');
  assert.equal(isVideo(base), false);
  assert.equal(isVideo({ ...base, file: 4 }), false);
  assert.equal(isVideo({ ...base, file: 4, video: true }), true);
  assert.equal(isVideo({ ...base, file: 0, video: true }), false);
  assert.equal(isVideo({ ...blankBlock('text'), file: 4, video: true }), false);
  const view = aboutSrc('BlockView.tsx');
  const pic = view.slice(view.indexOf('function Picture('), view.indexOf('function Chips('));
  assert.match(pic, /if \(isVideo\(b\)\)[\s\S]*<Player src=\{fileSrc\(name, b\.file\)\}/);
  assert.match(pic, /<PlainPicture/);
  const player = view.slice(view.indexOf('function Player('), view.indexOf('function Rich('));
  assert.match(player, /preload="metadata"/);
  assert.match(player, /playsInline/);
  assert.match(player, /controls=\{on\}/);
});

test('the image picker takes videos and skips crop for them', () => {
  const editor = aboutSrc('AboutEditor.tsx');
  assert.match(editor, /id="about-picture-file" type="file" accept="image\/\*,video\/mp4,video\/webm"/);
  assert.match(editor, /if \(isVideoFile\(file\)\) await placeVideo\(id, file\);\s*else await cropAndPlace\(id, file\);/);
  assert.match(editor, /placeVideo = \(id: string, file: File\) => carryFile\('video', id, file\)/);
  assert.match(editor, /placePicture = \(id: string, file: File\) => carryFile\('image', id, file\)/);
  assert.match(editor, /const video = kind === 'video';[\s\S]*?return saved && \{ file: saved\.id, video \};/);
  assert.match(editor, /if \(b\.file === 0 \|\| isVideo\(b\)\) \{\s*pickPicture\(id\);/);
  const tools = aboutSrc('BlockTools.tsx');
  assert.match(tools, /isVideo\(b\) \? 'change' : 'crop or change'/);
});

test('the link row shows for any linkable block that is not a video', () => {
  assert.match(aboutSrc('BlockTools.tsx'), /const link = wants\.href && !isVideo\(b\);/);
});

test('block style is flat colors only, old accent and image fills still render', () => {
  for (const kind of BLOCK_KINDS) assert.ok(['none', 'card'].includes(blankBlock(kind).fill), kind);
  assert.equal(blankBlock('heading').fill, 'card');
  const tools = aboutSrc('BlockTools.tsx');
  assert.doesNotMatch(tools, /FILLS|ACCENTS|about-set-fill|about-set-accent|about-set-bg|label="gradient"|label="accent"/);
  assert.match(tools, /<Swatch/);
  assert.doesNotMatch(tools, /LINKY|shown.push\('tint'\)|uppercase/);
  assert.match(tools, /fill: 'card'/);
  const view = aboutSrc('BlockView.tsx');
  assert.match(view, /b\.fill === 'accent'/);
  assert.match(view, /b\.fill === 'image'/);
  assert.match(view, /blendBg\(b\)/);
});

test('a text block with a link is one anchor through the leave check and never shows the url', () => {
  const view = aboutSrc('BlockView.tsx');
  const text = /function TextBlock[\s\S]*?\n}\n/.exec(view)?.[0] ?? '';
  assert.match(text, /<ExternalLink\s+id=\{`about-text-link-\$\{b\.id\}`\}[^>]*href=\{b\.href\}\s+from=\{FROM\}/);
  assert.match(text, /const linked = Boolean\(b\.href\) && !ink && !edit;/);
  assert.match(text, /<HtmlView html=\{html\} plain=\{linked\}/);
  assert.doesNotMatch(text, /MoreLink|shortLink/);
  assert.doesNotMatch(text, /title=|shadow|ring-/);
  const html = fs.readFileSync(path.join(import.meta.dirname, '../src/shared-components/about/HtmlView.tsx'), 'utf8');
  assert.match(html, /if \(look\.plain\)\s*return \(\s*<span data-link/);
  const ext = fs.readFileSync(path.join(import.meta.dirname, '../src/shared-components/ExternalLink.tsx'), 'utf8');
  assert.match(ext, /store\.get\(linkWarningAtom\)/);
});

test('text links keep only http and https addresses', () => {
  assert.equal(WANTS.text.href, true);
  const bad = wireBlock(blankBlock('text', { md: 'hi', href: 'javascript:alert(1)' }));
  assert.equal(bad.href, '');
  assert.equal(wireBlock(blankBlock('text', { md: 'hi', href: 'ftp://x.example' })).href, '');
  assert.equal(wireBlock(blankBlock('text', { md: 'hi', href: 'kit.co/wolf' })).href, 'https://kit.co/wolf');
  assert.equal(wireBlock(blankBlock('text', { md: 'hi', href: 'https://kit.co/wolf' })).href, 'https://kit.co/wolf');
  assert.equal(cleanLink('javascript:alert(1)'), null);
  assert.match(aboutSrc('BlockTools.tsx'), /<LinkInput id=\{id\('href'\)\} value=\{b\.href\}/);
});

test('phones stack the blocks in one column in reading order', () => {
  const page = { blocks: [], cols: 16, pcols: 3, followers: 0, joined: null, avatar: null, socials: { links: [] } } as unknown as Parameters<
    typeof withCols
  >[0];
  assert.equal(withCols(page).pcols, 3);
  const grid = aboutSrc('AboutGrid.tsx');
  assert.match(
    grid,
    /export function cellStyle\(b: AboutBlock\): CSSProperties \{\n  return \{ gridColumn: `\$\{b\.col\} \/ span \$\{b\.w\}`, gridRow: `\$\{b\.row\} \/ span \$\{b\.h\}` \};/
  );
  assert.doesNotMatch(grid, /grid-cols-2|shownOn|phoneColumns/);
  const view = aboutSrc('PageView.tsx');
  assert.match(view, /const room = width \|\| Math\.min\(window\.innerWidth, 1000\);\n  const stack = room < PHONE_AT;/);
  assert.match(view, /readingOrder\(shown\)/);
  assert.doesNotMatch(view, /zoom: fit|\.phone/);
  for (const f of ['AboutSettings.tsx', 'AboutEditor.tsx', 'EditorCell.tsx', 'BlockView.tsx', 'AboutDoc.tsx'])
    assert.doesNotMatch(aboutSrc(f), /phone=\{|pcols=|about-view|PHONE_PRESETS/, f);
});

test('resize grows from every edge and corner within the grid', () => {
  const r = { col: 4, row: 4, w: 3, h: 3 };
  assert.deepEqual(grown(r, 'w', -2, 0, 16, 12, 60), { col: 2, row: 4, w: 5, h: 3 });
  assert.deepEqual(grown(r, 'n', 0, -5, 16, 12, 60), { col: 4, row: 1, w: 3, h: 6 });
  assert.deepEqual(grown(r, 'nw', 9, 9, 16, 12, 60), { col: 6, row: 6, w: 1, h: 1 });
  assert.deepEqual(grown(r, 'se', 20, 20, 16, 12, 60), { col: 4, row: 4, w: 13, h: 12 });
  assert.deepEqual(
    reach(r, 'e', 5, 0, 16, 12, 60, (x) => x.col + x.w - 1 <= 8),
    { col: 4, row: 4, w: 5, h: 3 }
  );
});

test('the edit grid is the lowest block plus ten spare rows, at every size', () => {
  assert.equal(SPARE_ROWS, 10);
  for (const cols of Object.values(GRID_PRESETS)) {
    assert.equal(editRows([], cols), 10);
    assert.equal(editRows([at('a', 1, 1, 2, 2)], cols), 12);
    assert.equal(editRows([at('a', 1, 1, 2, 2), at('b', 1, 7, 1, 4)], cols), 20);
  }
});

test('placing a block in the spare rows grows the grid, and removing it shrinks it back', () => {
  const list = [at('a', 1, 1, 3, 2), at('b', 1, 4, 2, 1)];
  const rows = editRows(list, GRID_PRESETS.normal);
  assert.equal(rows, 14);
  const low = at('c', 1, rows - 1, 2, 2);
  assert.equal(editRows([...list, low], GRID_PRESETS.normal), rows + 10);
  assert.equal(editRows(list, GRID_PRESETS.normal), rows);
  assert.equal(editRows([at('a', 1, 1, 3, 2)], GRID_PRESETS.normal), 12);
  assert.equal(editRows([], GRID_PRESETS.normal), 10);
});

test('the rows fill the screen, and a page longer than the screen keeps its ten spare rows', () => {
  const { normal, small } = GRID_PRESETS;
  assert.equal(rowsToFill(0, 50, 8), 0);
  assert.equal(rowsToFill(492, 50, 8), 10);
  assert.equal(rowsToFill(493, 50, 8), 11);
  assert.equal(editRows([], normal, 34), 34);
  assert.equal(editRows([], small, 7), 7);
  assert.equal(editRows([at('a', 1, 1, 2, 2)], normal, 34), 34);
  assert.equal(editRows([at('a', 1, 39, 2, 2)], normal, 34), 50);
  assert.equal(editRows([], small, 500), rowsMax(small));
  assert.equal(solidRows([], 34), 34);
  assert.equal(solidRows([at('a', 1, 1, 2, 2)], 34), 34);
  assert.equal(solidRows([at('a', 1, 39, 2, 2)], 34), 40);
});

test('a drag cannot reach past the current last row', () => {
  assert.equal(rowWithin(50, 2, 14), 13);
  assert.equal(rowWithin(13, 2, 14), 13);
  assert.equal(rowWithin(5, 2, 14), 5);
  assert.equal(rowWithin(-3, 2, 14), 1);
  assert.equal(rowWithin(9, 1, 10), 9);
  assert.equal(rowWithin(11, 1, 10), 10);
});

test('the spare rows fade below the lowest block, and an empty page shows its ten rows solid', () => {
  assert.equal(solidRows([]), 10);
  assert.equal(solidRows([at('a', 1, 3, 1, 2)]), 4);
  assert.equal(usedRows([]), 0);
  assert.equal(usedRows([at('a', 1, 3, 1, 2), at('b', 2, 1, 1, 1)]), 4);
});

test('words on a panel, on a colour and in a days block show in full while their box is measured', () => {
  const view = aboutSrc('BlockView.tsx');
  const part = (name: string) => new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`).exec(view)?.[0] ?? '';
  const open = /overflow-hidden[^']*\[\[data-fitting\]_&\]:overflow-visible/;
  assert.match(part('Panel'), open, 'the last lines of a panel are cut in the editor');
  assert.match(part('Shell'), open, 'the last lines on a colour or a picture are cut in the editor');
  assert.match(part('Schedule'), /<Shell [^>]*\[\[data-fitting\]_&\]:h-auto \[\[data-fitting\]_&\]:min-h-full/, 'the last line of a days block is cut in the editor');
  assert.match(part('Schedule'), /overflow-hidden[^"]*\[\[data-fitting\]_&\]:flex-none/, 'the last line of a days block is cut in the editor');
});

test('words dropped into a link that is not saved with them stay in the text', () => {
  const site = 'https://fern.example/';
  const room = 500 - site.length;
  assert.equal(ownDrop(site, site.length, 'lark'), null);
  assert.equal(ownDrop('', 0, 'lark'), null);
  assert.equal(ownDrop('my shop', 0, ''), null);
  const words = 'a'.repeat(room + 1);
  assert.deepEqual(ownDrop(site, site.length, words), { words, href: site + words, held: site, faulty: true });
  assert.deepEqual(ownDrop('fern.example', 4, 'elk\r\nox\n'), { words: 'elk ox ', href: 'fernelk ox .example', held: 'https://fern.example/', faulty: true });
  assert.equal(ownDrop('', 0, 'my shop')?.held, '');
  assert.equal(ownDrop('my shop', 7, 's', site)?.held, site);
});

test('words that a browser would drop with spaces around them are put into a link without, where the spaces would spoil it', () => {
  const site = 'https://fern.example/';
  const own = (link: string, at: number, words: string) => {
    const drop = ownDrop(link, at, words);
    return drop && [drop.href, drop.faulty];
  };
  assert.deepEqual(own(site, 10, 'lark'), ['https://felarkrn.example/', false]);
  const words = 'a'.repeat(500 - site.length);
  assert.deepEqual(own(site, site.length, words), [site + words, false]);
  assert.equal(own(site, site.length, words.slice(6)), null);
  assert.equal(own(`${site}wolves`, 24, 'lark'), null);
});

test('a link that a drop made faulty is saved as it was before, until it is right again', () => {
  const site = 'https://fern.example/';
  const long = site + 'a'.repeat(500);
  const b = blankBlock('text', { md: 'hi', href: long, held: site });
  assert.equal(wireBlock(b).href, site);
  assert.ok(!('held' in wireBlock(b)));
  assert.equal(heldLink(long, site), site);
  assert.equal(heldLink(`${site}a`, site), undefined);
  assert.equal(heldLink('', site), undefined);
  assert.equal(wireBlock({ ...b, href: `${site}a` }).href, `${site}a`);
});

test('a picture fill without a picture is drawn as the fill a new block of its kind has, and stays as it is stored', () => {
  for (const kind of BLOCK_KINDS) {
    const plain = blankBlock(kind, { id: 'moss', title: 'moss', ink: '#003300', tint: '#ff8800', paint: '#223344' });
    const unset: AboutBlock = { ...plain, fill: 'image' };
    const before = structuredClone(unset);
    assert.deepEqual(asFilled(unset), plain, kind);
    assert.deepEqual(unset, before, kind);
    assert.equal(fillOf(unset), kind === 'image' ? 'none' : 'card', kind);
    assert.equal(painted(unset), false, kind);
    assert.equal(wireBlock(unset).fill, 'image', kind);
    const set: AboutBlock = { ...unset, bg: 7 };
    assert.equal(asFilled(set), set, kind);
    assert.equal(painted(set), true, kind);
  }
  for (const fill of ['none', 'card', 'accent'] as const) {
    const b = blankBlock('text', { fill });
    assert.equal(asFilled(b), b, fill);
    assert.equal(painted(b), fill === 'accent', fill);
  }
});
