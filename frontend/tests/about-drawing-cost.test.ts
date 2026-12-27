import './alias.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Room } from '../src/shared-components/about/drawing-cost.ts';

const { markdownToHtml } = await import('../src/infra/about-blocks.ts');
const { BLOCK_MOST, calm, costOf, heavyRuns, PAGE_MOST, limitsOf, NO_LIMITS, PARTS_MOST, plainWeight, RARE_MOST, roomOf, shareOut, tooDear, tooMuch, weigh, weightOf } =
  await import('../src/shared-components/about/drawing-cost.ts');
const { cheapPieces, clustersOf, drawCheaply, ELLIPSIS, TEXT_BREAK } = await import('../src/shared-components/about/cheap-drawing.ts');

const fill = (unit: string, n = 9_990) =>
  unit
    .repeat(Math.ceil(n / unit.length))
    .slice(0, n)
    .toWellFormed();
const big = (words: string) => `{2xl|{2xl|{2xl|${words}}}}`;
const cost = (md: string, wide: number) => costOf(weigh(markdownToHtml(md)), wide);
const dear = (md: string, room: Room) => tooDear(weigh(markdownToHtml(md)), room);
const PHONE = roomOf(366, 1, 12);
const DESK = roomOf(1_000, 1, 12);
const QUARTER = roomOf(1_000, 1 / 4, 12);
const COLUMN = roomOf(1_000, 1 / 32, 0);

const SENTENCES: Record<string, string> = {
  english: 'We walked along the river until the rain came and then we ran home. ',
  russian: 'Привет, меня зовут Аня, я люблю рисовать. ',
  german: 'Donaudampfschifffahrtsgesellschaftskapitän sein ist schön. ',
  greek: 'Καλημέρα σε όλους, σήμερα είναι ωραία μέρα. ',
  chinese: '我喜欢在周末和朋友一起去公园散步。',
  japanese: '今日はとてもいい天気です。東京タワーに行きました、コーヒー。',
  korean: '안녕하세요, 저는 오늘 학교에 갑니다. ',
  thai: 'เด็กไทยไปโรงเรียนแต่เช้า สวัสดีครับ ',
  lao: 'ເດັກນ້ອຍໄປໂຮງຮຽນແຕ່ເຊົ້າ ',
  khmer: 'ក្មេងៗទៅសាលារៀនពីព្រឹក ',
  burmese: 'ကလေးများသည် ကျောင်းသို့ သွားကြသည် ',
  arabic: 'السَّلَامُ عَلَيْكُمْ مرحبا بالعالم هذا نص طويل. ',
  hebrew: 'שלום עולם, ילדים הולכים לבית ספר. ',
  bilingual: 'השתמשנו ב-React ו-TypeScript עם ה-API של ה-Vercel בגרסה 5.2 ',
  hindi: 'नमस्ते दुनिया, क्षत्रिय विद्यार्थी। ',
  tamil: 'வணக்கம் தமிழ் பள்ளி கொடுக்கிறது ',
  tibetan: 'བཀྲ་ཤིས་བདེ་ལེགས་སློབ་གྲྭ་',
  georgian: 'გამარჯობა საქართველო თბილისი ',
  amharic: 'ሰላም እንኳን ደህና መጣህ ',
  vietnamese: 'Tiếng Việt nghiêng Thượng đường '.normalize('NFD'),
  verse: 'قُلْ هُوَ ٱللَّهُ أَحَدٌۭ ٱللَّهُ ٱلصَّمَدُۖ ',
  kashmiri: 'کٲشُر زَبان ؠہٕ چھِ ',
  shan: 'မႂ်ႇသုင်ၶႃႈ ႁၢင်ႈလီ ',
  marathi: 'मी मराठी बोलतो आणि पुण्यात राहतो. ',
  slavonic: 'Гдⷭ҇и поми́лꙋй ',
  keycaps: '1️⃣ first 2️⃣ second 3️⃣ third ',
  emoji: '😀👨‍👩‍👧🇫🇷👍🏽❤️ ',
  bold: 'a **bold** word and _another_ one, then a [link](https://x.example) '
};

test('text people write is drawn as it is, in every script, however long, wherever it stands', () => {
  for (const [name, words] of Object.entries(SENTENCES))
    for (const room of [PHONE, DESK, QUARTER]) {
      const weight = weigh(markdownToHtml(fill(words)));
      assert.equal(tooDear({ ...weight, reach: 0 }, room), false, `${name} at ${room.wide}`);
      if (tooDear(weight, room)) for (const piece of cheapPieces(fill(words), room).slice(0, -1)) assert.match(piece, /[ -]$/, name);
      assert.equal(dear(big(fill(words, 900)), room), false, `loud ${name} at ${room.wide}`);
    }
});

test('an address or a word as long as they get is drawn as it is', () => {
  const runs = ['https://shop.example/office/first?offer=waffle&', 'fi', '=', 'ab\u00a0', '#ילדים', '\u2550', 'превысоко'];
  for (const run of runs) for (const room of [PHONE, DESK]) assert.equal(dear(`see ${fill(run, 2_000)} there`, room), false, `${run} at ${room.wide}`);
  assert.equal(dear(fill(`${fill('https://shop.example/office/first?offer=waffle&', 300)} `), PHONE), false);
});

test('text that takes a browser long is over the budget', () => {
  const texts: Record<string, string> = {
    wide: fill('W'),
    words: fill(`${'W'.repeat(2_048)} `, 9_900),
    arabic: fill('ب'),
    accents: fill('e\u0301'),
    burmese: fill('က'),
    glued: fill('字\u2060'),
    thai: big(fill('ก', 9_900)),
    marks: `a${'\u0301'.repeat(9_900)}`,
    turns: fill('aא')
  };
  for (const [name, md] of Object.entries(texts)) {
    const heavy = name === 'words' ? big(md) : md;
    assert.equal(dear(heavy, PHONE), true, name);
    assert.equal(dear(md, COLUMN), true, `${name} in a column`);
  }
  assert.equal(dear(fill('**a**b'), COLUMN), true);
  assert.equal(dear(`{lg|{lg|{lg|**_~~__${fill('ab cd ', 9_900)}__~~_**}}}`, COLUMN), true);
});

test('the estimate grows with the square of a run and falls with the width', () => {
  assert.ok(cost(fill('W', 8_000), 500) > 3.5 * cost(fill('W', 4_000), 500));
  assert.ok(cost(fill('W', 8_000), 250) > 1.8 * cost(fill('W', 8_000), 500));
  assert.ok(cost(fill('**a** '), 500) > 10);
  assert.equal(cost(fill('short words '), 500), 0);
});

test('a budget follows the share of the page a block takes, so a full row stays under one', () => {
  const words = fill(`${'W'.repeat(500)} `);
  assert.equal(dear(words, { wide: 100, share: 1, ...NO_LIMITS }), false);
  assert.equal(dear(words, { wide: 100, share: 1 / 8, ...NO_LIMITS }), true);
  assert.ok(BLOCK_MOST <= PAGE_MOST);
});

test('of many blocks the heaviest are over, until the rest fits', () => {
  assert.deepEqual(tooMuch([10, 20, 30]), []);
  assert.deepEqual(tooMuch([PAGE_MOST, 10, PAGE_MOST - 5]), [2, 0]);
});

test('a page draws only so many marks and lines, and the blocks with most give up first', () => {
  assert.equal(shareOut([10, 20, PARTS_MOST - 30], PARTS_MOST), Infinity);
  assert.equal(shareOut([100, PARTS_MOST, PARTS_MOST], PARTS_MOST), (PARTS_MOST - 100) / 2);
  const each = shareOut(Array<number>(60).fill(3_000), PARTS_MOST);
  assert.equal(each * 60 <= PARTS_MOST, true);
  for (const md of ['- three short words\n', 'the river sleeps\nand so do we\n\n', '# a big day and night\nshort words\n', '{lg|a {xl|b **c** d} e} and more words '])
    assert.ok(weightOf(markdownToHtml(fill(md))).parts <= each, md);
});

