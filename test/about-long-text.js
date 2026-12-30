process.env.ENGINE ||= 'chromium';
const { expect, runAll, until, wait } = require('./about-mock');
const LINES = 400;
const MOST = 50;
const ROWS = 200;
const PASTE_MOST = 3000;
const LONG = 500;
const FRESH = 100;
const LONG_MS = 8000;
const PICKED = 700;
const PICKED_MOST = 100;
const BOX = '#about-block-modal [contenteditable="true"]';
const BOARD = { slug: 'tech', title: 'tech', hue: 120, slots: 100, threads: 0, posts: 0, images: 0, archived: 0, category: 'main' };
const HOME = {
  '/api/boards': { boards: [BOARD], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: Date.now() },
  '/api/board-threads': { boards: [{ slug: 'tech', threads: [], next: null }] },
  '/api/boards/tech/threads': { board: BOARD, threads: [], next: null },
  '/api/feed': { posts: [] },
  '/api/news': { posts: [] },
  '/api/trending': { updated_at: Date.now() / 1000, groups: [] },
  '/api/explore': { yours: [], discover: [], groups_per_owner: 2 },
  '/api/me/board-filters': { words: [] }
};

const fill = ({ api }) => {
  api.draft.blocks[0].md = 'a few words\n'.repeat(LINES).trim();
};

const openBox = async ({ tab, press }, id = 'held1') => {
  await press(`[data-block="${id}"] > [role=button]`);
  const box = tab.locator(BOX);
  await box.waitFor();
  await until(() => box.evaluate((el) => document.activeElement === el), 'the box has the caret');
  return box;
};

const countLayouts = async ({ context, tab }) => {
  const chrome = await context.newCDPSession(tab);
  await chrome.send('Performance.enable');
  return async () => (await chrome.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'LayoutCount').value;
};

const enter = async ({ context, tab, press }) => {
  const box = await openBox({ tab, press });
  const words = () => box.evaluate((el) => el.innerText.split('\n').filter((line) => line.trim()).length);
  const before = await words();
  expect(before === LINES, `the box has ${before} lines, not ${LINES}`);
  await box.evaluate((el) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walk.nextNode()) texts.push(walk.currentNode);
    getSelection().collapse(texts[texts.length >> 1], 5);
  });
  await wait(700);
  const layouts = await countLayouts({ context, tab });
  const start = await layouts();
  await tab.keyboard.press('Enter');
  await until(async () => (await words()) === LINES + 1, 'enter parts the line');
  const took = (await layouts()) - start;
  expect(took <= MOST, `enter in the middle of ${LINES} lines took ${took} layouts, more than ${MOST}`);
};

const rowsIn = (box) => box.evaluate((el) => el.innerText.replaceAll('\u00a0', ' ').split('\n').filter((line) => line.trim()));
const viewIn = (box) =>
  box.evaluate((el) => {
    let at = el;
    while (at && at.scrollTop === 0) at = at.parentElement;
    return at && { top: at.scrollTop, most: at.scrollHeight - at.clientHeight };
  });
const named = (name, count) => Array.from({ length: count }, (_, i) => `${name} ${i + 100}`);

const pasteInto = (box, rows) =>
  box.evaluate((el, words) => {
    const data = new DataTransfer();
    data.setData('text/plain', words);
    const start = performance.now();
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    return performance.now() - start;
  }, rows.join('\n'));

const pickIn = (box, from, to = from) =>
  box.evaluate((el, ends) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walk.nextNode()) texts.push(walk.currentNode);
    const spots = ends.map(([word, letters]) => {
      const text = texts.find((one) => one.data.includes(word));
      return [text, text.data.indexOf(word) + letters];
    });
    getSelection().setBaseAndExtent(...spots[0], ...spots[1]);
    return getSelection().toString();
  }, [from, to]);

