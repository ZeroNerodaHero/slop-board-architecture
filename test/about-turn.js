const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const ROUNDS = Number(process.env.ROUNDS || 1);
const SLOW_MS = 15000;
const BEFORE = '/before';
const NAME = 'ann';
const UID = '00000000-0000-0000-0000-000000000001';
const TEXT = 'tttttttttt1';
const PIC = 'tttttttttt2';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (ready, what, ms = SLOW_MS) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(30)) if (await ready()) return;
  throw new Error(`never: ${what}`);
};
const block = (id, row, md, kind = 'text') => ({
  id, kind, col: 1, row, w: 6, h: 3, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md, file: 0, bg: 0
});
const THIRD = 'tttttttttt5';
const COLUMN = [block('tttttttttt3', 1, 'ONE'), block('tttttttttt4', 5, 'TWO'), block(THIRD, 9, 'THREE'), block('tttttttttt6', 13, 'FOUR'), block('tttttttttt7', 17, 'FIVE')];
const doc = (md) => ({ cols: 16, blocks: [block(TEXT, 1, md), block(PIC, 5, '', 'image')] });
const words = (page) => page.blocks.filter((b) => b.kind === 'text').map((b) => b.md).join('|');

async function open(browser, engine, { desktop = false, sideways = false, narrow = 700, blocks } = {}) {
  const { defaultBrowserType, ...device } = playwright.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const upright = desktop ? { width: 1280, height: 900 } : engine === 'webkit' ? { width: 390, height: 844 } : device.viewport;
  const wide = desktop ? { width: narrow, height: 900 } : { width: upright.height, height: upright.width };
  const context = await browser.newContext({ ...(desktop ? {} : device), viewport: upright, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, () => {});
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const api = { live: blocks ? { cols: 16, blocks } : doc('LIVE'), draft: null, version: '~start', log: [], ms: {}, fails: {}, holds: {}, puts: 0 };
  const own = (page, changed) => ({ pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] }, ...page, changed });
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const put = req.method() === 'PUT';
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    const blocks = `/api/users/${NAME}/about-blocks`;
    const what = p === `${blocks}/draft` ? 'draft' : p === blocks ? (put ? 'save' : 'page') : p === `/api/users/${NAME}/about-file` && put ? 'file' : '';
    if (what) {
      api.log.push(what);
      await wait(api.ms[what] || 0);
      await api.holds[what];
      if (api.fails[what] > 0) {
        api.fails[what] -= 1;
        return json({ error: 'down' }, 503);
      }
    }
    const draft = () => ({ ...own(api.draft || api.live, api.draft !== null && JSON.stringify(api.draft) !== JSON.stringify(api.live)), version: api.version, owner: UID });
    if (what === 'save') {
      const { blocks: sent, cols, stamp, over } = req.postDataJSON();
      if (over && !over.includes(api.version) && stamp !== api.version) return json({ error: 'the draft changed since', code: 'draft_moved', version: api.version, age: 0 }, 409);
      api.draft = { cols, blocks: sent };
      api.version = stamp || '~old';
      api.puts += 1;
      return json(draft());
    }
    if (what === 'draft') return json(draft());
    if (what === 'page') return json(own(api.live, undefined));
    if (what === 'file') return json({ id: 77, type: 'image', src: '' });
    if (p === '/api/me') return json({ id: UID, name: NAME, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === `/api/users/${NAME}`) return json({ name: NAME, bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p === `${blocks}/presets`) return json({ slots: [null, null, null] });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (['/api/following', '/api/groups', '/api/dms', '/api/boards', '/api/news'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(SLOW_MS);
  const at = { page, api, context, desktop, errors: [], turned: false };
  page.on('pageerror', (e) => e.message.includes('access control checks') || at.errors.push(e.message));
  at.hit = (sel) => (desktop ? page.locator(sel).click() : page.locator(sel).tap());
  const hold = async (x, y) => {
    const tell = (type) =>
      page.evaluate(([name, clientX, clientY]) => {
        const el = (window.finger = name === 'pointerdown' ? document.elementFromPoint(clientX, clientY) : window.finger);
        el.dispatchEvent(new PointerEvent(name, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX, clientY, bubbles: true, cancelable: true }));
      }, [type, x, y]);
    await tell('pointerdown');
    await wait(600);
    await tell('pointerup');
  };
  at.empty = async () => {
    const r = await page.locator('#about-canvas').boundingBox();
    const [x, y] = [r.x + r.width * 0.8, r.y + r.width * 0.1];
    await (desktop ? page.mouse.click(x, y) : hold(x, y));
  };
  at.outside = () => (desktop ? page.mouse.click(5, 5) : page.touchscreen.tap(5, 5));
  at.turn = async () => {
    at.turned = !at.turned;
    await page.setViewportSize(at.turned ? wide : upright);
  };
  at.settled = async () => {
    const phone = desktop ? at.turned : !at.turned;
    await until(async () => (await page.locator('#about-more').count()) === (phone ? 1 : 0), `the ${phone ? 'phone' : 'computer'} layout`);
    await wait(150);
  };
  at.shown = () => page.evaluate((id) => document.querySelector(`#about-editor [data-block="${id}"]`)?.innerText.trim(), TEXT);
  at.field = page.locator('#about-block-modal [contenteditable="true"]').first();
  at.opened = async (id = TEXT) => {
    await at.hit(`#about-editor [data-block="${id}"] > [role=button]`);
    await at.field.waitFor();
    await until(() => page.evaluate(() => document.activeElement?.isContentEditable), 'the field has the caret');
    await page.evaluate(() => {
      const field = document.activeElement;
      window.turns = { field, lost: 0 };
      field.addEventListener('blur', () => (window.turns.lost += 1));
    });
  };
  at.held = async (text) => {
    const now = await page.evaluate(() => {
      const { field, lost } = window.turns;
      const range = document.createRange();
      const s = window.getSelection();
      range.selectNodeContents(field);
      if (s.rangeCount) range.setStart(s.getRangeAt(0).endContainer, s.getRangeAt(0).endOffset);
      return { same: field.isConnected && document.activeElement === field, lost, after: range.toString().trim(), text: field.innerText.trim() };
    });
    expect(now.same, 'the field with the caret is gone');
    expect(now.lost === 0, `the field lost the keyboard ${now.lost} times`);
    expect(now.after === '', `the caret is before "${now.after}"`);
    expect(now.text === text, `the field holds "${now.text}", not "${text}"`);
  };
  at.saved = (text) => until(() => api.draft && words(api.draft) === text, `the draft holds "${text}"`);
  at.usable = async () => {
    const word = await at.shown();
    await at.opened();
    await page.keyboard.type('Z');
    await at.held(`${word}Z`);
    await at.hit('#about-modal-close');
    await at.field.waitFor({ state: 'detached' });
    await until(() => at.api.draft?.blocks.find((b) => b.id === TEXT)?.md === `${word}Z`, 'the editor still takes an edit');
  };
  at.edited = async () => {
    await at.opened();
    await page.keyboard.type('AAA');
    await at.hit('#about-modal-close');
    await at.field.waitFor({ state: 'detached' });
    await at.saved('LIVEAAA');
    await until(async () => (await page.locator('#about-done').textContent()) === 'publish', 'publish is lit');
    await wait(100);
    api.live = doc('ELSEWHERE');
    api.log.length = 0;
    api.puts = 0;
  };
  at.ask = async () => {
    await at.hit(await page.locator('#about-more').count() ? '#about-more' : '#about-save-preset');
    await at.hit('#about-discard');
    await page.locator('#about-discard-confirm-yes').waitFor();
    await wait(300);
  };
  at.yes = () => page.evaluate(() => document.querySelector('#about-discard-confirm-yes').click());
  at.discarded = async (puts = 1) => {
    await page.locator('#about-discard-confirm').waitFor({ state: 'detached' });
    await at.saved('ELSEWHERE');
    await wait(900);
    expect((await at.shown()) === 'ELSEWHERE', `the editor shows "${await at.shown()}"`);
    expect(words(api.draft) === 'ELSEWHERE', `the draft holds "${words(api.draft)}"`);
    expect(api.puts === puts, `${api.puts} saves from one press`);
    await at.settled();
    await at.hit('#about-undo');
    await until(async () => (await at.shown()) === 'LIVEAAA', 'one undo brings the edit back');
    await at.saved('LIVEAAA');
  };
  await context.route(`${BASE}${BEFORE}`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>before</title>' }));
  await page.goto(`${BASE}${BEFORE}`);
  if (sideways) await at.turn();
  await page.goto(`${BASE}/profile/${NAME}`);
  await page.locator('#about-edit:not([disabled])').click();
  await page.locator('#about-canvas [data-block]').first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await wait(700);
  return at;
}

const typed = async (at, { pause = 250, fast = false } = {}) => {
  await at.opened();
  await at.page.keyboard.type('abc');
  await at.turn();
  if (!fast) await wait(pause);
  await at.page.keyboard.type('de');
  await at.turn();
  if (!fast) await wait(pause);
  await at.page.keyboard.type('fgh');
  await at.settled();
  await at.held('LIVEabcdefgh');
};
const letters = async (at) => {
  await typed(at);
  await at.saved('LIVEabcdefgh');
  expect((await at.shown()) === 'LIVEabcdefgh', 'the block has every letter');
};
const discardTurned = (ms, { back = false, lag = 250 } = {}) => async (at) => {
  await at.edited();
  await at.ask();
  at.api.ms = { draft: lag, page: lag, save: lag };
  const pressed = at.yes();
  if (ms) await wait(ms);
  await at.turn();
  if (back) {
    await wait(back === true ? 0 : back);
    await at.turn();
  }
  await pressed;
  await at.discarded();
};
const during = (what) => async (at) => {
  await at.edited();
  await at.ask();
  at.api.ms = { [what]: 900 };
  await at.yes();
  await until(() => at.api.log.includes(what), `the ${what} is asked`);
  await wait(100);
  await at.turn();
  await at.discarded();
};
const picture = (page, [width, height, color]) =>
  page.evaluate(
    async ([width, height, color]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height });
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, width, height);
      const url = canvas.toDataURL('image/png');
      return url.slice(url.indexOf(',') + 1);
    },
    [width, height, color]
  );
