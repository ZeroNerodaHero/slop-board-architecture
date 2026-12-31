const playwright = require('./browser');
const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '.');
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const POST = { id: 1, text: 'first', at: 1765000000000, op: true, images: [], audio: null, file: null, reply: null };
const OLDER = 30;
const EACH = 4;
const copiesOf = (letters) => ['feed', 'news'].map((name) => [name, letters]);
const LONG = 'typed with a full storage '.repeat(60).trim();
const LONGER = `${LONG}${' and more'.repeat(45)}`;
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};

async function open(browser) {
  const host = new URL(BASE).host;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  let uploads = 0;
  await context.addInitScript(() => {
    delete window.SharedWorker;
  });
  await context.routeWebSocket(/.*/, () => {});
  await context.route((url) => url.host !== host && url.protocol !== 'blob:', (route) => route.fulfill({ status: 404, body: '' }));
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, (route) => {
    const p = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => {});
    if (p === '/api/board-images') return json({ id: `image-${++uploads}` }, 201);
    if (p === '/api/me') return json({ error: 'not logged in' }, 401);
    if (p === '/api/config/turnstile') return json({ enabled: false, siteKey: null });
    if (p === '/api/boards') return json({ boards: [BOARD], totals: BOARD, at: 1 });
    if (p === '/api/board-threads') return json({ boards: [{ slug: 'random', threads: [], next: null }] });
    if (p.endsWith('/mine')) return json({ postIds: [] });
    if (/\/threads\/[^/]+$/.test(p)) return json({ board: BOARD, thread: { subject: 'hello', archived: false, closed: false, posts: [POST], hasMoreAfter: false } });
    if (p.endsWith('/threads')) return json({ board: BOARD, threads: [], next: null });
    if (p === '/api/feed') return json({ posts: [] });
    return json(null, 404);
  });
  const tab = async (path) => {
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    await page.goto(BASE + path, { waitUntil: 'load' });
    return page;
  };
  return { context, tab };
}

const seed = (page) =>
  page.evaluate(
    ([count, each]) => {
      const canvas = document.createElement('canvas');
      canvas.width = 200;
      canvas.height = 150;
      const paint = canvas.getContext('2d');
      const dots = paint.createImageData(200, 150);
      for (let i = 0; i < dots.data.length; i++) dots.data[i] = i % 4 === 3 ? 255 : (i * 7919 + ((i * i) % 251) * 31) % 256;
      paint.putImageData(dots, 0, 0);
      const thumb = canvas.toDataURL('image/jpeg', 0.72);
      const now = Date.now();
      const drafts = Array.from({ length: count }, (_, n) => ({
        id: `old-${n}`, mode: 'thread', board: 'random', boardTitle: 'random', subject: `old ${n}`, text: `words of ${n}`, at: now - (count - n) * 60000,
        media: Array.from({ length: each }, (_, i) => ({ key: `old-${n}-${i}`, kind: 'image', name: `${i}.jpg`, thumb, id: `up-${n}-${i}` }))
      })).reverse();
      localStorage.setItem('board.drafts', JSON.stringify(drafts));
      return thumb.length;
    },
    [OLDER, EACH]
  );

const top = (page, copies) =>
  page.evaluate(
    (home) => {
      for (const [name, letters] of home) localStorage.setItem(`last:${name}`, `1 ${Date.now()} ${JSON.stringify({ posts: [], old: 'x'.repeat(letters) })}`);
      let filler = localStorage.getItem('filler') ?? '';
      for (let step = 1 << 22; step >= 1; step = Math.floor(step / 2)) {
        try {
          localStorage.setItem('filler', filler + 'x'.repeat(step));
          filler += 'x'.repeat(step);
        } catch {}
      }
      try {
        localStorage.setItem('more', 'xxxx');
        return false;
      } catch {
        return true;
      }
    },
    copies
  );

const fill = async (page, copies = []) => {
  const picture = await seed(page);
  expect(await top(page, copies), 'the storage was not full');
  return picture;
};

const look = (page, picture = 0) =>
  page.evaluate((letters) => {
    const drafts = JSON.parse(localStorage.getItem('board.drafts'));
    const old = drafts.filter((draft) => draft.id.startsWith('old-')).sort((a, b) => a.at - b.at);
    let roomLeft = false;
    try {
      localStorage.setItem('try', 'x'.repeat(letters));
      roomLeft = true;
      localStorage.removeItem('try');
    } catch {}
    return {
      words: old.filter((draft, n) => draft.text === `words of ${n}` && draft.subject === `old ${n}`).length,
      pictures: old.map((draft) => draft.media.filter((item) => item.thumb).length),
      news: drafts.filter((draft) => !draft.id.startsWith('old-')).map(({ mode, subject, text, media }) => ({ mode, subject, text, pictures: media.filter((item) => item.thumb).length })),
      copies: Object.keys(localStorage).filter((key) => key.startsWith('last:') && localStorage.getItem(key).includes('xxxx')),
      roomLeft
    };
  }, picture);

