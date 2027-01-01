const playwright = require('./browser');
const { mkdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 3);
const SHOTS = process.env.SHOTS || '';
const DARK_START = Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAnrEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggElTbuMU6uEHFO7a1OsggnV7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjIuMTIuMTAyV0GNTGF2ZjYyLjEyLjEwMkSJiECvQAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYjl+dVagwYh55yBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAX14QDgkLCBWrqBoJqBAlWwhFW5gQESVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjIuMTIuMTAyc3PWY8CLY8WI5fnVWoMGIednyKFFo4dFTkNPREVSRIeUTGF2YzYyLjI4LjEwMiBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjA0LjAwMDAwMDAwMAAfQ7Z1SCnngQCjvIEAAIBQBQCdASpaAKAAA4cIhYWImYSIEwIABigPCHVUmu4h1VJruIdVSa7iHVUmu4h1VJruIbwA/vgfgKOmgQBkAHEDAA4RyAAYABi39AwAABWACsAFYAKwAVgArABV4P7p3QCjpoEAyABxAwAOEZwAGAAYt/QMAAAVgArABWACsAFYAKwAVeD+7GcAo6aBASwAcQMADhFwABgAGLf0DAAAFYAKwAVgArABWACsAFXg/u48AKOmgQGQAHEDAA4RSAAYABi39AwAABWACsAFYAKwAVgArABV4P7vJECjpoEB9ABxAwAOERwAGAAYt/QMAAAVgArABWACsAFYAKwAVeD+8Bggo6aBAlgAcQMADhD0ABgAGLf0DAAAFYAKwAVgArABWACsAFXg/vD4AKOmgQK8AHEDAA4Q2AAYABi39AwAABWACsAFYAKwAVgArABV4P7y4wCjpoEDIABxAwAOEKgAGAAYt/QMAAAVgArABWACsAFYAKwAVeD+9wiAo6aBA4QAcQMADhCEABgAGLf0DAAAFYAKwAVgArABWACsAFXg/vnQQKOmgQPoAHEDAA4QaAAYABi39AwAABWACsAFYAKwAVgArABV4P77/VCjpoEETABxAwAOEFAAGAAYt/QMAAAVgArABWACsAFYAKwAVeD+/O+Qo6eBBLAAcQMADhA8ABgAGLf0DAAAFYAKwAVgArABWACsAFXg/v4G0ACjp4EFFABxAwAOECwAGAAYt/QMAAAVgArABWACsAFYAKwAVeD+/qU2AKOngQV4AHEDAA4QIAAYABi39AwAABWACsAFYAKwAVgArABV4P7/DWQAo8OBBdwAcQQADhAYABgJ1uiSAfwBA2o+YaABYBLAS1gthWsBbCtYC2Fav4D+pNf/IJsCHgD/+qx+qx+qx/+qYa7RtVYAo7iBBkAAcQMADhAQABgAGLf0DAADVVgArABWACsAFYAKwAVY/sDP/52CFLv2z//eP/vH/3j//7w2AKO4gQakAHEDAA4QEAAYABi39AwAA1VYAKwAVgArABWACsAFWP7Az/+dghS79s//3j/7x/94//+8NgCjuIEHCABxAwAOEBAAGAAYt/QMAANVWACsAFYAKwAVgArABVj+wM//nYIUu/bP/94/+8f/eP//vDYAo7iBB2wAcQMADhAQABgAGLf0DAADVVgArABWACsAFYAKwAVY/sDP/52CFLv2z//eP/vH/3j//7w2AKO4gQfQAHEDAA4QEAAYABi39AwAA1VYAKwAVgArABWACsAFWP7Az/+dghS79s//3j/7x/94//+8NgCjuIEINABxAwAOEBAAGAAYt/QMAANVWACsAFYAKwAVgArABVj+wM//nYIUu/bP/94/+8f/eP//vDYAo7iBCJgAcQMADhAQABgAGLf0DAADVVgArABWACsAFYAKwAVY/sDP/52CFLv2z//eP/vH/3j//7w2AKO4gQj8AHEDAA4QEAAYABi39AwAA1VYAKwAVgArABWACsAFWP7Az/+dghS79s//3j/7x/94//+8NgCjuIEJYABxAwAOEBAAGAAYt/QMAANVWACsAFYAKwAVgArABVj+wM//nYIUu/bP/94/+8f/eP//vDYAo7iBCcQAcQMADhAQABgAGLf0DAADVVgArABWACsAFYAKwAVY/sDP/52CFLv2z//eP/vH/3j//7w2AKO4gQooAHEDAA4QEAAYABi39AwAA1VYAKwAVgArABWACsAFWP7Az/+dghS79s//3j/7x/94//+8NgCjuIEKjABxAwAOEBAAGAAYt/QMAANVWACsAFYAKwAVgArABVj+wM//nYIUu/bP/94/+8f/eP//vDYAo7iBCvAAcQMADhAQABgAGLf0DAADVVgArABWACsAFYAKwAVY/sDP/52CFLv2z//eP/vH/3j//7w2AKO4gQtUAHEDAA4QEAAYABi39AwAA1VYAKwAVgArABWACsAFWP7Az/+dghS79s//3j/7x/94//+8NgCjuIELuABxAwAOEBAAGAAYt/QMAANVWACsAFYAKwAVgArABVj+wM//nYIUu/bP/94/+8f/eP//vDYAo7iBDBwAcQMADhAQABgAGLf0DAADVVgArABWACsAFYAKwAVY/sDP/52CFLv2z//eP/vH/3j//7w2AKO4gQyAAHEDAA4QEAAYABi39AwAA1VYAKwAVgArABWACsAFWP7Az/+dghS79s//3j/7x/94//+8NgCjuIEM5ABxAwAOEBAAGAAYt/QMAANVWACsAFYAKwAVgArABVj+wM//nYIUu/bP/94/+8f/eP//vDYAo7iBDUgAcQMADhAQABgAGLf0DAADVVgArABWACsAFYAKwAVY/sDP/52CFLv2z//eP/vH/3j//7w2AKO4gQ2sAHEDAA4QEAAYABi39AwAA1VYAKwAVgArABWACsAFWP7Az/+dghS79s//3j/7x/94//+8NgCjuIEOEABxAwAOEBAAGAAYt/QMAANVWACsAFYAKwAVgArABVj+wM//nYIUu/bP/94/+8f/eP//vDYAo7iBDnQAcQMADhAQABgAGLf0DAADVVgArABWACsAFYAKwAVY/sDP/52CFLv2z//eP/vH/3j//7w2AKO4gQ7YAHEDAA4QEAAYABi39AwAA1VYAKwAVgArABWACsAFWP7Az/+dghS79s//3j/7x/94//+8NgCjuIEPPABxAwAOEBAAGAAYt/QMAANVWACsAFYAKwAVgArABVj+wM//nYIUu/bP/94/+8f/eP//vDYAHFO7a5G7j7OBALeK94EB8YIBpvCBAw==', 'base64');
const ONLY_SOUND = Buffer.from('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', 'base64');
const CLIP = process.env.CLIP ? { name: process.env.CLIP.split('/').at(-1), mimeType: 'video/mp4', buffer: readFileSync(process.env.CLIP) } : { name: 'clip.webm', mimeType: 'video/webm', buffer: DARK_START };
const NO_PICTURE = { name: 'phone.webm', mimeType: 'video/webm', buffer: ONLY_SOUND };
const BROKEN = { name: 'phone.mov', mimeType: 'video/quicktime', buffer: Buffer.from('not a video a browser reads') };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const POST = { id: 1, text: 'first', at: 1765000000000, op: true, images: [], audio: null, file: null, reply: null };
const WORD = "can't play here";
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const until = async (page, done, what) => {
  const end = Date.now() + 15000;
  while (!(await done())) {
    if (Date.now() > end) throw new Error(what);
    await page.waitForTimeout(50);
  }
};