const choose = async (at, look = [60, 40, '#000']) => {
  const buffer = Buffer.from(await picture(at.page, look), 'base64');
  await at.hit(`#about-editor [data-block="${PIC}"] > [role=button]`);
  await at.page.locator('#about-block-modal').waitFor();
  await at.page.locator('#about-picture-file').evaluate((el) => (el.click = () => undefined));
  await at.hit('#about-change-image');
  await at.page.locator('#about-picture-file').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer });
  await at.page.locator('#crop-use:not([disabled])').waitFor();
};
const cutColor = (turns) => async (at) => {
  await at.page.evaluate(() => {
    const { toBlob } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.toBlob = function (done, ...how) {
      toBlob.call(this, (blob) => done((window.cut = blob)), ...how);
    };
  });
  await choose(at, [4032, 3024, '#fff']);
  for (let i = 0; i < turns; i += 1) await at.hit('#crop-rotate');
  await at.hit('#crop-use');
  await landed(at);
  const [width, height, light] = await at.page.evaluate(async () => {
    const cut = await createImageBitmap(window.cut);
    const canvas = Object.assign(document.createElement('canvas'), { width: cut.width, height: cut.height });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(cut, 0, 0);
    return [cut.width, cut.height, ctx.getImageData(cut.width >> 1, cut.height >> 1, 1, 1).data[0]];
  });
  expect(width < height && light > 250, `a white photo was cut to ${width} x ${height} with a light of ${light}`);
};
const landed = (at) => until(() => at.api.draft?.blocks.find((b) => b.id === PIC)?.file === 77, 'the picture is in the draft');
const gone = async (at, sel) => {
  await at.page.locator(sel).waitFor({ state: 'detached' });
  expect((await at.page.locator('dialog[open]').count()) === 0, 'a dialog is stuck');
};
const grab = async (at, sel) => {
  const r = await at.page.locator(sel).first().boundingBox();
  return [r.x + r.width / 2, r.y + r.height / 2];
};