test('signs that stay on the line of their neighbour do not end a run', () => {
  for (const unit of ['》', '「', '々', '・', '”(', '’(', ')“', '字"', 'ᄀ', '✅', '»(', 'W©', '！ ', 'W \u2060'])
    assert.equal(dear(fill(unit), DESK) || cost(fill(unit), DESK.wide) > 10, true, unit);
  for (const unit of ['字', 'あ', '한', '😀', '字。', '「字」']) assert.ok(cost(fill(unit), DESK.wide) < 25, unit);
});

test('a letter with a mark of another script costs what safari takes, a mark of its own script does not', () => {
  for (const unit of ['a\u1712', 'a\u0816', 'a\u0711', 'a\u0591', 'a\u20d0', 'a\u302a', 'a\u102b', 'a\u135d', 'a\ufe0f\u20d0', 'ก\u0ebb']) {
    assert.equal(dear(fill(unit), DESK), true, unit);
    assert.ok(cost(fill(unit, 2_000), DESK.wide) > 300, unit);
  }
  for (const unit of ['a\u0301', 'א\u05b7', 'ก\u0e31', 'क\u093e', '1\ufe0f\u20e3']) assert.ok(cost(fill(unit, 2_000), DESK.wide) < 150, unit);
});

test('marks of another script cost what safari takes when a separator parts them into rows of one line', () => {
  const rows = (unit: string, letters: number, gap: string) => fill(unit.repeat(letters / 2) + gap);
  for (const [unit, letters, gap] of [
    ['a\u102b', 100, '\u1361'],
    ['a\u102b', 100, ', '],
    ['a\u102b', 100, ' '],
    ['a\u093f', 100, ' '],
    ['a\u0e31', 200, ' Ж ']
  ] as const) {
    const text = rows(unit, letters, gap);
    assert.ok(cost(text, DESK.wide) > PAGE_MOST, `${unit}${gap}`);
    assert.ok(cheapPieces(text, DESK).length > 200, `${unit}${gap}`);
  }
  for (const unit of ['a\u102b', 'a\ufe0f']) {
    const text = rows(unit, 20, ' ');
    assert.ok(cost(text, DESK.wide) > BLOCK_MOST && cost(text, DESK.wide) < PAGE_MOST, unit);
  }
});

test('a variation sign or an accent on a letter whose font lacks it counts like a mark of another script', () => {
  for (const unit of ['a\ufe0f', 'a\ufe0e', 'a\ufe00', 'א\ufe0f', 'ж\ufe0f', '1\ufe00', '©\ufe00', '©\u0711', '™\u102b', 'ж\u0301', 'क\u0301', 'ก\u0300']) {
    assert.ok(cost(fill(unit), DESK.wide) > PAGE_MOST, unit);
    assert.ok(cheapPieces(fill(unit), DESK).length > 200, unit);
  }
  for (const words of ['❤️ ☀️ ☎️ ', 'love ❤️ call ☎️ me ©️ ', '👍🏽👋🏿', '1️⃣ wake up 2️⃣ eat ', '葛\u{e0100}城市', 'Приве́т, меня́ зову́т А́ня. ', 'Ἐν ἀρχῇ ἦν ὁ λόγος '.normalize('NFD'), 'Tôi yêu tiếng Việt '.normalize('NFD')])
    assert.ok(cost(fill(words), DESK.wide) < 25 && !dear(fill(words), QUARTER), words);
});

test('a sign that joins costs what safari takes beside arabic, indian, thai and mongolian letters, in words it does not', () => {
  for (const [unit, gap] of [
    ['ب\u00a0', '字'],
    ['ب\u00a0', ' '],
    ['ب\u200c', ' '],
    ['ب\u202f', ' '],
    ['क\u00a0', ' '],
    ['ก\u2011', ' '],
    ['ᠮ\u202f', ' ']
  ] as const) {
    const text = fill(unit.repeat(100) + gap);
    assert.ok(cost(text, DESK.wide) > PAGE_MOST, unit);
    assert.ok(cheapPieces(text, DESK).length > 100, unit);
  }
  for (const words of ['من امروز به مدرسه می\u200cروم و کتاب می\u200cخوانم. ', 'क्\u200cष नमस्ते\u00a0दुनिया ', 'ᠮᠣᠩᠭᠣᠯ\u202fᠤᠨ ᠬᠡᠯᠡ ', 'ක්\u200dෂ ශ්\u200dරී ', '👨\u200d👩\u200d👧'])
    assert.ok(cost(fill(words), DESK.wide) < 25 && !dear(fill(words), QUARTER), words);
  assert.ok(cost(fill('a\u200c'.repeat(100) + ' '), DESK.wide) < 25);
  for (const unit of ['a\u200c', 'a\u00a0', '👨\u200d👩\u200d👧', 'ක්\u200dෂ']) assert.ok(weigh(fill(unit.repeat(100) + ' ')).runs.every((run) => run.joints === 0), unit);
});

test('ordinary words with a joining sign break where they would without its charge, at every width', () => {
  const words: Record<string, string> = {
    persian: 'من امروز به مدرسه می\u200cروم و کتاب می\u200cخوانم. ',
    hindi: 'क्\u200cष नमस्ते\u00a0दुनिया ',
    mongolian: 'ᠮᠣᠩᠭᠣᠯ\u202fᠤᠨ ᠬᠡᠯᠡ ',
    urdu: 'میں آج اپنے دوستوں کے ساتھ خوب\u200cصورت باغ میں گیا۔ ',
    compound: 'او کتاب\u200cخانه\u200cهای\u200cمان را ندید. ',
    french: 'Voici la question\u00a0: tu viens demain\u00a0? ',
    prices: 'Pommes 3\u00a0kg, lait 2\u00a0l, farine 500\u00a0g, '
  };
  const eighth = roomOf(1_000, 1 / 8, 12);
  const sixteenth = roomOf(1_000, 1 / 16, 12);
  assert.equal(sixteenth.wide, 24);
  for (const [name, unit] of Object.entries(words)) {
    const weight = weigh(markdownToHtml(fill(unit)));
    const free = { ...weight, runs: weight.runs.map((run) => ({ ...run, joints: 0, parted: 0 })) };
    for (const room of [DESK, PHONE, QUARTER, eighth]) {
      assert.equal(tooDear(weight, room), false, `${name} at ${room.wide}`);
      assert.equal(cheapPieces(fill(unit), room).length, 1, `${name} at ${room.wide}`);
    }
    for (const room of [DESK, PHONE, QUARTER, eighth, sixteenth, roomOf(1_000, 1 / 16, 0), COLUMN]) {
      assert.equal(costOf(weight, room.wide), costOf(free, room.wide), `${name} at ${room.wide}`);
      assert.deepEqual(heavyRuns(weight, room), heavyRuns(free, room), `${name} at ${room.wide}`);
    }
    if (name === 'french' || name === 'prices') assert.ok(weight.runs.every((run) => run.joints === 0) && !tooDear(weight, sixteenth), name);
  }
  const stretches = (name: string) => heavyRuns(weigh(markdownToHtml(fill(words[name]!))), sixteenth).size;
  assert.deepEqual([stretches('persian'), stretches('hindi'), stretches('urdu')], [92, 517, 205]);
});