async function open(browser, path, { login = true, width = 1280, uploads = false } = {}) {
  const host = new URL(BASE).host;
  const phone = width < 768;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, hasTouch: phone, serviceWorkers: 'block', reducedMotion: 'reduce', deviceScaleFactor: SHOTS ? 2 : 1 });
  const seen = { uploads: 0, holding: null };
  await context.addInitScript((named) => {
    delete window.SharedWorker;
    if (named) localStorage.setItem('nick', JSON.stringify('billy'));
    window.freed = [];
    const free = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url) => {
      window.freed.push(url);
      free(url);
    };
  }, login);
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => /^http/.test(url.protocol) && url.host !== host, (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (p === '/api/board-files') {
      if (!uploads) return json({ error: 'could not save the file' }, 502);
      seen.uploads += 1;
      if (seen.holding) await seen.holding;
      return json({ id: 'made' }, 201);
    }
    if (p === '/api/board-files/made') {
      if (url.search) return route.fulfill({ contentType: 'image/png', body: PNG });
      const asked = /bytes=(\d+)-(\d*)/.exec(req.headers().range ?? '');
      const start = Number(asked?.[1] ?? 0);
      const end = Math.min(Number(asked?.[2] || DARK_START.length - 1), DARK_START.length - 1);
      const headers = { 'accept-ranges': 'bytes', ...(asked && { 'content-range': `bytes ${start}-${end}/${DARK_START.length}` }) };
      return route.fulfill({ status: asked ? 206 : 200, contentType: 'video/webm', headers, body: DARK_START.subarray(start, end + 1) }).catch(() => {});
    }
    if (p === '/api/me') return login ? json({ id: '00000000-0000-0000-0000-000000000001', name: 'billy', renamed_at: null, has_password: true, held: [], oauth_verified: true }) : json({ error: 'not logged in' }, 401);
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
    if (['/api/following', '/api/groups', '/api/search', '/api/dms'].includes(p)) return json([]);
    return json(null, 404);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(BASE + path, { waitUntil: 'domcontentloaded' });
  return { context, page, seen };
}

