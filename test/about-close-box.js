const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINE = process.env.ENGINE || 'chromium';
const NAME = 'ann';
const FREEZE_MOST = 1000;
const FIRST_MOST = 300;
const COUNT = 60;
const RUN = 'Wewalkedalongtheriveruntiltheraincameandthenweranhome'.repeat(200).slice(0, 9900);
const box = (i) => ({
  id: `tttttttt${100 + i}`, kind: 'text', col: 1 + (i % 8) * 2, row: 1 + 3 * Math.floor(i / 8), w: 2, h: 3, phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '',
  font: 'geist', align: 'left', valign: 'top', pad: 12, href: '', title: '', sub: '', md: RUN, file: 0, bg: 0
});
const { id } = box(3);
const BOX = `#about-canvas [data-block="${id}"] > [role=button]`;
const WORDS = `#about-modal-ink-${id}-md`;
const WAYS = {
  'the x': (page) => page.locator('#about-modal-close').click(),
  escape: (page) => page.keyboard.press('Escape'),
  'a press beside it': (page) => page.mouse.click(5, 5, { delay: 100 })
};
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

async function open(browser, phone, count = COUNT, friends = 200) {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 850 }, hasTouch: phone, isMobile: phone, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    let last = performance.now();
    window.frozen = 0;
    setInterval(() => {
      const now = performance.now();
      window.frozen = Math.max(window.frozen, now - last);
      last = now;
    }, 10);
  });
  const host = new URL(BASE).host;
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  const saves = [];
  const doc = { cols: 16, pcols: 3, blocks: Array.from({ length: count }, (_, i) => ({ ...box(i), ...(count < COUNT && { md: 'words' }) })), changed: false, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
    if (p === '/api/me') return json({ id: '00000000-0000-0000-0000-000000000001', name: NAME, renamed_at: null, has_password: true, held: [], oauth_verified: true });
    if (p === `/api/users/${NAME}`) return json({ name: NAME, bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3 });
    if (p === `/api/users/${NAME}/about-blocks/presets`) return json({ slots: [{ blocks: [box(0)], cols: 16, pcols: 3 }, null, null] });
    if (p === `/api/users/${NAME}/about-blocks` && req.method() === 'PUT') {
      const { blocks } = req.postDataJSON();
      saves.push(blocks.find((b) => b.id === id).md);
      return json({ changed: true, version: `v${saves.length}`, age: 0, now: Date.now() });
    }
    if (p === `/api/users/${NAME}/about-blocks` || p === `/api/users/${NAME}/about-blocks/draft`) return json(doc);
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/following') return json([], friends);
    if (['/api/groups', '/api/dms'].includes(p)) return json([]);
    return json(null, req.method() === 'GET' ? 404 : 403);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(`${BASE}/profile/${NAME}`, { waitUntil: 'domcontentloaded' });
  await page.locator('#about-edit').click();
  await page.locator(`#about-canvas [data-block="${box(count - 1).id}"]`).waitFor({ state: 'attached' });
  return { context, page, saves };
}

async function close(page, how) {
  await page.locator(BOX).focus();
  await page.keyboard.press('Enter');
  await page.locator(WORDS).waitFor();
  await page.locator(WORDS).focus();
  await page.keyboard.type('Q');
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    window.frozen = 0;
  });
  await how(page);
  await page.locator('#about-block-modal').waitFor({ state: 'detached' });
  await page.waitForTimeout(600);
  return page.evaluate((where) => ({ ms: Math.round(window.frozen), back: document.activeElement === document.querySelector(where), caret: getSelection().rangeCount }), BOX);
}

const OPENED = {
  box: {
    modal: '#about-block-modal',
    title: '#about-modal-title',
    x: '#about-modal-close',
    open: async (page) => {
      await page.locator(BOX).focus();
      await page.keyboard.press('Enter');
      await page.locator(WORDS).waitFor();
    }
  },
  preview: {
    modal: '#about-preview-modal',
    title: '#about-preview-title',
    x: '#about-preview-close',
    open: async (page) => {
      if (!(await page.locator('#about-preview').isVisible())) await page.locator('#about-more').click();
      await page.locator('#about-preview').click();
      await page.locator('#about-preview-modal .about-md').first().waitFor();
    }
  }
};

async function press(page, x, y) {
  await page.mouse.move(x, y);
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    window.frozen = 0;
  });
  await page.mouse.click(x, y, { delay: 100 });
  await page.waitForTimeout(600);
  return page.evaluate(() => Math.round(window.frozen));
}

