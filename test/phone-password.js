const playwright = require('./browser');
const { open, show } = require('./settings-scale');
const ENGINE = process.env.ENGINE || 'chromium';
const SHOTS = process.env.SHOTS || '';
const NOW = 'kettle7!';
const OLD = 'teapot42!';
let failed = 0;
const check = (name, ok, more = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || more === '' ? '' : `: ${JSON.stringify(more)}`}`);
};

async function start(browser, { theme = 'dark', shape = 'bubble', has = true, width = 390 } = {}) {
  const { context, page, errors } = await open(browser, { width, height: width < 768 ? 844 : 800, theme, shape });
  const sent = [];
  const state = { reply: 'ok', hold: null, real: null, cut: [] };
  await context.route(/\/api\/password$/, async (route) => {
    sent.push(route.request().postDataJSON());
    if (state.hold) await state.hold;
    if (state.real !== null) {
      const { old, new: next } = route.request().postDataJSON();
      const right = old === state.real;
      const cut = state.cut.shift();
      if (right && cut !== 'before') state.real = next;
      if (cut) return route.abort('connectionreset');
      return right ? route.fulfill({ status: 204, body: '' }) : route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"wrong password"}' });
    }
    if (state.reply === 'offline') return route.abort('internetdisconnected');
    if (state.reply === 'wrong') return route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"wrong password"}' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
  });
  if (!has) {
    const me = { id: '00000000-0000-0000-0000-000000000001', name: 'ann', renamed_at: null, has_password: false, held: [], oauth_verified: true };
    await context.route(/\/api\/me$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(me) }));
    await page.reload();
    await page.locator('#settings').first().waitFor({ state: 'attached' });
    await page.locator('#settings').first().dispatchEvent('click');
    await page.locator('#user-modal').waitFor();
  }
  await show(page, 'security', false);
  const shot = async (name) => {
    if (!SHOTS) return;
    await page.waitForTimeout(350);
    await page.screenshot({ path: `${SHOTS}/${ENGINE}-${theme}-${shape}-${name}.png` });
  };
  return { context, page, errors, sent, state, shot };
}

const at = (page) =>
  page.evaluate(() => {
    const sheet = document.querySelector('#sec-password-sheet');
    if (!sheet) return null;
    const focus = document.activeElement?.id ?? '';
    const box = sheet.getBoundingClientRect();
    const on = [...sheet.querySelectorAll('[id^="sec-step-"]')].filter((el) => el.getAttribute('aria-hidden') !== 'true');
    const shown = on[0].getBoundingClientRect();
    return {
      step: on.map((el) => el.id.slice(9)).join(),
      inPlace: Math.abs(shown.left) < 1 && Math.abs(shown.width - box.width) < 2,
      dots: sheet.querySelector('#sec-password-dots').getAttribute('aria-label'),
      word: sheet.querySelector('#sec-change').textContent,
      off: sheet.querySelector('#sec-change').disabled,
      height: Math.round(box.height),
      bottom: Math.round(innerHeight - box.bottom),
      focus,
      said: sheet.querySelector('[role="alert"]')?.textContent ?? ''
    };
  });

const row = (page) => page.locator('#sec-password').innerText();
const next = (page) => page.locator('#sec-change').tap();
const waitStep = (page, step) => page.waitForFunction((id) => document.querySelector(id)?.getAttribute('aria-hidden') === 'false', `#sec-step-${step}`);
const gone = (page) => page.locator('#sec-password-sheet').waitFor({ state: 'detached' });

async function walk(page) {
  await page.locator('#sec-password').tap();
  await page.locator('#sec-old').fill(OLD);
  await next(page);
  await page.locator('#sec-new').fill(NOW);
  await next(page);
  await page.locator('#sec-again').fill(NOW);
}

