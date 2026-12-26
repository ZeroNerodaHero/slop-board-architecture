const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const NOW = Date.now();
const BOX = '#friend-chat-text';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const until = async (ready, what, ms = 10000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(30)) if (await ready()) return;
  throw new Error(`never: ${what}`);
};
const ann = { name: 'ann', bio: 'words', verified: true, avatar: null, presence: 'online', followers: 3, following: true };
const about = { blocks: [], cols: 16, pcols: 3, followers: 3, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
const hello = { id: 100, from: 'ann', to: 'billy', text: 'hello', at: NOW - 60000, images: [] };
const ANSWERS = {
  '/api/me': { id: '00000000-0000-0000-0000-000000000001', name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true },
  '/api/users/billy': { ...ann, name: 'billy' },
  '/api/users/ann': ann,
  '/api/users/billy/about-blocks': about,
  '/api/users/ann/about-blocks': about,
  '/api/me/board-filters': { words: [] },
  '/api/notifications': { settings: {}, items: [] },
  '/api/boards': { boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: NOW },
  '/api/groups': [],
  '/api/following': [{ ...ann, followed_at: '2026-12-02T00:00:00Z', mutual: true }],
  '/api/dms': [{ id: 'd1', name: 'ann', verified: true, avatar: null, bio: '', presence: 'online', last: hello, unread: 0 }],
  '/api/dm/ann': { name: 'ann', friends: true, lines: [hello] },
  '/api/news': { posts: [] }
};

async function open(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript(() => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
  });
  await context.routeWebSocket(/.*/, (socket) => {
    socket.onMessage((raw) => {
      const { type, rev, topics = [] } = JSON.parse(raw);
      if (type === 'hello') socket.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      if (type === 'sub') socket.send(JSON.stringify({ type: 'subbed', rev, topics }));
    });
  });
  const at = { sent: [], answers: [] };
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/dm/ann' && route.request().method() === 'POST') {
      const { text } = JSON.parse(route.request().postData());
      at.sent.push(text);
      const status = await new Promise((done) => at.answers.push(done));
      const line = { id: 200 + at.sent.length, from: 'billy', to: 'ann', text, at: NOW, images: [], reply: null };
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status === 201 ? line : { error: 'busy' }) }).catch(() => undefined);
    }
    const body = ANSWERS[path];
    return route.fulfill({ status: body ? 200 : 404, contentType: 'application/json', body: JSON.stringify(body ?? null) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  await page.goto(`${BASE}/profile/ann`, { waitUntil: 'load' });
  await page.locator('#user-panel').waitFor();
  await page.hover('#user-panel', { position: { x: 20, y: 300 } });
  await page.locator('#friend-chat-ann').waitFor({ state: 'attached' });
  await wait(300);
  await page.locator('#friend-chat-ann').last().evaluate((el) => el.click());
  await page.mouse.move(700, 100);
  await page.locator('#friend-chat-log').waitFor();
  await page.locator(BOX).focus();
  return Object.assign(at, { context, page, words: () => page.evaluate((s) => document.querySelector(s).value, BOX) });
}

const select = (page, start, end) => page.evaluate(([s, a, b]) => document.querySelector(s).setSelectionRange(a, b), [BOX, start, end]);
const insert = (page, text) => page.keyboard.insertText(text);
const paste = (page, text) =>
  page.evaluate(
    ([s, words]) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', words);
      document.querySelector(s).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
    },
    [BOX, text]
  );
const suggest = (page, text) =>
  page.evaluate(
    ([s, words]) => {
      const el = document.querySelector(s);
      const node = el.firstChild;
      const range = new StaticRange({ startContainer: node, startOffset: 0, endContainer: node, endOffset: node.data.length });
      const init = { bubbles: true, cancelable: true, inputType: 'insertReplacementText', data: words };
      const before = new InputEvent('beforeinput', init);
      before.getTargetRanges = () => [range];
      if (!el.dispatchEvent(before)) return;
      node.data = words;
      el.ownerDocument.getSelection().collapse(node, words.length);
      el.dispatchEvent(new InputEvent('input', { ...init, cancelable: false }));
    },
    [BOX, text]
  );
const all = (page, text) => page.evaluate((s) => document.querySelector(s).value.length, BOX).then((end) => select(page, 0, end)).then(() => paste(page, text));
const undo = (page) => page.keyboard.press('ControlOrMeta+z');
const redo = (page) => page.keyboard.press('ControlOrMeta+Shift+z');
const later = () => wait(900);
const pick = async (page) => {
  await page.locator('[data-mention-option="ann"]').click({ timeout: 5000 });
  await wait(100);
};
const compose = async (page, text, more = {}) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length, ...more });
  await cdp.send('Input.insertText', { text });
};