const pasteBetween = (look, unlook = look, over = '') => async ({ api, context, tab, press, edit, reload }) => {
  const old = named('old row', ROWS);
  const fresh = named('new row', ROWS);
  api.draft.blocks[0].md = look + old.join('\n') + unlook;
  await reload();
  await edit();
  const box = await openBox({ tab, press });
  const middle = old[ROWS / 2];
  const pick = () => pickIn(box, [middle, 4], [middle, 4 + over.length]);
  expect((await pick()) === over, `the pick is not ${JSON.stringify(over)}`);
  await wait(700);
  const layouts = await countLayouts({ context, tab });
  const start = await layouts();
  await pasteInto(box, fresh);
  const took = (await layouts()) - start;
  expect(took <= PASTE_MOST, `${ROWS} lines pasted between ${ROWS} took ${took} layouts, more than ${PASTE_MOST}`);
  const [head, tail] = [old.slice(0, ROWS / 2), old.slice(ROWS / 2 + 1)];
  const want = (typed = '') => [...head, `old ${fresh[0]}`, ...fresh.slice(1, -1), `${fresh.at(-1)}${typed}${middle.slice(4 + over.length)}`, ...tail].join('\n');
  const holds = async (words, what) => {
    const now = (await rowsIn(box)).join('\n');
    expect(now === words, `${what}: the box has ${now.split('\n').length} lines, ${JSON.stringify(now.slice(0, 200))}`);
  };
  const stays = async (view, what) => {
    const now = await viewIn(box);
    const top = now && Math.min(view.top, now.most);
    expect(now && Math.abs(now.top - top) <= 1, `${what}: the box is scrolled to ${now?.top}px, not ${top}px`);
  };
  await holds(want(), 'pasted');
  await tab.keyboard.press('ArrowLeft');
  await tab.keyboard.press('ArrowRight');
  await wait(200);
  const view = await viewIn(box);
  expect(view, 'the arrow keys bring the caret into view');
  await tab.keyboard.press('ControlOrMeta+z');
  await wait(100);
  await holds(old.join('\n'), 'one undo');
  await stays(view, 'one undo');
  const back = await box.evaluate(() => getSelection().toString());
  expect(back === over, `one undo picks ${JSON.stringify(back)}, not ${JSON.stringify(over)}`);
  await tab.keyboard.press('ControlOrMeta+Shift+z');
  await wait(100);
  await holds(want(), 'one redo');
  await stays(view, 'one redo');
  await tab.keyboard.type('!');
  await holds(want('!'), 'a letter typed after the redo');
  await until(() => api.draft.blocks[0].md.includes(`${fresh.at(-1)}!`), 'the pasted lines are saved');
  const saved = api.draft.blocks[0].md.match(/(?:old|new) row \d+/g);
  expect(saved.filter((row) => row.startsWith('new')).join() === fresh.join(), 'the saved lines are not the pasted ones in their order');
};

const pasteInTime = async ({ api, tab, press, edit, reload }) => {
  const old = Array.from({ length: LONG }, (_, i) => `row ${i + 100} of mine`);
  const fresh = named('new', FRESH);
  api.draft.blocks[0].md = old.join('\n');
  await reload();
  await edit();
  const box = await openBox({ tab, press });
  const middle = old[LONG / 2];
  expect((await pickIn(box, [middle, 0], [middle, 3])) === 'row', 'the word is not picked');
  await wait(700);
  const took = await pasteInto(box, fresh);
  const rows = await rowsIn(box);
  expect(rows.length === LONG + FRESH - 1, `the box has ${rows.length} lines`);
  expect(took < LONG_MS, `${FRESH} lines over one word between ${LONG} took ${Math.round(took)} ms, more than ${LONG_MS}`);
};