const focused = (page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    if (at === document.body) return { at: 'nothing', ring: false };
    return { at: at.closest('[data-block]') ? 'a block' : at.id || at.tagName, ring: at.matches(':focus-visible') };
  });
const OVER = 'dialog[open], [data-modal-layer], [role=menu]';
const back = (path, { phone, wide, turns = 1, hand = false, way = 'Escape' }) => async (at) => {
  const { page } = at;
  const press = async (sel) => {
    if (hand) return at.hit(sel);
    await page.locator(sel).focus();
    await page.keyboard.press('Enter');
  };
  for (const sel of path) await press(sel);
  await page.locator(OVER).first().waitFor();
  for (let i = 0; i < turns; i += 1) {
    await at.turn();
    await at.settled();
  }
  if (await page.locator(OVER).count()) await (way === 'Escape' ? page.keyboard.press('Escape') : press(way));
  await page.waitForFunction((over) => !document.querySelector(over), OVER);
  const want = (await page.locator('#about-more').count()) ? phone : wide;
  let last;
  await until(async () => (last = await focused(page)).at === want, `the focus is on ${want}`).catch((err) => {
    throw new Error(`${err.message}, it is on ${last.at}`);
  });
  if (hand) return expect(!last.ring, `${want} has a focus ring after a finger or a mouse`);
  await page.keyboard.press('Enter');
  await page.locator(`${OVER}, #about-block-modal`).first().waitFor();
};
const sized = async (at, width) => {
  await at.page.setViewportSize({ width, height: 900 });
  await until(() => at.page.evaluate((want) => (document.querySelector('#about-fit') !== null) === want[0] && (document.querySelector('#about-more') !== null) === want[1], [width < 592, width < 768]), `the layout at ${width} px`);
  await wait(300);
};
const onBlock = (at, when) => until(async () => (await focused(at.page)).at === 'a block', `a block has the focus ${when}`);
const arrows = async (at) => {
  await at.page.keyboard.press('ArrowDown');
  await until(async () => (await focused(at.page)).at === 'about-cell-cursor', 'an arrow key moves the focus on');
};
const slowDrag = (widths) => async (at) => {
  for (const width of widths) {
    await sized(at, width);
    await onBlock(at, `at ${width} px`);
  }
  await arrows(at);
};
const spot = (page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return at.closest('[data-block]')?.dataset.block ?? at.dataset.cell ?? (at === document.body ? 'nothing' : at.id || at.tagName);
  });