test('a joining sign costs nothing beside an emoji, and something from the fourth in a stretch on', () => {
  const freed = (md: string) => {
    const weight = weigh(md);
    return { weight, free: { ...weight, runs: weight.runs.map((run) => ({ ...run, joints: 0, parted: 0 })) } };
  };
  for (const unit of ['❤\u00a0', '😀\u00a0', '❤\u200c']) assert.ok(weigh(unit.repeat(100)).runs.every((run) => run.joints === 0), unit);
  const row = (signs: number) => freed(`${'ب\u200c'.repeat(signs)}${'ب'.repeat(300)}`);
  const three = row(3);
  const four = row(4);
  assert.equal(costOf(three.weight, PHONE.wide), costOf(three.free, PHONE.wide));
  assert.ok(costOf(four.weight, PHONE.wide) > costOf(four.free, PHONE.wide));
  const word = freed('ب\u0e31\u200cب\u200cبب');
  assert.equal(word.weight.runs[0]?.joints, 2);
  for (let wide = 8; wide <= 200; wide += 1) assert.equal(costOf(word.weight, wide), costOf(word.free, wide), `${wide}`);
});

test('greek with separate accents stays under the budget in a block of an eighth of the page', () => {
  const john = 'Ἐν ἀρχῇ ἦν ὁ λόγος, καὶ ὁ λόγος ἦν πρὸς τὸν θεόν, καὶ θεὸς ἦν ὁ λόγος. '.normalize('NFD');
  const eighth = roomOf(1_000, 1 / 8, 12);
  assert.ok(cost(fill(john), eighth.wide) < 40);
  assert.equal(dear(fill(john), eighth), false);
});

test('wide spaces, mongolian forms and burmese words without a space cost what chrome takes', () => {
  for (const space of ['\u2003', '\u2002', '\u2009', '\u205f']) {
    for (const unit of [`Ж${space}`, `가${space}`, `ב${space}`, `字${space}`]) assert.equal(dear(fill(unit), COLUMN), true, unit);
    assert.equal(cost(fill(`a${space}`), COLUMN.wide), cost(fill('a '), COLUMN.wide));
  }
  assert.ok(cost(fill('ᠮ\u180b'), DESK.wide) > BLOCK_MOST);
  for (const word of ['မင်္ဂလာပါ', 'ကမ္ဘာ', 'ကာ']) assert.equal(dear(fill(word), PHONE), true, word);
  for (const words of ['မင်္ဂလာပါ ', 'မြန်မာနိုင်ငံသည်အရှေ့တောင်အာရှတွင်တည်ရှိသောနိုင်ငံဖြစ်သည်။', 'ကလေးများသည် ကျောင်းသို့ သွားကြသည်။ ', 'ᠮᠣᠩᠭᠣᠯ ᠪᠢᠴᠢᠭ\u180c ', 'Он сказал:\u2009«да». '])
    for (const room of [DESK, PHONE, QUARTER]) assert.ok(cost(fill(words), room.wide) < 40, words);
});

test('a text of marks that no font has ends in an ellipsis', () => {
  const kept = (unit: string) => cheapPieces(fill(unit), DESK).join('').length;
  for (const mark of ['\u0c04', '\u0d00', '\u0afa', '\u08d3']) assert.ok(kept(`a${mark} `) > 1_500 && kept(`a${mark} `) < 6_000, mark);
  assert.equal(kept('a\u0c02 '), 9_990);
  assert.ok(cost(fill('బొంౄ\u0c04 '), DESK.wide) > BLOCK_MOST);
});

test('letters of two scripts in one unbroken run count at each change', () => {
  for (const unit of ['בا', 'בب', 'कক', 'កก']) assert.equal(dear(fill(unit), DESK), true, unit);
  assert.ok(cost('ילדים ' + 'مرحبا ', DESK.wide) < 1);
});

test('rows of tibetan dots, burmese marks, wide closing signs and a doubled arabic letter are counted', () => {
  assert.ok(cost(fill('\u0f0b'), DESK.wide) > 100);
  assert.equal(cost(fill(SENTENCES.tibetan!), DESK.wide) < 5, true);
  for (const unit of ['\u102b', '\u102b\u102c', '\uff60', '\u3019', '\u0620', '\u070fa']) assert.equal(dear(fill(unit), DESK), true, unit);
  assert.ok(cost(fill('\uff60', 5_000), DESK.wide) > 400);
  assert.ok(tooMuch(Array<number>(60).fill(cost(fill('\u0f0b'), DESK.wide))).length > 50);
});

test('a long row of marks is counted in every script, on a calm page too', () => {
  const calm = { ...DESK, calm: true };
  const over = (text: string) => tooDear(plainWeight(text), DESK) && cost(text, DESK.wide) > PAGE_MOST;
  for (const code of [0x102b, 0x1063, 0x1087, 0x11046, 0x1134d, 0x1a61, 0x1b44, 0x1bf2, 0xa9c0, 0xaa7d]) {
    const mark = String.fromCodePoint(code);
    for (const n of [3_333, 9_990]) assert.ok(over(mark.repeat(n).slice(0, 9_990).toWellFormed()), `${code.toString(16)} ${n}`);
    const pieces = cheapPieces(mark.repeat(3_333), calm);
    assert.ok(pieces.length > 60 && pieces.join('') === mark.repeat(3_333), code.toString(16));
  }
  for (const unit of ['\u1b13\u1b44\u1b44', '\ua98f\ua9c0\ua9c0\ua9c0', '\u1780\u17b6\u17b6']) assert.ok(over(fill(unit, 3_333)), unit);
  for (const words of ['ᬲ᭄ᬯᬲ᭄ᬢ᭄ᬬᬲ᭄ᬢᬸ', 'ꦱꦸꦒꦼꦁꦫꦮꦸꦃꦧꦱꦗꦮ', 'ကြွှေးကျောင်း', 'क्षत्रिय', 'གཏྲྀས་', 'گَرمِی', 'בְּרֵאשִׁ֖ית', 'z̷̢̛̈́̓a̶̡̛̾̏l̵̨̛̐']) assert.equal(weigh(fill(`${words} `)).runs.reduce((sum, run) => sum + run.stacked, 0), 0, words);
});

test('a separator from another font than the letters around it is counted, whatever the separator', () => {
  for (const unit of ['W\u3000', 'a\u3000', 'ק\u3000', '1\u3000', '•\u3000', '😀\u3000', 'WW\u1361', 'a\u1680', 'ק\u0f0b', 'music\u3000and\u3000art\u3000'])
    assert.equal(dear(fill(unit, 4_900), COLUMN), true, unit);
  for (const unit of ['字\u3000', 'あ\u3000', '한\u3000', '。\u3000字', 'አማ\u1361', 'བོད\u0f0b']) assert.ok(cost(fill(unit, 4_900), COLUMN.wide) < 120, unit);
  assert.ok(cost(fill('music\u3000and\u3000art\u3000', 1_000), PHONE.wide) < 2);
});

test('a row of letters that lean on a zero-width space, a soft hyphen or a hyphen is one long stretch, words and numbers are not', () => {
  for (const unit of ['music\u200b', 'Donau\u00addampf\u00ad', 'f\u200b', 'm\u200b', 'm\u00ad', '11\u200b', '4-', 'y-w-']) assert.equal(dear(fill(unit, 4_900), COLUMN), true, unit);
  for (const unit of ['Donau\u00addampf ', 'we go home\u200b and ', 'office-first/', 'AVA WAW ', 'well-known ', '050-1234567,', '1-1 ']) assert.ok(cost(fill(unit, 4_900), COLUMN.wide) < 60, unit);
});

