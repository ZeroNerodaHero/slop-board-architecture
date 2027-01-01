const { expect, runAll, until, wait } = require('./about-mock');
const BOX = '#about-block-modal [contenteditable="true"]';
const JOINED = 'otterpuffotterpuffotter';
const FLYING = 'fireflyflickerfinflock';
const ARROWS = '-->'.repeat(8);
const WORDS = [JOINED, FLYING, ARROWS, `*${JOINED}* and moss`, `- ${JOINED}\n- moss`];
const PAIRS = ['tt', 'ff', 'fi', 'fl'];

const same = (got, want, what) => expect(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);

const place = (at, made) => {
  const [first] = at.api.live.blocks;
  const blocks = made.map((more, i) => ({ ...first, id: `cut${i}`, fill: 'none', h: 20, ...more }));
  at.api.live = { cols: 16, blocks };
  at.api.draft = { cols: 16, blocks };
};

const sized = async (at, size) => {
  await at.tab.evaluate((text) => localStorage.setItem('settings.textSize', String(text)), size);
  await at.reload();
  await at.tab.locator('[data-kind]').first().waitFor();
  await at.tab.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(300);
};

const linesOf = (tab, where) =>
  tab.locator(where).first().evaluate((cell) => {
    const box = cell.matches('.about-md') ? cell : cell.querySelector('.about-md');
    const edge = box.getBoundingClientRect();
    const scale = edge.width / box.offsetWidth;
    const range = document.createRange();
    const lines = [];
    let over = -99;
    for (const row of box.querySelectorAll('p, li')) {
      const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      let top = null;
      for (let node = walk.nextNode(); node; node = walk.nextNode())
        for (let i = 0; i < node.length; i += 1) {
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const r = [...range.getClientRects()].findLast(({ width }) => width > 0);
          if (!r) continue;
          if (top === null || Math.abs(r.top - top) > r.height / 2) lines.push('');
          top = r.top;
          lines[lines.length - 1] += node.data[i];
          if (node.data[i].trim()) over = Math.max(over, (r.right - edge.right) / scale);
        }
    }
    return { lines: lines.map((line) => line.trim()), over };
  });

const openBox = async (tab, id) => {
  await tab.locator(`[data-block="${id}"] > [role=button]`).focus();
  await tab.keyboard.press('Enter');
  await tab.locator(BOX).waitFor();
  await until(() => tab.locator(BOX).evaluate((el) => document.activeElement === el), 'the box has the caret');
  await wait(300);
};

const closeBox = async ({ tab, press }) => {
  await press('#about-modal-close');
  await tab.locator('#about-modal-face').waitFor({ state: 'detached' });
};

const rounding = (tab) =>
  tab.evaluate(() => {
    const one = document.createElement('span');
    one.style.cssText = 'position:absolute;font-size:13px';
    document.body.append(one);
    const whole = [...'aenors'].every((letter) => {
      one.textContent = letter;
      return Math.abs(one.getBoundingClientRect().width % 1) < 0.01;
    });
    one.remove();
    return whole ? 1.05 : 0.5;
  });

const joinedIn = (tab, word) =>
  tab.locator(BOX).evaluate((box, wanted) => {
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) if (node.data.includes(wanted)) return getComputedStyle(node.parentElement).fontVariantLigatures !== 'none';
    return `no ${wanted}`;
  }, word);

const caretAt = (tab, at) =>
  tab.locator(BOX).evaluate((box, wanted) => {
    let left = wanted;
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (left <= node.length) return getSelection().collapse(node, left);
      left -= node.length;
    }
    throw new Error(`no place ${wanted}`);
  }, at);

const caretOf = (tab) =>
  tab.locator(BOX).evaluate((box) => {
    const { anchorNode, anchorOffset } = getSelection();
    const range = document.createRange();
    range.setStart(box, 0);
    range.setEnd(anchorNode, anchorOffset);
    return range.toString().length;
  });

