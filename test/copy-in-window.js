const playwright = require('./browser');
const { site } = require('./manage-mock');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const OWNERS_CLIPBOARD = process.platform === 'darwin';
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};

async function open(browser, { crowd, path, phone, dead }) {
  const at = site(crowd);
  const context = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 700 } }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(
    ([dead, standIn]) => {
      delete window.SharedWorker;
      delete window.RTCPeerConnection;
      const refuse = () => Promise.reject(new DOMException('refused', 'NotAllowedError'));
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: refuse } });
      if (dead) document.execCommand = () => false;
      else if (standIn)
        document.execCommand = () => {
          const el = document.activeElement;
          window.took = el?.tagName === 'TEXTAREA' ? el.value.slice(el.selectionStart, el.selectionEnd) : String(getSelection());
          return true;
        };
    },
    [dead, OWNERS_CLIPBOARD]
  );
  await context.routeWebSocket(/.*/, (socket) => {
    at.sockets.add(socket);
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics, refused: [], evicted: [] }));
    });
  });
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const request = route.request();
    const [status, body] = await at.respond(request.method(), new URL(request.url()).pathname, request.postDataJSON?.() ?? {});
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/groups/garden${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  return { context, page, phone, press: (selector) => (phone ? page.locator(selector).first().tap() : page.locator(selector).first().click()) };
}

async function clipboard({ context, page }, put) {
  if (OWNERS_CLIPBOARD) return page.evaluate(() => window.took ?? '');
  const other = await context.newPage();
  await other.setContent('<textarea></textarea>');
  const box = other.locator('textarea');
  await box.fill(put ?? '');
  await box.press(put ? 'ControlOrMeta+A' : 'ControlOrMeta+V');
  if (put) await box.press('ControlOrMeta+C');
  else await other.waitForFunction(() => document.querySelector('textarea').value);
  const words = await box.inputValue();
  await other.close();
  return words;
}

const GROUP = `${BASE}/groups/garden`;
const WINDOWS = {
  'an invite in the manage window': {
    crowd: 'private',
    path: '?manage',
    show: ({ press }) => press('#manage-tab-invites'),
    button: '#invite-copy-abc',
    copied: '#invite-copy-abc:text-is("copied")',
    words: `${BASE}/join/abc`
  },
  'the share card in the manage window': {
    crowd: 'public',
    path: '?manage',
    show: ({ phone, press }) => phone && press('#manage-tab-about'),
    button: '#group-share-copy',
    copied: '#group-share-copy[data-copied]',
    words: GROUP
  },
  'the share window': {
    crowd: 'public',
    path: '',
    show: async ({ page, phone, press }) => {
      if (phone) await press('#group-drawer-open');
      await press('#group-share-open:visible');
    },
    button: '#group-share-dialog-copy',
    copied: '#group-share-dialog-copy[data-copied]',
    words: GROUP
  }
};
const where = (page) => page.evaluate(() => [document.activeElement?.id, String(getSelection())]);

const CASES = {};
for (const [name, { show, button, copied, words, ...how }] of Object.entries(WINDOWS)) {
  for (const phone of [false, true])
    CASES[`${name}, ${phone ? 'phone' : 'computer'}`] = [{ ...how, phone }, async (it) => {
      const { page, press } = it;
      await show(it);
      await page.locator(`dialog:modal ${button}`).waitFor();
      await clipboard(it, 'older words');
      await press(button);
      await page.locator(copied).waitFor();
      same(await clipboard(it), words, 'it says copied, and the clipboard has');
    }];
  CASES[`${name}, words selected in the window, by enter`] = [how, async (it) => {
    const { page } = it;
    await show(it);
    await page.locator(`dialog:modal ${button}`).waitFor();
    await clipboard(it, 'older words');
    await page.locator(button).focus();
    await page.evaluate(() => getSelection().selectAllChildren(document.querySelector('dialog:modal h2')));
    const before = await where(page);
    same([before[0], before[1] !== ''], [button.slice(1), true], 'the focus, and whether words are selected');
    await page.keyboard.press('Enter');
    await page.locator(copied).waitFor();
    same(await where(page), before, 'the focus and the selected words afterwards');
    same(await clipboard(it), words, 'it says copied, and the clipboard has');
  }];
  CASES[`${name}, no way to copy`] = [{ ...how, dead: true }, async (it) => {
    const { page, press } = it;
    await show(it);
    await press(button);
    await page.waitForTimeout(300);
    same(await page.locator(copied).count(), 0, 'buttons that say copied');
  }];
}

(async () => {
  let failed = 0;
  let passed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    for (const [name, [how, run]] of Object.entries(CASES)) {
      const title = `${engine}: ${name}`;
      if (!ONLY.test(title)) continue;
      let it;
      try {
        it = await open(browser, how);
        await run(it);
        passed += 1;
        console.log(`PASS  ${title}`);
      } catch (e) {
        failed += 1;
        console.log(`FAIL  ${title}\n      ${e.message.split('\n')[0]}`);
      }
      await it?.context.close();
    }
    await browser.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