const onSpot = async (at, want, when) => {
  let last;
  await until(async () => (last = await spot(at.page)) === want, `${want} has the focus ${when}`, 3000).catch((err) => {
    throw new Error(`${err.message}, ${last} has it`);
  });
};
const removes = async (at, id) => {
  await at.page.keyboard.press('Delete');
  await until(() => at.api.draft, 'the removal is saved');
  const left = at.api.draft.blocks.map((b) => b.id);
  expect(left.length === COLUMN.length - 1 && !left.includes(id), `Delete left ${left}`);
};
const byArrows = (steps) => async (at) => {
  for (let i = 0; i < steps; i += 1) await at.page.keyboard.press('ArrowDown');
};
const byClick = async (at) => {
  await at.opened(THIRD);
  await at.page.keyboard.press('Escape');
  await at.field.waitFor({ state: 'detached' });
};
const onResizer = async (at) => {
  await byClick(at);
  await at.page.locator(`[data-block="${THIRD}"] [aria-label="resize"], [data-block="${THIRD}"] [id^="about-resize"]`).first().focus();
};
const CELL = '1:8';
const REACH = {
  'the third block, by arrow keys': [byArrows(4), THIRD],
  'the third block, by a click': [byClick, THIRD],
  'a handle of the third block': [onResizer, THIRD],
  'an empty cell': [byArrows(3), CELL]
};
const DRAGS = { 'made narrow slowly': [700, 450], 'made wide slowly': [450, 650, 1280], 'made narrow in one jump': [450], 'made wide in one jump': [450, 1280] };
const stays = (reach, want, move) => async (at) => {
  await reach(at);
  await onSpot(at, want, 'before');
  await move(at, want);
  if (want === CELL) {
    await at.page.keyboard.press('ArrowDown');
    await onSpot(at, THIRD, 'after an arrow key');
  }
  await removes(at, THIRD);
};
const dragged = (widths) => async (at, want) => {
  const last = widths.at(-1);
  for (const width of widths) {
    await sized(at, width);
    await onSpot(at, want, `at ${width} px`);
  }
  await wait(100);
  await onSpot(at, want, `later at ${last} px`);
};
const turnedBack = async (at, want) => {
  for (const way of ['sideways', 'upright']) {
    await at.turn();
    await at.settled();
    await onSpot(at, want, way);
  }
};
const heldKey = (first, ...widths) => async (at) => {
  const { page } = at;
  const key = at.context.browser().browserType().name() === 'webkit' ? 'Delete' : 'Backspace';
  if (first < 768) {
    await page.locator('#friends-search').click();
    await sized(at, first);
  }
  await page.locator('#friends-search').click();
  await page.keyboard.type('abc');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.down(key);
      await wait(50);
    }
  }
  await page.keyboard.up(key);
  expect((await page.locator('#about-canvas [data-block]').count()) === COLUMN.length, 'the held key removed a block');
};
const leftAlone = (widths) => async (at) => {
  await at.page.evaluate(() => document.activeElement.blur());
  for (const width of widths) {
    await sized(at, width);
    await onSpot(at, 'nothing', `at ${width} px`);
  }
};
const backAndForth = async (at) => {
  await byArrows(4)(at);
  for (const width of [450, 1280, 450, 700, 450, 1280]) await at.page.setViewportSize({ width, height: 900 });
  await at.settled();
  await onSpot(at, THIRD, 'after six fast changes');
  await removes(at, THIRD);
};
const widthLate = async (at) => {
  const { page } = at;
  const hold = await page.addStyleTag({ content: '#about-editor { width: 600px }' });
  await wait(300);
  await byArrows(4)(at);
  await onSpot(at, THIRD, 'before');
  for (let i = 0; i < 2; i += 1) {
    await at.turn();
    await at.settled();
  }
  await hold.evaluate((el) => el.remove());
  await wait(300);
  await onSpot(at, THIRD, 'after the width is known');
  await removes(at, THIRD);
};
const sameCases = () =>
  Object.fromEntries(
    Object.entries(REACH).flatMap(([what, [reach, want]]) => [
      ...Object.entries(DRAGS).map(([how, widths]) => [`same: ${what}, a window ${how}`, { desktop: true, blocks: COLUMN, run: stays(reach, want, dragged(widths)) }]),
      [`same: ${what}, a phone turned and back`, { blocks: COLUMN, run: stays(reach, want, turnedBack) }]
    ])
  );
const heldBack = (meanwhile, want) => async (at) => {
  const { page } = at;
  await at.turn();
  await at.settled();
  await onBlock(at, 'in the narrow window');
  const hold = await page.addStyleTag({ content: '#profile-page { max-width: 400px }' });
  await wait(300);
  await at.turn();
  await at.settled();
  expect((await page.locator('#about-fit').count()) === 1, 'the blocks were rebuilt with the bar');
  await meanwhile?.(page);
  await hold.evaluate((el) => el.remove());
  await page.locator('#about-fit').waitFor({ state: 'detached' });
  await wait(300);
  const last = await focused(page);
  expect(last.at === want, `the focus is on ${last.at}, not on ${want}`);
  if (want === 'a block') await arrows(at);
};
const BACK = {
  'remove all': [['#about-remove-all'], { phone: 'about-remove-all', wide: 'about-remove-all', way: '#about-remove-all-confirm-no' }],
  settings: [['#about-settings'], { phone: 'about-settings', wide: 'about-settings' }],
  'the preset menu': [['#about-save-preset'], { phone: 'about-save-preset', wide: 'about-save-preset' }]
};
const BACK_PHONE = {
  'preview from the more menu': [['#about-more', '#about-preview'], { phone: 'about-more', wide: 'a block', way: '#about-preview-close' }],
  'the more menu': [['#about-more'], { phone: 'about-more', wide: 'a block' }]
};
const BACK_WIDE = { preview: [['#about-preview'], { phone: 'a block', wide: 'about-preview', way: '#about-preview-close' }] };
const focusCases = () =>
  Object.fromEntries(
    [true, false].flatMap((desktop) =>
      Object.entries({ ...BACK, ...(desktop ? BACK_WIDE : BACK_PHONE) }).flatMap(([what, [path, to]]) => {
        const name = `focus: ${what} closed after a ${desktop ? 'drag' : 'turn'}`;
        return [
          [name, { desktop, run: back(path, { ...to, way: 'Escape' }) }],
          [`${name} and back`, { desktop, run: back(path, { ...to, way: 'Escape', turns: 2 }) }],
          [`${name}, by hand`, { desktop, run: back(path, { ...to, hand: true }) }]
        ];
      })
    )
  );