const FORM = '#new-thread-dialog';
const TILE = '#thread-tray [data-media="video"]';
const PREVIEW = '#thread-preview-media [data-row-tile="video"]';
const REPLY = '#reply-tray [data-media="video"]';
const PLAYER = '#chat-video-view';

const pickThread = async (page, clip = CLIP) => {
  await page.click('#board-new-thread');
  await page.fill('#thread-subject', 'a clip');
  await page.setInputFiles('#thread-video-file', clip);
  await page.locator(TILE).waitFor();
};
const pickReply = async (page, clip = CLIP) => {
  await page.locator('#reply-image-file').waitFor({ state: 'attached' });
  await page.setInputFiles('#reply-image-file', clip);
  await page.locator(REPLY).waitFor();
};
const lit = async (page, tile) => {
  await page.locator(`${tile} img`).waitFor();
  const light = await page.locator(`${tile} img`).evaluate(async (img) => {
    await img.decode();
    const ink = Object.assign(document.createElement('canvas'), { width: 8, height: 8 }).getContext('2d');
    ink.drawImage(img, 0, 0, 8, 8);
    return Math.round(ink.getImageData(0, 0, 8, 8).data.reduce((sum, one, i) => (i % 4 === 3 ? sum : sum + one), 0) / 192);
  });
  expect(light > 30, `the frame in ${tile} is dark: ${light}`);
};
const plays = async (page, from) => {
  await page.locator(PLAYER).waitFor();
  await until(page, () => page.locator(PLAYER).evaluate((v) => v.videoWidth > 0 && v.currentTime > 0.2), 'the player stands still');
  const got = await page.locator(PLAYER).evaluate((v) => {
    window.played = v;
    return { src: v.currentSrc, muted: v.muted };
  });
  expect(got.src.includes(from), `it plays ${got.src}`);
  expect(!got.muted, 'it plays without sound');
  for (const id of ['#chat-video-play', '#chat-video-scrub', '#chat-video-mute']) expect(await page.locator(id).isVisible(), `no ${id}`);
};
const stopped = async (page) => {
  await page.locator(PLAYER).waitFor({ state: 'detached' });
  await until(page, () => page.evaluate(() => window.played.paused), 'it still plays after it closed');
};
const press = async (page, tile, from = 'blob:') => {
  const button = page.locator(tile).locator('xpath=descendant-or-self::button[@aria-label="play video"]');
  const box = await button.boundingBox();
  await button.click({ position: { x: box.width / 2, y: box.height / 2 } });
  await plays(page, from);
  await page.click('#chat-picture-close');
  await stopped(page);
};
const freed = async (page) => {
  const src = await page.evaluate(() => window.played.src || window.played.currentSrc);
  await until(page, () => page.evaluate((url) => window.freed.includes(url), src), 'the blob address is still held');
};
const shot = async (page, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
const still = async (page, tile, word) => {
  await until(page, async () => (await page.locator(`${tile} [data-shot-word]`).textContent().catch(() => '')) === word, `${tile} does not say ${word}`);
  expect((await page.locator(`${tile} [data-play-mark]`).count()) === 0, `${tile} has a dead play mark`);
  expect((await page.locator(tile).locator('xpath=descendant-or-self::button[@aria-label="play video"]').count()) === 0, `${tile} still takes a press`);
};

const STEPS = [
  ['a picked video plays in the preview and in the media box', async (browser, engine) => {
    const { context, page } = await open(browser, '/board/random');
    await pickThread(page);
    await lit(page, TILE);
    await lit(page, PREVIEW);
    await shot(page, `${engine}-1280-tiles`);
    await press(page, PREVIEW);
    await press(page, TILE);
    expect(await page.locator(FORM).isVisible(), 'closing the player closed the form');
    await page.click(`${TILE} button[aria-label="play video"]`);
    await plays(page, 'blob:');
    await shot(page, `${engine}-1280-player`);
    await page.keyboard.press('Escape');
    await stopped(page);
    expect(await page.locator(FORM).isVisible(), 'escape in the player closed the form');
    expect((await page.locator('#thread-keep').count()) === 0, 'escape in the player asked about the draft');
    await page.click(`${TILE} button[aria-label="remove"]`);
    await page.locator(TILE).waitFor({ state: 'detached' });
    expect((await page.locator(PLAYER).count()) === 0, 'remove played the video');
    await freed(page);
    await context.close();
  }],
  ['on a phone the media box plays it, signed out too', async (browser, engine) => {
    const { context, page } = await open(browser, '/board/random', { login: false, width: 390 });
    await pickThread(page);
    await lit(page, TILE);
    await shot(page, `${engine}-390-tiles`);
    await press(page, TILE);
    expect(await page.locator(FORM).isVisible(), 'closing the player closed the form');
    await page.click(`${TILE} button[aria-label="play video"]`);
    await plays(page, 'blob:');
    await shot(page, `${engine}-390-player`);
    await page.goBack();
    await stopped(page);
    expect(await page.locator(FORM).isVisible(), 'back in the player closed the form');
    await context.close();
  }],
  ['the reply box plays it at both widths', async (browser, engine) => {
    for (const [width, login] of [[1280, true], [390, false]]) {
      const { context, page } = await open(browser, '/board/random/hello', { width, login });
      await pickReply(page);
      await lit(page, REPLY);
      await shot(page, `${engine}-${width}-reply`);
      await press(page, REPLY);
      await page.click(`${REPLY} button[aria-label="remove"]`);
      await page.locator(REPLY).waitFor({ state: 'detached' });
      await freed(page);
      await context.close();
    }
  }],
  ['the bar under the video and the label of play stay in a narrow window with large text', async (browser) => {
    for (const text of [100, 125]) {
      const { context, page } = await open(browser, '/board/random/hello', { login: false, width: 320 });
      await page.evaluate((size) => localStorage.setItem('settings.textSize', String(size)), text);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await pickReply(page);
      await page.click(`${REPLY} button[aria-label="play video"]`);
      await plays(page, 'blob:');
      const box = await page.locator('#chat-video-play').evaluate((button) => {
        const [label, at] = [button.querySelector('[role=tooltip]').getBoundingClientRect(), button.getBoundingClientRect()];
        return { left: label.left, right: document.documentElement.clientWidth - label.right, off: at.top - label.bottom, over: Math.min(label.right, at.right) - Math.max(label.left, at.left) };
      });
      expect(box.left > 3.95 && box.right > 3.95, `text ${text}: the label of play is ${box.left} px from the left edge and ${box.right} px from the right edge`);
      expect(box.off > 0 && box.over > 20, `text ${text}: the label is not over its button: ${JSON.stringify(box)}`);
      for (const width of [320, 360]) {
        await page.setViewportSize({ width, height: 844 });
        await until(page, () => page.evaluate((wide) => document.documentElement.clientWidth === wide, width), `the window is not ${width} wide`);
        const bar = await page.locator('[data-media-controls]').evaluate((all) => {
          const at = all.getBoundingClientRect();
          const parts = [...all.children].map((part) => [part.id, part.getBoundingClientRect()]);
          return {
            left: at.left,
            right: document.documentElement.clientWidth - at.right,
            cut: parts.filter(([, part], i) => part.left < (i ? parts[i - 1][1].right : at.left) || part.right > at.right).map(([id]) => id),
            buttons: parts.filter(([id]) => /play|mute/.test(id)).map(([, part]) => part.width),
            line: all.querySelector('[role=slider]').getBoundingClientRect().width
          };
        });
        const said = `${width} wide, text ${text}: ${JSON.stringify(bar)}`;
        expect(Math.min(bar.left, bar.right) > width * 0.03 - 0.1, `the bar is not 3% inside the window, ${said}`);
        expect(bar.cut.length === 0 && bar.buttons.length === 2 && bar.buttons.every((wide) => Math.abs(wide - 36 * (text / 100)) < 0.1), `a part of the bar is cut, ${said}`);
        expect(bar.line >= 60, `the seek line has no room, ${said}`);
      }
      await context.close();
    }
  }],
  ['a clip this browser cannot show says so', async (browser, engine) => {
    for (const clip of [NO_PICTURE, BROKEN]) {
      const { context, page } = await open(browser, '/board/random', { login: false });
      await pickThread(page, clip);
      await still(page, TILE, WORD);
      await still(page, PREVIEW, WORD);
      await shot(page, `${engine}-1280-cant`);
      await context.close();
    }
  }],
  ['the uploaded version plays once it is back', async (browser) => {
    const { context, page, seen } = await open(browser, '/board/random', { uploads: true });
    let back;
    seen.holding = new Promise((done) => (back = done));
    await pickThread(page, BROKEN);
    await still(page, TILE, WORD);
    await until(page, () => seen.uploads === 1, 'the draft did not upload');
    await still(page, TILE, WORD);
    back();
    await press(page, TILE, '/api/board-files/made');
    await press(page, PREVIEW, '/api/board-files/made');
    await context.close();
  }],
  ['a draft opened again after a reload', async (browser) => {
    for (const login of [true, false]) {
      const { context, page, seen } = await open(browser, '/board/random', { login, uploads: true });
      await pickThread(page);
      await lit(page, TILE);
      await until(page, () => page.evaluate((id) => JSON.parse(localStorage.getItem('board.drafts') || '[]')[0]?.media[0]?.id === id && !!JSON.parse(localStorage.getItem('board.drafts'))[0].media[0].thumb, login ? 'made' : null), 'the draft was not kept');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.click('#board-new-thread');
      await page.click('#thread-resume');
      await lit(page, TILE);
      await lit(page, PREVIEW);
      if (login) {
        await press(page, TILE, '/api/board-files/made');
        await press(page, PREVIEW, '/api/board-files/made');
      } else {
        await still(page, TILE, 're-add');
        await still(page, PREVIEW, 're-add');
      }
      expect(seen.uploads === (login ? 1 : 0), `uploads ${seen.uploads}`);
      await context.close();
    }
  }],
  ['it stops when the form goes or the draft changes', async (browser) => {
    const { context, page } = await open(browser, '/board/random');
    await pickThread(page);
    await page.click(`${TILE} button[aria-label="play video"]`);
    await plays(page, 'blob:');
    await page.evaluate(() => {
      history.pushState(null, '', '/');
      dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    await page.locator(FORM).waitFor({ state: 'detached' });
    await stopped(page);
    await freed(page);
    await page.goto(`${BASE}/board/random`, { waitUntil: 'domcontentloaded' });
    await page.click('#board-new-thread');
    await page.click('#thread-blank');
    await page.setInputFiles('#thread-video-file', CLIP);
    await page.click(`${TILE} button[aria-label="play video"]`);
    await plays(page, 'blob:');
    await page.evaluate(() => document.querySelector('#thread-tab-drafts').click());
    await page.evaluate(() => document.querySelector('#thread-blank').click());
    await stopped(page);
    await freed(page);
    await context.close();
  }]
];

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const queue = STEPS.filter(([name]) => ONLY.test(name));
    const lane = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [name, run] = next;
        const t0 = Date.now();
        const said = await run(browser, engine).then(() => '', (e) => e.message.split('\n').slice(0, 4).join(' '));
        if (said) failed += 1;
        console.log(`${said ? 'FAIL' : 'PASS'}  ${engine.padEnd(8)} ${name.padEnd(56)} ${String(Date.now() - t0).padStart(6)} ms  ${said}`);
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    await browser.close();
  }
  console.log(failed ? `\n${failed} failed` : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