test('a heavy text with separators is cut only where its line may break anyway', () => {
  for (const unit of ['a\u3000', 'f\u200b', 'music\u3000']) {
    const pieces = cheapPieces(fill(unit, 2_000), DESK);
    assert.ok(pieces.length > 5, unit);
    for (const piece of pieces.slice(0, -1)) assert.match(piece, /[\u3000\u200b]$/, unit);
  }
});

test('a separator from another font gets a real break in the canvas of the editor too', () => {
  const root = drawn([new El('p', [fill('a\u3000', 2_000)])], COLUMN, true);
  assert.ok(root.count('WBR') > 50);
  assert.equal(root.textContent.includes(TEXT_BREAK), false);
});

test('a letter with marks of another script is cut into small pieces', () => {
  const { length } = cheapPieces(fill('a\u1712', 2_000), DESK);
  assert.ok(length > 50 && length < 200, `${length}`);
});

test('a page of letters nobody uses together is cut, a page in many languages is not', () => {
  const letters = Array.from({ length: 6_000 }, (_, i) => String.fromCodePoint(0x12000 + (i % 900), 0x20, 0x13000 + (i % 1_000), 0x20, 0xa000 + (i % 1_100)));
  const rare = Array.from({ length: 60 }, (_, i) => weightOf(letters.slice(i * 100, (i + 1) * 100).join(' ')));
  const { rare: each } = limitsOf(rare);
  assert.ok(each < RARE_MOST && rare.some((weight) => tooDear(weight, { ...DESK, rare: each })));
  assert.equal(limitsOf(Object.values(SENTENCES).map((words) => weightOf(markdownToHtml(fill(words))))).rare, Infinity);
});

test('a space between letters of another font is a switch, and costs more in a narrow column', () => {
  for (const unit of ['Ж ', 'ש ', 'Ω ', '字 ']) {
    assert.ok(cost(fill(unit, 3_300), DESK.wide) > 8, unit);
    assert.equal(dear(fill(unit, 3_300), COLUMN), true, unit);
  }
  assert.ok(cost(fill('We ', 3_300), DESK.wide) < 1);
});

test('the limits are where a browser takes a quarter of a second for a block, and half a second for a row of them', () => {
  const longest = (room: Room) => {
    let n = 100;
    while (!dear(fill('ب', n), room)) n += 50;
    return cost(fill('ب', n), room.wide);
  };
  assert.ok(longest(PHONE) >= 250 && longest(PHONE) < 275, `${longest(PHONE)}`);
  assert.ok(longest(DESK) >= 250 && longest(DESK) < 275);
  assert.ok(longest(QUARTER) >= 125 && longest(QUARTER) < 140);
  assert.ok(longest(roomOf(1_000, 1 / 8, 12)) >= 62.5 && longest(roomOf(1_000, 1 / 8, 12)) < 75);
});

test('a page may use rare letters that take 0.4 seconds to look up, not more', () => {
  const page = (count: number) => limitsOf([plainWeight(Array.from({ length: count }, (_, i) => String.fromCodePoint(0xa000 + (i % 1_100) + (i < 1_100 ? 0 : 0x8000))).join(' '))]).rare;
  assert.equal(page(1_100), Infinity);
  assert.equal(page(1_300), Infinity);
  assert.ok(page(1_400) <= 400);
});

test('each thing that takes time is counted by itself', () => {
  const slim = weigh(fill('مرحبا بالعالم ', 3_000));
  assert.ok(costOf(slim, 56) > costOf(slim, 72) + 40);
  assert.ok(cost(fill('字。', 9_000), DESK.wide) > 12);
  const bold = weigh(markdownToHtml(fill('**a**b', 9_000)));
  assert.ok(costOf(bold, DESK.wide) - costOf({ ...bold, runs: bold.runs.map((run) => ({ ...run, boxes: 0 })) }, DESK.wide) > 2);
  assert.ok(weigh(fill('אa ', 9_000)).directions > 17);
  assert.ok(weigh(fill('ש \u200f', 9_000)).directions > 140);
});

test('a block with more marks or rarer letters than its share is over the budget, however cheap it is to draw', () => {
  const list = weigh(markdownToHtml(fill('- a\n', 400)));
  assert.equal(tooDear(list, DESK), false);
  assert.equal(tooDear(list, { ...DESK, parts: 100 }), true);
  assert.equal(tooDear(list, { ...DESK, parts: 100, calm: true }), true);
  const rare = weigh('ꀀ ꀁ ꀂ ꀃ');
  assert.equal(tooDear(rare, DESK), false);
  assert.equal(tooDear(rare, { ...DESK, rare: 1 }), true);
});

test('padding takes from the width a block has', () => {
  assert.ok(roomOf(1_000, 1 / 8, 48).wide < roomOf(1_000, 1 / 8, 0).wide - 80);
  assert.equal(roomOf(1_000, 1 / 32, 48).wide, 8);
});

test('a day of a schedule is weighed and cut like any text', () => {
  const day = 'က'.repeat(500);
  assert.equal(tooDear(plainWeight(day), COLUMN), true);
  const pieces = cheapPieces(day, COLUMN);
  assert.ok(pieces.length > 5);
  assert.equal(tooDear(plainWeight('9:00 <b> & tea\n10:00 a long walk'), DESK), false);
  assert.equal(plainWeight('a\nb').rows.length, 2);
});

test('no cut falls inside letters that are drawn as one', () => {
  for (const letter of ['👨\u200d👩\u200d👧', '👩\u200d💻', 'e\u0301', '👍🏽', '❤️', '🇫🇷', '1️⃣', 'لا', 'لَا', 'क्ष', 'ക്ഷ', 'ක්\u200dෂ', 'က္က', 'น้ำ', 'ນ້ຳ'])
    for (const lead of ['', 'a']) {
      const pieces = clustersOf(lead + letter.repeat(50));
      assert.deepEqual(new Set(pieces.slice(lead.length)), new Set([letter]), letter);
      assert.equal(pieces.join(''), lead + letter.repeat(50));
    }
  const marks = '\u0644' + '\u0301'.repeat(10_000);
  const start = performance.now();
  assert.equal(clustersOf(marks).join(''), marks);
  assert.ok(performance.now() - start < 200);
});

class El {
  nodeType: number;
  nodeName: string;
  data = '';
  parent: El | null = null;
  childNodes: El[] = [];
  constructor(name: string, kids: (El | string)[] = []) {
    this.nodeType = name === '#text' ? 3 : 1;
    this.nodeName = name.toUpperCase();
    this.append(...kids);
  }
  static text(data: string) {
    const node = new El('#text');
    node.data = data;
    return node;
  }
  append(...kids: (El | string)[]) {
    for (const kid of kids) {
      const node = typeof kid === 'string' ? El.text(kid) : kid;
      node.parent = this;
      this.childNodes.push(node);
    }
  }
  replaceChildren(...kids: (El | string)[]) {
    this.childNodes = [];
    this.append(...kids);
  }
  replaceWith(...kids: (El | string)[]) {
    const around = this.parent!.childNodes;
    const at = around.indexOf(this);
    this.parent!.replaceChildren(...around.slice(0, at), ...kids, ...around.slice(at + 1));
  }
  remove() {
    this.replaceWith();
  }
  get html(): string {
    const name = this.nodeName.toLowerCase();
    return this.nodeType === 3 ? this.data : `<${name}>${this.childNodes.map((kid) => kid.html).join('')}</${name}>`;
  }
  get textContent(): string {
    return this.data + this.childNodes.map((kid) => kid.textContent).join('');
  }
  count(name: string): number {
    return Number(this.nodeName === name) + this.childNodes.reduce((sum, kid) => sum + kid.count(name), 0);
  }
}
Object.assign(globalThis, { Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 }, document: { createElement: (name: string) => new El(name) } });
const drawn = (kids: (El | string)[], room: Room, inText = false) => {
  const root = new El('body', kids);
  drawCheaply(root as unknown as Element, weigh(root.childNodes.map((kid) => kid.html).join('')), room, inText);
  return root;
};

