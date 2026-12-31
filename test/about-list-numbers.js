const { expect, runAll, until, wait } = require('./about-mock');
const VIEW = '#profile-ann-held1';
const BOX = '#about-block-modal [contenteditable="true"]';

const lines = (tab, where) =>
  tab.locator(where).evaluate((root) =>
    [...root.querySelectorAll('p, li')].flatMap((line) => {
      const words = line.innerText.trim();
      if (line.tagName === 'P') return words ? words.split(/\s*\n\s*/) : [];
      const list = line.parentElement;
      return [list.tagName === 'OL' ? `${list.start + [...list.children].indexOf(line)}. ${words}` : `- ${words}`];
    })
  );

const same = (got, want, where) => expect(got.join(' / ') === want.join(' / '), `${where} shows "${got.join(' / ')}", not "${want.join(' / ')}"`);

const openBox = async ({ tab, press }) => {
  await press('[data-block="held1"] > [role=button]');
  await tab.locator(BOX).waitFor();
  await until(() => tab.locator(BOX).evaluate((el) => document.activeElement === el), 'the box has the caret');
};

const emptied = async (at) => {
  await at.edit();
  await openBox(at);
  await at.tab.keyboard.press('ControlOrMeta+a');
  await at.tab.keyboard.press('Backspace');
};

const publish = async ({ tab, press, api }) => {
  const sent = api.sent;
  await press('#about-modal-close');
  await press('#about-done');
  await until(() => api.sent > sent && api.draft === null, 'the page is published');
  await tab.locator('#about-canvas').waitFor({ state: 'detached' });
  await tab.locator(VIEW).waitFor();
  await wait(700);
};

const type = async ({ tab }, words) => {
  for (const [n, line] of words.entries()) {
    if (n) await tab.keyboard.press('Enter');
    await tab.keyboard.type(line);
  }
};

const typed = (...words) => async (at) => {
  await emptied(at);
  await type(at, words);
  same(await lines(at.tab, BOX), words, 'the editor');
  await publish(at);
  same(await lines(at.tab, VIEW), words, 'the page');
  await at.edit();
  await openBox(at);
  same(await lines(at.tab, BOX), words, 'the box opened again');
  await at.tab.keyboard.press('ControlOrMeta+End');
  await at.tab.keyboard.press('End');
  await at.tab.keyboard.type(' now');
  const changed = [...words.slice(0, -1), `${words.at(-1)} now`];
  same(await lines(at.tab, BOX), changed, 'the changed box');
  await publish(at);
  same(await lines(at.tab, VIEW), changed, 'the changed page');
};

const NARROW = [['- fine word'], ['fine word abc', { fill: 'accent' }], ['> fine word', { font: 'serif' }], ['100. fine', { font: 'mono' }]];

const WIDE = [['100. fine', { font: 'mono' }], ['98. a\n99. b\n100. c', {}], ['100. fine', { font: 'serif' }], ['12. a\n\nb\n\n100. c', { font: 'mono', pad: 12 }]];
const ROOMY = [['3. a\n4. b', { w: 4 }], ['1. a\n2. b', {}], ['12. a', { w: 4 }]];

const numbersIn = (tab, where) =>
  tab.locator(where).evaluateAll((all) =>
    all.map((block) => {
      const box = block.getBoundingClientRect();
      const scale = box.width / block.offsetWidth;
      return [...block.querySelectorAll('ol')].map((list) => {
        const line = list.lastElementChild;
        const { fontSize } = getComputedStyle(line, '::marker');
        const number = document.createElement('span');
        number.textContent = `${list.start + list.children.length - 1}.`;
        number.style.cssText = `position:absolute;white-space:pre;font-variant-numeric:tabular-nums;font-size:${fontSize}`;
        document.body.append(number);
        number.style.fontFamily = getComputedStyle(line).fontFamily;
        const { width } = number.getBoundingClientRect();
        number.remove();
        return { number: number.textContent, size: parseFloat(fontSize), own: getComputedStyle(line).fontSize, cut: width - (line.getBoundingClientRect().left - box.left) / scale };
      });
    }).flat()
  );