const HISTORY = () => ({ path: location.pathname, sheet: !!history.state?.mobileSheet, steps: history.length });
const goBack = (at) => at.page.evaluate(() => history.back());
const shut = async (at) => {
  await at.field.waitFor({ state: 'detached' });
  await wait(300);
  const now = await at.page.evaluate(HISTORY);
  expect(now.path === `/profile/${NAME}` && (await at.page.locator('#about-editor').count()) === 1, 'the editor is gone');
  expect(!now.sheet, 'a history step is left');
};
const leaves = async (at) => {
  await goBack(at);
  await until(() => new URL(at.page.url()).pathname === BEFORE, 'the next back leaves the page');
};
const CLOSINGS = {
  back: goBack,
  'its button': (at) => at.hit('#about-modal-close'),
  escape: (at) => at.page.keyboard.press('Escape'),
  'a press outside': (at) => at.outside()
};
const backCases = () => ({
  'back: closes the block, keeps the undo steps, then leaves': {
    run: async (at) => {
      await at.opened();
      await at.page.keyboard.type('abc');
      await at.hit('#about-set-align-center');
      await at.saved('LIVEabc');
      await goBack(at);
      await shut(at);
      expect((await at.shown()) === 'LIVEabc', 'the block lost letters');
      const align = () => at.api.draft.blocks.find((b) => b.id === TEXT).align;
      expect(align() === 'center', 'the block lost its look');
      await at.hit('#about-undo');
      await until(() => align() === 'left', 'the first undo takes the look back');
      await at.hit('#about-undo');
      await at.saved('LIVE');
      await at.hit('#about-redo');
      await at.saved('LIVEabc');
      await leaves(at);
    }
  },
  'back: in the same instant as a key': {
    run: async (at) => {
      await at.opened();
      await at.page.keyboard.type('ab');
      await at.page.evaluate(() => {
        document.execCommand('insertText', false, 'c');
        history.back();
      });
      await shut(at);
      await at.saved('LIVEabc');
      await wait(900);
      expect((await at.shown()) === 'LIVEabc' && words(at.api.draft) === 'LIVEabc', 'a letter is lost');
      await leaves(at);
    }
  },
  'back: in the middle of a save': {
    run: async (at) => {
      let answer;
      at.api.holds.save = new Promise((done) => (answer = done));
      await at.opened();
      await at.page.keyboard.type('abc');
      await until(() => at.api.log.includes('save'), 'the save goes out');
      await at.page.keyboard.type('de');
      await goBack(at);
      await shut(at);
      answer();
      await at.saved('LIVEabcde');
      expect((await at.shown()) === 'LIVEabcde', 'a letter is lost');
      await leaves(at);
    }
  },
  'back: after a save that failed': {
    run: async (at) => {
      at.api.fails.save = Infinity;
      await at.opened();
      await at.page.keyboard.type('abc');
      await at.page.locator('#about-retry-save').waitFor({ state: 'attached' });
      await goBack(at);
      await shut(at);
      expect((await at.shown()) === 'LIVEabc' && at.api.puts === 0, 'the failed save');
      at.api.fails.save = 0;
      await at.saved('LIVEabc');
      await leaves(at);
    }
  },
  'back: the color box first, then the block': {
    run: async (at) => {
      await at.opened();
      await at.hit('#about-set-color-ink-chip');
      await at.page.locator('#about-set-color-pop').waitFor();
      await goBack(at);
      await at.page.locator('#about-set-color-pop').waitFor({ state: 'detached' });
      await wait(300);
      expect((await at.field.count()) === 1, 'the block closed with the color box');
      await goBack(at);
      await shut(at);
      await leaves(at);
    }
  },
  ...Object.fromEntries(
    [0, 2].map((turns) => [
      `back: the crop first, then the block${turns ? ', after a turn' : ''}`,
      {
        run: async (at) => {
          await choose(at);
          for (let i = 0; i < turns; i += 1) {
            await at.turn();
            await at.settled();
          }
          await goBack(at);
          await at.page.locator('#crop-use').waitFor({ state: 'detached' });
          await wait(300);
          expect((await at.page.locator('#about-block-modal').count()) === 1, 'the block closed with the crop');
          await goBack(at);
          await at.page.locator('#about-block-modal').waitFor({ state: 'detached' });
          await shut(at);
          await leaves(at);
        }
      }
    ])
  ),
  'back: after a turn and back': {
    run: async (at) => {
      await typed(at);
      await goBack(at);
      await shut(at);
      await at.saved('LIVEabcdefgh');
      await leaves(at);
    }
  },
  'back: sideways it leaves the page': {
    run: async (at) => {
      await at.opened();
      await at.turn();
      await at.settled();
      await wait(300);
      await leaves(at);
    }
  },
  'back: on a computer it leaves the page': {
    desktop: true,
    run: async (at) => {
      const { steps } = await at.page.evaluate(HISTORY);
      await at.opened();
      const now = await at.page.evaluate(HISTORY);
      expect(now.steps === steps && !now.sheet, 'a computer got a history step');
      await leaves(at);
    }
  },
  ...Object.fromEntries(
    Object.entries(CLOSINGS).map(([what, close]) => [
      `back: 20 times closed by ${what}, no step left`,
      {
        run: async (at) => {
          const { steps } = await at.page.evaluate(HISTORY);
          for (let i = 0; i < 20; i += 1) {
            await at.opened();
            await close(at);
            await at.field.waitFor({ state: 'detached' });
            if (i % 2) await wait(150);
          }
          await shut(at);
          const now = await at.page.evaluate(HISTORY);
          expect(now.steps === steps + 1, `${now.steps - steps} steps more after 20 blocks`);
          await leaves(at);
        }
      }
    ])
  )
});