test('a cheap drawing keeps every letter and may break anywhere', () => {
  const run = fill('W/', 3_000);
  const root = drawn([new El('p', ['short words ', new El('strong', [run]), run])], PHONE);
  assert.equal(root.textContent, `short words ${run}${run}`);
  assert.ok(root.count('WBR') > 200);
  assert.equal(drawn([new El('p', [fill('short words ')])], PHONE).count('WBR'), 0);
  const apart = drawn(
    [
      new El(
        'p',
        Array.from({ length: 2_000 }, () => new El('strong', ['a']))
      )
    ],
    COLUMN
  );
  assert.ok(apart.count('WBR') > 5);
});

test('only a long run gets breaks, the words beside it stay whole', () => {
  const key = Array.from({ length: 3_000 }, (_, i) => 'k7Qx2ZpL9'[(i * i) % 9]).join('');
  const prose = fill(SENTENCES.english!, 500);
  const eighth = roomOf(1_000, 1 / 8, 12);
  assert.equal(dear(`${prose}\n\nmy key: ${key}`, eighth), true);
  const pieces = (root: El): string[] => root.childNodes.flatMap((kid) => (kid.nodeType === 3 ? [kid.data] : pieces(kid)));
  for (const kids of [
    () => [new El('p', [prose]), new El('p', [`my key: ${key}`])],
    () => [new El('p', [prose, new El('br'), new El('strong', ['my key: ', key]), ' ', prose])],
    () => [new El('ul', [new El('li', [prose]), new El('li', [`(${key}) “${prose}”`])]), new El('p', [prose])]
  ]) {
    const root = drawn(kids(), eighth);
    assert.equal(root.textContent.includes(ELLIPSIS), false);
    assert.ok(root.count('WBR') > 500);
    assert.equal(pieces(drawn(kids(), eighth, true)).join('').replace(/[A-Za-z0-9]{0,40}(\u200b[A-Za-z0-9]{1,40}[)]?)+/g, '').includes(TEXT_BREAK), false);
    for (const word of prose.trim().split(' ').slice(0, -1)) assert.ok(pieces(root).some((piece) => piece.includes(` ${word} `) || piece.startsWith(`${word} `)), word);
  }
  const day = cheapPieces(`${prose}\n“(${prose}\n${key}`, eighth);
  assert.ok(day.length > 500 && day[0]!.startsWith(`${prose}\n“(${prose}\n`));
});

test('a line of a day that ends or starts inside a joined letter does not move the breaks', () => {
  for (const start of ['a\u200d\n) ', '\u0600\n) ', '\n\u0301中 ']) {
    const text = `${start}ordinaryword ${'က'.repeat(480)}`;
    const pieces = cheapPieces(text, COLUMN);
    assert.equal(pieces.join(''), text);
    assert.ok(pieces.length > 50 && pieces[0]!.includes('ordinaryword'), JSON.stringify(start));
  }
});

test('arabic words are never cut in a narrow column', () => {
  const narrow = roomOf(1_000, 3 / 32, 12);
  for (const words of [SENTENCES.arabic!, 'ذهبت مع أصدقائي إلى السوق صباح اليوم واشترينا كتبا جديدة وبعض الفواكه. ']) {
    assert.equal(dear(fill(words, 3_000), narrow), true);
    assert.equal(drawn([new El('p', [fill(words, 3_000)])], narrow).count('WBR'), 0);
  }
  assert.ok(drawn([new El('p', [fill('ب', 3_000)])], narrow).count('WBR') > 100);
});

test('the canvas of the editor has the same breaks inside its text, without an element for each', () => {
  const run = fill('W/', 3_000);
  const kids = () => [new El('p', ['short words ', new El('strong', [run]), run])];
  const page = drawn(kids(), PHONE);
  const canvas = drawn(kids(), PHONE, true);
  assert.equal(canvas.count('WBR'), 0);
  assert.equal(canvas.count('#TEXT'), page.count('#TEXT'));
  assert.equal(canvas.textContent.split(TEXT_BREAK).length - 1, page.count('WBR'));
  assert.equal(canvas.textContent.replaceAll(TEXT_BREAK, ''), page.textContent);
  const slim = drawn([new El('p', [fill('က')])], COLUMN, true);
  assert.ok(slim.textContent.endsWith(ELLIPSIS) && slim.count('WBR') === 0);
});

test('a cheap drawing ends in an ellipsis at its share of breaks, of rare letters and of changes of font', () => {
  assert.equal(ELLIPSIS, '…');
  const all = cheapPieces(fill('ب'), PHONE);
  assert.ok(all.length > 300 && !all.at(-1)!.endsWith('…'));
  const few = cheapPieces(fill('ب'), { ...PHONE, pieces: 100 });
  assert.ok(few.length <= 102 && few.at(-1)!.endsWith('…'));
  const rare = cheapPieces('ꀀ ꀁ ꀂ ꀃ ꀄ ꀅ ꀆ ꀇ', { ...PHONE, rare: 1 }).join('');
  assert.ok(rare.endsWith('…') && rare.length < 12);
  const fonts = cheapPieces(fill('Ж字'), COLUMN).join('');
  assert.ok(fonts.endsWith('…') && fonts.length < 3_000, `${fonts.length}`);
});

test('a cheap drawing that still takes too long ends in an ellipsis', () => {
  const run = fill('က');
  const slim = drawn([new El('p', [run]), new El('p', ['last'])], COLUMN);
  assert.ok(slim.textContent.endsWith(ELLIPSIS) && slim.textContent.length > 500 && slim.textContent.length < run.length);
  const items = drawn(
    [
      new El(
        'ul',
        Array.from({ length: 900 }, () => new El('li', ['a']))
      )
    ],
    { ...DESK, parts: 500 }
  );
  const lines = drawn(
    [
      new El(
        'p',
        Array.from({ length: 900 }, () => new El('br'))
      )
    ],
    { ...DESK, parts: 100 }
  );
  assert.ok(lines.textContent.endsWith(ELLIPSIS));
  assert.equal(items.count('LI'), 250);
  assert.ok(items.textContent.endsWith(ELLIPSIS));
});

const SEPARATOR = '\u180e';
const spaced = (unit: string, times: number, end = ' ') => fill(unit.repeat(times) + end);

test('signs that no font of the letters has count in every script, whatever the pair', () => {
  const full: Record<string, string> = {
    'a separator after hindi letters': spaced(`क${SEPARATOR}`, 200),
    "a separator after n'ko letters": spaced(`ߒ${SEPARATOR}ߞ${SEPARATOR}ߏ${SEPARATOR}`, 60),
    'a separator after cherokee letters': spaced(`Ꮳ${SEPARATOR}Ꮃ${SEPARATOR}`, 90),
    'a separator after kannada letters': spaced(`ಕ${SEPARATOR}`, 200),
    'a joiner after adlam letters': spaced('𞤀\u200d𞤣\u200d', 60),
    'long rows of mongolian letters': spaced('ᠮᠣᠩᠭᠣᠯ', 333),
    'notes between arabic letters': spaced('♪ب', 200, '\n'),
    'stars between arabic letters': spaced('★ب', 200),
    'bullets between syriac letters': spaced('ܐ•', 200),
    'tags between russian letters': spaced('Ж\u{e0061}', 200)
  };
  for (const [name, words] of Object.entries(full)) {
    const ms = cost(words, DESK.wide);
    assert.ok(ms > BLOCK_MOST, `${name} ${Math.round(ms)}`);
    assert.equal(dear(words, DESK), true, name);
  }
  assert.ok(cost(spaced('ሀ•', 200), DESK.wide) < BLOCK_MOST / 2);
});