async function pressTitle(page, { modal, title, x: close, open }) {
  const waits = [];
  for (let i = 0; i < 2; i += 1) {
    await open(page);
    await page.waitForTimeout(1500);
    const { x, y, height } = await page.locator(title).boundingBox();
    waits.push(await press(page, x + 15, y + height / 2));
    await page.locator(close).click();
    await page.locator(modal).waitFor({ state: 'detached' });
    await page.waitForTimeout(600);
  }
  return Math.min(...waits);
}

async function pressBesidePreview(page) {
  await OPENED.preview.open(page);
  await page.waitForTimeout(1500);
  const ms = await press(page, 5, 5);
  await page.locator(OPENED.preview.modal).waitFor({ state: 'detached' });
  return ms;
}

const HOLDS = {
  box: { 'its title': ['#about-modal-title', 0.5, 0.5], 'the room at its edge': ['#about-block-modal header', 5, 3], 'the room beside a button': ['#about-block-actions', 0.5, 0.5], 'a name of a row': ['#about-set-size-row', 3, 0.5] },
  preview: { 'its title': ['#about-preview-title', 0.5, 0.5], 'the room at its edge': ['#about-preview-body', 4, 4], 'the room in its footer': ['#about-preview-footer', 2, 3], 'its copy button': ['#about-preview-copy', 0.5, 0.5] }
};
const COLOR = '#about-set-color-ink-chip';
const PICKER = '#about-set-color-pop';
const MENU = '#about-preview-save-preset-menu';
const focused = (page) => page.evaluate(() => (document.activeElement === document.body ? 'nowhere' : document.activeElement.id || document.activeElement.closest('[data-block]')?.dataset.block || document.activeElement.tagName));
const gone = (page, what) => page.locator(what).waitFor({ state: 'detached', timeout: 5000 });

async function pressAt(page, [what, x, y]) {
  const spot = page.locator(what).first();
  await spot.scrollIntoViewIfNeeded();
  const at = await spot.boundingBox();
  await page.mouse.click(at.x + (x < 1 ? at.width * x : x), at.y + (y < 1 ? at.height * y : y));
}

async function escapes(page, { modal, x: close, open }, spots) {
  await open(page);
  await page.keyboard.press('Escape');
  await gone(page, modal);
  const back = await focused(page);
  const stuck = [];
  for (const [what, spot] of Object.entries(spots)) {
    await open(page);
    await pressAt(page, spot);
    const on = await focused(page);
    await page.keyboard.press('Escape');
    try {
      await gone(page, modal);
    } catch {
      stuck.push(`after a press on ${what} (focus ${on}) it stays open`);
      await page.locator(close).click();
      await gone(page, modal);
      continue;
    }
    const now = await focused(page);
    if (now !== back) stuck.push(`after a press on ${what} the focus goes to ${now}, not ${back}`);
    expect(await page.locator('#about-canvas').isVisible(), 'the editor closed too');
  }
  expect(stuck.length === 0, stuck.join('; '));
}

async function overFirst(page, { modal, open }, opener, over, spot, loose = false, then = '') {
  await open(page);
  await page.locator(opener).click();
  if (then) await page.locator(then).click();
  await page.locator(over).waitFor();
  await pressAt(page, spot);
  expect(await page.locator(over).isVisible(), `the press closed ${over}`);
  if (loose) expect((await focused(page)) === 'nowhere', 'the press left the focus somewhere');
  await page.keyboard.press('Escape');
  await gone(page, over);
  expect(await page.locator(modal).isVisible(), `one escape closed ${over} and the window`);
  await page.keyboard.press('Escape');
  await gone(page, modal);
}

const CHAT = '#friend-chat';
const CHAT_HOLDS = {
  'its title': [`${CHAT} header`, 0.5, 0.5],
  'its empty room': ['#friend-chat-log', 0.5, 0.5],
  'the room beside its buttons': [`${CHAT} form`, 3, 3],
  'a line': ['#friend-chat-log [data-id] .whitespace-pre-wrap', 0.5, 0.5]
};

async function chatOver(page, under) {
  if (under) await under.open(page);
  await page.keyboard.press('Tab');
  await page.locator('#you').focus();
  await page.locator('#friend-chat-pal1').focus();
  await page.keyboard.press('Enter');
  await page.locator('#friend-chat-log [data-id]').first().waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'friend-chat-text');
}