const steady = async (at) => {
  const { page } = at;
  await at.turn();
  await at.settled();
  await at.hit('#about-editor [data-block="hhhhhhhhhh1"] > [role=button]');
  await page.locator('#about-modal-block').waitFor();
  const look = async (height) => {
    await page.setViewportSize({ width: 390, height });
    await wait(60);
    return page.evaluate(async (count) => {
      const face = document.querySelector('#about-modal-block');
      const list = face.parentElement.parentElement;
      const seen = [];
      for (let i = 0; i < count; i += 1) {
        await new Promise(requestAnimationFrame);
        seen.push(face.getBoundingClientRect().width);
      }
      return { width: seen.at(-1), changes: seen.filter((w, i) => i > 0 && w !== seen[i - 1]).length, bar: list.offsetWidth - list.clientWidth };
    }, 12);
  };
  let [low, high] = [300, 1200];
  const roomy = await look(high);
  expect((await look(low)).bar > 0 && roomy.bar === 0, 'the window has no height where its scrollbar comes');
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((await look(middle)).bar > 0) low = middle;
    else high = middle;
  }
  const heights = Array.from({ length: 17 }, (_, i) => high - 8 + i);
  const [short, tall] = [heights[0], heights.at(-1)];
  expect(tall - short <= 16, `the heights go from ${short} to ${tall}, too far for one edge`);
  const shaken = [];
  let last;
  for (const height of [...heights, ...heights.toReversed(), ...heights]) {
    last = await look(height);
    if (height === short) expect(last.bar > 0, `no scrollbar at ${short}, so the heights up to ${tall} miss its edge`);
    if (height === tall) expect(last.bar === 0, `a scrollbar at ${tall}, so the heights from ${short} miss its edge`);
    if (last.changes > 2) shaken.push(`${last.changes} in 12 frames at ${height}`);
  }
  expect(shaken.length === 0, `the preview changes its size: ${shaken.join(', ')}`);
  expect(last.width === roomy.width, `the preview stays ${last.width} wide where ${roomy.width} fits`);
};