test('ordinary words with the same signs are drawn as they are', () => {
  const words: Record<string, string> = {
    'mongolian with its separator': `ᠴᠠᠭ${SEPARATOR}ᠠ ᠠᠴᠠ ᠪᠠᠢᠨ${SEPARATOR}ᠠ ᠬᠡᠯᠡ `,
    'mongolian prose': 'ᠮᠣᠩᠭᠣᠯ ᠬᠡᠯᠡ ᠪᠢᠴᠢᠭ ᠦᠨ ᠲᠡᠦᠬᠡ᠃ ',
    'hindi prose': SENTENCES.hindi!,
    'hindi names with dots': 'ए.पी.जे. अब्दुल कलाम, डॉ. बी.आर. आंबेडकर ',
    'hindi city list': '★ मुंबई ★ दिल्ली ★ पुणे ',
    'arabic with notes': '★مرحبا★ يا صديقي ♪ اغنية ♪ ',
    'adlam prose': '𞤀𞤣𞤤𞤢𞤥 𞤆𞤵𞤤𞤢𞤪 𞤫 𞤨𞤵𞤤𞤢𞤪𞤢𞤲 ',
    'a flag of tags': '🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f} go '
  };
  for (const [name, line] of Object.entries(words)) {
    assert.equal(dear(fill(line), DESK), false, name);
    assert.equal(dear(fill(line), QUARTER), false, name);
    assert.ok(cost(fill(line), DESK.wide) < 100, `${name} ${Math.round(cost(fill(line), DESK.wide))}`);
  }
});

test('words with stress marks stay whole in narrow columns, long rows of such letters do not', () => {
  const words: Record<string, string> = {
    russian: 'Замо\u0301к на горе\u0301 и замо\u0301к на двери\u0301: бо\u0301льшая часть дете\u0301й лю\u0301бит чита\u0301ть кни\u0301ги, а и\u0306 е\u0308жик то\u0301же. ',
    greek: SENTENCES.greek!.normalize('NFD'),
    slavonic: 'Гдⷭ҇и поми́лꙋй '
  };
  for (const room of [roomOf(1_233, 1 / 16, 8), roomOf(1_053, 1 / 16, 4), QUARTER])
    for (const [name, line] of Object.entries(words)) {
      const weight = weigh(markdownToHtml(fill(line, 5_000)));
      const full = { ...room, ...limitsOf(Array(12).fill(weight)) };
      const calmly = calm(Array(12).fill(costOf(weight, room.wide)));
      assert.equal(tooDear(weight, { ...full, calm: calmly }), false, `${name} ${Math.round(room.wide)}`);
      const crowded = cheapPieces(`${fill(line, 2_000)}\n${fill('ж\u0301', 2_000)}`, full);
      const last = crowded.findIndex((piece) => piece.includes('\n'));
      assert.ok(last === 0 && crowded.length > 100, `${name} ${Math.round(room.wide)} ${last}`);
    }
  for (const unit of ['ж\u0301', 'жⷭ', 'ω\u0301']) assert.ok(cost(fill(unit), DESK.wide) > PAGE_MOST, unit);
});

test('a long row of a rare indian script costs the square of the letters on a line', () => {
  for (const letter of ['𑒁', '𑆃', '𑠀', '𑨋']) {
    const ms = cost(spaced(letter, 2_000), DESK.wide);
    assert.ok(ms > 200, `${letter} ${ms}`);
  }
});

test('digits and full stops from the font of the letters around them are no change of font', () => {
  for (const unit of ['क१', 'क।', 'ক৫', 'ก๑']) assert.ok(cost(spaced(unit, 100), DESK.wide) < BLOCK_MOST, unit);
  assert.ok(cost(spaced('क★', 100), DESK.wide) > BLOCK_MOST);
});

test('the mongolian separator costs mongolian letters no more than a letter', () => {
  for (const room of [DESK, PHONE]) assert.ok(cost(spaced(`ᠮ${SEPARATOR}`, 100), room.wide) <= cost(spaced('ᠮ', 200), room.wide), `${room.wide}`);
  assert.ok(cost(spaced(`क${SEPARATOR}`, 100), DESK.wide) > BLOCK_MOST);
});

test('signs between single korean letters are counted', () => {
  for (const unit of ['ᄀ★', 'ᅡ★', 'ᄀ•']) assert.equal(dear(spaced(unit, 100), DESK), true, unit);
  assert.ok(cost(spaced('ᄀ', 200), DESK.wide) < 25);
});

test('an accent on arabic letters takes room, so a stretch of them is longer than its letters', () => {
  assert.ok(cost(spaced('ب\u0301', 50), DESK.wide) > PAGE_MOST);
  assert.ok(cost(spaced('ب\u0301', 10), DESK.wide) < 25);
});

test('an accent on a sign that is no letter counts like one on a letter of another font', () => {
  for (const unit of ['→\u0301', '∑\u0301', '■\u0300']) {
    assert.ok(cost(spaced(unit, 200), DESK.wide) > PAGE_MOST, unit);
    assert.ok(cheapPieces(spaced(unit, 200), DESK).length > 200, unit);
  }
});

test('an accent of its own script counts from the fourth in a long stretch on, and takes no room', () => {
  const stretch = (accents: number) => cost(spaced(`${'ж\u0301'.repeat(accents)}${'ж'.repeat(90 - accents)}`, 1), DESK.wide);
  assert.ok(stretch(3) < 100, `${stretch(3)}`);
  assert.ok(stretch(4) > BLOCK_MOST, `${stretch(4)}`);
  assert.ok(stretch(20) > PAGE_MOST);
  assert.ok(cost(spaced('ж\u2de0', 50), DESK.wide) < 150);
});

test('a cheap drawing pays for accents in long rows only', () => {
  const kept = (words: string) => clustersOf(cheapPieces(fill(words), { ...COLUMN, pieces: Infinity }).join('')).length;
  assert.ok(kept('жо\u0301м ') > 1_900, `${kept('жо\u0301м ')}`);
  const longest = Math.max(...cheapPieces(fill('ж\u0301'), DESK).map((piece) => piece.length));
  assert.ok(longest <= 30, `${longest}`);
});

const cycle = (letters: string, sign: string, times = 200) => Array.from({ length: times }, (_, i) => [...letters][i % [...letters].length]! + sign).join('');

test('one full box of letters that change their font beside a mark is drawn the cheap way', () => {
  const full: Record<string, string> = {
    'hebrew letters with an arabic comma': fill(`${cycle('אבגד', '\u060c')}字`, 4_800),
    'latin letters, an accent and an invisible joiner': fill('a\u034fa\u0301\u2060'),
    'a letter, an accent and a word joiner': fill('a\u0301\u034f\u2060'),
    'an accent and a word joiner': fill('a\u0301\u2060'),
    'one accent in a hundred word joiners': fill(`${'a\u2060'.repeat(100)}e\u0301`),
    'vietnamese letters with a tilde': fill('a\u0303ăâ\u0303eê\u0303."'),
    'vietnamese letters beside an accent': fill('a\u0301ơ'),
    'hindi letters with an apostrophe': fill(`${cycle('कखगघचछजझटठडढ', '\u02bc')} `),
    'hebrew letters with private signs': fill(`${cycle('אבגד', '\ue000')} `, 4_800),
    'small letters below the line with a joiner': fill(spaced('ₐ\u034f', 150)),
    'latin letters beside hmong signs': fill(`${'a\u{16b3e}'.repeat(150)} `),
    'latin letters with a greek mark below': fill('a\u0345'),
    'mongolian letters with tags': fill(`${cycle('ᠮᠣᠩᠭ', '\u{e0061}')} `, 3_200)
  };
  for (const [name, words] of Object.entries(full)) {
    assert.ok(cost(words, DESK.wide) > PAGE_MOST, `${name} ${Math.round(cost(words, DESK.wide))}`);
    assert.ok(cheapPieces(words, DESK).length > 50, name);
  }
});