const PICKS = {
  'one word': [['plain12 ', 0], ['plain12 ', 7]],
  'the end of a word': [['plain12 ', 2], ['plain12 ', 7]],
  'a bold word': [['bold12', 0], ['bold12', 6]],
  'a large word': [['large12', 0], ['large12', 7]],
  'a large bold word': [['loud12', 0], ['loud12', 6]],
  'a plain word and a bold one': [['plain12 ', 0], ['bold12', 6]],
  'a large word and the one behind it': [['large12', 2], ['loud12', 3]],
  'parts of three lines': [['bold12', 2], ['large14', 3]],
  'three whole lines': [['plain12 ', 0], ['slanted14', 9]],
  'a plain word down to a part of a large bold one': [['plain12 ', 2], ['loud14', 3]],
  'lines of two blocks': [['plain5 ', 0], ['large12', 7]],
  'a link': [['linked12', 0], ['linked12', 8]],
  'the middle of a link': [['linked12', 2], ['linked12', 6]],
  'a word and a part of the link behind it': [['slanted12', 0], ['linked12', 4]],
  'all from right to left': [['large13', 4], ['bold12', 1]]
};
const TEXTS = {
  'full lines': named('fresh words', 30),
  'empty lines in between': named('fresh', 15).flatMap((row) => [row, '']),
  'an empty first line and one letter': ['', 'x', ...named('fresh', 28)],
  'spaces around the lines': named('fresh', 30).map((row, i) => (i % 3 ? ` ${row}` : `${row} `))
};
const rowOf = (_, i) => `plain${i} **bold${i}** {lg|large${i}} {lg|**loud${i}**} *slanted${i}* [linked${i}](https://a.example/b)`;

const lookIn = (box) =>
  box.evaluate((el) => {
    const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection();
    const spotOf = (node, ...path) => (node === el ? path.join('.') : spotOf(node.parentNode, [...node.parentNode.childNodes].indexOf(node), ...path));
    const lines = [...el.children].map((line) => line.outerHTML);
    return [...lines.slice(0, -1), lines.at(-1).split('<br>')[0], spotOf(anchorNode, anchorOffset), spotOf(focusNode, focusOffset)].join('\n');
  });

const countWrites = (tab) =>
  tab.evaluate(() => {
    const run = document.execCommand;
    window.writes = 0;
    document.execCommand = function (...how) {
      window.writes += how[0] === 'insertText' ? 1 : 0;
      return run.apply(document, how);
    };
  });

const sameBothWays = async ({ api, tab, press, edit, reload }) => {
  const rows = Array.from({ length: 60 }, rowOf);
  const textOf = (below) => `${rows.slice(0, 10).join('\n')}\n\n${rows.slice(10, 15 + below).join('\n')}`;
  const [first] = api.draft.blocks;
  api.draft.blocks = [5, 45].map((below, i) => ({ ...first, id: `held${i + 1}`, row: 1 + i * first.h, md: textOf(below) }));
  await reload();
  await edit();
  await countWrites(tab);
  const pasteAll = async (id) => {
    const box = await openBox({ tab, press }, id);
    const made = {};
    for (const [over, ends] of Object.entries(PICKS))
      for (const [what, fresh] of Object.entries(TEXTS)) {
        await pickIn(box, ...ends);
        const seen = [await lookIn(box)];
        await box.evaluate(() => (window.writes = 0));
        await pasteInto(box, fresh);
        const writes = await box.evaluate(() => window.writes);
        seen.push(await lookIn(box));
        for (const key of ['ControlOrMeta+z', 'ControlOrMeta+Shift+z', 'ControlOrMeta+z']) {
          await tab.keyboard.press(key);
          await tab.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
          seen.push(await lookIn(box));
        }
        made[`${what} over ${over}`] = { writes, seen };
      }
    await tab.keyboard.press('Escape');
    await box.waitFor({ state: 'detached' });
    return made;
  };
  const whole = await pasteAll('held1');
  const parts = await pasteAll('held2');
  for (const [name, { writes, seen }] of Object.entries(parts)) {
    const plain = whole[name];
    const most = /^empty lines in between over .*link/.test(name) ? 1 : 3;
    expect(plain.writes === 1 && writes === most, `${name}: written in ${plain.writes} and ${writes} parts, not in 1 and ${most}`);
    for (const [i, step] of [[0, 'picked'], [1, 'pasted'], [2, 'one undo'], [4, 'an undo again']]) expect(plain.seen[i] === seen[i], `${name}: ${step} is not the same in parts`);
    expect(seen[2] === seen[0] && seen[4] === seen[0], `${name}: an undo does not bring back what was there`);
    const linesOf = (text) => text.replaceAll('&nbsp;', ' ').split('\n').slice(0, -2).join('\n');
    const caretOf = (text) => text.split('\n').slice(-2).join();
    expect(linesOf(plain.seen[3]) === linesOf(seen[3]), `${name}: one redo is not the same in parts`);
    expect(caretOf(seen[3]) === caretOf(seen[1]), `${name}: one redo leaves the caret somewhere else than the paste`);
  }
};