async function whole(browser, theme, shape) {
  const { context, page, errors, sent, state, shot } = await start(browser, { theme, shape });
  const name = `${theme} ${shape}`;
  const box = await page.locator('#sec-password').boundingBox();
  check(`${name}: the row is 50px high`, box.height === 50, box);
  check(`${name}: no field waits in the tab`, (await page.locator('#user-modal input[type="password"]').count()) === 0);
  await shot('1-row');
  await page.locator('#sec-password').tap();
  let now = await at(page);
  check(`${name}: it opens on current, the button off`, now.step === 'old' && now.off && now.word === 'next' && now.focus === 'sec-old' && now.dots === 'step 1 of 4' && now.bottom === 0, now);
  const tall = now.height;
  await shot('2-current');
  const fields = await page.evaluate(() =>
    ['old', 'new', 'again'].map((key) => {
      const el = document.querySelector(`#sec-${key}`);
      const eye = document.querySelector(`#sec-${key}-show`).getBoundingClientRect();
      return { type: el.type, auto: el.autocomplete, max: el.maxLength, one: el.form === document.querySelector('#sec-password-sheet form'), font: parseFloat(getComputedStyle(el).fontSize), eye: Math.min(eye.width, eye.height) };
    })
  );
  check(`${name}: three real fields in one form`, fields.every((f, i) => f.type === 'password' && f.auto === (i ? 'new-password' : 'current-password') && f.max === 128 && f.one && f.font >= 16 && f.eye >= 44), fields);
  check(`${name}: the username goes with them`, (await page.locator('#sec-password-sheet input[name="username"]').inputValue()) === 'ann');
  await page.locator('#sec-old').fill(OLD);
  await page.locator('#sec-old').press('Enter');
  now = await at(page);
  check(`${name}: enter goes on to new`, now.step === 'new' && now.focus === 'sec-new' && now.off, now);
  await page.locator('#sec-new').fill('kettl7');
  const met = await page.evaluate(() => ['length', 'number', 'symbol', 'match'].map((key) => document.querySelector(`#sec-new-checks-${key}`).dataset.on));
  check(`${name}: the rules read while typing`, met.join() === 'false,true,false,false', met);
  await shot('3-new');
  await page.locator('#sec-new-show').tap();
  check(`${name}: the eye shows it`, (await page.locator('#sec-new').getAttribute('type')) === 'text');
  await page.locator('#sec-new-show').tap();
  await page.locator('#sec-new').fill(NOW);
  await next(page);
  now = await at(page);
  check(`${name}: next goes on to again`, now.step === 'again' && now.inPlace && now.off && now.word === 'change' && now.focus === 'sec-again', now);
  await page.locator('#sec-again').fill('kettle7');
  check(`${name}: a different one is red`, (await page.locator('#sec-again').getAttribute('aria-invalid')) === 'true' && (await at(page)).off);
  await page.locator('#sec-again').fill(NOW);
  await shot('4-again');
  state.reply = 'offline';
  await next(page);
  await page.locator('#sec-again-error').waitFor();
  now = await at(page);
  check(`${name}: no connection stays, ready to retry`, now.step === 'again' && now.said === 'not changed: no connection' && !now.off && now.word === 'change' && now.height === tall, now);
  await shot('5-no-connection');
  state.reply = 'wrong';
  await next(page);
  await waitStep(page, 'old');
  now = await at(page);
  check(`${name}: a wrong one goes back to current`, now.said === 'wrong password' && now.off && now.word === 'change' && now.focus === 'sec-old' && now.height === tall, now);
  check(`${name}: its field is empty and red`, (await page.locator('#sec-old').inputValue()) === '' && (await page.locator('#sec-old').getAttribute('aria-invalid')) === 'true');
  await shot('6-wrong');
  await page.locator('#sec-old').fill(OLD);
  state.reply = 'ok';
  let go;
  state.hold = new Promise((done) => (go = done));
  await next(page);
  await page.waitForFunction(() => document.querySelector('#sec-change').textContent === 'changing…');
  await page.locator('#sec-password-close').tap();
  check(`${name}: it stays open while it saves`, (await at(page))?.off === true);
  go();
  await waitStep(page, 'done');
  now = await at(page);
  check(`${name}: the done page`, now.inPlace && now.dots === 'done' && now.word === 'done' && !now.off && now.height === tall && (await page.locator('#sec-step-done').innerText()) === 'password changed', now);
  check(`${name}: what was typed is sent and cleared`, JSON.stringify(sent.at(-1)) === JSON.stringify({ old: OLD, new: NOW }) && (await page.evaluate(() => ['old', 'new', 'again'].every((key) => document.querySelector(`#sec-${key}`).value === ''))), sent.at(-1));
  await shot('7-done');
  await next(page);
  await gone(page);
  check(`${name}: done closes to the row`, (await row(page)).split(/\s+/).join(' ') === 'password changed' && (await page.locator('#panel-security').isVisible()), await row(page));
  await shot('8-after');
  check(`${name}: no page errors`, errors.length === 0, errors);
  await context.close();
}