const wholeNumbers = async (tab, where, count, what) => {
  await tab.evaluate(() => document.fonts.ready.then(() => undefined));
  const found = await numbersIn(tab, where);
  expect(found.length === count, `${what}: ${found.length} lists, not ${count}`);
  same(found.filter(({ cut }) => cut > 0.5).map(({ number, cut }) => `${number} ${cut.toFixed(1)}px cut`), [], what);
  return found;
};

const alike = (found, wanted, what) => {
  const words = (all) => all.map(({ number, size }) => `${number} ${size.toFixed(2)}`).join(', ');
  const fits = found.length === wanted.length && found.every(({ number, size }, i) => number === wanted[i].number && Math.abs(size - wanted[i].size) < 0.2);
  expect(fits, `${what}: ${words(found)}, not ${words(wanted)}`);
};

const outside = async (tab, where, count) => {
  const blocks = await tab.locator(where).evaluateAll((all) =>
    all.map((block) => {
      const box = block.getBoundingClientRect();
      const range = document.createRange();
      const lines = [];
      const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        range.selectNodeContents(texts.currentNode);
        lines.push(...[...range.getClientRects()].filter((r) => r.width));
      }
      return { md: block.innerText.trim().slice(0, 4), found: lines.length, over: Math.max(...lines.map((r) => Math.max(r.right - box.right, box.left - r.left))) };
    })
  );
  expect(blocks.length === count && blocks.every(({ found }) => found), `${where}: ${blocks.length} blocks with words, not ${count}`);
  return blocks.filter(({ over }) => over > 0.5).map(({ md, over }) => `${md} ${over.toFixed(1)}px out`);
};