const CASES = {
  'nothing typed': { edit: async () => {}, box: 'ok', left: '' },
  'all selected, one insert': { edit: (page) => select(page, 0, 2).then(() => insert(page, 'okay see you')), left: 'okay see you' },
  'all selected, pasted': { edit: (page) => select(page, 0, 2).then(() => paste(page, 'okay see you')), left: 'okay see you' },
  'a suggested word': { edit: (page) => suggest(page, 'okay see you'), left: 'okay see you' },
  'all selected, typed by letter': { edit: (page) => select(page, 0, 2).then(() => page.keyboard.type('okay see you')), left: 'okay see you' },
  'all selected, composed': { edit: (page) => select(page, 0, 2).then(() => wait(200)).then(() => compose(page, 'okay see you')), left: 'okay see you', only: 'chromium' },
  'typed straight on': { edit: (page) => page.keyboard.type('okay see you'), box: 'okokay see you', left: 'okay see you' },
  'typed on into a longer word': { edit: (page) => page.keyboard.type('ay see you'), left: 'ay see you' },
  'one insert straight on': { edit: (page) => insert(page, 'okay see you'), box: 'okokay see you', left: 'okay see you' },
  'pasted straight on': { edit: (page) => paste(page, 'okay see you'), box: 'okokay see you', left: 'okay see you' },
  'the sent word composed on': { edit: (page) => compose(page, 'okay see you', { replacementStart: 0, replacementEnd: 2 }), left: 'ay see you', only: 'chromium' },
  'only later words replaced': { edit: (page) => page.keyboard.type(' see yu').then(() => select(page, 7, 9)).then(() => insert(page, 'you')), box: 'ok see you', left: 'see you' },
  'words put in front': { edit: (page) => select(page, 0, 0).then(() => insert(page, 'so ')), box: 'so ok', left: 'so ' },
  'replaced and undone': { edit: (page) => select(page, 0, 2).then(() => paste(page, 'okay see you')).then(() => page.keyboard.press('ControlOrMeta+z')), box: 'ok', left: '' },
  'replaced, undone and redone': { edit: (page) => all(page, 'okay see you').then(() => undo(page)).then(() => redo(page)), left: 'okay see you' },
  'typed on, replaced and undone': { edit: (page) => page.keyboard.type(' hi').then(() => all(page, 'okay')).then(() => undo(page)), box: 'ok hi', left: 'hi' },
  'typed on, replaced and undone, then the send fails': { edit: (page) => page.keyboard.type(' hi').then(() => all(page, 'okay')).then(() => undo(page)), box: 'ok hi', left: 'ok hi', status: 503 },
  'all taken out and undone': { edit: (page) => all(page, 'hello').then(() => undo(page)), box: 'ok', left: '' },
  'typed on, all taken out and undone': { edit: (page) => page.keyboard.type(' hi').then(() => all(page, 'hello')).then(() => undo(page)), box: 'ok hi', left: 'hi' },
  'replaced by letter and undone': { edit: (page) => later().then(() => select(page, 0, 2)).then(() => page.keyboard.type('okay see you')).then(() => undo(page)), box: 'ok', left: '' },
  'all taken out, undone and redone': { edit: (page) => all(page, 'hello').then(() => undo(page)).then(() => redo(page)), box: 'hello', left: 'hello' },
  'typed again by hand': { edit: (page) => select(page, 0, 2).then(() => page.keyboard.press('Backspace')).then(() => page.keyboard.type('ok')), box: 'ok', left: 'ok' },
  'typed again by hand, typed on and undone': {
    edit: async (page) => {
      await later();
      await select(page, 0, 2);
      await page.keyboard.press('Backspace');
      await page.keyboard.type('ok');
      await later();
      await page.keyboard.type(' hi');
      await undo(page);
    },
    box: 'ok',
    left: 'ok'
  },
  'a mention picked for the sent letters': { say: 'hello @an', button: true, edit: pick, box: 'hello @ann ', left: 'hello @ann ' },
  'a mention picked after the sent words': { edit: (page) => page.keyboard.type(' @an').then(() => pick(page)), box: 'ok @ann ', left: '@ann ' },
  'a mention picked, undone and redone': { say: 'hello @an', button: true, edit: (page) => pick(page).then(() => undo(page)).then(() => redo(page)), box: 'hello @ann ', left: 'hello @ann ' },
  'replaced, then the send fails': { edit: (page) => select(page, 0, 2).then(() => insert(page, 'okay see you')), left: 'okay see you', status: 503, back: 'ok' }
};

async function run(at, { say = 'ok', button, edit, box = 'okay see you', left, status = 201, back }) {
  const { page, words } = at;
  await page.keyboard.type(say);
  if (button) {
    await page.locator('#friend-chat-send').click();
    await select(page, 0, 0);
    await page.locator(BOX).focus();
    await select(page, say.length, say.length);
  }
  else await page.keyboard.press('Enter');
  await until(() => at.answers.length === 1, 'the first message goes out');
  await edit(page);
  await until(async () => (await words()) === box, `the box says "${box}" before the answer`);
  at.answers[0](status);
  await until(() => page.evaluate(() => !document.querySelector('#friend-chat-send [aria-busy=true], #friend-chat-send[aria-busy=true]')), 'the answer arrives');
  await wait(400);
  const now = await words();
  if (now !== left) throw new Error(`the box says "${now}", not "${left}"`);
  if (!left) return;
  await page.locator('#friend-chat-send').click();
  await until(() => at.answers.length === 2, 'the second message goes out');
  at.answers[1](201);
  if (at.sent.join('|') !== `${say}|${left.trim()}`) throw new Error(`sent ${at.sent.join('|')}`);
  if (status !== 201) await wait(1000);
  await until(async () => (await words()) === (back ?? ''), `the box says "${back ?? ''}" at the end`);
}

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const jobs = Object.entries(CASES).filter(([name, { only }]) => ONLY.test(name) && (!only || only === engine));
    await Promise.all(
      Array.from({ length: LANES }, async () => {
        for (let job = jobs.shift(); job; job = jobs.shift()) {
          const at = await open(browser);
          try {
            await run(at, job[1]);
            console.log(`PASS  ${engine}, ${job[0]}`);
          } catch (e) {
            failed += 1;
            console.log(`FAIL  ${engine}, ${job[0]}: ${e.message.split('\n')[0]}`);
          } finally {
            await at.context.close();
          }
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