const CASES = {
  'letters: turn and back': { run: letters },
  'letters: turn and back, twice fast': {
    run: async (at) => {
      await at.opened();
      await at.page.keyboard.type('ab');
      for (let i = 0; i < 4; i += 1) await at.turn();
      await at.page.keyboard.type('cd');
      await at.settled();
      await at.held('LIVEabcd');
      await at.saved('LIVEabcd');
    }
  },
  'letters: typed while it turns': {
    run: async (at) => {
      await at.opened();
      const typing = at.page.keyboard.type('abcdefghijklmnop', { delay: 40 });
      await wait(150);
      await at.turn();
      await wait(200);
      await at.turn();
      await typing;
      await at.settled();
      await at.held('LIVEabcdefghijklmnop');
      await at.saved('LIVEabcdefghijklmnop');
    }
  },
  'letters: in the middle of a save': {
    run: async (at) => {
      at.api.ms.save = 1200;
      await at.opened();
      await at.page.keyboard.type('abc');
      await until(() => at.api.log.includes('save'), 'the save goes out');
      await at.turn();
      await at.page.keyboard.type('de');
      await at.settled();
      await at.held('LIVEabcde');
      await at.saved('LIVEabcde');
    }
  },
  'letters: a save that fails': {
    run: async (at) => {
      const retry = at.page.locator('#about-retry-save');
      at.api.fails.save = Infinity;
      await at.opened();
      await at.page.keyboard.type('abc');
      await retry.waitFor({ state: 'attached' });
      await at.turn();
      await at.settled();
      await at.held('LIVEabc');
      await retry.waitFor({ state: 'attached' });
      expect(at.api.puts === 0, 'a save went through while the api was down');
      at.api.fails.save = 0;
      await at.saved('LIVEabc');
      await retry.waitFor({ state: 'detached' });
      await at.held('LIVEabc');
    }
  },
  'letters: right after an add': {
    phoneOnly: true,
    run: async (at) => {
      await at.empty();
      await at.hit('#about-cell-picker #about-pick-text');
      await until(async () => (await at.page.locator('#about-canvas [data-block]').count()) === 3, 'the block is added');
      const id = await at.page.evaluate(() => [...document.querySelectorAll('#about-canvas [data-block]')].at(-1).dataset.block);
      await at.opened(id);
      const was = await at.field.innerText();
      await at.page.keyboard.type('abc');
      await at.turn();
      await at.page.keyboard.type('de');
      await at.settled();
      await at.held(`${was.trim()}abcde`);
      await until(() => at.api.draft?.blocks.length === 3 && at.api.draft.blocks.find((b) => b.id === id)?.md.endsWith('abcde'), 'the new block is saved once');
    }
  },
  'letters: opened sideways': { sideways: true, run: letters },
  'letters: a window dragged across 768': { desktop: true, run: letters },
  'letters: undo after a turn': {
    run: async (at) => {
      await letters(at);
      await at.hit('#about-modal-close');
      await at.turn();
      await at.settled();
      await until(async () => {
        if ((await at.shown()) === 'LIVE') return true;
        await at.hit('#about-undo');
        return false;
      }, 'undo goes back to the start');
    }
  },
  'discard: turned with the press': { run: discardTurned(0) },
  'discard: turned after 100 ms': { run: discardTurned(100) },
  'discard: turned after 200 ms': { run: discardTurned(200) },
  'discard: turned after 700 ms': { run: discardTurned(700, { lag: 1000 }) },
  'discard: turned and back at once': { run: discardTurned(50, { back: true }) },
  'discard: turned and back after 200 ms': { run: discardTurned(100, { back: 200 }) },
  'discard: turned in the first read': { run: during('draft') },
  'discard: turned in the second read': { run: during('page') },
  'discard: turned in the save': { run: during('save') },
  'discard: opened sideways': { sideways: true, run: discardTurned(100) },
  'discard: a window dragged across 768': { desktop: true, run: discardTurned(100) },
  'discard: the page cannot be read': {
    run: async (at) => {
      await at.edited();
      await at.ask();
      at.api.ms = { draft: 300, page: 300 };
      at.api.fails.page = 1;
      await at.yes();
      await at.turn();
      await at.page.getByText('could not load this page').last().waitFor();
      await at.settled();
      expect((await at.shown()) === 'LIVEAAA' && words(at.api.draft) === 'LIVEAAA' && at.api.puts === 0, 'something changed');
      await at.turn();
      await at.settled();
      await wait(200);
      await at.page.evaluate(() => window.history.back());
      await at.page.locator('#about-discard-confirm-error-dialog').waitFor({ state: 'detached' });
      expect((await at.page.locator('#about-discard-confirm').count()) === 1, 'one back closed both dialogs');
      await at.yes();
      await at.discarded();
    }
  },
  'discard: keep pressed before the turn': {
    run: async (at) => {
      await at.edited();
      await at.ask();
      let answer;
      at.api.holds.draft = new Promise((done) => (answer = done));
      await at.yes();
      await until(() => at.api.log.includes('draft'), 'the draft is asked');
      await at.hit('#about-discard-confirm-no');
      await at.turn();
      await at.settled();
      answer();
      await wait(900);
      expect((await at.shown()) === 'LIVEAAA' && at.api.puts === 0, 'the discard went on');
      await gone(at, '#about-discard-confirm');
      await at.usable();
    }
  },
  'open: settings': {
    run: async (at) => {
      await at.hit('[aria-label="settings"]');
      await at.page.locator('#about-settings-dialog').waitFor();
      await at.turn();
      await at.settled();
      await gone(at, '#about-settings-dialog');
      await at.usable();
    }
  },
  'open: the more menu': {
    phoneOnly: true,
    run: async (at) => {
      await at.hit('#about-more');
      await at.page.locator('#about-more-menu').waitFor();
      await at.turn();
      await at.settled();
      await gone(at, '#about-more-menu');
      await at.usable();
    }
  },
  'open: preview': {
    phoneOnly: true,
    run: async (at) => {
      await at.hit('#about-more');
      await at.hit('#about-preview');
      await at.page.locator('#about-preview-modal').waitFor();
      await at.hit('#about-preview-view >> text=mobile');
      await at.turn();
      await at.settled();
      expect((await at.page.locator('#about-preview-body').getAttribute('data-view')) === 'phone', 'the preview went back to its first view');
      await at.turn();
      await at.settled();
      await at.hit('#about-preview-close');
      await gone(at, '#about-preview-modal');
      await at.usable();
    }
  },
  'open: remove all': {
    run: async (at) => {
      await at.hit('#about-remove-all');
      await at.page.locator('#about-remove-all-confirm-yes').waitFor();
      await at.turn();
      await at.settled();
      expect((await at.page.locator('#about-canvas [data-block]').count()) === 2, 'the turn removed the blocks');
      await at.hit('#about-remove-all-confirm-yes');
      await until(() => at.api.draft?.blocks.length === 0, 'the page is emptied');
      await at.hit('#about-undo');
      await until(() => at.api.draft?.blocks.length === 2, 'undo brings the blocks back');
      await at.usable();
    }
  },
  'open: the picker of an empty dot': {
    phoneOnly: true,
    run: async (at) => {
      await at.empty();
      await at.page.locator('#about-cell-picker').waitFor();
      await at.turn();
      await at.settled();
      await gone(at, '#about-cell-picker');
      expect(at.api.draft === null, 'the turn added a block');
      await at.usable();
    }
  },
  'open: crop': {
    run: async (at) => {
      await choose(at);
      await at.turn();
      await at.settled();
      await at.hit('#crop-use');
      await landed(at);
    }
  },
  ...Object.fromEntries(
    [
      ['', 0, 4, 11],
      [', turned', 1, 3, 4]
    ].map(([how, turns, w, h]) => [`crop: a photo in a tall block keeps its color${how}`, { desktop: true, blocks: [{ ...block(PIC, 1, '', 'image'), w, h }], run: cutColor(turns) }])
  ),
  'open: an upload on its way': {
    run: async (at) => {
      at.api.ms.file = 1500;
      await choose(at);
      await at.hit('#crop-use');
      await until(() => at.api.log.includes('file'), 'the upload starts');
      await at.turn();
      await at.settled();
      await landed(at);
    }
  },
  ...Object.fromEntries(
    [
      ['a move', `#about-editor [data-block="${TEXT}"]`, '#about-lifted'],
      ['a resize', '#about-editor [data-block] #about-resize-se, #about-editor [data-block] [aria-label="resize"]', '#about-size-pill']
    ].map(([what, sel, sign]) => [
      `held: ${what}`,
      {
        desktop: true,
        run: async (at) => {
          await at.page.locator(`#about-editor [data-block="${TEXT}"] > [role=button]`).focus();
          const was = await at.page.locator(`#about-editor [data-block="${TEXT}"]`).getAttribute('style');
          const [x, y] = await grab(at, sel);
          await at.page.mouse.move(x, y);
          await at.page.mouse.down();
          await at.page.mouse.move(x + 150, y + 150, { steps: 6 });
          await at.page.locator(sign).first().waitFor({ state: 'attached' });
          await at.turn();
          await at.settled();
          await at.page.mouse.up();
          await at.page.locator('#about-lifted').waitFor({ state: 'detached' });
          await wait(900);
          expect((await at.page.locator(`#about-editor [data-block="${TEXT}"]`).getAttribute('style')) === was, 'the block is not back in its place');
          expect(at.api.puts === 0, 'the held block was saved');
          await at.usable();
        }
      }
    ])
  ),
  'focus: a cell rebuilt by a dragged window': {
    desktop: true,
    narrow: 450,
    run: async (at) => {
      for (let i = 0; i < 2; i += 1) {
        await at.turn();
        await at.settled();
        await until(() => at.page.evaluate(() => document.activeElement.closest('[data-block]') !== null), 'a block has the focus');
      }
    }
  },
  'focus: blocks rebuilt after the bar': { desktop: true, narrow: 450, run: heldBack(null, 'a block') },
  'focus: blocks rebuilt after the bar, a button has it': { desktop: true, narrow: 450, run: heldBack((page) => page.locator('#about-settings').focus(), 'about-settings') },
  'focus: blocks rebuilt after the bar, nothing has it': { desktop: true, narrow: 450, run: heldBack((page) => page.evaluate(() => document.activeElement.blur()), 'nothing') },
  'focus: a window made narrow slowly': { desktop: true, run: slowDrag([700, 450]) },
  'focus: a window made wide slowly': { desktop: true, run: slowDrag([450, 650, 1280]) },
  ...focusCases(),
  ...sameCases(),
  'same: the third block, a window made narrow and wide fast': { desktop: true, blocks: COLUMN, run: backAndForth },
  'same: the third block, a window made narrow and wide before its width is known': { desktop: true, blocks: COLUMN, run: widthLate },
  ...Object.fromEntries([[700, 450], [450], [450, 1280]].map((widths) => [`focus: nothing has it, a window made ${widths.join(', then ')} px`, { desktop: true, blocks: COLUMN, run: leftAlone(widths) }])),
  ...Object.fromEntries([[1280, 700, 450], [1280, 450], [1280, 450, 1280], [450, 1280]].map((widths) => [`held: a delete key in the friends search, a window of ${widths.join(', then ')} px`, { desktop: true, blocks: COLUMN, run: heldKey(...widths) }])),
  ...backCases(),
  'steady: a heading in a window as high as its scrollbar needs': { desktop: true, narrow: 390, blocks: [{ ...block('hhhhhhhhhh1', 1, '', 'heading'), w: 16, h: 4, title: 'my page', sub: 'made up' }, block(THIRD, 60, 'LOW')], run: steady },
  'held: cells drawn for a new block': {
    desktop: true,
    run: async (at) => {
      const r = await at.page.locator('#about-canvas').boundingBox();
      await at.page.mouse.move(r.x + r.width * 0.6, r.y + 20);
      await at.page.mouse.down();
      await at.page.mouse.move(r.x + r.width * 0.8, r.y + 90, { steps: 6 });
      await at.page.locator('#about-footprint').waitFor();
      await at.turn();
      await at.settled();
      await at.page.mouse.up();
      await wait(200);
      expect((await at.page.locator('#about-footprint, #about-cell-picker').count()) === 0, 'the drawn cells are stuck');
      await at.usable();
    }
  }
};