async function chatPage(browser, phone = false) {
  const { context, page } = await open(browser, phone, 5);
  const line = { id: 1, from: 'pal1', to: NAME, text: 'hello', at: Date.now() - 60000, images: [], reply: null };
  const pal = { name: 'pal1', bio: '', verified: true, avatar: null, presence: 'online' };
  const answer = (what, body, status = 200) => context.route(what, (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined));
  await answer(/\/api\/following$/, [{ ...pal, oauth_verified: false, following: true, followed_at: '2026-12-02T00:00:00Z', mutual: true }]);
  await answer(/\/api\/dms$/, [{ ...pal, id: 'd1', last: line, unread: 0 }]);
  await answer(/\/api\/dm\/pal1/, { name: 'pal1', friends: true, lines: [line] });
  await answer(/\/api\/chat-images/, { id: '00000001-0000-4000-8000-000000000000' }, 201);
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) } });
    window.MediaRecorder = class {
      static isTypeSupported = () => true;
      state = 'inactive';
      mimeType = 'audio/webm';
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['sound'], { type: this.mimeType }) });
        this.onstop?.();
      }
    };
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#about-edit').click();
  await page.locator(BOX).waitFor();
  return { context, page };
}

async function chatFirst(browser, under) {
  const { context, page } = await chatPage(browser);
  try {
    const stuck = [];
    for (const [what, spot] of Object.entries(CHAT_HOLDS)) {
      await chatOver(page, under);
      await pressAt(page, spot);
      await page.keyboard.press('Escape');
      try {
        await gone(page, CHAT);
      } catch {
        stuck.push(`after a press on ${what} it stays open`);
        await page.locator('#friend-chat-close').click();
        await gone(page, CHAT);
        if (under) await page.locator(under.x).click();
      }
      if (under && !stuck.at(-1)?.includes(what)) {
        expect(await page.locator(under.modal).isVisible(), 'one escape closed the chat and the window under it');
        await page.keyboard.press('Escape');
      }
      if (under) await gone(page, under.modal);
      expect(await page.locator('#about-canvas').isVisible(), 'the editor closed too');
    }
    expect(stuck.length === 0, stuck.join('; '));
    await chatOver(page, under);
    await page.locator('#friend-chat-picture').click();
    await page.locator('#friend-chat-picture-menu').waitFor();
    await page.keyboard.press('Escape');
    await gone(page, '#friend-chat-picture-menu');
    expect(await page.locator(CHAT).isVisible(), 'one escape closed the menu and the chat');
  } finally {
    await context.close();
  }
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const MIC = '#friend-chat-picture-voice';
const record = async (page) => {
  await page.locator('#friend-chat-picture').click();
  await page.locator(MIC).click();
  await page.locator(`${MIC}-live`).waitFor();
};
const recorded = async (page) => {
  await record(page);
  await page.locator(`${MIC}-stop`).click();
  await page.locator(`${MIC}-clip`).waitFor();
};
const UNSENT = {
  'a picture': {
    pick: (page) => page.locator('#friend-chat-picture-file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG }),
    there: '#friend-chat-picture-panel img',
    drop: '#friend-chat-picture-panel [data-attach-remove]'
  },
  'a running recording': { pick: record, there: `${MIC}-live`, drop: `${MIC}-cancel` },
  'a recorded voice note': { pick: recorded, there: `${MIC}-clip`, drop: `${MIC}-discard` },
  'a voice note that did not go out': {
    pick: async (page) => {
      await recorded(page);
      await page.locator('#friend-chat-send').click();
      await page.locator('#friend-chat-error').waitFor();
      await page.locator('#friend-chat-error').waitFor({ state: 'detached' });
    },
    there: `${MIC}-preview[data-status=error]`,
    drop: `${MIC}-remove`
  }
};

async function looseEscape(page) {
  const loose = () => page.evaluate(() => document.activeElement === document.body && !document.querySelector('[role=tooltip]'));
  for (let i = 0; i < 5 && (i === 0 || !(await loose())); i += 1) {
    await pressAt(page, CHAT_HOLDS['its empty room']);
    await page.waitForTimeout(300);
  }
  expect(await loose(), `the press on its empty room left the focus on ${await focused(page)} or a tooltip open`);
  await page.keyboard.press('Escape');
}

async function unsentHolds(browser, under, { pick, there, drop }) {
  const { context, page } = await chatPage(browser);
  try {
    await chatOver(page, under);
    await pick(page);
    await page.locator(there).waitFor();
    await looseEscape(page);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect(await page.locator(CHAT).isVisible(), 'escape closed the chat');
    expect(await page.locator(there).isVisible(), 'escape took it out of the chat');
    if (under) expect(await page.locator(under.modal).isVisible(), 'escape closed the window under the chat');
    await page.locator(drop).click();
    await page.locator(there).waitFor({ state: 'detached' });
    await looseEscape(page);
    await gone(page, CHAT);
    if (under) expect(await page.locator(under.modal).isVisible(), 'one escape closed the chat and the window under it');
  } finally {
    await context.close();
  }
}

async function allUnsent(browser, under) {
  const wrong = [];
  await Promise.all(Object.entries(UNSENT).map(([what, how]) => unsentHolds(browser, under, how).catch((err) => wrong.push(`${what}: ${err.message.split('\n')[0]}`))));
  expect(wrong.length === 0, wrong.join('; '));
}

const NEWS = '#notifications-panel';
const DIM = '#notifications-dim';

async function newsOver(page) {
  await page.keyboard.press('Tab');
  await page.locator('#notifications').focus();
  await page.keyboard.press('Enter');
  await page.locator(NEWS).waitFor();
}

async function newsFirst(browser, turned, { modal, open: opens }) {
  const { context, page } = await open(browser, turned, 5);
  const { width, height } = page.viewportSize();
  const ways = { escape: () => page.keyboard.press('Escape'), 'its x': () => page.locator('#notifications-close').click(), ...(turned && { 'a press beside it': () => page.mouse.click(width / 2, 10) }) };
  try {
    for (const [what, leave] of Object.entries(ways)) {
      if (turned) {
        await page.setViewportSize({ width: height, height: width });
        await page.locator('#about-more').waitFor({ state: 'detached' });
      }
      await opens(page);
      await newsOver(page);
      if (turned) {
        await page.setViewportSize({ width, height });
        await page.locator(DIM).waitFor();
      }
      const seen = await page.evaluate((news) => {
        const el = document.querySelector(news);
        const { x, y, width: w, height: h } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x + w / 2, y + h / 2));
      }, NEWS);
      expect(seen, 'the window covers the notifications');
      await leave();
      await gone(page, NEWS);
      expect(await page.locator(modal).isVisible(), `${what} closed the notifications and the window`);
      await page.keyboard.press('Escape');
      await page.locator(modal).waitFor({ state: 'detached', timeout: 5000 }).catch(() => {
        throw new Error(`after ${what} the next escape leaves the window open`);
      });
      expect(await page.locator('#about-canvas').isVisible(), 'the editor closed too');
    }
    if (turned) return;
    await newsOver(page);
    await page.keyboard.press('Escape');
    await gone(page, NEWS);
    expect((await focused(page)) === 'notifications', 'with no window open the bell does not have the focus back');
  } finally {
    await context.close();
  }
}

