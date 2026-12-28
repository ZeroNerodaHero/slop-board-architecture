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
  'a wide number fits a box without padding': async (at) => {
    for (const [font, pad] of [['geist', 0], ['mono', 0], ['serif', 0], ['mono', 12]]) {
      Object.assign(at.api.live.blocks[0], { md: '888. wide', font, pad, fill: 'accent' });
      await at.reload();
      await at.tab.locator(`${VIEW} li`).first().waitFor();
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