(async () => {
  const jobs = ENGINES.flatMap((engine) => Object.entries(CASES).filter(([name]) => ONLY.test(name)).flatMap(([name, one]) => Array.from({ length: ROUNDS }, (_, i) => ({ engine, name, one, i }))));
  const browsers = Object.fromEntries(await Promise.all(ENGINES.map(async (engine) => [engine, await playwright[engine].launch(engine === 'chromium' ? { ignoreDefaultArgs: ['--hide-scrollbars'] } : {})])));
  const bad = new Map();
  let next = 0;
  await Promise.all(
    Array.from({ length: LANES * ENGINES.length }, async () => {
      while (next < jobs.length) {
        const { engine, name, one, i } = jobs[next++];
        let at;
        try {
          at = await open(browsers[engine], engine, one);
          await one.run(at);
          expect(at.errors.length === 0, `the page threw: ${at.errors[0]}`);
          if (ROUNDS === 1) console.log(`ok   ${engine} ${name}`);
        } catch (err) {
          const key = `${engine} ${name}`;
          bad.set(key, (bad.get(key) || 0) + 1);
          console.log(`FAIL ${key}${ROUNDS > 1 ? ` round ${i + 1}` : ''}: ${String(err.message).split('\n')[0]}`);
        } finally {
          await at?.context.close().catch(() => undefined);
        }
      }
    })
  );
  await Promise.all(Object.values(browsers).map((b) => b.close()));
  const failed = [...bad.values()].reduce((a, b) => a + b, 0);
  console.log(`${jobs.length - failed} of ${jobs.length} passed`);
  for (const [key, n] of bad) console.log(`  ${key}: ${n} of ${ROUNDS} failed`);
  process.exit(failed ? 1 : 0);
})();
