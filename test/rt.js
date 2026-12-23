const { request } = require('playwright');
const BASE = (process.env.BASE_URL || 'https://127.0.0.1').replace(/\/$/, '');
const RT = process.env.RT_URL || `${BASE.replace(/^http/, 'ws')}/rt`;
const HTTP = RT.replace(/^ws/, 'http');
const RUN = Date.now().toString(36).slice(-5);
const OWNER = `rta${RUN}`;
const PAL = `rtb${RUN}`;
const THIRD = `rtc${RUN}`;
const PW = 'correct horse battery 9!';
const results = [];
if (BASE.startsWith('https://127.0.0.1')) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

async function step(name, fn) {
  const t0 = Date.now();
  const ms = () => String(Date.now() - t0).padStart(6);
  try {
    const info = await fn();
    if (info && typeof info === 'object' && info.skip) {
      results.push('skip');
      console.log(`SKIP  ${name.padEnd(70)} ${ms()} ms  ${info.skip}`);
      return;
    }
    results.push('pass');
    console.log(`PASS  ${name.padEnd(70)} ${ms()} ms  ${info || ''}`);
  } catch (e) {
    results.push('fail');
    console.log(`FAIL  ${name.padEnd(70)} ${ms()} ms\n      ${String(e.message).split('\n').join('\n      ')}`);
  }
}
const expect = (cond, what) => {
  if (!cond) throw new Error(what);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function open() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(RT);
    const frames = [];
    const waiters = [];
    const c = {
      ws,
      frames,
      rev: 0,
      send: (f) => ws.send(JSON.stringify(f)),
      sub: (topics, since) => {
        c.rev += 1;
        c.send({ type: 'sub', rev: c.rev, topics, ...(since ? { since } : {}) });
        return c.rev;
      },
      next: (pred, ms = 4000) =>
        new Promise((res, rej) => {
          const hit = frames.findIndex(pred);
          if (hit >= 0) return res(frames.splice(hit, 1)[0]);
          const w = { pred, res };
          waiters.push(w);
          setTimeout(() => {
            const i = waiters.indexOf(w);
            if (i >= 0) {
              waiters.splice(i, 1);
              rej(new Error(`no frame in ${ms}ms; had ${JSON.stringify(frames.slice(-6))}`));
            }
          }, ms);
        }),
      none: async (pred, ms = 600) => {
        await sleep(ms);
        expect(!frames.some(pred), `an unexpected frame: ${JSON.stringify(frames.find(pred))}`);
      },
      close: () => ws.close()
    };
    ws.onmessage = (m) => {
      const f = JSON.parse(m.data);
      const i = waiters.findIndex((w) => w.pred(f));
      if (i >= 0) waiters.splice(i, 1)[0].res(f);
      else frames.push(f);
    };
    ws.onerror = () => reject(new Error(`cannot open ${RT}`));
    ws.onopen = async () => {
      c.send({ type: 'hello', v: 1 });
      try {
        await c.next((f) => f.type === 'ready');
        resolve(c);
      } catch (e) {
        reject(e);
      }
    };
  });
}

const is = (type, topic) => (f) => f.type === type && (!topic || f.topic === topic);

const body = async (res) => {
  try {
    return await res.json();
  } catch {
    return null;
  }
};

async function ticketOf(ctx) {
  const r = await ctx.post(`${HTTP}/ticket`);
  expect(r.ok(), `ticket ${r.status()}`);
  return body(r);
}

async function login(c, ctx, name) {
  const { ticket } = await ticketOf(ctx);
  c.send({ type: 'auth', ticket });
  const authed = await c.next(is('authed'));
  expect(authed.ok && authed.name === name, JSON.stringify(authed));
  await c.next(is('subbed'));
}

