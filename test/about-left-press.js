const { expect, runAll, tooSlow, until, wait, wordsOf } = require('./about-mock');

const LATE_MS = 480;
const PRESSES = 5;

const go = (tab, path) =>
  tab.evaluate((to) => {
    history.pushState(null, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
const notice = ({ tab }) => tab.locator('#about-unsent-notice');
const profile = ({ tab }) => tab.locator('#profile-ann').innerText({ timeout: 5000 });
const isAway = ({ tab }) => tab.locator('#profile-page').waitFor({ state: 'detached' });
const leave = async (at) => {
  await go(at.tab, '/no-such-page');
  await isAway(at);
};
const back = async (at) => {
  await go(at.tab, '/profile/ann');
  await at.tab.locator('#about-edit:not([disabled])').waitFor();
};
const backWithDraftRead = async (at) => {
  const read = at.tab.waitForResponse((res) => res.url().endsWith('/about-blocks/draft'));
  await Promise.all([read.then((res) => res.finished()), back(at)]);
};
const pressAndLeave = async (at) => {
  const answer = at.hold('publishes');
  await at.edit();
  await at.press('#about-done');
  await until(() => at.api.sent === 1, 'the publish is sent');
  await leave(at);
  return answer;
};
const dot = ({ tab }) => tab.locator('#about-edit').evaluate((el) => /draft|not published/i.test(`${el.getAttribute('aria-label')} ${el.title}`));
const saysWhy = async (at, why) => {
  await notice(at).waitFor({ timeout: 5000 });
  const words = (await notice(at).innerText()).split('\n').map((line) => line.trim()).filter(Boolean);
  expect(words[0] === 'not published' && why.test(words[1]), `the notice says ${words}`);
};
const saysNothing = async (at, when) => {
  await wait(700);
  expect(!(await notice(at).count()), `${when}: a notice`);
};
const oldOnly = async (at) => {
  expect((await profile(at)).includes('public'), `the profile shows ${await profile(at)}`);
  expect(wordsOf(at.api.live) === 'public', 'something went public');
};
const watchPage = ({ tab }) =>
  tab.evaluate(() => {
    window.seenWords = [];
    window.sameTab = true;
    const look = () => {
      const now = document.querySelector('#profile-ann')?.innerText.replace(/\s+/g, ' ').trim() ?? 'nothing';
      if (window.seenWords.at(-1) !== now) window.seenWords.push(now);
      requestAnimationFrame(look);
    };
    look();
  });
const seenWords = ({ tab }) => tab.evaluate(() => (window.sameTab ? window.seenWords : ['the page was loaded again']));

const closesByOk = async (at) => {
  await at.press('#about-unsent-notice-ok');
  await notice(at).waitFor({ state: 'detached', timeout: 1000 });
  await until(() => at.tab.evaluate(() => !history.state?.mobileSheet), 'the step back of the notice');
};

const refusedAway = (how, why) => async (at) => {
  at.api.publish = how;
  const answer = await pressAndLeave(at);
  answer();
  await wait(1000);
  await back(at);
  await saysWhy(at, why);
  await at.shot(at.tab, 'notice');
  await oldOnly(at);
  await closesByOk(at);
  await leave(at);
  await back(at);
  await saysNothing(at, 'after it was closed');
};

const wayBack = ({ phone }) => (phone ? '#home-tab-3' : '#you');
const spotOf = async ({ tab }, selector) => {
  const { x, y, width, height } = await tab.locator(selector).first().boundingBox();
  return [x + width / 2, y + height / 2];
};
const pressAt = async ({ tab, phone }, spot, clickCount = 1) => {
  if (phone) return tab.touchscreen.tap(...spot);
  if (clickCount === 1) await tab.mouse.move(...spot);
  await tab.mouse.down({ clickCount });
  await tab.mouse.up({ clickCount });
};
const isUp = ({ tab }, ms) =>
  tab.evaluate((later) => new Promise((done) => {
    const look = () => (document.querySelector('#about-unsent-notice[open]') ? setTimeout(done, later) : requestAnimationFrame(look));
    look();
  }), ms);
const staysUp = async (at, when) => {
  await wait(700);
  expect(await notice(at).count(), `${when}: the notice is gone`);
  await saysWhy(at, /down for a moment/);
};
const hearPresses = ({ tab }, late) =>
  tab.evaluate((ms) => {
    window.pressTimes = [];
    window.hearPress ??= addEventListener('pointerdown', (e) => window.pressTimes.push(e.timeStamp), { capture: true }) ?? true;
    const look = () => {
      if (!document.querySelector('#about-unsent-notice[open]')) return requestAnimationFrame(look);
      for (const end = performance.now() + ms; performance.now() < end; );
    };
    if (ms) look();
  }, late);
const pressTwice = async (at, gap, late = 0) => {
  for (let tries = 0; tries < 5; tries += 1) {
    await refusedOnWayBack(at);
    const spot = await spotOf(at, wayBack(at));
    await hearPresses(at, late);
    const start = Date.now();
    const first = pressAt(at, spot);
    await wait(gap - (Date.now() - start));
    await Promise.all([first, pressAt(at, spot, 2)]);
    await wait(late);
    const [one, two] = await at.tab.evaluate(() => window.pressTimes);
    if (two - one < 490) {
      await staysUp(at, `pressed twice, ${Math.round(two - one)} ms${late ? `, heard ${late} ms late` : ''}`);
      return closesByOk(at);
    }
    await wait(700);
    if (await notice(at).count()) await closesByOk(at);
  }
  throw new Error(`no two presses landed ${gap} ms apart`);
};
const pressBeside = async (at, ms) => {
  const gaps = [];
  while (gaps.length < PRESSES) {
    await refusedOnWayBack(at);
    await hearPresses(at);
    await at.tab.evaluate(() => {
      const look = () => {
        if (document.querySelector('#about-unsent-notice[open]')) return;
        window.notUpAt = performance.now();
        setTimeout(look);
      };
      look();
    });
    await pressAt(at, await spotOf(at, wayBack(at)));
    await isUp(at, ms);
    await pressAt(at, [at.phone ? 200 : 1000, 60]);
    await at.tab.waitForFunction(() => window.pressTimes.length > 1);
    const gap = Math.round(await at.tab.evaluate(() => window.pressTimes[1] - window.notUpAt));
    if (gap < LATE_MS) {
      await staysUp(at, `pressed beside it ${gap} ms after it came`);
      return closesByOk(at);
    }
    gaps.push(gap);
    await wait(700);
    if (await notice(at).count()) await closesByOk(at);
  }
  throw tooSlow(gaps, `every press beside the notice came ${LATE_MS} ms after it or later`);
};
const refusedOnWayBack = async (at) => {
  if (!(await at.tab.locator('#about-edit').count())) await back(at);
  at.api.sent = 0;
  at.api.publish = 'down';
  const answer = await pressAndLeave(at);
  answer();
  await wait(700);
  if (at.phone) await go(at.tab, '/');
  await at.tab.locator(wayBack(at)).waitFor();
  await wait(700);
};

const loginAs = async (at, who, path) => {
  at.api.who = who;
  await at.tab.evaluate(() => {
    localStorage.setItem('login-mark', `${Date.now()}.x 0`);
    dispatchEvent(new StorageEvent('storage', { key: 'login-mark', newValue: localStorage.getItem('login-mark') }));
  });
  await wait(1200);
  await go(at.tab, path);
  await at.tab.locator('#profile-page').waitFor();
};
const keptFromBefore = async (at) => {
  Object.assign(at.api, { live: at.api.draft, draft: null, version: 'publicversion-1' });
  await at.reload();
  await at.tab.locator('#about-edit:not([disabled])').waitFor();
  await wait(500);
  expect(!(await dot(at)), 'a dot before anything was typed');
  Object.assign(at.api, { save: 'down', publish: 'down' });
  await at.edit();
  await at.write(' mine');
  await until(() => at.tab.locator('#about-retry-save').count(), 'retry');
  if (await at.tab.locator('#about-block-modal').count()) await at.press('#about-modal-close');
  await at.press('#about-retry-save');
  await wait(500);
  await leave(at);
  await wait(1000);
  Object.assign(at.api, { save: null, publish: null });
};

const closeSheets = async (at) => {
  await at.notice.waitFor();
  expect((await at.notice.textContent()).includes('undo brings yours back'), 'the notice does not name undo');
  await wait(500);
  expect(!(await at.tab.locator('#about-status-notice').count()), 'two sheets at once');
  await at.shot(at.tab, 'told');
  await at.press('#about-newer-draft-ok');
  await at.notice.waitFor({ state: 'detached' });
  await wait(1200);
  if (await at.tab.locator('#about-status-notice-ok').count()) await at.press('#about-status-notice-ok');
  await at.tab.locator('#about-status-notice').waitFor({ state: 'detached' });
  await wait(400);
};
const savedElsewhere = (how, next) => async (at) => {
  const { api, tab } = at;
  const typed = next === 'a typed word';
  const page = how === 'down' ? 'public' : 'old words mine|second';
  const isSafe = (when) => expect(wordsOf(api.draft)?.includes('THEIRS') && wordsOf(api.live) === page, `${when}: the draft is ${wordsOf(api.draft)}, public is ${wordsOf(api.live)}`);
  const shut = async () => {
    if (await tab.locator('#about-block-modal').count()) await at.press('#about-modal-close');
    await tab.locator('#about-block-modal').waitFor({ state: 'detached' });
  };
  await at.edit();
  await at.write(' mine');
  await until(() => wordsOf(api.draft)?.includes('mine'), 'the words are saved');
  await shut();
  api.publish = how === 'late' ? null : how;
  const answer = at.hold(how === 'down' ? 'publishes' : 'answers');
  await wait(700);
  await at.press('#about-done');
  await until(() => (how === 'down' ? api.sent === 1 : wordsOf(api.live) === page), 'the publish is out');
  await leave(at);
  at.elsewhere('old words', 'second', 'THEIRS');
  const read = typed ? () => undefined : at.holdRead();
  await back(at);
  await at.edit();
  expect((await at.shows()).includes('mine') && !(await at.shows()).includes('THEIRS'), 'the editor does not open with the own words');
  if (typed) {
    await at.write(' more');
    await shut();
  }
  await wait(1000);
  isSafe('while it is out');
  answer();
  if (how === 'late' && !typed) {
    await tab.locator('#about-editor').waitFor({ state: 'detached' });
    if (at.phone) await back(at);
    read();
    await wait(1500);
    isSafe('after the publish');
    await until(() => dot(at), 'the dot');
    await at.edit();
    await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
    isSafe('in the next editor');
    return expect(!(await at.notice.count()), 'a notice although nothing was lost');
  }
  if (!typed) {
    await until(async () => (await at.says()).includes('not published'), 'the reason');
    if (at.phone) await wait(1200);
    if (at.phone) await at.press('#about-status-notice-ok');
    await wait(1200);
    api.publish = null;
    await at.press('#about-done');
    await wait(1500);
    isSafe('before the read');
    read();
  }
  await until(async () => (await at.shows()).includes('THEIRS'), 'the newer draft is on the grid');
  isSafe('after the read');
  await closeSheets(at);
  isSafe('after the notice');
  api.publish = null;
  await at.press('#about-undo');
  await until(() => wordsOf(api.draft)?.startsWith(typed ? 'old words mine more' : 'old words mine'), 'undo saves the own words');
  expect((await at.shows()).includes('mine'), 'undo does not show the own words');
  await wait(700);
  await at.press('#about-done');
  await until(() => wordsOf(api.live) === (typed ? 'old words mine more|second' : 'old words mine|second') && api.draft === null, 'they are published');
};

runAll({
  ...Object.fromEntries(
    [['answer lost', 'no answer'], ['down', 'refused'], ['late', 'went through late']].flatMap(([how, ends]) =>
      ['publish again', 'a typed word'].map((next) => [`back while it is out, another device saved, ${ends}, ${next}: its words stay`, savedElsewhere(how, next)])
    )
  ),
  'words the server never had: the dot shows after a reload, until they are published': async (at) => {
    await keptFromBefore(at);
    await backWithDraftRead(at);
    await at.reload();
    await at.tab.locator('#about-edit:not([disabled])').waitFor();
    await until(() => dot(at), 'the dot');
    await at.shot(at.tab, 'dot');
    expect(at.api.draft === null && !wordsOf(at.api.live).includes('mine'), 'something was sent');
    await saysNothing(at, 'after the reload');
    await at.edit();
    await until(() => wordsOf(at.api.draft)?.includes('mine'), 'the words are saved');
    await at.press('#about-done');
    await until(() => wordsOf(at.api.live).includes('mine'), 'the words are published');
    await at.tab.locator('#about-editor').waitFor({ state: 'detached' });
    if (at.phone) await back(at);
    await wait(700);
    expect(!(await dot(at)), 'the dot stays after the publish');
    await at.reload();
    await at.tab.locator('#about-edit:not([disabled])').waitFor();
    await wait(1000);
    expect(!(await dot(at)), 'the dot is back after a reload');
  },
  'words the server never had: another account sees no dot': async (at) => {
    await keptFromBefore(at);
    await loginAs(at, { id: '00000000-0000-0000-0000-000000000003', name: 'ann' }, '/profile/ann');
    await at.tab.locator('#about-edit:not([disabled])').waitFor();
    await wait(1000);
    expect(!(await dot(at)), 'a dot for another account');
  },
  'refused while away: the profile says why, once': refusedAway('down', /^down for a moment$/),
  'no answer while away: the profile says why, once': refusedAway('gone', /./),
  'refused while away: it stays until it is closed': async (at) => {
    at.api.publish = 'down';
    const answer = await pressAndLeave(at);
    answer();
    await wait(1000);
    await back(at);
    await saysWhy(at, /down for a moment/);
    if (at.phone) return;
    await leave(at);
    await saysNothing(at, 'on another page');
    await back(at);
    await saysWhy(at, /down for a moment/);
    await closesByOk(at);
    await leave(at);
    await back(at);
    await saysNothing(at, 'after it was closed');
  },
  'refused while away: the second press of a double press on the way back leaves the notice up': async (at) => {
    for (const gap of [120, 250, 400]) await pressTwice(at, gap);
  },
  'refused while away: a double press leaves the notice up on a page that hears it late': async (at) => {
    if (at.tab.context().browser().browserType().name() === 'webkit') return;
    for (const gap of [250, 400]) await pressTwice(at, gap, 700);
  },
  'refused while away: a press beside the notice as it comes up leaves it up, ok closes it at once': async (at) => {
    for (const ms of [0, 120, 300]) await pressBeside(at, ms);
    await refusedOnWayBack(at);
    await pressAt(at, await spotOf(at, wayBack(at)));
    await isUp(at, at.phone ? 500 : 0);
    await closesByOk(at);
    if (at.phone) return;
    await refusedOnWayBack(at);
    await pressAt(at, await spotOf(at, wayBack(at)));
    await isUp(at, 0);
    await at.tab.keyboard.press('Escape');
    await notice(at).waitFor({ state: 'detached', timeout: 1000 });
  },
  'phone only: a finger that was down before the notice came does not press its ok': async (at) => {
    const fingers = await at.tab.context().newCDPSession(at.tab).catch(() => null);
    if (!fingers) return;
    await refusedOnWayBack(at);
    await pressAt(at, await spotOf(at, wayBack(at)));
    await isUp(at, 500);
    const [x, y] = await spotOf(at, '#about-unsent-notice-ok');
    const flip = (id) => at.tab.evaluate((to) => document.querySelector(to).click(), id);
    await flip('#home-tab-2');
    await notice(at).waitFor({ state: 'detached' });
    await wait(700);
    const touch = (type, touchPoints) => fingers.send('Input.dispatchTouchEvent', { type, touchPoints });
    const began = touch('touchStart', [{ x, y }]);
    await wait(60);
    await flip('#home-tab-3');
    await isUp(at, 250);
    await Promise.all([began, touch('touchEnd', [])]);
    await staysUp(at, 'let go on ok');
    await closesByOk(at);
  },
  'phone only: refused while away, the home page is silent and its profile tab says why': async (at) => {
    at.api.publish = 'down';
    const answer = await pressAndLeave(at);
    await go(at.tab, '/');
    await at.tab.locator('#home-tab-3').waitFor();
    answer();
    await wait(1000);
    await saysNothing(at, 'on the home page');
    await at.press('#home-tab-2');
    await saysNothing(at, 'on the tab beside it');
    await at.press('#home-tab-3');
    await saysWhy(at, /down for a moment/);
    const flip = (id) => at.tab.evaluate((to) => document.querySelector(to).click(), id);
    await flip('#home-tab-2');
    await notice(at).waitFor({ state: 'detached' });
    await saysNothing(at, 'on the tab beside it again');
    await flip('#home-tab-3');
    await saysWhy(at, /down for a moment/);
    await closesByOk(at);
  },
  'refused while away: the editor says why when it opens first': async (at) => {
    at.api.publish = 'down';
    const answer = await pressAndLeave(at);
    answer();
    await wait(1000);
    await at.tab.evaluate(() => {
      history.pushState({ usr: { edit: true }, key: 'k', idx: 1 }, '', '/profile/ann');
      dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    });
    await at.tab.locator('#about-undo').waitFor();
    await until(async () => (await at.says()).includes('down for a moment'), 'the reason in the editor');
    await wait(400);
    await at.shot(at.tab, 'editor');
    expect(!(await notice(at).count()), 'the reason is said twice');
    await leave(at);
    await back(at);
    await saysNothing(at, 'after the editor said it');
  },
  'refused after coming back: the profile says why': async (at) => {
    at.api.publish = 'down';
    const answer = await pressAndLeave(at);
    await back(at);
    await saysNothing(at, 'while it is out');
    expect(!(await dot(at)), 'the pencil says draft while it is out');
    answer();
    await saysWhy(at, /down for a moment/);
    await until(() => dot(at), 'the pencil says draft');
    await oldOnly(at);
  },
  'went through after coming back: the profile shows it with no flash': async (at) => {
    const answer = await pressAndLeave(at);
    await back(at);
    await wait(4600);
    expect((await profile(at)).includes('public') && !(await notice(at).count()) && !(await dot(at)), 'the page claims something while it is out');
    await watchPage(at);
    answer();
    await until(async () => (await profile(at)).includes('old words'), 'the profile shows the published text');
    await wait(600);
    const seen = await seenWords(at);
    expect(seen.length === 2 && seen[0] === 'public' && seen[1] === 'old words second', `the profile went through ${JSON.stringify(seen)}`);
    expect(!(await dot(at)), 'the pencil still says draft');
    await saysNothing(at, 'after it went through');
  },
  'went through while away: nothing old shows first': async (at) => {
    const answer = await pressAndLeave(at);
    answer();
    await until(() => wordsOf(at.api.live) === 'old words|second', 'the publish goes through');
    await wait(500);
    const read = at.hold('lives');
    await watchPage(at);
    await back(at);
    await wait(500);
    const seen = (await seenWords(at)).filter((words) => words !== 'nothing');
    read();
    expect(seen.join('; ') === 'old words second', `the profile went through ${JSON.stringify(seen)}`);
    await saysNothing(at, 'after it went through');
  },
  'the answer is lost but it went through: the profile shows it': async (at) => {
    at.api.publish = 'answer lost';
    const answer = await pressAndLeave(at);
    await back(at);
    answer();
    await until(async () => (await profile(at)).includes('old words'), 'the profile shows the published text');
    await saysNothing(at, 'after it went through');
  },
  'the editor opened while it is out waits, then closes on the published text': async (at) => {
    const answer = await pressAndLeave(at);
    await back(at);
    await at.edit();
    expect(/publishing/.test(await at.tab.locator('#about-done').evaluate((el) => `${el.textContent} ${el.getAttribute('aria-label')}`)), 'the button does not say publishing');
    await wait(400);
    await at.shot(at.tab, 'out');
    answer();
    await at.tab.locator('#about-editor').waitFor({ state: 'detached' });
    if (at.phone) await back(at);
    await until(async () => (await profile(at)).includes('old words'), 'the profile shows the published text');
    expect(at.api.sent === 1, 'it was sent again');
  },
  'the editor opened while it is out says why when it is refused': async (at) => {
    at.api.publish = 'down';
    const answer = await pressAndLeave(at);
    await back(at);
    await at.edit();
    answer();
    await until(async () => (await at.says()).includes('down for a moment'), 'the reason in the editor');
    at.api.publish = null;
    if (at.phone) await at.press('#about-status-notice-ok');
    await wait(1200);
    await at.press('#about-done');
    await until(() => wordsOf(at.api.live) === 'old words|second', 'the next press publishes');
    await at.tab.locator('#about-editor').waitFor({ state: 'detached' });
    if (at.phone) await back(at);
    await saysNothing(at, 'after it was published');
  },
  'another account on the same browser is told nothing': async (at) => {
    at.api.publish = 'down';
    const answer = await pressAndLeave(at);
    answer();
    await wait(800);
    const as = (who, path) => loginAs(at, who, path);
    const { who } = at.api;
    await as({ id: '00000000-0000-0000-0000-000000000002', name: 'bob' }, '/profile/ann');
    expect(!(await at.tab.locator('#about-edit').count()), 'the login did not change');
    await saysNothing(at, 'bob on the page of ann');
    await leave(at);
    await as({ id: '00000000-0000-0000-0000-000000000003', name: 'ann' }, '/profile/ann');
    await saysNothing(at, 'another ann');
    await leave(at);
    at.api.who = who;
  }
});