const paste = (tab, words) =>
  tab.locator(BOX).evaluate((el, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, words);

const text = (tab) => tab.locator(BOX).evaluate((el) => el.textContent.replaceAll('\u200b', ''));
const html = (tab) => tab.locator(BOX).evaluate((el) => el.innerHTML);
const saved = (at, id, want) => until(() => at.api.draft?.blocks.find((b) => b.id === id)?.md === want, `the saved words are ${want}, last ${JSON.stringify(at.api.draft?.blocks.find((b) => b.id === id)?.md)}`);

const asOnThePage = (size) => async (at) => {
  const { tab } = at;
  const made = WORDS.flatMap((md, i) => [1, 2, 3].map((w, j) => ({ md, w, col: 1 + j * 4, row: 1 + i * 20 })));
  place(at, made);
  await sized(at, size);
  const most = await rounding(tab);
  const page = [];
  for (const i of made.keys()) page.push(await linesOf(tab, `#profile-ann-cut${i}`));
  await at.edit();
  const wrong = [];
  const judge = (what, i, { lines, over }) => {
    const name = `${what} ${made[i].w} wide, ${made[i].md.slice(0, 8)}`;
    if (over > most) wrong.push(`${name}: ${over.toFixed(1)} px over`);
    if (lines.join('/') !== page[i].lines.join('/')) wrong.push(`${name}: ${lines.join('/')}, on the page ${page[i].lines.join('/')}`);
  };
  for (const i of made.keys()) {
    judge('grid', i, await linesOf(tab, `[data-block="cut${i}"]`));
    await openBox(tab, `cut${i}`);
    judge('box', i, await linesOf(tab, BOX));
    await closeBox(at);
  }
  same(wrong, [], 'broken words');
};

const wideOf = (tab, where) =>
  tab.locator(where).first().evaluate((cell) => parseFloat(getComputedStyle(cell.matches('.about-md') ? cell : cell.querySelector('.about-md')).width));

const asWideAsThePage = (size) => async (at) => {
  const { tab } = at;
  const made = ['none', 'card'].flatMap((fill, i) => [1, 2, 3].map((w, j) => ({ md: 'an otter by the river', fill, w, col: 1 + j * 4, row: 1 + i * 20 })));
  place(at, made);
  await sized(at, size);
  const page = [];
  for (const i of made.keys()) page.push(await wideOf(tab, `#profile-ann-cut${i}`));
  expect(page.some((px) => Math.abs(px - Math.round(px)) > 0.2), `every block is a whole number of px wide: ${page}`);
  await at.edit();
  const wrong = [];
  for (const [i, { w, fill }] of made.entries()) {
    const grid = await wideOf(tab, `[data-block="cut${i}"]`);
    await openBox(tab, `cut${i}`);
    const box = await wideOf(tab, BOX);
    await closeBox(at);
    if (Math.max(Math.abs(grid - page[i]), Math.abs(box - page[i])) > 0.02) wrong.push(`${w} wide, ${fill}: page ${page[i]}, grid ${grid}, box ${box}`);
  }
  same(wrong, [], 'widths');
};

const trueLines = (tab, where) =>
  tab.locator(where).first().evaluate((cell) => {
    const box = cell.matches('.about-md') ? cell : cell.querySelector('.about-md');
    const range = document.createRange();
    const lines = [...box.querySelectorAll('p, li')].flatMap((line) => {
      const found = [];
      const room = parseFloat(getComputedStyle(line).width);
      const text = document.createTreeWalker(line, NodeFilter.SHOW_TEXT).nextNode();
      const row = text.parentElement;
      let top = null;
      for (let i = 0; i < text.length; i += 1) {
        range.setStart(text, i);
        range.setEnd(text, i + 1);
        const r = [...range.getClientRects()].findLast(({ width }) => width > 0);
        if (!r) continue;
        if (top === null || Math.abs(r.top - top) > r.height / 2) found.push({ row, room, words: '' });
        top = r.top;
        found.at(-1).words += text.data[i];
      }
      return found;
    });
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
    const spans = lines.map(({ row, words }) => {
      const look = getComputedStyle(row);
      const span = document.createElement('span');
      span.style.display = 'inline-block';
      for (const name of ['fontSize', 'fontWeight', 'fontFamily', 'letterSpacing', 'wordSpacing', 'fontVariantLigatures']) span.style[name] = look[name];
      span.textContent = words.trim();
      probe.append(span);
      return span;
    });
    document.body.append(probe);
    const over = spans.map((span, i) => span.getBoundingClientRect().width - lines[i].room);
    probe.remove();
    return lines.map(({ words }, i) => ({ words: words.trim(), over: over[i] }));
  });

const TAILS = ['fine', 'and', 'rain', 'cliff', 'of it', 'fish', 'sun', 'moss', 'by near sun and'];

const spacesIn = (tab, where) =>
  tab.locator(where).evaluateAll((rows) => {
    const probe = document.createElement('span');
    probe.textContent = ' ';
    document.body.append(probe);
    const found = rows.map((row) => {
      const look = getComputedStyle(row);
      probe.style.cssText = 'position:absolute;white-space:pre';
      for (const name of ['fontSize', 'fontWeight', 'fontFamily']) probe.style[name] = look[name];
      const own = probe.getBoundingClientRect().width;
      for (const name of ['letterSpacing', 'wordSpacing']) probe.style[name] = look[name];
      return { words: row.textContent.split(' ').slice(1).join(' '), part: Math.round((probe.getBoundingClientRect().width / own) * 100) / 100 };
    });
    probe.remove();
    return found;
  });

const undoTo = async (tab, want) => {
  for (let i = 0; i < 20 && (await html(tab)) !== want; i += 1) await tab.keyboard.press('ControlOrMeta+z');
  same(await html(tab), want, 'the box after every undo');
};

const growing = (pair) => async (at) => {
  const { tab } = at;
  const word = `mo${pair}`;
  place(at, [{ md: word, w: 2 }]);
  await sized(at, 100);
  await at.edit();
  await openBox(tab, 'cut0');
  await caretAt(tab, word.length);
  same(await joinedIn(tab, pair), true, `${word} is joined`);
  const more = `${pair}o`.repeat(8);
  await tab.keyboard.type(more);
  same(await text(tab), word + more, 'the typed word');
  same(await joinedIn(tab, pair), false, `${word + more} is joined`);
  expect((await linesOf(tab, BOX)).over <= (await rounding(tab)), `${word + more} stands over the edge`);
  for (let i = 0; i < more.length; i += 1) await tab.keyboard.press('Backspace');
  same(await text(tab), word, 'the word after backspace');
  same(await joinedIn(tab, pair), true, `${word} is joined again`);
};

const CASES = {
  'computer only: a broken word stands in the box as on the page': asOnThePage(100),
  'computer only: a broken word stands in the box as on the page at text 125': asOnThePage(125),
  'computer only: the box is as wide as the block on the page': asWideAsThePage(100),
  'computer only: the box is as wide as the block on the page at text 125': asWideAsThePage(125),
  'computer only: the word behind a broken word stays inside the edge': async (at) => {
    const { tab } = at;
    const long = `${JOINED}puffotterpuff`;
    place(at, [1, 2, 3].map((w, i) => ({ md: TAILS.map((tail) => `${long} ${tail}`).join('\n\n'), w, h: 40, col: 1 + i * 4 })));
    await sized(at, 100);
    await at.edit();
    const wrong = [];
    const judge = (what, lines) => wrong.push(...lines.filter(({ over }) => over > 1).map(({ words, over }) => `${what}: ${words} is ${over.toFixed(2)} px over`));
    same(await tab.locator('[data-block="cut0"] .about-md').evaluate((el) => [...el.children].slice(-2).map((row) => [row.textContent.split(' ')[1], getComputedStyle(row).wordSpacing])), [['moss', '0px'], ['by', '0px']], 'the spaces of lines that fit');
    for (const i of [0, 1, 2]) {
      judge(`grid ${i + 1} wide`, await trueLines(tab, `[data-block="cut${i}"]`));
      await openBox(tab, `cut${i}`);
      judge(`box ${i + 1} wide`, await trueLines(tab, BOX));
      same(/style=/.test(await html(tab)), false, 'a mark of the measuring in the box');
      await closeBox(at);
    }
    same(wrong, [], 'lines over the edge');
  },
  'computer only: a space behind a broken word keeps its width on the page and three quarters of it in the editor': async (at) => {
    const { tab, engine } = at;
    const long = `${JOINED}puffotterpuff`;
    place(at, ['geist', 'serif', 'display', 'mono'].map((font, i) => ({ md: TAILS.map((tail) => `${long} ${tail}`).join('\n\n'), w: 1, h: 40, col: 1 + i * 4, font })));
    for (const [size, width] of [[100, 1280], [125, 1100]]) {
      await tab.setViewportSize({ width, height: 900 });
      await sized(at, size);
      const page = await spacesIn(tab, '[id^="profile-ann-cut"] .about-md p');
      same(page.length, 4 * TAILS.length, 'the lines of the page');
      same(page.filter(({ part }) => part !== 1), [], `changed spaces on the page at text ${size}`);
      await at.edit();
      const kept = await spacesIn(tab, '[data-block] .about-md p');
      same(kept.length, 4 * TAILS.length, 'the lines of the editor');
      same(kept.filter(({ part }) => part < 0.74), [], `narrow spaces in the editor at text ${size}`);
      same(kept.some(({ part }) => part < 1), engine === 'webkit', `a space is drawn closer in the editor at text ${size}`);
    }
  },
  'computer only: a letter size written after the letters arrive keeps the word behind a broken word inside the edge': async (at) => {
    const { tab } = at;
    place(at, [{ md: '- {2xl|mosswcliff of i}', w: 1, font: 'geist' }]);
    at.api.live.cols = at.api.draft.cols = 32;
    let arrive;
    let gate = null;
    await tab.context().route(/\.woff2/, async (route) => {
      await gate;
      await route.continue().catch(() => undefined);
    });
    await sized(at, 100);
    const wrong = [];
    const size = () => tab.locator('[data-block="cut0"] .about-md [data-size]').evaluate((el) => getComputedStyle(el).fontSize);
    for (const width of [780, 1020, 1180]) {
      await tab.setViewportSize({ width, height: 900 });
      gate = new Promise((done) => (arrive = done));
      await tab.reload({ waitUntil: 'domcontentloaded' });
      await at.edit();
      await tab.locator('[data-block="cut0"] .about-md').waitFor();
      await wait(500);
      const before = await size();
      arrive();
      gate = null;
      await until(async () => (await size()) !== before, `the letters change their size at ${width}`);
      await wait(500);
      wrong.push(...(await trueLines(tab, '[data-block="cut0"]')).filter(({ over }) => over > 1).map(({ words, over }) => `at ${width}: ${words} is ${over.toFixed(2)} px over`));
    }
    same(wrong, [], 'lines over the edge');
  },
  'computer only: a key in a long text asks few places, with marks and accents too': async (at) => {
    const { tab } = at;
    place(at, [{ md: Array.from({ length: 60 }, (_, i) => `${JOINED}. moss${i}, ötter${FLYING} fine${i}`).join(' '), w: 1, h: 40 }]);
    await sized(at, 100);
    await at.edit();
    await openBox(tab, 'cut0');
    await caretAt(tab, (await text(tab)).length);
    await tab.keyboard.type('a');
    await wait(300);
    await tab.evaluate(() => {
      window.asked = 0;
      const { getClientRects } = Range.prototype;
      Range.prototype.getClientRects = function () {
        window.asked += 1;
        return getClientRects.call(this);
      };
    });
    await tab.keyboard.type('b');
    await wait(300);
    const asked = await tab.evaluate(() => window.asked);
    expect(asked < 150, `${asked} places asked for one letter`);
  },
  'computer only: a broken word is drawn the same whatever stands before it': async (at) => {
    const { tab } = at;
    const word = `${JOINED}puffotterpuff`;
    const fronts = ['', 'a ', 'moss ', 'by the sea ', `${JOINED} `, `${FLYING}. `, 'mo-ss '];
    const ends = ['fine', 'and'];
    const all = ends.flatMap((end) => fronts.map((front) => `${front}${word} ${end}`));
    place(at, [
      ...ends.map((end, i) => ({ md: `${word} ${end}`, w: 1, h: 40, col: 15 + i })),
      ...all.map((md, i) => ({ md, w: 1, h: 40, col: 1 + i })),
    ]);
    await sized(at, 100);
    await at.edit();
    const look = (where) =>
      tab.locator(where).first().evaluate((row) => {
        const { wordSpacing, letterSpacing, fontVariantLigatures } = getComputedStyle(row);
        return [wordSpacing, letterSpacing, fontVariantLigatures].join(' ');
      });
    const fresh = [];
    for (const i of all.keys()) fresh.push(await look(`[data-block="cut${i + ends.length}"] .about-md p`));
    const wrong = [];
    for (const [e, end] of ends.entries()) {
      await openBox(tab, `cut${e}`);
      let before = 0;
      for (const i of [...fronts.keys(), ...[...fronts.keys()].reverse()]) {
        const front = fronts[i];
        await tab.locator(BOX).evaluate((box, upTo) => {
          const { firstChild } = box.querySelector('p');
          getSelection().setBaseAndExtent(firstChild, 0, firstChild, upTo);
        }, before);
        if (front) await tab.keyboard.type(front);
        else if (before) await tab.keyboard.press('Backspace');
        before = front.length;
        await wait(100);
        same((await text(tab)).replaceAll('\u00a0', ' '), `${front}${word} ${end}`, 'the typed words');
        const want = fresh[e * fronts.length + i];
        for (const where of [`${BOX} p`, `[data-block="cut${e}"] .about-md p`]) {
          const got = await look(where);
          if (got !== want) wrong.push(`${front}… ${end}: ${got}, not ${want}`);
        }
      }
      await closeBox(at);
    }
    same(wrong, [], 'other spacing than a block opened fresh');
  },
  'computer only: words that do not break keep their joined letters': async (at) => {
    const { tab } = at;
    place(at, [{ md: 'an otter off the cliff\n\nfive flat fish', w: 6 }, { md: `an otter\n\n${JOINED}`, w: 2, col: 9 }]);
    await sized(at, 100);
    await at.edit();
    await openBox(tab, 'cut0');
    for (const word of ['otter', 'cliff', 'five']) same(await joinedIn(tab, word), true, `${word} is joined`);
    await closeBox(at);
    await openBox(tab, 'cut1');
    same(await joinedIn(tab, 'an otter'), true, 'the line above a broken word is joined');
    same(await joinedIn(tab, JOINED), false, 'the broken word is joined');
  },
  'computer only: every joined pair of a line with a broken word is apart, and nothing else': async (at) => {
    const { tab } = at;
    const md = `an otter ${JOINED}\n\na little puff *cliff*`;
    place(at, [{ md, w: 2 }]);
    await sized(at, 100);
    await at.edit();
    const looks = (where) => tab.locator(where).evaluate((el) => [...el.querySelectorAll('p, em, i')].map((one) => getComputedStyle(one).fontVariantLigatures));
    const plain = await tab.locator('[data-block="cut0"] .about-md').innerHTML();
    same(await looks('[data-block="cut0"]'), ['none', 'normal', 'normal'], 'the letters in the grid');
    await openBox(tab, 'cut0');
    same(await looks(BOX), ['none', 'normal', 'normal'], 'the letters in the box');
    same(await html(tab), plain, 'the box holds only its words');
    for (const [spot, word] of [[3, 'xx'], [20, 'tt'], [9, 'ff']]) {
      await caretAt(tab, spot);
      await tab.keyboard.type(word);
      same((await looks(BOX))[0], 'none', `the letters after ${word}`);
    }
    await undoTo(tab, plain);
    await caretAt(tab, (await text(tab)).length);
    await tab.keyboard.type(' elm');
    await until(() => /elm\*?$/.test(at.api.draft.blocks[0].md), 'the words are saved');
    same(at.api.draft.blocks[0].md.replace(/ elm(?=\*?$)/, ''), md, 'the saved words');
  },
  ...Object.fromEntries(PAIRS.map((pair) => [`computer only: ${pair} comes apart and joins again as a word grows and shrinks`, growing(pair)])),
  'computer only: typing goes on before, inside and after a broken word': async (at) => {
    const { tab } = at;
    place(at, [{ md: `${JOINED} moss`, w: 2 }]);
    await sized(at, 100);
    await at.edit();
    await openBox(tab, 'cut0');
    let words = `${JOINED} moss`;
    const plain = await html(tab);
    for (const [spot, what] of [[0, 'before'], [2, 'inside a pair'], [11, 'inside'], [JOINED.length, 'after']]) {
      await caretAt(tab, spot);
      await tab.keyboard.type('elm');
      words = `${words.slice(0, spot)}elm${words.slice(spot)}`;
      same(await text(tab), words, `typed ${what} the word`);
      same(await caretOf(tab), spot + 3, `the caret ${what} the word`);
      await tab.keyboard.press('ArrowLeft');
      same(await caretOf(tab), spot + 2, `the caret one letter back, ${what} the word`);
      await tab.keyboard.press('ArrowRight');
      for (let i = 0; i < 3; i += 1) await tab.keyboard.press('Backspace');
      words = `${words.slice(0, spot)}${words.slice(spot + 3)}`;
      same([await text(tab), await caretOf(tab)], [words, spot], `taken back ${what} the word`);
    }
    same(await html(tab), plain, 'the box holds only its words');
    await caretAt(tab, 5);
    await paste(tab, 'fluff');
    words = `otterfluff${words.slice(5)}`;
    same([await text(tab), await caretOf(tab)], [words, 10], 'pasted inside the word');
    await tab.locator(BOX).evaluate((box) => {
      const { firstChild } = box.querySelector('p');
      getSelection().setBaseAndExtent(firstChild, 5, firstChild, 10);
    });
    await tab.keyboard.type('s');
    words = `otters${words.slice(10)}`;
    same([await text(tab), await caretOf(tab)], [words, 6], 'typed over a pick');
    await saved(at, 'cut0', words);
    same(/ligature|data-cut|style=/.test(await html(tab)), false, 'a mark in the box');
  },
  'computer only: undo and redo in a broken word': async (at) => {
    const { tab } = at;
    place(at, [{ md: JOINED, w: 2 }]);
    await sized(at, 100);
    await at.edit();
    await openBox(tab, 'cut0');
    const plain = await html(tab);
    await caretAt(tab, 11);
    await tab.keyboard.type('fitting');
    const typed = `${JOINED.slice(0, 11)}fitting${JOINED.slice(11)}`;
    same(await text(tab), typed, 'the typed word');
    await undoTo(tab, plain);
    same(await caretOf(tab), 11, 'the caret after undo');
    for (let i = 0; i < 20 && (await text(tab)) !== typed; i += 1) await tab.keyboard.press('ControlOrMeta+Shift+z');
    same([await text(tab), await caretOf(tab)], [typed, 18], 'after redo');
    same(await joinedIn(tab, 'fitting'), false, 'the word after redo is joined');
    await undoTo(tab, plain);
    await saved(at, 'cut0', JOINED);
  },
  'computer only: letters composed in a broken word': async (at) => {
    const { tab } = at;
    place(at, [{ md: JOINED, w: 2 }]);
    await sized(at, 100);
    await at.edit();
    await openBox(tab, 'cut0');
    await caretAt(tab, 11);
    const keys = await at.context.newCDPSession(tab);
    for (const part of ['f', 'fi', 'fitt']) {
      await keys.send('Input.imeSetComposition', { text: part, selectionStart: part.length, selectionEnd: part.length });
      same(await text(tab), JOINED.slice(0, 11) + part + JOINED.slice(11), `while ${part} is composed`);
    }
    await keys.send('Input.insertText', { text: 'fitting' });
    const typed = `${JOINED.slice(0, 11)}fitting${JOINED.slice(11)}`;
    same([await text(tab), await caretOf(tab)], [typed, 18], 'the composed word');
    await saved(at, 'cut0', typed);
    await tab.keyboard.press('ControlOrMeta+z');
    same(await text(tab), JOINED, 'after undo');
  }
};

runAll(CASES, { read: true });