async function ways(browser) {
  const { context, page, errors } = await start(browser);
  const out = { x: () => page.locator('#sec-password-close').tap(), 'a tap outside': () => page.touchscreen.tap(195, 200), 'the back gesture': () => page.evaluate(() => history.back()) };
  for (const [name, leave] of Object.entries(out)) {
    await walk(page);
    await next(page);
    await waitStep(page, 'done');
    await leave();
    await gone(page);
    check(`${name} closes the done page to the row`, (await row(page)).includes('changed') && (await page.locator('#panel-security').isVisible()));
    await page.waitForTimeout(100);
  }
  await page.locator('#sec-password').tap();
  await page.locator('#sec-old').fill(OLD);
  await next(page);
  await page.locator('#sec-password-back').tap();
  const now = await at(page);
  check('the arrow goes back a step', now.step === 'old' && now.inPlace && (await page.locator('#sec-old').inputValue()) === OLD, now);
  await page.keyboard.press('Escape');
  await gone(page);
  check('leaving early changes nothing', (await row(page)).includes('change') && !(await row(page)).includes('changed'));
  await page.locator('#sec-password').tap();
  check('it opens empty again', (await page.locator('#sec-old').inputValue()) === '');
  check('ways out: no page errors', errors.length === 0, errors);
  await context.close();
}

async function first(browser) {
  const { context, page, errors, sent, shot } = await start(browser, { has: false });
  check('no password yet: the row says set', (await row(page)).split(/\s+/).join(' ').trim() === 'password set', await row(page));
  await page.locator('#sec-password').tap();
  let now = await at(page);
  check('no password yet: it starts on new', now.step === 'new' && now.dots === 'step 1 of 3' && now.focus === 'sec-new' && (await page.locator('#sec-old').count()) === 0, now);
  await page.locator('#sec-new').fill(NOW);
  await next(page);
  await page.locator('#sec-again').fill(NOW);
  now = await at(page);
  check('no password yet: the button says set', now.word === 'set' && !now.off, now);
  await next(page);
  await waitStep(page, 'done');
  check('no password yet: password set', (await page.locator('#sec-step-done').innerText()) === 'password set' && sent[0].old === '' && (await page.locator('#sec-old').count()) === 0, sent);
  await shot('9-first-done');
  check('no password yet: no page errors', errors.length === 0, errors);
  await context.close();
}

async function lost(browser) {
  for (const [name, cut, presses] of [['the answer is lost after the save', ['after'], 1], ['the question is lost too', ['after', 'before'], 2]]) {
    const { context, page, errors, sent, state } = await start(browser);
    Object.assign(state, { real: OLD, cut: [...cut] });
    await walk(page);
    for (let i = 0; i < presses; i += 1) {
      const before = sent.length;
      await next(page);
      await page.waitForFunction(() => document.querySelector('#sec-change').textContent !== 'changing…');
      if (i + 1 < presses) check(`${name}: it stays, ready to press again`, (await at(page)).step === 'again' && !(await at(page)).off && sent.length > before, await at(page));
    }
    const now = await at(page);
    check(`${name}: the done page`, now.step === 'done' && now.said === '' && state.real === NOW, now);
    check(`${name}: one question for a press`, sent.length === presses * 2 && sent.at(-1).old === NOW && sent.at(-1).new === NOW, sent.length);
    check(`${name}: no page errors`, errors.length === 0, errors);
    await context.close();

    const wide = await start(browser, { width: 1280 });
    Object.assign(wide.state, { real: OLD, cut: [...cut] });
    for (const [key, value] of [['old', OLD], ['new', NOW], ['again', NOW]]) await wide.page.locator(`#sec-${key}`).fill(value);
    for (let i = 0; i < presses; i += 1) {
      if (i > 0) await wide.page.keyboard.press('Escape');
      await wide.page.locator('#sec-change').click();
      await wide.page.waitForFunction(() => document.querySelector('#sec-status').textContent !== '');
    }
    const said = await wide.page.locator('#sec-status').textContent();
    check(`${name}: desktop says so`, said === 'password changed' && wide.state.real === NOW && (await wide.page.locator('#sec-new').inputValue()) === '', said);
    await wide.context.close();
  }
}

