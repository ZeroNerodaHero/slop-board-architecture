const { expect, page, runAll, until, wait, wordsOf } = require('./about-mock');

const isSafe = ({ api }, what) => {
  expect(wordsOf(api.draft)?.includes('THEIRS'), `${what}: the newer draft is lost, the draft is ${wordsOf(api.draft)}`);
  expect(wordsOf(api.live) === 'public', `${what}: ${wordsOf(api.live)} is public`);
};
const shut = async (at) => {
  if (await at.tab.locator('#about-block-modal').count()) await at.press('#about-modal-close');
  await at.tab.locator('#about-block-modal').waitFor({ state: 'detached' });
};
const both = async (at) => {
  await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
  isSafe(at, 'after the read');
  await at.undo();
};

const ask = async (at, what) => {
  if (what === 'discard') {
    await at.press(at.phone ? '#about-more' : '#about-save-preset');
    await at.press('#about-discard');
  } else await at.press('#about-remove-all');
  await at.tab.locator(`#about-${what}-confirm-yes`).waitFor();
};
const yesAfter = (what) => async (at) => {
  at.elsewhere('old words', 'second', 'THEIRS');
  const go = at.holdRead();
  await at.edit();
  await ask(at, what);
  go();
  await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
  await wait(400);
  const yes = at.tab.locator(`#about-${what}-confirm-yes`);
  const left = await yes.count();
  if (left) await at.press(`#about-${what}-confirm-yes`);
  await wait(1500);
  isSafe(at, 'after the yes');
  expect(!left, 'the confirm is still open over the newer draft');
  expect((await at.shows()).includes('THEIRS'), 'the newer draft left the grid');
  expect(!at.api.log.length, `the editor sent ${at.api.log}`);
};