(async () => {
  console.log(`rt: ${RT}`);
  const ctx = () => request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const owner = await ctx();
  const pal = await ctx();
  const third = await ctx();
  const anon = await ctx();
  let slug = `rt${RUN}`;
  let chat = `chat:${slug}/general`;
  let a;
  let b;
  let lastSeen;

  await step('three accounts, a group made by one and joined by two, and seventeen more channels', async () => {
    for (const [c, name] of [[owner, OWNER], [pal, PAL], [third, THIRD]]) {
      const up = await c.post('/api/signup', { data: { name, password: PW } });
      expect(up.status() === 201, `signup ${name} got ${up.status()} ${JSON.stringify(await body(up))}`);
    }
    const res = await owner.post('/api/groups', { data: { name: `rt${RUN}`, badge: 'rt', color: '#f2cc60' } });
    const made = await body(res);
    expect(res.status() === 201 && made && made.name, `make got ${res.status()} ${JSON.stringify(made)}`);
    slug = made.name;
    chat = `chat:${slug}/general`;
    for (const c of [pal, third]) {
      const join = await c.post(`/api/groups/${slug}/join`);
      expect(join.ok(), `join got ${join.status()} ${JSON.stringify(await body(join))}`);
    }
    for (let i = 0; i < 17; i++) {
      const added = await owner.post(`/api/groups/${slug}/channels`, { data: { name: `x${i}` } });
      expect(added.ok(), `channel x${i} got ${added.status()} ${JSON.stringify(await body(added))}`);
    }
    return slug;
  });

  await step('a socket says hello, is ready, and a ticket makes it the owner', async () => {
    a = await open();
    await login(a, owner, OWNER);
  });

  await step('a full set is answered with the authoritative set, refusals named', async () => {
    const rev = a.sub([chat, 'presence:nobody-here', 'board:feed', 'chat:has space', `chat:${slug}/nosuch`]);
    const s = await a.next((f) => f.type === 'subbed' && f.rev === rev);
    const want = [chat, 'presence:nobody-here', 'board:feed'].sort();
    expect(JSON.stringify(s.topics) === JSON.stringify(want), JSON.stringify(s.topics));
    const errors = Object.fromEntries(s.refused.map((r) => [r.topic, r.error]));
    expect(s.refused.length === 2 && errors['chat:has space'] === 'no such topic' && errors[`chat:${slug}/nosuch`] === 'no such channel', JSON.stringify(s.refused));
    const count = await a.next(is('count', chat));
    expect(count.count === 1, JSON.stringify(count));
    await a.next((f) => f.type === 'presence' && f.name === 'nobody-here');
  });

  await step('a say is acked with its id and comes back on the topic', async () => {
    a.send({ type: 'say', rid: 'r1', topic: chat, text: 'hello over rt' });
    const ack = await a.next(is('ack'));
    expect(ack.rid === 'r1' && /^\d+-\d+$/.test(ack.id), JSON.stringify(ack));
    const line = await a.next(is('message', chat));
    expect(line.id === ack.id && line.text === 'hello over rt' && line.from === OWNER, JSON.stringify(line));
    lastSeen = line.id;
  });

  await step('a say on a topic it does not hold is nacked', async () => {
    a.send({ type: 'say', rid: 'r2', topic: `chat:${slug}/x0`, text: 'hi' });
    const nack = await a.next(is('nack'));
    expect(nack.rid === 'r2' && nack.error === 'subscribe to the topic first', JSON.stringify(nack));
  });

  await step('a second socket on the topic is counted from the set', async () => {
    b = await open();
    await login(b, pal, PAL);
    b.sub([chat]);
    await b.next(is('subbed'));
    const two = await a.next((f) => f.type === 'count' && f.topic === chat && f.count === 2);
    expect(two.count === 2);
  });

  await step('a guest holds the topic and reads, and its say is nacked', async () => {
    const g = await open();
    g.sub([chat]);
    const s = await g.next(is('subbed'));
    expect(JSON.stringify(s.topics) === JSON.stringify([chat]), JSON.stringify(s));
    g.send({ type: 'say', rid: 'q1', topic: chat, text: 'no account' });
    const nack = await g.next(is('nack'));
    expect(nack.rid === 'q1' && nack.error === 'log in to talk', JSON.stringify(nack));
    g.close();
    await a.next((f) => f.type === 'count' && f.topic === chat && f.count === 2);
  });

  await step('a duplicated or older sub frame changes nothing and is not answered', async () => {
    a.send({ type: 'sub', rev: a.rev, topics: [] });
    a.send({ type: 'sub', rev: a.rev - 1, topics: [] });
    await a.none(is('subbed'));
    a.send({ type: 'say', rid: 'r3', topic: chat, text: 'still here' });
    const ack = await a.next(is('ack'));
    expect(ack.rid === 'r3', JSON.stringify(ack));
    lastSeen = (await a.next(is('message', chat))).id;
  });

  await step('a socket that left gets back exactly what it missed with since', async () => {
    b.close();
    await a.next((f) => f.type === 'count' && f.topic === chat && f.count === 1);
    const ids = [];
    const c = await open();
    await login(c, third, THIRD);
    c.sub([chat]);
    await c.next(is('subbed'));
    for (let i = 0; i < 3; i++) {
      c.send({ type: 'say', rid: `g${i}`, topic: chat, text: `missed ${i}` });
      const ack = await c.next(is('ack'));
      expect(ack.rid === `g${i}` && ack.id, JSON.stringify(ack));
      ids.push(ack.id);
    }
    c.close();
    b = await open();
    b.sub([chat], { [chat]: lastSeen });
    const got = [];
    for (let i = 0; i < 3; i++) got.push((await b.next(is('message', chat))).id);
    expect(JSON.stringify(got) === JSON.stringify(ids), `${JSON.stringify(got)} vs ${JSON.stringify(ids)}`);
    await b.next(is('subbed'));
  });

  await step('the oldest of seventeen chat topics is evicted, and comes back when there is room', async () => {
    const many = Array.from({ length: 17 }, (_, i) => `chat:${slug}/x${i}`);
    b.sub(many);
    const s = await b.next(is('subbed'), 8000);
    expect(s.topics.length === 16 && JSON.stringify(s.evicted) === JSON.stringify([`chat:${slug}/x0`]), JSON.stringify(s));
    b.sub(many.filter((t) => t !== `chat:${slug}/x5`));
    const back = await b.next(is('subbed'));
    expect(back.topics.includes(`chat:${slug}/x0`) && back.evicted.length === 0, JSON.stringify(back));
  });

  await step('a ticket changes who the socket is without a reconnect, once', async () => {
    const guest = await ticketOf(anon);
    expect(/^[0-9a-f]{32}$/.test(guest.ticket) && guest.ttl === 30, JSON.stringify(guest));
    const g = await open();
    g.send({ type: 'auth', ticket: guest.ticket });
    const nobody = await g.next(is('authed'));
    expect(nobody.ok && !nobody.name, JSON.stringify(nobody));
    await g.next(is('subbed'));
    const { ticket } = await ticketOf(pal);
    g.send({ type: 'auth', ticket });
    const authed = await g.next(is('authed'));
    expect(authed.ok && authed.name === PAL, JSON.stringify(authed));
    await g.next(is('subbed'));
    g.send({ type: 'auth', ticket });
    const again = await g.next(is('authed'));
    expect(!again.ok && again.error === 'bad ticket', JSON.stringify(again));
    g.close();
  });

  await step('a group gone private lets go of a guest on it and refuses a stranger; its members read on', async () => {
    const kicked = await owner.post(`/api/groups/${slug}/kick`, { data: { name: THIRD } });
    expect(kicked.ok(), `kick got ${kicked.status()}`);
    const g = await open();
    g.sub([chat]);
    const before = await g.next(is('subbed'));
    expect(before.topics.includes(chat), JSON.stringify(before));
    const hidden = await owner.put(`/api/groups/${slug}/access`, { data: { public: false } });
    expect(hidden.status() === 200, `private got ${hidden.status()}`);
    const after = await g.next(is('subbed'));
    expect(after.topics.length === 0 && after.refused.some((r) => r.topic === chat && r.error === 'no such channel'), JSON.stringify(after));
    const s = await open();
    await login(s, third, THIRD);
    const rev = s.sub([chat]);
    const refused = await s.next((f) => f.type === 'subbed' && f.rev === rev);
    expect(refused.topics.length === 0 && refused.refused.some((r) => r.topic === chat && r.error === 'no such channel'), JSON.stringify(refused));
    const m = await open();
    await login(m, pal, PAL);
    m.sub([chat]);
    await m.next((f) => f.type === 'subbed' && f.topics.includes(chat));
    m.send({ type: 'say', rid: 'p1', topic: chat, text: 'members only' });
    await m.next((f) => f.type === 'message' && f.text === 'members only');
    await g.none((f) => f.type === 'message');
    await s.none((f) => f.type === 'message');
    for (const c of [g, s, m]) c.close();
  });

  await step('the server beats and pings so a page can tell it is alive', async () => {
    if (process.env.RT_SLOW !== '1') return { skip: 'RT_SLOW=1 waits 21s for a beat' };
    const beat = await a.next(is('beat'), 22000);
    expect(beat.at > 0);
  });

  a?.close();
  b?.close();
  if (slug !== `rt${RUN}`) await owner.delete(`/api/groups/${slug}`);
  for (const c of [owner, pal, third, anon]) await c.dispose();
  const failed = results.filter((r) => r === 'fail').length;
  console.log(`\n${results.length - failed} of ${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