const CASES = {
  'three typed lines': typed('1. wake up', '2. eat', '3. sleep'),
  'a list counting down': typed('3. bronze', '2. silver', '1. gold'),
  'one rule with its number': typed('my rules', '7. no spam', '999. no caps'),
  'pasted lines': async (at) => {
    await emptied(at);
    await at.tab.locator(BOX).evaluate((el) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', '4. wake up\n5. eat\n6. sleep');
      el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
    });
    const words = ['4. wake up', '5. eat', '6. sleep'];
    same(await lines(at.tab, BOX), words, 'the editor');
    await publish(at);
    same(await lines(at.tab, VIEW), words, 'the page');
  },
  'one saved list counts up': async (at) => {
    at.api.live.blocks[0].md = '1. a\n1. b\n1. c';
    await at.reload();
    await at.tab.locator(`${VIEW} li`).first().waitFor();
    same(await lines(at.tab, VIEW), ['1. a', '2. b', '3. c'], 'the page');
  },
  'words of a narrow block with wide padding stay in it': async (at) => {
    const [first] = at.api.live.blocks;
    const made = NARROW.map(([md, more], i) => ({ ...first, id: `narrow${i}`, md, w: 1, h: 6, col: 1 + i * 2, pad: 48, ...more }));
    at.api.live.blocks = [...made, { ...first, id: 'roomy', md: 'fine', w: 4, col: 13, pad: 48 }];
    at.api.draft = { cols: 16, blocks: at.api.live.blocks };
    await at.reload();
    await at.tab.locator('#profile-ann-roomy p').waitFor();
    same(await outside(at.tab, '[id^="profile-ann-narrow"]', made.length), [], 'the page');
    const side = await at.tab.locator('#profile-ann-roomy p').evaluate((p) => p.getBoundingClientRect().left - p.closest('[data-kind]').getBoundingClientRect().left);
    expect(Math.abs(side - 49) < 0.5, `a block with room has ${side}px beside its words, not 49`);
    await at.edit();
    await at.tab.locator('#about-canvas [data-block="narrow0"]').waitFor();
    same(await outside(at.tab, '#about-canvas [data-block^="narrow"]', made.length), [], 'the editor');
    await at.tab.locator('[data-block="narrow0"] > [role=button]').focus();
    await at.tab.keyboard.press('Enter');
    await at.tab.locator('#about-modal-face li').waitFor();
    await wait(400);
    same(await outside(at.tab, '#about-modal-face', 1), [], 'the open block');
  },
  'computer only: wide numbers of a narrow block are whole where the page is made': async (at) => {
    const { tab } = at;
    const [first] = at.api.live.blocks;
    const made = (list, name, row) => list.map(([md, more], i) => ({ ...first, id: `${name}${i}`, md, w: 1, h: 6, col: 1 + i * 4, row, pad: 48, ...more }));
    const blocks = [...made(WIDE, 'wide', 1), ...made(ROOMY, 'roomy', 7)];
    at.api.live.blocks = blocks;
    at.api.draft = { cols: 16, blocks };
    at.api.slots = [{ cols: 16, pcols: 3, blocks }, null, null];
    await at.reload();
    await tab.locator('#profile-ann-roomy2 li').waitFor();
    const page = await wholeNumbers(tab, '[id^="profile-ann-"][data-kind]', 8, 'the page');
    await at.edit();
    await tab.locator('#about-canvas [data-block="roomy2"] li').waitFor();
    alike(await wholeNumbers(tab, '#about-canvas [data-block]', 8, 'the editor'), page, 'the editor');
    const plain = await numbersIn(tab, '#about-canvas [data-block^="roomy"]');
    same(plain.filter(({ size, own }) => size !== parseFloat(own)).map(({ number }) => number), [], 'numbers with room that are smaller');
    const wide = page.slice(0, 5);
    for (const [i, sizes] of [[0, wide.slice(0, 1)], [3, wide.slice(3, 5)]]) {
      await tab.locator(`[data-block="wide${i}"] > [role=button]`).focus();
      await tab.keyboard.press('Enter');
      await tab.locator('#about-modal-face li').first().waitFor();
      await wait(400);
      alike(await wholeNumbers(tab, '#about-modal-face', sizes.length, 'the open block'), sizes, 'the open block');
      if (i === 3) {
        await tab.keyboard.press('ControlOrMeta+End');
        await tab.keyboard.press('End');
        for (const key of ['Enter', 'd']) await tab.keyboard.press(key);
        same((await wholeNumbers(tab, '#about-modal-face', 2, 'a line more')).map(({ number }) => number), ['12.', '101.'], 'a line more');
        await tab.keyboard.press('ControlOrMeta+a');
        await tab.keyboard.press('Backspace');
        await tab.keyboard.type('100. new');
        alike(await wholeNumbers(tab, '#about-modal-face', 1, 'typed'), sizes.slice(1), 'typed');
      }
      await at.press('#about-modal-close');
      await tab.locator('#about-modal-face').waitFor({ state: 'detached' });
    }
    await at.press('#about-settings');
    await tab.locator('[data-preset-live] li').first().waitFor();
    await wholeNumbers(tab, '[data-preset-live] [data-kind]', 8, 'the preset');
    await at.press('#about-settings-close');
    await tab.locator('#about-settings-dialog').waitFor({ state: 'detached' });
    const cell = await tab.locator('[data-block="wide0"]').boundingBox();
    await tab.mouse.move(cell.x + 20, cell.y + 20);
    await tab.mouse.down();
    await tab.mouse.move(cell.x + 40, cell.y + 60, { steps: 5 });
    await tab.locator('#about-lifted li').waitFor();
    alike(await wholeNumbers(tab, '#about-lifted', 1, 'the dragged block'), wide.slice(0, 1), 'the dragged block');
    await tab.mouse.move(cell.x + 20, cell.y + 20, { steps: 5 });
    await tab.mouse.up();
  },
  'a wide number fits a box without padding': async (at) => {
    for (const [font, pad] of [['geist', 0], ['mono', 0], ['serif', 0], ['mono', 12]]) {
      Object.assign(at.api.live.blocks[0], { md: '888. wide', font, pad, fill: 'accent' });
      await at.reload();
      await at.tab.locator(`${VIEW} li`).first().waitFor();
      await at.tab.evaluate(() => document.fonts.ready.then(() => undefined));
      const [width, room] = await at.tab.locator(`${VIEW} li`).first().evaluate((li) => {
        const number = document.createElement('span');
        number.textContent = '888. ';
        number.style.cssText = `position:absolute;white-space:pre;font-variant-numeric:tabular-nums;font-size:${getComputedStyle(li, '::marker').fontSize}`;
        li.append(number);
        const { width } = number.getBoundingClientRect();
        number.remove();
        const block = li.closest('.overflow-hidden');
        return [width, li.getBoundingClientRect().left - block.getBoundingClientRect().left - block.clientLeft];
      });
      expect(width <= room + 0.5, `the number is ${width}px wide in ${room}px, ${font} with ${pad}px`);
    }
  }
};

runAll(CASES, { read: true });