async function late(browser) {
  const told = async (page) => {
    const notice = page.locator('#sec-status-dialog');
    await notice.waitFor({ timeout: 5000 }).catch(() => undefined);
    return { status: await page.locator('#sec-status').textContent(), notice: await notice.isVisible() };
  };
  const right = (now) => now.status === 'password changed' && now.notice;
  const { context, page, errors, state } = await start(browser);
  let go;
  state.hold = new Promise((done) => (go = done));
  await walk(page);
  await next(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('#panel-security form').waitFor();
  go();
  let now = await told(page);
  check('turned while it saves: the notice says how it ended', right(now), now);
  const turn = async (width, height, there) => {
    await page.setViewportSize({ width, height });
    await page.locator(there).waitFor();
    await page.waitForTimeout(300);
  };
  await turn(390, 844, '#sec-password');
  now = await told(page);
  check('a notice still open stays through a turn', right(now), now);
  await page.locator('#sec-status-dialog-ok').tap();
  await page.locator('#sec-status-dialog').waitFor({ state: 'detached' });
  for (const [width, height, there] of [[844, 390, '#panel-security form'], [390, 844, '#sec-password']]) {
    await turn(width, height, there);
    check(`a closed notice stays closed after a turn to ${width}`, (await page.locator('#sec-status-dialog').count()) === 0);
  }
  check('turned while it saves: no page errors', errors.length === 0, errors);
  await context.close();

  const wide = await start(browser, { width: 1280 });
  wide.state.hold = new Promise((done) => (go = done));
  for (const [key, value] of [['old', OLD], ['new', NOW], ['again', NOW]]) await wide.page.locator(`#sec-${key}`).fill(value);
  await wide.page.locator('#sec-change').click();
  await wide.page.locator('#user-modal-close').first().click();
  await wide.page.locator('#user-modal').waitFor({ state: 'detached' });
  const answered = wide.page.waitForResponse(/\/api\/password$/);
  go();
  await answered;
  const reopen = async () => {
    await wide.page.locator('#settings').first().dispatchEvent('click');
    await wide.page.locator('#user-modal').waitFor();
    await show(wide.page, 'security', false);
  };
  await reopen();
  now = await told(wide.page);
  check('settings closed while it saves: the next open says how it ended', right(now), now);
  if (now.notice) await wide.page.keyboard.press('Escape');
  await wide.page.locator('#user-modal-close').first().click();
  await wide.page.locator('#user-modal').waitFor({ state: 'detached' });
  await reopen();
  check('settings closed while it saves: it is said once', (await wide.page.locator('#sec-status').textContent()) === '' && (await wide.page.locator('#sec-status-dialog').count()) === 0);
  await wide.context.close();
}

async function desktop(browser) {
  const { context, page, shot } = await start(browser, { width: 1280 });
  check('desktop keeps its three fields in the tab', (await page.locator('#panel-security form input[type="password"]').count()) === 3 && (await page.locator('#sec-password').count()) === 0);
  await shot('desktop');
  await context.close();
}

(async () => {
  const browser = await playwright[ENGINE].launch();
  const jobs = [() => whole(browser, 'dark', 'bubble'), () => whole(browser, 'light', 'bubble'), () => whole(browser, 'dark', 'block'), () => ways(browser), () => first(browser), () => lost(browser), () => late(browser), () => desktop(browser)];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) await job();
  }));
  await browser.close();
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