const boxOf = (box) =>
  box.evaluate((el) => {
    const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection();
    const spotOf = (node, ...path) => (node === el ? path.join('.') : spotOf(node.parentNode, [...node.parentNode.childNodes].indexOf(node), ...path));
    return { html: el.innerHTML.replace(/ style="font-size: [^"]*"/g, ''), ends: `${spotOf(anchorNode, anchorOffset)} to ${spotOf(focusNode, focusOffset)}` };
  });
const sameBox = (now, was, what) => {
  expect(now.html === was.html, `${what}: the text has ${now.html.length} signs, not the same ${was.html.length}`);
  expect(now.ends === was.ends, `${what}: the caret or pick is at ${now.ends}, not at ${was.ends}`);
};
const pressAndRest = async (tab, key) => {
  await tab.keyboard.press(key);
  await tab.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
};
const UNDO = 'ControlOrMeta+z';
const REDO = 'ControlOrMeta+Shift+z';

const openLong = async ({ api, tab, press, edit, reload }, md) => {
  api.draft.blocks[0].md = md;
  await reload();
  await edit();
  const box = await openBox({ tab, press });
  await wait(700);
  return box;
};

const keyOver = (textOf) => async (at) => {
  const { api, context, tab } = at;
  const rows = named('old row', PICKED);
  const box = await openLong(at, textOf(rows));
  const layouts = await countLayouts({ context, tab });
  const few = async (key, what) => {
    const start = await layouts();
    await pressAndRest(tab, key);
    const took = (await layouts()) - start;
    expect(took <= PICKED_MOST, `${what} over ${PICKED} lines took ${took} layouts, more than ${PICKED_MOST}`);
    return boxOf(box);
  };
  for (const [from, to] of [[1, 11], [4, 7]])
    for (const key of ['x', 'Backspace', 'Enter']) {
      await pickIn(box, [rows[0], from], [rows.at(-1), to]);
      await wait(100);
      const was = await boxOf(box);
      const now = await few(key, key);
      const left = (await rowsIn(box)).join('|');
      const want = [rows[0].slice(0, from), rows.at(-1).slice(to)].join({ x: 'x', Backspace: '', Enter: '|' }[key]);
      expect(left.replace(/\|$/, '') === want.replace(/\|$/, ''), `${key} left ${JSON.stringify(left.slice(0, 200))}, not ${JSON.stringify(want)}`);
      await pressAndRest(tab, UNDO);
      sameBox(await boxOf(box), was, `one undo of ${key}`);
      sameBox(await few(REDO, `the redo of ${key}`), now, `one redo of ${key}`);
      await pressAndRest(tab, UNDO);
      sameBox(await boxOf(box), was, `an undo of ${key} again`);
    }
  await pickIn(box, [rows[0], 4], [rows.at(-1), 7]);
  await tab.keyboard.type('!');
  await until(() => /!/.test(api.draft.blocks[0].md) && !api.draft.blocks[0].md.includes(rows[1]), 'the letter over the picked lines is saved');
};

const stepsAround = async (at) => {
  const { tab } = at;
  const rows = named('old row', PICKED);
  const box = await openLong(at, rows.join('\n'));
  const over = async (from, to, change) => {
    await pickIn(box, from, to);
    await wait(50);
    await change();
    await pressAndRest(tab, 'Shift');
  };
  const key = (name) => () => tab.keyboard.press(name);
  const walk = async (what, ...changes) => {
    const states = [await boxOf(box)];
    for (const change of changes) {
      await change();
      states.push(await boxOf(box));
    }
    for (const round of ['', ' again']) {
      for (let i = changes.length - 1; i >= 0; i -= 1) {
        await pressAndRest(tab, UNDO);
        const now = await boxOf(box);
        expect(now.html === states[i].html, `${what}: undo ${changes.length - i}${round} gives ${now.html.length} signs, not the same ${states[i].html.length}`);
      }
      for (let i = 1; i <= changes.length; i += 1) {
        await pressAndRest(tab, REDO);
        sameBox(await boxOf(box), states[i], `${what}: redo ${i}${round}`);
      }
    }
    for (const _ of changes) await pressAndRest(tab, UNDO);
    expect((await boxOf(box)).html === states[0].html, `${what}: the text is not the same after all`);
  };
  const [start, end] = [[rows[0], 4], [rows.at(-1), 7]];
  await walk('a letter, then lines', () => over([rows[300], 4], [rows[300], 7], key('q')), () => over(start, end, key('x')));
  await walk('enter, then lines', () => over([rows[300], 4], [rows[300], 7], key('Enter')), () => over(start, end, key('Backspace')));
  await walk('bold, then lines', () => over([rows[200], 0], [rows[400], 11], key('ControlOrMeta+b')), () => over(start, end, key('x')));
  await walk('lines, then the lines around', () => over([rows[200], 4], [rows[400], 7], key('Shift+Enter')), () => over(start, end, key('x')));
  await over(start, end, key('Backspace'));
  await pressAndRest(tab, UNDO);
  await walk('lines pasted after an undone key', () => over([rows[1], 4], [rows[650], 7], () => pasteInto(box, ['one', 'two', 'three'])));
};

const composedOver = async (at) => {
  const { context, tab } = at;
  const rows = named('old row', PICKED);
  const box = await openLong(at, rows.join('\n'));
  const chrome = await context.newCDPSession(tab);
  const layouts = await countLayouts({ context, tab });
  await pickIn(box, [rows[0], 4], [rows.at(-1), 7]);
  await wait(100);
  const was = await boxOf(box);
  const start = await layouts();
  for (const text of ['k', 'ka', 'か']) await chrome.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  await chrome.send('Input.insertText', { text: '蚊' });
  await pressAndRest(tab, 'Shift');
  const took = (await layouts()) - start;
  expect(took <= PICKED_MOST, `a composed letter over ${PICKED} lines took ${took} layouts, more than ${PICKED_MOST}`);
  const left = (await rowsIn(box)).join('|');
  expect(left === `old 蚊 ${rows.at(-1).slice(8)}`, `the composed letter left ${JSON.stringify(left.slice(0, 200))}`);
  const now = await boxOf(box);
  await pressAndRest(tab, UNDO);
  sameBox(await boxOf(box), was, 'one undo of a composed letter');
  await pressAndRest(tab, REDO);
  sameBox(await boxOf(box), now, 'one redo of a composed letter');
};

const cutOver = async (at) => {
  const { tab } = at;
  if (process.platform !== 'linux') return console.log('NOTE cut and paste keys are pressed on linux only, elsewhere they use the clipboard of the person');
  const rows = named('old row', PICKED);
  const box = await openLong(at, rows.join('\n'));
  await pickIn(box, [rows[0], 4], [rows.at(-1), 7]);
  await wait(100);
  const was = await boxOf(box);
  await pressAndRest(tab, 'ControlOrMeta+x');
  expect((await rowsIn(box)).join('|') === `old ${rows.at(-1).slice(7)}`, 'the cut lines are still there');
  await box.evaluate((el) => el.addEventListener('paste', (e) => (window.brought = ['text/plain', 'text/html'].map((type) => e.clipboardData.getData(type))), { capture: true, once: true }));
  await pressAndRest(tab, UNDO);
  sameBox(await boxOf(box), was, 'one undo of a cut');
  await pressAndRest(tab, REDO);
  await pressAndRest(tab, 'ControlOrMeta+v');
  const [words, html] = await tab.evaluate(() => window.brought);
  expect(words === [rows[0].slice(4), ...rows.slice(1, -1), rows.at(-1).slice(0, 7)].join('\n'), `the clipboard holds ${JSON.stringify(words.slice(0, 200))}`);
  expect(html.includes(rows[350]) && !html.includes('display: contents'), 'the clipboard holds a box around the lines');
};

const watchFirstPass = () => {
  const { observe } = ResizeObserver.prototype;
  ResizeObserver.prototype.observe = function (el, ...rest) {
    if (el.id === 'about-canvas' && !window.firstPass) {
      const { gridTemplateColumns, gridTemplateRows } = getComputedStyle(el);
      window.firstPass = { wide: parseFloat(gridTemplateColumns), high: parseFloat(gridTemplateRows) };
    }
    return observe.call(this, el, ...rest);
  };
};

const opensSquare = (size) => async ({ api, context, tab, edit, reload }) => {
  Object.assign(api.draft, { cols: 8, blocks: api.draft.blocks.map((b) => ({ ...b, w: 8 })) });
  await context.addInitScript((text) => localStorage.setItem('settings.textSize', String(text)), size);
  await context.addInitScript(watchFirstPass);
  await reload();
  await edit();
  const { root, wide, high } = await tab.evaluate(() => ({ ...window.firstPass, root: parseFloat(getComputedStyle(document.documentElement).fontSize) }));
  expect(root === (16 * size) / 100, `the text size is ${root}px, not ${size}%`);
  expect(wide > 28 && Math.abs(wide - high) < 0.1, `the first pass draws cells ${wide}px wide and ${high}px high`);
};

runAll({
  'lines pasted into the middle of many short lines lay the page out a few times, and are one step': pasteBetween(''),
  'the same in bold lines': pasteBetween('**'),
  'the same in large lines': pasteBetween('{lg|', '}'),
  'the same over a picked word': pasteBetween('', '', 'row'),
  'the same over a picked word in bold lines': pasteBetween('**', '**', 'row'),
  'the same over a picked word in large lines': pasteBetween('{lg|', '}', 'row'),
  'computer only: a hundred lines over one word of a long list go in without a stop': pasteInTime,
  'computer only: lines over a pick are the same written in parts and in one go': sameBothWays,
  'a key over many picked lines lays the page out a few times, and is one step': keyOver((rows) => rows.join('\n')),
  'a key over many picked lines, some bold, does too': keyOver((rows) => rows.map((row, i) => (i % 3 ? row : `**${row}**`)).join('\n')),
  'a key over many picked lines of a list does too': keyOver((rows) => rows.map((row) => `- ${row}`).join('\n')),
  'a key over many picked lines with empty ones in between does too': keyOver((rows) => rows.join('\n\n')),
  'computer only: steps around a key over many lines go back and forth one by one': stepsAround,
  'computer only: a composed letter over many picked lines is one step': composedOver,
  'computer only: many picked lines are cut as they are': cutOver,
  ...Object.fromEntries([80, 90, 100, 110, 125].map((size) => [`phone only: the editor opens with square cells at text size ${size}`, opensSquare(size)])),
  'phone only: enter in the middle of a long text lays the page out a few times': async (at) => {
    fill(at);
    await at.reload();
    await at.edit();
    await enter(at);
  },
  'phone only: the same for who comes from the phone home': async (at) => {
    fill(at);
    await at.context.route((url) => url.pathname in HOME, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(HOME[new URL(route.request().url()).pathname]) }));
    await at.tab.goto(new URL('/', at.home).href);
    await at.press('#home-tab-3');
    await at.press('#home-profile-edit');
    await at.tab.locator('#about-canvas').waitFor();
    await wait(700);
    expect(await at.tab.evaluate(() => performance.getEntriesByType('navigation')[0].name.endsWith('/')), 'the page was loaded again on the way');
    await enter(at);
  }
});