const stored = async (page, text) => (await page.waitForFunction((words) => JSON.parse(localStorage.getItem('board.drafts')).some((draft) => draft.text === words), text)).dispose();
const newThread = async (page) => {
  await page.click('#board-new-thread');
  await page.click('#thread-blank');
};
const type = async (page, text) => {
  await page.fill('#thread-subject', 'a new one');
  await page.fill('#thread-text', text);
  await stored(page, text);
};
const addPicture = async (page) => {
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 480;
    const paint = canvas.getContext('2d');
    for (let i = 0; i < 4000; i++) {
      paint.fillStyle = `hsl(${(i * 47) % 360} 80% 50%)`;
      paint.fillRect((i * 97) % 480, (i * 61) % 480, 9, 9);
    }
    const list = new DataTransfer();
    list.items.add(new File([await new Promise((done) => canvas.toBlob(done))], 'new.png', { type: 'image/png' }));
    const input = document.querySelector('#thread-image-file');
    input.files = list.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await (await page.waitForFunction(() => JSON.parse(localStorage.getItem('board.drafts'))[0].media[0]?.thumb)).dispose();
};
const lostOf = ({ pictures }) => pictures.reduce((sum, count) => sum + EACH - count, 0);
const oldestFirst = ({ pictures }) => {
  const firstWhole = pictures.findIndex((count) => count === EACH);
  return pictures.slice(firstWhole).every((count) => count === EACH) && pictures.slice(0, Math.max(0, firstWhole - 1)).every((count) => count === 0);
};
const rows = async (page) => {
  await page.locator('#thread-draft-list li').first().waitFor();
  return page.evaluate(() => [document.querySelectorAll('#thread-draft-list li').length, document.querySelectorAll('#thread-draft-list li img').length]);
};

const CASES = {
  'the copies of the home page make room and every picture stays': async (tab) => {
    const page = await tab('/board/random');
    const whole = async (when) => {
      const seen = await look(page);
      expect(seen.words === OLDER, `${when}: older drafts with their words ${seen.words}, want ${OLDER}`);
      expect(lostOf(seen) === 0, `${when}: older pictures lost ${lostOf(seen)}, want 0`);
      expect(seen.copies.length === 0, `${when}: old copies of the home page left ${seen.copies}`);
      return seen;
    };
    await fill(page, copiesOf(80000));
    await newThread(page);
    await type(page, LONG);
    await whole('words');
    expect(await top(page, copiesOf(78000)), 'the storage was not full again');
    await type(page, LONGER);
    await whole('more words');
    expect(await top(page, copiesOf(76000)), 'the storage was not full again');
    await addPicture(page);
    const { news } = await whole('a picture');
    expect(news.length === 1 && news[0].text === LONGER && news[0].pictures === 1, `the new draft ${JSON.stringify(news)}`);
  },
  'only as many of the oldest pictures go as a new draft needs': async (tab) => {
    const page = await tab('/board/random');
    const picture = await fill(page);
    await newThread(page);
    await type(page, LONG);
    const words = await look(page);
    expect(lostOf(words) === 1 && oldestFirst(words), `older pictures left after the words ${words.pictures}`);
    await addPicture(page);
    const seen = await look(page, picture);
    expect(seen.words === OLDER, `older drafts with their words ${seen.words}, want ${OLDER}`);
    expect(oldestFirst(seen), `not the oldest ones went ${seen.pictures}`);
    expect(!seen.roomLeft, `more went than was needed ${seen.pictures}`);
    expect(seen.news.length === 1 && seen.news[0].pictures === 1, `the new draft ${JSON.stringify(seen.news)}`);
    const bare = seen.pictures.filter((count) => count === 0).length;
    await page.click('#thread-tab-drafts');
    const [all, shown] = await rows(page);
    expect(all === OLDER + 1 && shown === all - bare, `rows ${all}, with a picture ${shown}, without one ${bare}`);
    await page.reload();
    await page.click('#board-new-thread');
    const again = await rows(page);
    expect(again.join() === [all, shown].join(), `after a reload ${again}, before ${[all, shown]}`);
    return `${lostOf(seen)} of ${OLDER * EACH} pictures gone`;
  },
  'a comment typed with a full storage is there after a reload': async (tab) => {
    const page = await tab('/board/random/hello');
    await page.locator('#reply-text').waitFor();
    await fill(page);
    await page.fill('#reply-text', LONG);
    await stored(page, LONG);
    const seen = await look(page);
    expect(lostOf(seen) === 1 && seen.words === OLDER, `older pictures left ${seen.pictures}`);
    await page.reload();
    await (await page.waitForFunction((words) => document.querySelector('#reply-text')?.value === words, LONG)).dispose();
  },
  'two tabs write drafts in turn and neither loses words': async (tab) => {
    const [thread, comment] = [await tab('/board/random'), await tab('/board/random/hello')];
    await fill(thread, copiesOf(80000));
    await newThread(thread);
    for (const turn of ['one', 'two', 'three']) {
      await type(thread, `thread ${turn}`);
      await stored(comment, `thread ${turn}`);
      await comment.fill('#reply-text', `comment ${turn}`);
      await stored(comment, `comment ${turn}`);
      await stored(thread, `comment ${turn}`);
    }
    const seen = await look(thread);
    expect(seen.news.map(({ text }) => text).sort().join() === 'comment three,thread three', `the new drafts ${JSON.stringify(seen.news)}`);
    expect(seen.words === OLDER && lostOf(seen) === 0, `older drafts ${seen.words}, pictures ${seen.pictures}`);
  }
};

(async () => {
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    const cases = Object.entries(CASES).filter(([name]) => ONLY.test(name));
    await Promise.all(
      cases.map(async ([name, run]) => {
        const { context, tab } = await open(browser);
        try {
          const info = await run(tab);
          console.log(`PASS  ${engine}: ${name}${info ? ` (${info})` : ''}`);
        } catch (e) {
          failed += 1;
          console.log(`FAIL  ${engine}: ${name}\n      ${e.message.split('\n')[0]}`);
        } finally {
          await context.close();
        }
      })
    );
    await browser.close();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})();
