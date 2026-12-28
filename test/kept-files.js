const { chromium } = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const UID = '00000000-0000-0000-0000-000000000001';
const REPLY_LIMIT = 10;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const POST = { id: 1, text: 'first', at: 1765000000000, op: true, images: [], audio: null, file: null, reply: null };
const THREAD = '/board/random/hello';
const AWAY = '/board/random';
const FRIENDS = ['bob', 'cat'];
const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    results.push(true);
    console.log('PASS  ' + name.padEnd(62) + ' ' + String(Date.now() - t0).padStart(6) + ' ms  ' + (info || ''));
  } catch (e) {
    results.push(false);
    console.log('FAIL  ' + name.padEnd(62) + ' ' + String(Date.now() - t0).padStart(6) + ' ms\n      ' + e.message);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const attach = (page, input, count) =>
  page.evaluate(
    ([selector, bytes, many]) => {
      const list = new DataTransfer();
      for (let i = 0; i < many; i++) list.items.add(new File([new Uint8Array([...bytes, i])], `p${i}.png`, { type: 'image/png' }));
      const el = document.querySelector(selector);
      el.files = list.files;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    [input, [...PNG], count]
  );
async function open(browser, path, { login = true, postMs = 0, postStatus = 201 } = {}) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  const seen = { uploads: 0, posts: [], answered: 0, dms: [], refuses: false, login };
  await context.addInitScript((named) => {
    delete window.SharedWorker;
    if (named) localStorage.setItem('nick', JSON.stringify('billy'));
  }, login);
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (p === '/api/board-images') return json({ id: `image-${++seen.uploads}` }, 201);
    if (req.method() === 'POST' && /\/(threads|posts)$/.test(p)) {
      seen.posts.push(req.postDataJSON());
      await new Promise((r) => setTimeout(r, postMs));
      if (postStatus !== 201) await json({ error: 'could not post' }, postStatus);
      else await json(p.endsWith('/threads') ? { thread: { slug: 'made' } } : { post: { ...POST, id: 2, op: false, text: 'sent' } }, 201);
      seen.answered += 1;
      return;
    }
    if (p === '/api/me') return seen.login ? json({ id: UID, name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true }) : json({ error: 'not logged in' }, 401);
    if (p === '/api/logout' || p === '/api/login') {
      seen.login = p === '/api/login';
      return json(seen.login ? { name: 'billy' } : null);
    }
    if (p === '/api/chat-images') return json({ id: `chat-image-${++seen.uploads}` }, 201);
    if (p === '/api/following') return json(FRIENDS.map((name) => ({ name, bio: '', verified: true, oauth_verified: false, avatar: null, presence: 'online', following: true, followed_at: '2026-12-02T00:00:00Z', mutual: true })));
    const [, peer] = /^\/api\/dm\/(\w+)$/.exec(p) ?? [];
    if (peer && req.method() === 'POST') {
      const { text, images = [] } = req.postDataJSON();
      seen.dms.push([peer, text, images, seen.refuses ? 503 : 201]);
      if (seen.refuses) return json({ error: 'down' }, 503);
      return json({ id: seen.dms.length, from: 'billy', to: peer, text, at: 1765000000000, images, reply: null }, 201);
    }
    if (peer) return json({ name: peer, friends: true, lines: [] });
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/notifications') return json({ settings: {}, items: [] });
    if (p === '/api/explore') return json({ yours: [], discover: [], groups_per_owner: 3 });
    if (p === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (p === '/api/board-threads') return json({ boards: [{ slug: 'random', threads: [], next: null }] });
    if (p === '/api/me/board-filters') return json({ words: [] });
    if (p === '/api/feed') return json({ posts: [] });
    if (p.endsWith('/mine')) return json({ postIds: [] });
    if (/\/threads\/[^/]+$/.test(p)) return json({ board: BOARD, thread: { subject: 'hello', archived: false, closed: false, posts: [POST], hasMoreAfter: false } });
    if (p.endsWith('/threads')) return json({ board: BOARD, threads: [], next: null });
    if (['/api/groups', '/api/search', '/api/dms'].includes(p)) return json([]);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  const cdp = await context.newCDPSession(page);
  return { context, page, seen, cdp };
}
const until = async (page, done, what) => {
  const end = Date.now() + 20000;
  while (!(await done())) {
    if (Date.now() > end) throw new Error(what);
    await page.waitForTimeout(50);
  }
};
const waitIn = async (page, fn, arg) => (await page.waitForFunction(fn, arg)).dispose();
const go = (page, path) =>
  page.evaluate((to) => {
    history.pushState(null, '', to);
    dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, path);
const leave = async (page) => {
  await go(page, AWAY);
  await page.locator('#board-new-thread').waitFor();
  await page.locator('#reply-text').waitFor({ state: 'detached' });
};
async function alive(page, cdp) {
  await page.waitForTimeout(700);
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
  const group = 'files';
  const proto = await cdp.send('Runtime.evaluate', { expression: 'File.prototype', objectGroup: group });
  const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: proto.result.objectId, objectGroup: group });
  const count = await cdp.send('Runtime.callFunctionOn', { objectId: objects.objectId, functionDeclaration: 'function () { return this.length }', returnByValue: true });
  await cdp.send('Runtime.releaseObjectGroup', { objectGroup: group });
  return count.result.value;
}
const holds = async (page, cdp, want) => {
  const got = await alive(page, cdp);
  expect(got === want, `files still in memory ${got}, want ${want}`);
  return `files in memory ${got}`;
};
const attachReply = async (page, count) => {
  await page.locator('#reply-image-file').waitFor({ state: 'attached' });
  await attach(page, '#reply-image-file', count);
  await waitIn(page, (n) => document.querySelectorAll('#reply-tray button[aria-label="remove"]').length === n, Math.min(count, REPLY_LIMIT));
};
const removeAll = async (page) => {
  const buttons = page.locator('#reply-tray button[aria-label="remove"]');
  for (let n = await buttons.count(); n > 0; n--) {
    await buttons.first().evaluate((button) => button.click());
    await waitIn(page, (want) => document.querySelectorAll('#reply-tray button[aria-label="remove"]').length === want, n - 1);
  }
};
const fillThread = async (page, count) => {
  await page.click('#board-new-thread');
  await page.fill('#thread-subject', 'pictures');
  await attach(page, '#thread-image-file', count);
  await waitIn(page, (n) => JSON.parse(localStorage.getItem('board.drafts') ?? '[]')[0]?.media.length === n, count);
};
const press = (page, selector) => page.locator(selector).evaluate((el) => el.click());
const boxHas = (page, text, pictures) =>
  waitIn(page, ([want, count]) => document.querySelector('#friend-chat-text')?.value === want && document.querySelectorAll('#friend-chat button[aria-label^="remove"]').length === count, [text, pictures]);
const openChat = async (page, name) => {
  if (!(await page.locator('#friend-chat').count())) {
    await press(page, '#friends-manage');
    await press(page, `#friend-row-${name}-chat`);
  } else if (await page.locator(`#friend-chat-tab-${name}`).count()) await press(page, `#friend-chat-tab-${name}`);
  else {
    await press(page, '#friend-chat-new');
    await press(page, `#friend-chat-pick-${name}`);
  }
  await waitIn(page, (want) => document.querySelector('#friend-chat')?.dataset.with === want, name);
};
const closeChat = async (page) => {
  await press(page, '#friend-chat-close');
  await page.locator('#friend-chat').waitFor({ state: 'detached' });
};
const sendChat = async (page, seen) => {
  const before = seen.dms.length;
  await page.press('#friend-chat-text', 'Enter');
  await until(page, () => seen.dms.length > before, 'the private message never went out');
};
const failPrivate = async (page, seen) => {
  seen.refuses = true;
  for (const name of FRIENDS) {
    await openChat(page, name);
    await page.locator('#friend-chat-picture-file').waitFor({ state: 'attached' });
    await attach(page, '#friend-chat-picture-file', 1);
    await page.fill('#friend-chat-text', `for ${name}`);
    await boxHas(page, `for ${name}`, 1);
    await sendChat(page, seen);
    await page.locator('#friend-chat-send[aria-busy="true"]').waitFor({ state: 'detached' });
    await boxHas(page, `for ${name}`, 1);
  }
  seen.refuses = false;
};
const logInAgain = async (page) => {
  await press(page, '#logout');
  await page.locator('#logout').waitFor({ state: 'detached' });
  await press(page, '#login-link');
  await page.fill('#auth-name', 'billy');
  await page.fill('#auth-password', 'correct-horse-9');
  await page.press('#auth-password', 'Enter');
  await page.locator('#logout').waitFor({ state: 'attached' });
};
(async () => {
  const browser = await chromium.launch();
  const run = (name, path, options, fn) =>
    step(name, async () => {
      const at = await open(browser, path, options);
      try {
        return await fn(at);
      } finally {
        await at.context.close();
      }
    });
  await Promise.all([
    run('pictures removed from a reply', THREAD, {}, async ({ page, cdp }) => {
      await attachReply(page, 4);
      await removeAll(page);
      await leave(page);
      return holds(page, cdp, 0);
    }),
    run('pictures over the limit are let go, the draft keeps its own', THREAD, {}, async ({ page, cdp }) => {
      await attachReply(page, 16);
      await leave(page);
      return holds(page, cdp, REPLY_LIMIT);
    }),
    run('pictures posted in a reply', THREAD, {}, async ({ page, cdp, seen }) => {
      await attachReply(page, 2);
      await page.click('#reply-send');
      await until(page, () => seen.answered === 1, 'the reply never went out');
      await page.locator('#reply-tray').waitFor({ state: 'detached' });
      await leave(page);
      return holds(page, cdp, 0);
    }),
    run('pictures posted in a reply after leaving the thread', THREAD, { postMs: 2000 }, async ({ page, cdp, seen }) => {
      await attachReply(page, 2);
      await page.click('#reply-send');
      await until(page, () => seen.posts.length === 1, 'the reply never went out');
      await leave(page);
      await until(page, () => seen.answered === 1, 'the reply was never answered');
      await waitIn(page, () => JSON.parse(localStorage.getItem('board.drafts') ?? '[]').length === 0);
      await go(page, THREAD);
      await page.locator('#reply-text').waitFor();
      await leave(page);
      return holds(page, cdp, 0);
    }),
    run('pictures posted in a new thread', AWAY, {}, async ({ page, cdp, seen }) => {
      await fillThread(page, 2);
      await page.click('#thread-send');
      await until(page, () => seen.answered === 1, 'the thread never went out');
      await page.locator('#reply-text').waitFor();
      await leave(page);
      return holds(page, cdp, 0);
    }),
    run('pictures of a deleted draft', AWAY, {}, async ({ page, cdp }) => {
      await fillThread(page, 2);
      await page.click('#thread-tab-drafts');
      await page.click('#thread-draft-delete');
      await page.click('#draft-delete-yes');
      await waitIn(page, () => JSON.parse(localStorage.getItem('board.drafts') ?? '[]').length === 0);
      await page.click('#thread-drafts-close');
      await page.locator('#new-thread-dialog').waitFor({ state: 'detached' });
      return holds(page, cdp, 0);
    }),
    run('a saved reply opened again still sends its pictures', THREAD, { login: false }, async ({ page, cdp, seen }) => {
      await attachReply(page, 3);
      await leave(page);
      const kept = await holds(page, cdp, 3);
      await go(page, THREAD);
      await waitIn(page, () => document.querySelectorAll('#reply-tray button[aria-label="remove"]').length === 3);
      expect(seen.uploads === 0, `uploads before send ${seen.uploads}`);
      await page.click('#reply-send');
      await until(page, () => seen.answered === 1, 'the reply never went out');
      expect(seen.posts[0].imageIds.length === 3, `pictures in the post ${seen.posts[0].imageIds.length}`);
      await leave(page);
      return `${kept}, then ${await holds(page, cdp, 0)}`;
    }),
    run('a reply that fails after leaving can be sent again', THREAD, { login: false, postMs: 1500, postStatus: 500 }, async ({ page, cdp, seen }) => {
      await attachReply(page, 2);
      await page.click('#reply-send');
      await until(page, () => seen.posts.length === 1, 'the reply never went out');
      await leave(page);
      await until(page, () => seen.answered === 1, 'the reply was never answered');
      return holds(page, cdp, 2);
    }),
    run('a saved thread draft opened again still sends its pictures', AWAY, { login: false }, async ({ page, cdp, seen }) => {
      await fillThread(page, 2);
      await page.click('#thread-tab-drafts');
      await page.click('#thread-blank');
      const kept = await holds(page, cdp, 2);
      await page.click('#thread-tab-drafts');
      await page.click('#thread-resume');
      await page.click('#thread-send');
      await until(page, () => seen.answered === 1, 'the thread never went out');
      expect(seen.posts[0].imageIds.length === 2, `pictures in the post ${seen.posts[0].imageIds.length}`);
      await page.locator('#reply-text').waitFor();
      await leave(page);
      return `${kept}, then ${await holds(page, cdp, 0)}`;
    }),
    run('failed private messages sent after logging in again', AWAY, {}, async ({ page, cdp, seen }) => {
      await failPrivate(page, seen);
      await closeChat(page);
      await logInAgain(page);
      const kept = await holds(page, cdp, FRIENDS.length);
      for (const name of FRIENDS) {
        await openChat(page, name);
        await boxHas(page, `for ${name}`, 1);
        await sendChat(page, seen);
        await boxHas(page, '', 0);
      }
      const [failed, sent] = [503, 201].map((status) => seen.dms.filter((one) => one[3] === status).map((one) => JSON.stringify(one.slice(0, 3))));
      expect(sent.length === FRIENDS.length && sent.join() === failed.join(), `sent ${sent.join()}, want ${failed.join()}`);
      await closeChat(page);
      return `${kept}, then ${await holds(page, cdp, 0)}`;
    })
  ]);
  await browser.close();
  const failed = results.filter((r) => !r).length;
  console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