const inFront = (page, what) =>
  page.evaluate((over) => {
    const el = document.querySelector(over);
    const { x, y, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  }, what);
const BELL_WAYS = {
  escape: (page) => page.keyboard.press('Escape'),
  'the bell': (page) => page.locator('#notifications').click(),
  'its x': (page) => page.locator('#notifications-close').click()
};
const CLOSED_FIRST = {
  notifications: { modal: NEWS, open: newsOver },
  box: OPENED.box,
  preview: {
    modal: OPENED.preview.modal,
    open: async (page) => {
      if (!(await page.locator('#about-preview').isVisible())) await page.locator('#about-more').evaluate((more) => more.click());
      await page.locator('#about-preview').focus();
      await page.keyboard.press('Enter');
      await page.locator('#about-preview-modal .about-md').first().waitFor();
    }
  }
};

async function closesOne(page, how, over, under) {
  const leave = how === 'back' ? () => page.evaluate(() => history.back()) : () => page.keyboard.press('Escape');
  await leave();
  await gone(page, over);
  await page.waitForTimeout(400);
  expect(await page.locator(under).isVisible(), `one ${how} closed ${over} and ${under}`);
  await leave();
  await page.locator(under).waitFor({ state: 'detached', timeout: 5000 }).catch(() => {
    throw new Error(`after ${over} the next ${how} leaves ${under} open`);
  });
  expect(await page.locator('#about-canvas').isVisible(), 'the editor closed too');
}

async function chatAfterBell(browser) {
  const { context, page } = await chatPage(browser);
  try {
    const stuck = [];
    for (const [what, leave] of Object.entries(BELL_WAYS)) {
      await chatOver(page);
      await page.locator('#notifications').click();
      await page.locator(NEWS).waitFor();
      await leave(page);
      await gone(page, NEWS);
      await page.waitForTimeout(600);
      expect(await page.locator(CHAT).isVisible(), `${what} closed the notifications and the chat`);
      const on = await focused(page);
      await page.keyboard.press('Escape');
      try {
        await gone(page, CHAT);
      } catch {
        stuck.push(`after ${what} (focus ${on}) the chat stays open`);
        await page.locator('#friend-chat-close').click();
        await gone(page, CHAT);
      }
      if (what === 'escape' && !stuck.length) expect((await focused(page)) === 'notifications', 'the bell lost the focus');
    }
    expect(stuck.length === 0, stuck.join('; '));
  } finally {
    await context.close();
  }
}

async function newsBeforeChat(browser) {
  const { context, page } = await chatPage(browser);
  try {
    await chatOver(page);
    await newsOver(page);
    const inChat = () => page.evaluate((chat) => !!document.activeElement.closest(chat), CHAT);
    for (let i = 0; i < 60 && !(await inChat()); i += 1) await page.keyboard.press(ENGINE === 'webkit' ? 'Alt+Tab' : 'Tab');
    expect(await inChat(), 'the tab key does not reach the chat');
    await page.keyboard.press('Escape');
    await gone(page, NEWS);
    expect(await page.locator(CHAT).isVisible(), 'one escape closed the notifications and the chat');
    await page.locator('#friend-chat-text').focus();
    await page.keyboard.press('Escape');
    await gone(page, CHAT);
    await newsOver(page);
    await page.locator('#you').focus();
    await page.locator('#user-panel[data-open=true]').waitFor();
    await page.locator('#settings').focus();
    await page.keyboard.press('Enter');
    await page.locator('#user-modal').waitFor();
    await closesOne(page, 'escape', '#user-modal', NEWS);
  } finally {
    await context.close();
  }
}

async function overChat(browser, turned, { modal, open: opens }, how, panel = false) {
  const { context, page } = await chatPage(browser, turned);
  const { width, height } = page.viewportSize();
  try {
    if (turned) {
      await page.setViewportSize({ width: height, height: width });
      await page.locator('#about-more').waitFor({ state: 'detached' });
    }
    await chatOver(page);
    await opens(page);
    if (panel) {
      await page.keyboard.press('Tab');
      await page.locator('#you').focus();
      await page.locator('#user-panel[data-open=true]').waitFor();
    }
    if (turned) {
      await page.setViewportSize({ width, height });
      if (panel) await page.locator('[data-drawer-open]').waitFor();
      await page.locator('#friend-chat[data-size]').waitFor();
      await page.waitForTimeout(400);
    }
    expect(await inFront(page, modal), `the chat covers ${modal}`);
    await closesOne(page, how, modal, CHAT);
  } finally {
    await context.close();
  }
}

async function drawerFirst(browser, phone, { modal, open: opens }) {
  const { context, page } = await open(browser, phone, 5, 503);
  try {
    const { width, height } = page.viewportSize();
    if (phone) {
      await page.setViewportSize({ width: height, height: width });
      await page.locator('#about-more').waitFor({ state: 'detached' });
    }
    await opens(page);
    await page.keyboard.press('Tab');
    await page.locator('#you').focus();
    await page.locator('#user-panel[data-open=true]').waitFor();
    await page.setViewportSize(phone ? { width, height } : { width: 700, height });
    await page.locator('[data-drawer-open]').waitFor();
    await page.locator('#user-drawer #friends-retry').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement === document.body);
    expect(await page.locator(modal).isVisible(), 'the window closed before the key');
    await page.keyboard.press('Escape');
    await gone(page, '[data-drawer-open]');
    expect(await page.locator(modal).isVisible(), 'one escape closed the drawer and the window');
    await page.keyboard.press('Escape');
    await gone(page, modal);
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await playwright[ENGINE].launch();
  let failed = 0;
  for (const phone of [true, false]) {
    const { context, page, saves } = await open(browser, phone);
    let typed = 0;
    for (const [what, how] of Object.entries(WAYS)) {
      const name = `${ENGINE} ${phone ? 'phone' : 'desktop'}: a page of heavy boxes does not freeze when one is closed with ${what}`;
      try {
        const { ms, back, caret } = await close(page, how);
        typed += 1;
        expect(ms < FREEZE_MOST, `it froze for ${ms} ms`);
        expect(back, 'the box does not have the focus back');
        expect(caret === 0, 'the closed window left its caret on the page');
        await page.waitForTimeout(900);
        expect((saves.at(-1)?.match(/Q/g) ?? []).length === typed, `the save has ${saves.at(-1)?.match(/Q/g)?.length ?? 0} of ${typed} typed letters`);
        console.log(`ok   ${name} (${ms} ms)`);
      } catch (err) {
        failed += 1;
        console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
      }
    }
    const presses = Object.entries(OPENED).map(([what, how]) => [`the first press on the title of an open ${what} does not wait`, FIRST_MOST, () => pressTitle(page, how)]);
    if (!phone) presses.push(['a page of heavy boxes does not freeze when the preview is closed with a press beside it', FREEZE_MOST, () => pressBesidePreview(page)]);
    for (const [what, most, run] of presses) {
      const name = `${ENGINE} ${phone ? 'phone' : 'desktop'}: ${what}`;
      try {
        const ms = await run();
        expect(ms < most, `it froze for ${ms} ms`);
        console.log(`ok   ${name} (${ms} ms)`);
      } catch (err) {
        failed += 1;
        console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
      }
    }
    await context.close();
    let light = await open(browser, phone, 5);
    const keys = [
      ...Object.entries(HOLDS).map(([what, spots]) => [`escape closes the ${what} wherever the last press in it was`, () => escapes(light.page, OPENED[what], spots)]),
      ['escape after a press beside the colors closes them, then the box', () => overFirst(light.page, OPENED.box, COLOR, PICKER, [PICKER, 0.5, 3], true)],
      ['escape after a press on a color closes the colors, then the box', () => overFirst(light.page, OPENED.box, COLOR, PICKER, [`${PICKER} [data-preset]`, 0.5, 0.5])],
      ['escape after a press in the save menu closes the menu, then the preview', () => overFirst(light.page, OPENED.preview, '#about-preview-save-preset', MENU, [MENU, 0.5, 3])],
      ['escape on the question over the preview closes the question, then the preview', () => overFirst(light.page, OPENED.preview, '#about-preview-save-preset', '#about-preview-replace-preset', ['#about-preview-replace-preset', 0.5, 0.5], false, '#about-preview-save-preset-1')],
      ...Object.entries(OPENED).map(([what, how]) => [`escape with the account drawer over the ${what} closes the drawer, then the ${what}`, () => drawerFirst(browser, phone, how)]),
      ...(phone ? [] : [['', null], ...Object.entries(OPENED)].map(([what, how]) => [`escape closes a chat${what && ` over the ${what}`} wherever the last press in it was${what && `, then the ${what}`}`, () => chatFirst(browser, how)])),
      ...(phone ? [] : [['', null], ['box', OPENED.box]].map(([what, how]) => [`escape leaves a chat${what && ` over the ${what}`} open while a picture or a voice note in it is not sent`, () => allUnsent(browser, how)])),
      ...(phone
        ? []
        : [
            ['escape closes a chat after the bell was opened and closed', () => chatAfterBell(browser)],
            ['escape with the focus in the chat under the notifications closes them, then the chat, and settings over them close alone', () => newsBeforeChat(browser)]
          ]),
      ...(phone ? ['escape', 'back'] : ['escape']).flatMap((how) =>
        Object.entries(CLOSED_FIRST).map(([what, over]) => [`${how} with the ${what} over a chat${phone ? ', turned,' : ''} closes what lies on top, then the chat`, () => overChat(browser, phone, over, how)])
      ),
      ...(phone ? ['escape', 'back'] : []).flatMap((how) =>
        Object.entries(CLOSED_FIRST).map(([what, over]) => [`${how} with the ${what} over a chat, turned with the account panel open, closes what lies on top, then the chat`, () => overChat(browser, true, over, how, true)])
      ),
      ...Object.entries(OPENED).map(([what, how]) => [`the notifications over the ${what}${phone ? ' lie on top after a turn and' : ''} close first, then the ${what}`, () => newsFirst(browser, phone, how)])
    ];
    for (const [what, run] of keys) {
      const name = `${ENGINE} ${phone ? 'phone' : 'desktop'}: ${what}`;
      try {
        await run();
        console.log(`ok   ${name}`);
      } catch (err) {
        failed += 1;
        console.log(`FAIL ${name}: ${err.message.split('\n')[0]}`);
        await light.context.close();
        light = await open(browser, phone, 5);
      }
    }
    await light.context.close();
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