test('a box of joined or marked signs costs enough for a page of them to wait until they are near the screen', () => {
  const full: Record<string, string> = {
    'chinese signs with a hyphen that joins and a thai letter': fill(`${'字\u2011'.repeat(60)}ก`),
    'syriac letters with a joiner': fill(`${cycle('ܫܠܡ', '\u200d')} `),
    'arabic letters without a space': fill(`${cycle('بتثجحخسشصضط', '', 100)} `),
    'thai letters with a joiner': fill(`${cycle('กขคงจฉช', '\u200d')} `),
    'khmer letters with a joiner': fill(`${cycle('កខគឃ', '\u200d')} `),
    'chinese signs with an invisible joiner': fill('字\u034f'),
    'chinese signs with a joiner under an accent': fill('字\u034f\u0301'),
    'a thai letter behind latin letters of two fonts': `${fill('ơaaaaaaa', 9_600)}ก`,
    'arabic letters with accents': fill(`${'ب\u0301'.repeat(200)} `),
    'lightning with an accent': fill('⚡\u0301', 3_000)
  };
  for (const [name, words] of Object.entries(full)) assert.ok(cost(words, DESK.wide) > 80, `${name} ${Math.round(cost(words, DESK.wide))}`);
});

test('ordinary prose with marks, joiners and signs is cheap and drawn as it is', () => {
  const words: Record<string, string> = {
    vietnamese: 'Hôm nay trời đẹp quá, chúng tôi đi dạo bên hồ rồi uống cà phê sữa đá. ',
    'vietnamese with separate marks': 'Hôm nay trời đẹp quá, chúng tôi đi dạo bên hồ. '.normalize('NFD'),
    'hebrew with points': 'בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ׃ ',
    'thai in quotes without a space': 'เขาพูดว่า“สวัสดี”แล้วก็ไป(ไม่กลับมา)อีกเลย ',
    'old greek with separate marks': 'τῷ καλῷ παιδὶ ἐν τῇ σκιᾷ ᾄδει. '.normalize('NFD'),
    syriac: 'ܫܠܡܐ ܥܠܝܟܘܢ ܐܚܐ ܘܚܬܐ ',
    chinese: SENTENCES.chinese!,
    'accented latin': 'Où étais-tu hier, mon élève préféré ? Ça suffit. '.normalize('NFD'),
    'hearts and calls': '❤️☎️⚡️❤️‍🔥 '
  };
  for (const [name, line] of Object.entries(words))
    for (const room of [DESK, PHONE, QUARTER]) {
      assert.ok(cost(fill(line), room.wide) < 100, `${name} ${Math.round(cost(fill(line), room.wide))}`);
      assert.equal(dear(fill(line), room), false, `${name} ${room.wide}`);
    }
});

test('rows of rare letters cost at least what safari was measured to take', () => {
  const rows: [string, string, number][] = [
    ['latin letters with a dot above', fill('aḃ'), 280],
    ['newa', spaced('𑐀', 1_000), 260],
    ['tirhuta', spaced('𑒁', 2_000), 370],
    ['kayah li', spaced('ꤊ', 1_000), 260],
    ['sylheti', spaced('ꠀ', 1_000), 210],
    ['old lao letters', spaced('ຆ', 1_000), 180],
    ['old kana with a joiner', spaced('𛀂\u200d', 150), 80],
    ['hindi letters with a sign of egyptian writing', spaced('क\u{13430}', 150), PAGE_MOST],
    ['hindi letters with a sign that does not exist', spaced('क\u{123c0}', 150), PAGE_MOST]
  ];
  for (const [name, words, ms] of rows) assert.ok(cost(words, DESK.wide) > ms, `${name} ${Math.round(cost(words, DESK.wide))}`);
});

test('faces, glued names, quotes and rows of coloured signs are not taken for changes of font', () => {
  const few = `${'ơa'.repeat(3)}e\u0301${'a'.repeat(150)}`;
  assert.ok(cost(spaced(few, 1), DESK.wide) < 150, `${cost(spaced(few, 1), DESK.wide)}`);
  const eighth = roomOf(941, 1 / 8, 12);
  const sixteenth = roomOf(941, 1 / 16, 4);
  const quarter = roomOf(941, 1 / 4, 12);
  for (const [words, room, most] of [
    ['(◕‿◕✿)ʕ•ᴥ•ʔ༼つ◕_◕༽つ ', eighth, 40],
    ['राम,श्याम,मोहन,गीता,सीता, ', sixteenth, 230],
    ['เขาพูดว่า“สวัสดี”แล้วก็ไป(ไม่กลับมา)อีกเลยวันที่25/12/2568 ', quarter, 40],
    ['✌️☎️⚙️✈️', DESK, 240],
    ['☝🏽⛹🏿✌🏽⚡❤️‍🔥', DESK, 240]
  ] as const)
    assert.ok(cost(fill(words, 9_900), room.wide) < most, `${words} ${Math.round(cost(fill(words, 9_900), room.wide))}`);
});

test('a long joined word counts its signs from other fonts for every row it really fills', () => {
  const words = spaced('ܫ،', 75);
  assert.ok(cost(words, DESK.wide) > 3_000, `${Math.round(cost(words, DESK.wide))}`);
});

test('a list without spaces costs about what safari was measured to take, and next to nothing in a narrow box', () => {
  const lists: [string, string, number][] = [
    ['hindi names', 'राम,श्याम,मोहन,गीता,सीता,', 1_062],
    ['arabic hashtags', '#السعودية#مصر#قطر', 936],
    ['hebrew beside arabic letters', 'בا', 2_775],
    ['singhalese words', 'ශ්‍රීලංකාව,ක්‍රමය,', 467],
    ['faces', 'ಠ_ಠ', 986]
  ];
  for (const [name, unit, ms] of lists) {
    const wide = cost(fill(unit), 928);
    assert.ok(wide > ms * 0.9 && wide < ms * 2.5, `${name} ${Math.round(wide)}`);
    assert.ok(cost(fill(unit, 3_300), 328) < 300, `${name} ${Math.round(cost(fill(unit, 3_300), 328))}`);
  }
  const cuneiform = fill(`${'क\u{1244a}'.repeat(150)} `);
  assert.ok(cost(cuneiform, 928) > PAGE_MOST, `${Math.round(cost(cuneiform, 928))}`);
  const gothic = fill(`${'𐌰\u0f0c'.repeat(150)} `);
  assert.ok(cost(gothic, 928) > PAGE_MOST, `${Math.round(cost(gothic, 928))}`);
  assert.ok(cost(gothic, 328) > 120, `${Math.round(cost(gothic, 328))}`);
  const unknown = fill(`${'a\u0e00'.repeat(100)}e\u0301`);
  assert.ok(cost(unknown, 328) > PAGE_MOST, `${Math.round(cost(unknown, 328))}`);
  const music = fill(`${'క\u{1d173}'.repeat(150)} `);
  assert.ok(cost(music, 328) > PAGE_MOST, `${Math.round(cost(music, 328))}`);
  assert.ok(cost(fill('🕊❤س', 1_600), 928) < 160, `${cost(fill('🕊❤س', 1_600), 928)}`);
});