const go = (tab, path) =>
  tab.evaluate((to) => {
    history.pushState(null, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
const sheetIsGone = (tab) => until(() => tab.evaluate(() => !history.state?.mobileSheet), 'the step back of the closed sheet');
const gaveWay = ({ other, pressed, reload }) => async (at) => {
  const { api, tab } = at;
  Object.assign(api, { save: 'down', publish: 'down' });
  await at.edit();
  await at.write(' mine');
  await until(() => tab.locator('#about-retry-save').count(), 'retry');
  if (await tab.locator('#about-block-modal').count()) await at.press('#about-modal-close');
  if (pressed) {
    await at.press('#about-retry-save');
    await wait(500);
  }
  await sheetIsGone(tab);
  await go(tab, '/no-such-page');
  await tab.locator('#profile-page').waitFor({ state: 'detached' });
  await wait(400);
  at.elsewhere('old words', 'second', 'THEIRS');
  if (other === 'publishes') Object.assign(api, { live: api.draft, draft: null });
  const theirs = () => wordsOf(other === 'publishes' ? api.live : api.draft);
  Object.assign(api, { save: null, publish: null, log: [] });
  await go(tab, new URL(at.home).pathname);
  await tab.locator('#about-edit:not([disabled])').waitFor();
  if (reload) await at.reload();
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await wait(400);
  await at.edit();
  await at.notice.waitFor();
  expect((await at.shows()).includes('THEIRS'), 'the newer draft is not on the grid');
  expect(!api.log.length, `the editor sent ${api.log}`);
  if (reload) {
    await at.reload();
    await at.edit();
    await wait(800);
    expect(!(await at.notice.count()), 'the same words are told twice');
    expect((await at.shows()).includes('THEIRS'), 'the newer draft left the grid');
    await at.press('#about-undo');
    await until(() => wordsOf(api.draft)?.includes('mine'), 'undo saves the words after a reload');
  } else await at.undo();
  expect(other !== 'publishes' || theirs().includes('THEIRS'), 'something went public');
  await at.reload();
  await at.edit();
  await wait(500);
  expect(!(await at.notice.count()), 'saved words are told again');
  expect((await at.shows()).includes('mine'), 'the words are gone again');
};

const neverClosed = ({ other, next, read }) => async (at) => {
  const { api, tab } = at;
  const typed = next === 'types';
  await at.edit();
  await at.write(' mine');
  await until(() => wordsOf(api.draft) === 'old words mine|second', 'the words are saved');
  if (!typed) await shut(at);
  await wait(400);
  at.elsewhere('old words', 'second', 'THEIRS');
  if (other === 'publishes') Object.assign(api, { live: api.draft, draft: null });
  const page = wordsOf(api.live);
  const isKept = (when) => expect(wordsOf(api.draft ?? api.live) === 'old words|second|THEIRS' && wordsOf(api.live) === page, `${when}: the draft is ${wordsOf(api.draft)}, public is ${wordsOf(api.live)}`);
  if (read) api.read = 'down';
  if (typed) await tab.keyboard.type(' more');
  else await at.press('#about-done');
  if (read) {
    await until(() => tab.locator('#about-retry-save').count(), 'retry');
    isKept('while the read fails');
    expect(!(await at.notice.count()) && (await at.shows()).includes('mine'), 'the own words left the grid before the read');
    api.read = null;
  }
  if (typed) {
    await until(() => api.log.includes('save 409'), 'the save is refused');
    await wait(1200);
    expect(!(await at.notice.count()) && (await at.shows()).includes('mine more'), 'the own words left the open block');
    await shut(at);
  }
  await at.notice.waitFor();
  expect((await at.shows()).includes('THEIRS'), 'the newer draft is not on the grid');
  await wait(700);
  isKept('while the notice is up');
  expect(!(await tab.locator('#about-status-notice').count()), 'two sheets at once');
  if (typed) {
    await at.undo();
    await until(() => wordsOf(api.draft) === 'old words mine more|second', 'undo saves every word');
  } else {
    expect((await at.notice.textContent()).includes('undo brings yours back'), 'the notice does not name undo');
    await at.press('#about-newer-draft-ok');
    await at.notice.waitFor({ state: 'detached' });
    await until(async () => (await at.says()).includes('not published'), 'the reason after the notice');
    isKept('after the notice');
    await wait(1200);
    if (await tab.locator('#about-status-notice-ok').count()) await at.press('#about-status-notice-ok');
    await tab.locator('#about-status-notice').waitFor({ state: 'detached' });
    await wait(400);
    await at.press('#about-undo');
    await until(() => wordsOf(api.draft) === 'old words mine|second', 'undo saves the words of this device');
  }
  expect((await at.shows()).includes('mine') && wordsOf(api.live) === page, 'undo does not show the own words, or something went public');
  await wait(700);
  await at.press('#about-done');
  await until(() => wordsOf(api.live) === (typed ? 'old words mine more|second' : 'old words mine|second') && api.draft === null, 'they are published');
};

const cutShort = ({ other, save, end }) => async (at) => {
  const { api, tab } = at;
  await at.edit();
  if (other) at.elsewhere('old words', 'second', 'THEIRS');
  if (other === 'publishes') Object.assign(api, { live: api.draft, draft: null });
  const page = wordsOf(api.live);
  await wait(300);
  api.save = save ?? null;
  await at.write(' mine');
  if (save) await until(() => tab.locator('#about-retry-save').count(), 'retry');
  if (end === 'reload') await tab.reload();
  else await tab.goto('about:blank');
  await wait(300);
  Object.assign(api, { save: null, log: [] });
  if (end !== 'reload') await tab.goto(at.home);
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await at.press('#about-edit');
  if (!other) {
    await until(async () => (await at.shows()).includes('mine'), 'the word is on the grid');
    await until(() => wordsOf(api.draft) === 'old words mine|second', 'the word is saved');
    await wait(1200);
    expect(!(await at.notice.count()) && !(await tab.locator('#about-retry-save').count()), `a notice or a retry with one device, the editor says ${await at.says()}`);
    return;
  }
  await at.notice.waitFor();
  expect((await at.shows()).includes('THEIRS'), 'the newer draft is not on the grid');
  await wait(1000);
  expect(!api.log.length, `the editor sent ${api.log}`);
  expect(wordsOf(api.draft ?? api.live) === 'old words|second|THEIRS' && wordsOf(api.live) === page, `the draft is ${wordsOf(api.draft)}, public is ${wordsOf(api.live)}`);
  await at.undo();
  await until(() => wordsOf(api.draft) === 'old words mine|second', 'undo saves the word');
  expect(wordsOf(api.live) === page, 'something went public');
};

const CASES = {
  'typed in an old editor and reloaded at once, another device had saved': cutShort({ other: 'saves', end: 'reload' }),
  'typed in an old editor and left at once, another device had saved': cutShort({ other: 'saves', end: 'left' }),
  'typed in an old editor while saves fail and reloaded, another device had saved': cutShort({ other: 'saves', save: 'down', end: 'reload' }),
  'typed in an old editor while saves fail and left, another device had published': cutShort({ other: 'publishes', save: 'down', end: 'left' }),
  'typed in an old editor with no network and reloaded, another device had saved': cutShort({ other: 'saves', save: 'gone', end: 'reload' }),
  'typed and reloaded at once with no other device': cutShort({ end: 'reload' }),
  'typed with no network and left with no other device': cutShort({ save: 'gone', end: 'left' }),
  'the editor stays open, another device saves, a typed word': neverClosed({ other: 'saves', next: 'types' }),
  'the editor stays open, another device publishes, a typed word': neverClosed({ other: 'publishes', next: 'types' }),
  'the editor stays open, another device saves, a typed word, the read fails first': neverClosed({ other: 'saves', next: 'types', read: 'fails' }),
  'the editor stays open, another device saves, publish': neverClosed({ other: 'saves', next: 'publishes' }),
  'typed while saves fail and left, another device saves': gaveWay({ other: 'saves' }),
  'typed while saves fail and left, another device publishes': gaveWay({ other: 'publishes' }),
  'retry pressed while saves fail and left, another device saves': gaveWay({ other: 'saves', pressed: true }),
  'typed while saves fail and left, another device publishes, with reloads': gaveWay({ other: 'publishes', reload: true }),
  'retry pressed while saves fail and left, another device saves, with reloads': gaveWay({ other: 'saves', pressed: true, reload: true }),
  'discard asked before a newer draft arrives, yes after': yesAfter('discard'),
  'remove all asked before a newer draft arrives, yes after': yesAfter('remove-all'),
  'discard pressed while the read is held, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    const go = at.holdRead();
    await at.edit();
    await ask(at, 'discard');
    await at.press('#about-discard-confirm-yes');
    await wait(500);
    go();
    await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
    await at.tab.locator('#about-discard-confirm').waitFor({ state: 'detached' });
    await wait(1500);
    isSafe(at, 'after the read');
    expect(!at.api.log.length, `the editor sent ${at.api.log}`);
  },
  'discard with nothing newer elsewhere goes back to the public page': async (at) => {
    await at.edit();
    await ask(at, 'discard');
    await at.press('#about-discard-confirm-yes');
    await until(() => wordsOf(at.api.draft) === 'public', 'the discard is saved');
    await at.tab.locator('#about-discard-confirm').waitFor({ state: 'detached' });
  },
  'typed while the read is held, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    const go = at.holdRead();
    await at.edit();
    expect(!(await at.shows()).includes('THEIRS'), 'the editor did not open on the held page');
    await at.write(' mine');
    await until(() => at.api.log.includes('save 409'), 'the save is refused');
    await wait(1200);
    isSafe(at, 'before the read');
    go();
    await wait(600);
    expect((await at.shows()).includes('mine') && !(await at.notice.count()), 'the own words left the open block');
    await shut(at);
    await both(at);
  },
  'typed while the read fails, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    at.api.read = 'down';
    await at.edit();
    await at.write(' mine');
    await until(() => at.tab.locator('#about-retry-save').count(), 'retry');
    isSafe(at, 'while the read fails');
    at.api.read = null;
    await shut(at);
    await both(at);
  },
  'publish without typing while the read is held, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    const go = at.holdRead();
    await at.edit();
    await at.press('#about-done');
    await wait(1500);
    isSafe(at, 'before the read');
    go();
    await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
    await until(async () => (await at.says()).includes('not published'), 'the reason');
    await wait(500);
    isSafe(at, 'after the read');
  },
  'publish without typing while the read fails, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    at.api.read = 'down';
    await at.edit();
    await at.press('#about-done');
    await until(() => at.tab.locator('#about-retry-save').count(), 'retry');
    isSafe(at, 'while the read fails');
    at.api.read = null;
    await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
    await until(async () => (await at.says()).includes('not published'), 'the reason');
    isSafe(at, 'after the read');
  },
  'publish before the read answers, nothing changed elsewhere': async (at) => {
    const go = at.holdRead();
    await at.edit();
    await at.press('#about-done');
    await wait(300);
    go();
    await until(() => wordsOf(at.api.live) === 'old words|second', 'the publish goes through');
    await at.tab.locator('#about-editor').waitFor({ state: 'detached' });
  },
  'typed and left before the read answers, a newer draft elsewhere': async (at) => {
    at.elsewhere('old words', 'second', 'THEIRS');
    const go = at.holdRead();
    await at.edit();
    await at.write(' mine');
    await at.tab.goto('about:blank');
    go();
    await wait(300);
    isSafe(at, 'after leaving');
    await at.tab.goto(at.home);
    await at.tab.locator('#about-edit:not([disabled])').waitFor();
    await at.press('#about-edit');
    await both(at);
  },
  'the reason of a refused publish stays when the read answers': async (at) => {
    at.api.publish = 'down';
    const go = at.holdRead();
    await at.edit();
    await at.press('#about-done');
    await until(async () => (await at.says()).includes('down for a moment'), 'the reason');
    go();
    await wait(1200);
    expect((await at.says()).includes('down for a moment'), `the reason is gone, the editor says ${await at.says()}`);
    expect(!(await at.notice.count()), 'the own save counts as a newer draft');
  },
  'an open block takes the newer words and keeps the cursor': async (at) => {
    at.elsewhere('THEIRS', 'second');
    const go = at.holdRead();
    await at.edit();
    await at.write('');
    go();
    const box = at.tab.locator('#about-block-modal [contenteditable="true"]');
    await until(async () => (await box.innerText()).includes('THEIRS'), 'the newer words are in the open block');
    await at.tab.keyboard.type(' and mine');
    await until(() => wordsOf(at.api.draft) === 'THEIRS and mine|second', 'typing goes on behind the newer words');
    expect(!(await at.notice.count()), 'a notice although nothing was typed before');
  },
  'an open block that is gone in the newer draft closes': async (at) => {
    at.api.draft = page('old words', 'THEIRS');
    at.api.draft.blocks.shift();
    at.api.version = 'elsewhereversion-gone';
    const go = at.holdRead();
    await at.edit();
    await at.write('');
    go();
    await at.tab.locator('#about-block-modal').waitFor({ state: 'detached' });
    expect((await at.shows()).trim() === 'THEIRS', `the grid shows ${await at.shows()}`);
  }
};

runAll(CASES);