test('half a box of letters that change their font is drawn the cheap way on an empty page too', () => {
  const calmRoom = { ...DESK, calm: true };
  for (const [name, words] of Object.entries({
    'hindi letters with an apostrophe': fill(`${cycle('कखगघचछजझटठडढ', '\u02bc')} `, 4_000),
    'russian letters with a tibetan dot': fill(`${cycle('абвгде', '\u0f0c')} `, 4_000)
  })) {
    assert.ok(cost(words, DESK.wide) < PAGE_MOST, name);
    assert.equal(dear(words, calmRoom), true, name);
    assert.ok(cheapPieces(words, calmRoom).length > 20, name);
  }
  assert.equal(dear(fill('राम,श्याम,मोहन,गीता,सीता,', 1_500), calmRoom), false);
  assert.equal(dear(fill('Hôm nay trời đẹp quá, chúng tôi đi dạo bên hồ. '.normalize('NFD')), calmRoom), false);
});

test('letters that lie in two files of the font of the page are a change of font', () => {
  for (const [name, unit] of Object.entries({ 'polish beside plain letters': 'ąa', 'vietnamese beside polish letters': 'ăą' })) {
    const words = spaced(unit, 100, 'e\u0301 ');
    assert.ok(cost(words, DESK.wide) > PAGE_MOST, `${name} ${Math.round(cost(words, DESK.wide))}`);
    assert.equal(dear(words, DESK), true, name);
  }
  for (const unit of ['ąč', 'ăơ', 'ab']) assert.equal(dear(spaced(unit, 100, 'e\u0301 '), DESK), false, unit);
});

test('a joiner on chinese, japanese or korean signs is a change of font', () => {
  for (const letters of ['字天文', 'かなカ', '한국말']) assert.ok(cost(fill(cycle(letters, '\u034f')), DESK.wide) > PAGE_MOST, letters);
});

test('a change of font costs nothing in a stretch that is shorter than its line', () => {
  for (const words of [spaced('カ\u200d', 20, 'ก '), spaced('a\u0345', 20)]) {
    assert.ok(cost(words, DESK.wide) < 25, `${words.slice(0, 2)} ${Math.round(cost(words, DESK.wide))}`);
    assert.equal(dear(words, DESK), false);
  }
});

test('changes of font count in a stretch of a single line', () => {
  const words = spaced('क\ufeff', 40).slice(0, 1_000);
  assert.ok(cost(words, DESK.wide) > BLOCK_MOST, `${Math.round(cost(words, DESK.wide))}`);
  assert.equal(dear(words, DESK), true);
});

test('single korean letters are no letters of a shaped script, so a joiner between them costs nothing', () => {
  const eighth = roomOf(1_000, 1 / 8, 12);
  assert.equal(dear(spaced('ᄀ\u2060', 40), eighth), false);
});

test('mongolian letters with a joiner stay whole in a narrow column, where few of them fit on a line', () => {
  const eighth = roomOf(1_000, 1 / 8, 12);
  assert.equal(dear(spaced(cycle('ᠮᠣᠩ', '\u200d', 60), 1), eighth), false);
});

const TILES: Record<string, string> = { chinese: '字天文', japanese: 'かなカ', korean: '한국말', pictures: '😀🎉🔥', tangut: '𗀀𗀁𗀂' };
const HOLDING = ['\u035c', '\u0361', '\u0362', '\u1aeb', '\u1dcd', '\u1dfc', '\ufe20', '\ufe22', '\ufe24', '\ufe26', '\ufe27', '\ufe29', '\ufe2b', '\ufe2d', '\ufe2e', '\u{1107f}', '\u{16fe4}'];
const PARTING = ['\u0301', '\u0332', '\u0336', '\u0483', '\u20dd', '\u302a', '\u3099', '\ufe21', '\ufe23', '\ufe25', '\ufe28', '\ufe2a', '\ufe2c', '\ufe2f'];

test('signs whose mark lets no line break after it are one long stretch and drawn the cheap way', () => {
  for (const [name, letters] of Object.entries(TILES))
    for (const mark of HOLDING) {
      const words = fill(cycle(letters, mark), 9_600);
      const what = `${name} ${mark.codePointAt(0)!.toString(16)}`;
      assert.equal(dear(words, DESK), true, what);
      assert.equal(dear(words.slice(0, 3_330).toWellFormed(), DESK), true, `${what} on a full page`);
      assert.ok(cheapPieces(words, DESK).length > 50, what);
    }
  for (const letters of ['字ⴰ天ⴱ文ⴳ', 'ሀ字ለ天']) assert.equal(dear(fill(cycle(letters, '\ufe20'), 9_600), DESK), true, letters);
});

test('signs whose mark leaves the line free to break after each of them are drawn as they are', () => {
  for (const [name, letters] of Object.entries(TILES))
    for (const mark of PARTING) {
      for (const room of [DESK, PHONE]) assert.equal(dear(fill(cycle(letters, mark), 9_600), room), false, `${name} ${mark.codePointAt(0)!.toString(16)} ${room.wide}`);
    }
});

test('flags with such a mark are one long stretch, whole or in halves, and halves are parted without an element', () => {
  for (const unit of ['🇫\ufe20🇷\ufe20', '🇫🇷\ufe20🇯🇵\ufe20', '🇫\u0361🇷\u0361']) assert.equal(dear(fill(unit, 9_600), DESK), true, unit);
  for (const room of [DESK, PHONE]) for (const unit of ['🇫🇷🇯🇵', '🇫\u0301🇷\u0301', '🇫🇷\u0301']) assert.equal(dear(fill(unit, 9_600), room), false, `${unit} ${room.wide}`);
});

test('a mark from another font counts on every sign that no line may start with', () => {
  for (const unit of ['ァ\u0301ッ\u0301', 'ッ\ufe0f', '々\u302a〻\u302a', '。\u302a、\u302a']) assert.equal(dear(fill(unit, 9_600), { ...DESK, calm: true }), true, unit);
  for (const unit of ['ァ\u3099ッ\u3099', 'ー\u3099']) assert.equal(dear(fill(unit, 9_600), { ...DESK, calm: true }), false, unit);
});

test('flags in brackets and old korean with tone marks cost what they did', () => {
  const narrow = { ...roomOf(941, 1 / 16, 4), calm: true };
  for (const unit of ['(🇫🇷)', '“🇫🇷”', '🇫🇷+', '🇫\u200d🇷']) assert.equal(dear(fill(unit, 5_000), narrow), false, unit);
  const korean = '나랏〮말〯ᄊᆞ미〮듀ᇰ귁〮에〮달아〮문ᄍᆞᆼ와〮로〮서르ᄉᆞᄆᆞᆺ디〮아니〮ᄒᆞᆯᄊᆡ〮'.normalize('NFD');
  assert.equal(dear(fill(korean, 1_000), roomOf(941, 1, 12)), false);
});

test('ordinary words with tied letters are drawn as they are', () => {
  const words: Record<string, string> = {
    'sounds of speech': 't͡ʃɛt͡ʃnʲ d͡ʒʌd͡ʒ k͡pɛlɛ ɡ͡b t͡sʊk ',
    'russian in latin letters': 'I͡Uriĭ poekhal v t͡sirk i kupil i͡abloki dli͡a sestry. ',
    'old church words': 'х\ufe2eр\ufe2fтосъ бж\ufe24е\ufe25ственный ',
    'one tied pair in chinese': '這個音讀作t͡s，不是字\ufe20天，請再聽一次。',
    'japanese with voiced marks apart': 'がぎぐげご、ざじずぜぞ。パーティーでピザ。'.normalize('NFD')
  };
  for (const [name, line] of Object.entries(words))
    for (const room of [DESK, PHONE, QUARTER]) assert.equal(dear(fill(line), room), false, `${name} ${room.wide}`);
});
