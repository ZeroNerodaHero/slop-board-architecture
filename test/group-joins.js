const BASE = (process.env.BASE_URL || 'http://localhost:5173').replace(/\/$/, '');
const ENGINES = (process.env.ENGINE || 'chromium,webkit').split(',');
const ONLY = new RegExp(process.env.ONLY || '');
const LANES = Number(process.env.LANES || 4);
const GIVEN_UP_MS = 3000;
const PATIENT_MS = 8000;
const NEXT_TAP_MS = 550;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const same = (now, want, what) => {
  if (JSON.stringify(now) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(now)}, not ${JSON.stringify(want)}`);
};
const NO_POWER = { appearance: false, roles: false, channels: false, kick: false, ban: false, emotes: false, filter: false };
const CUT = 'cut';
const WEB_PAGE = [200, '<!doctype html><title>log in</title>'];
const NOTICES = '#group-action-error, #groups-join-error, #search-join-error, #join-error-dialog, #group-status-dialog, #room-leave-confirm-error-dialog';

const inSettings = async (it) => {
  await it.page.locator('#user-panel').hover();
  await it.page.locator('#user-panel[data-open=true]').waitFor();
  await it.press('#settings');
  await it.press('#tab-groups');
  await it.page.locator('#group-garden').waitFor();
};
const PLACES = {
  'the featured group': { path: '/groups', go: (it) => it.press('#featured-join'), in: '#group-members', busy: '#featured-join[aria-busy=true]', free: '#featured-join:enabled', to: '/groups/garden' },
  'a card on the phone': { only: 'phone', path: '/?view=groups', go: (it) => it.press('[aria-label="join garden"]'), in: '#home-groups-list [data-joined]', asked: '[aria-label="asked to join garden"]', busy: '[aria-label="join garden"][aria-busy=true]', free: '[aria-label="join garden"][aria-disabled=false]' },
  'a found group': {
    only: 'phone',
    path: '/',
    opens: async (it) => {
      await it.press('#home-search-open');
      await it.page.locator('#home-search').fill('garden');
      await it.page.locator('[data-join]').waitFor();
    },
    go: (it) => it.press('[data-join=join]'),
    in: '[data-join=in]',
    asked: '[data-join=asked]',
    busy: '[data-join=join][aria-busy=true]',
    free: '[data-join=join][aria-disabled=false]'
  },
  'an invite link': { path: '/join/abc', kind: 'private', go: (it) => it.press('#join-go'), in: '#group-members', asked: '#join-sent', busy: '#join-go:disabled', free: '#join-go:enabled', to: '/groups/garden' },
  'the groups tab': {
    only: 'computer',
    path: '/people',
    leaves: true,
    opens: inSettings,
    go: async (it) => {
      await it.page.locator('#group-garden').hover();
      await it.press('#group-leave-garden');
      await it.press('#group-leave-garden-confirm-yes');
    },
    in: '#groups-find',
    busy: '#group-leave-garden:disabled',
    free: '#group-leave-garden:enabled'
  }
};

async function open(browser, phone, place, { kind = place.kind ?? 'public', auto = true, loses = 'request', waits = GIVEN_UP_MS, answers: ends = [], mine = !!place.leaves, height, music = false } = {}) {
  const at = { asked: [], reads: 0, loses, mine, pending: false, ends: [...ends], kind, held: {}, me: 1 };
  const channels = [{ name: 'general', uid: 'u1', home: true, about: '', cooldown: 0, hidden: false }, ...(music ? ['music', ...(music === 'and art' ? ['art'] : [])] : []).map((name, i) => ({ name, uid: `u${i + 2}`, home: false, about: '', cooldown: 0, hidden: false }))];
  const group = () => ({ name: 'garden', slug: 'garden', title: 'garden', tag: 7, badge: 'GR', color: '#3fb950', text_color: null, about: 'soft and green', icon: null, banner: null, members: at.mine ? 4 : 3, mine: at.mine, owner: false, primary: false, favorite: false, adult: false, public: kind === 'public', made_by: 'pal1', created_at: 1, score: 1, channels, muted: [] });
  const person = (name, owner = false) => ({ name, owner, avatar: null, joined: 1, roles: [], timeout: null });
  const room = () => ({ ...group(), owner_role: 'owner', perms: NO_POWER, roles: [], tab_title: null, pins: {}, voice: {}, holders: {}, roster: [person('pal1', true), ...(at.mine ? [person('ann')] : [])], roster_next: null, shield: null, join: kind === 'public' || at.mine ? null : { pending: at.pending } });
  const kinds = (items) => ({ items, more: false });
  const READS = {
    '/api/me': () => ({ id: `00000000-0000-0000-0000-00000000000${at.me}`, name: at.me === 1 ? 'ann' : 'pal1', renamed_at: null, has_password: true, held: [], oauth_verified: true }),
    '/api/config/turnstile': () => ({ enabled: false, siteKey: null }),
    '/api/groups': () => (kind === 'public' || at.mine ? [group()] : []),
    '/api/groups/trending': () => ({ updated_at: 1, groups: [] }),
    '/api/explore': () => ({ yours: at.mine ? [group()] : [], discover: at.mine ? [] : [{ ...group(), public: true }], groups_per_owner: 2 }),
    '/api/groups/garden': room,
    '/api/groups/garden/messages': () => ({ general: [] }),
    '/api/groups/join/abc': () => ({ group: 'garden', title: 'garden', icon: null, members: 3, auto_approve: auto }),
    '/api/search/all': () => ({ boards: kinds([]), threads: kinds([]), replies: kinds([]), people: kinds([]), groups: kinds([{ ...group(), line: 'soft and green' }]) }),
    '/api/notifications': () => ({ settings: {}, items: [] }),
    '/api/anon-requests': () => ({ requests: [] }),
    '/api/news': () => ({ posts: [] }),
    '/api/people': () => [],
    '/api/feed': () => ({ posts: [] }),
    '/api/boards': () => ({ boards: [], totals: { threads: 0, posts: 0, images: 0, archived: 0 }, at: 1 }),
    '/api/board-threads': () => ({ boards: [] }),
    '/api/me/watches': () => ({ watches: [], away: [] }),
    '/api/following': () => [],
    '/api/dms': () => []
  };
  const joins = (asks) => {
    if (kind === 'public' || at.kind === 'open' || (asks && auto)) at.mine = true;
    else at.pending = true;
  };
  at.lands = () => {
    const [, what] = /(\w+)(\/abc)?$/.exec(at.asked.at(-1));
    if (what === 'leave') Object.assign(at, { mine: false, pending: false });
    else joins(at.asked.at(-1).endsWith('/abc'));
  };
  const answerTo = async (method, path) => {
    const press = method === 'POST' && /^\/api\/groups\/(garden\/(join|leave)|join\/abc)$/.test(path);
    if (press) {
      at.asked.push(path.replace('/api/groups/', ''));
      const end = at.ends.shift();
      if (end && end !== WEB_PAGE) return end;
      if (at.loses !== 'request') at.lands();
      if (end) return end;
      if (at.loses) return new Promise(() => undefined);
      return at.mine || path.endsWith('leave') ? [200, { joined: true }] : [202, { pending: true }];
    }
    if (method !== 'GET' && /\/(mute|favorite)$/.test(path)) return new Promise((done) => (at.held[/(\w+)\/mute$/.exec(path)?.[1] ?? 'star'] = done));
    if (path === '/api/groups/garden') {
      at.reads += 1;
      if (at.readsFail) return [500, { error: 'server trouble' }];
    }
    return path in READS ? [200, READS[path]()] : [404, { error: 'none' }];
  };
  const context = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: height ?? 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: height ?? 800 } }), serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addInitScript((ms) => {
    delete window.SharedWorker;
    delete window.RTCPeerConnection;
    const limit = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (asked) => limit(asked === 20000 ? (window.givenUpMs ?? ms) : asked);
  }, waits);
  await context.routeWebSocket(/.*/, () => undefined);
  const host = new URL(BASE).host;
  await context.route((url) => url.host !== host, (route) => route.abort());
  await context.route(/^https?:\/\/[^/]+\/(api|chat|rt)\//, async (route) => {
    const answer = await answerTo(route.request().method(), new URL(route.request().url()).pathname);
    if (answer === CUT) return route.abort('connectionreset');
    const [status, body] = answer;
    return route.fulfill(answer === WEB_PAGE ? { status, contentType: 'text/html', body } : { status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const press = async (selector) => {
    await page.locator(selector).first().waitFor();
    if (phone) await wait(NEXT_TAP_MS);
    await (phone ? page.locator(selector).first().tap() : page.locator(selector).first().click());
  };
  await page.goto(BASE + place.path);
  const it = {
    at,
    context,
    page,
    press,
    notices: () => page.locator('dialog[open]').filter({ has: page.locator('button', { hasText: /^ok$/ }) }).count(),
    tells: () => page.evaluate((all) => [...document.querySelectorAll(all)].map((box) => box.innerText.replace(/\bok\b\s*$/, '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | '), NOTICES),
    told: async (words, ms = PATIENT_MS) => {
      for (const end = Date.now() + ms; (await it.tells()) !== words && Date.now() < end; ) await wait(50);
      same(await it.tells(), words, 'what is told');
    },
    goes: async (path) => {
      await page.evaluate((path) => {
        history.pushState(null, '', path);
        dispatchEvent(new PopStateEvent('popstate'));
      }, path);
      await page.waitForURL((url) => url.pathname === path.split('?')[0]);
    },
    path: () => new URL(page.url()).pathname
  };
  await place.opens?.(it);
  return it;
}

const CASES = [];
const row = (place, what, how, run) => CASES.push([`${place}: ${what}`, PLACES[place], how, run]);
const lost = (place) => (PLACES[place].leaves ? 'not left' : 'not joined');
const says = (place, asks, why = 'no answer') => `garden · ${PLACES[place].leaves ? 'leave' : asks ? 'ask to join' : 'join'} ${why}`;
const sentOnce = async (it, place) => {
  await it.page.locator(place.busy).first().waitFor({ state: 'attached' });
  await it.page.locator(place.busy).first().evaluate((button) => button.click());
  same(it.at.asked.length, 1, 'what was sent');
};
const closesIt = async (it) => {
  await wait(NEXT_TAP_MS);
  await it.press('#group-action-error-ok');
  await it.page.locator('#group-action-error').waitFor({ state: 'detached' });
};
const goesAway = async (it, place) => {
  if (place.leaves) await it.press('#user-modal-close');
  await it.goes(it.path() === '/people' ? '/groups' : '/people');
};
const isIn = (it, place) => it.page.locator(place.in).first().waitFor({ state: 'attached', timeout: PATIENT_MS });
const PRESSED = Object.keys(PLACES).filter((name) => name !== 'an invite link');
for (const name of PRESSED) {
  const place = PLACES[name];
  row(name, 'no answer and not done: told once, sent once, and it can be pressed again', {}, async (it) => {
    await place.go(it);
    await sentOnce(it, place);
    await it.told(says(name));
    same([await it.notices(), it.at.asked.length], [1, 1], 'how many notices and requests');
    await it.page.locator(place.free).first().waitFor({ state: 'attached' });
    await closesIt(it);
    it.at.loses = '';
    await place.go(it);
    await isIn(it, place);
    same([it.at.asked.length, await it.tells(), it.path()], [2, '', place.to ?? place.path.split('?')[0]], 'sent, told and where after the second press');
  });
  row(name, 'no answer and done: it is shown where it was pressed and nothing is told', { loses: 'answer' }, async (it) => {
    await place.go(it);
    await sentOnce(it, place);
    await isIn(it, place);
    await wait(1200);
    same([it.at.asked.length, await it.tells(), await it.notices(), it.path()], [1, '', 0, place.to ?? place.path.split('?')[0]], 'sent, told and where');
  });
  row(name, 'no answer and the group cannot be read: told without a verdict', { loses: 'answer' }, async (it) => {
    it.at.readsFail = true;
    await place.go(it);
    await it.told(says(name));
    same([await it.notices(), it.at.asked.length], [1, 1], 'how many notices and requests');
  });
  row(name, 'a web page in place of the answer, and done: it is shown where it was pressed and nothing is told', { loses: 'answer', answers: [WEB_PAGE] }, async (it) => {
    await place.go(it);
    await isIn(it, place);
    await wait(800);
    same([it.at.asked.length, await it.tells(), await it.notices()], [1, '', 0], 'sent and told');
  });
  row(name, 'a web page in place of the answer, and the group cannot be read: told without a verdict', { loses: 'answer', answers: [WEB_PAGE] }, async (it) => {
    it.at.readsFail = true;
    await place.go(it);
    await it.told(says(name, false, 'could not reach the server'));
    same([await it.notices(), it.at.asked.length], [1, 1], 'how many notices and requests');
  });
  row(name, 'left before the wait is over, no answer and not done: told once on the page you are on', {}, async (it) => {
    await place.go(it);
    await sentOnce(it, place);
    await goesAway(it, place);
    await it.told(says(name));
    await closesIt(it);
    await wait(800);
    same([it.at.asked.length, await it.tells()], [1, ''], 'sent, and told after ok');
  });
  row(name, 'left before the wait is over, no answer and done: nothing is told', { loses: 'answer' }, async (it) => {
    await place.go(it);
    await goesAway(it, place);
    const path = it.path();
    await wait(GIVEN_UP_MS + 1500);
    same([it.at.asked.length, it.at.reads, await it.tells(), await it.notices(), it.path()], [1, 1, '', 0, path], 'sent, looked up, told and where');
  });
  row(name, 'refused: told at once in the words of the page', { answers: [[403, { error: 'not allowed' }]] }, async (it) => {
    await place.go(it);
    await it.told(`${lost(name)} not allowed`, 1500);
    same([await it.notices(), it.at.asked.length, it.at.reads], [1, 1, 0], 'how many notices, requests and looks');
  });
  if (place.asked)
    row(name, 'an ask without an answer that is in: it is shown as asked and nothing is told', { kind: 'private', loses: 'answer' }, async (it) => {
      await place.go(it);
      await it.page.locator(place.asked).waitFor({ timeout: PATIENT_MS });
      await wait(800);
      same([it.at.asked.length, await it.tells(), await it.page.locator(place.in).count()], [1, '', 0], 'sent, told and shown as in');
    });
}
row('the featured group', 'pressed again after the page was left and opened, no answer and not done: sent once, told once', { waits: 9000 }, async (it) => {
  await PLACES['the featured group'].go(it);
  await it.goes('/people');
  await it.page.locator('#featured-join').waitFor({ state: 'detached' });
  await it.goes('/groups');
  await PLACES['the featured group'].go(it);
  await it.told(says('the featured group'), 14000);
  await closesIt(it);
  await wait(800);
  same([it.at.asked.length, await it.tells()], [1, ''], 'sent, and told after ok');
});
row('the featured group', 'no answer: nothing is told before 20 seconds are over', { waits: 20000 }, async (it) => {
  await PLACES['the featured group'].go(it);
  await wait(18500);
  same(await it.tells(), '', 'what is told after 18.5 seconds');
  await it.told(says('the featured group'));
});
const INVITE = 'an invite link';
const LINK = PLACES[INVITE];
const LATER = [410, { error: 'that invite is used up' }];
for (const [kind, auto] of [['lets you in', true], ['asks', false]]) {
  const shown = auto ? LINK.in : LINK.asked;
  const where = auto ? '/groups/garden' : '/join/abc';
  row(INVITE, `one that ${kind}, no answer and not done: told once, sent once, and it can be pressed again`, { auto }, async (it) => {
    await LINK.go(it);
    await sentOnce(it, LINK);
    await it.told(says(INVITE, !auto));
    same([await it.notices(), it.at.asked.length, it.at.reads], [1, 1, 1], 'how many notices, requests and looks');
    await closesIt(it);
    it.at.loses = '';
    await LINK.go(it);
    await it.page.locator(shown).first().waitFor({ state: 'attached', timeout: PATIENT_MS });
    same([it.at.asked.length, await it.tells(), it.path()], [2, '', where], 'sent, told and where after the second press');
  });
  row(INVITE, `one that ${kind}, no answer and done: it goes on as after an answer and nothing is told`, { auto, loses: 'answer' }, async (it) => {
    await LINK.go(it);
    await sentOnce(it, LINK);
    await it.page.locator(shown).first().waitFor({ state: 'attached', timeout: PATIENT_MS });
    await wait(800);
    same([it.at.asked.length, await it.tells(), await it.notices(), it.path()], [1, '', 0, where], 'sent, told and where');
  });
  row(INVITE, `one that ${kind}, told, then it lands late and spends the invite: a second press shows it and tells no refusal`, { auto }, async (it) => {
    await LINK.go(it);
    await it.told(says(INVITE, !auto));
    await closesIt(it);
    it.at.lands();
    it.at.ends.push(LATER);
    await LINK.go(it);
    await it.page.locator(shown).first().waitFor({ state: 'attached', timeout: PATIENT_MS });
    await wait(800);
    same([it.at.asked.length, await it.tells(), await it.notices(), it.path()], [2, '', 0, where], 'sent, told and where after the second press');
  });
}
row(INVITE, 'an ask is in already and one that lets you in gets no answer: told as a join, the button stays', {}, async (it) => {
  it.at.pending = true;
  await LINK.go(it);
  await it.told(says(INVITE));
  same([await it.page.locator(LINK.free).count(), await it.page.locator(LINK.asked).count()], [1, 0], 'the button and the word sent');
});
row(INVITE, 'told, then a second press on a spent invite you are not in by: the refusal is told', {}, async (it) => {
  await LINK.go(it);
  await it.told(says(INVITE));
  await closesIt(it);
  it.at.ends.push(LATER);
  await LINK.go(it);
  await it.told('that invite is used up');
  same([await it.notices(), it.at.asked.length], [1, 2], 'how many notices and requests');
});
for (const [what, auto] of [['no answer', true], ['one that asks, no answer', false]])
  row(INVITE, `${what} and the group cannot be read: told without a verdict`, { auto, loses: 'answer' }, async (it) => {
    it.at.readsFail = true;
    await LINK.go(it);
    await it.told(says(INVITE, !auto));
    same([await it.notices(), it.at.asked.length, await it.page.locator(LINK.free).count()], [1, 1, 1], 'how many notices, requests and free buttons');
  });
row(INVITE, 'refused: told at once in the words of the page', { answers: [LATER] }, async (it) => {
  await LINK.go(it);
  await it.told('that invite is used up', 1500);
  same([await it.notices(), it.at.asked.length, it.at.reads], [1, 1, 0], 'how many notices, requests and looks');
});
for (const [loses, words] of [['request', says(INVITE)], ['answer', '']])
  row(INVITE, `left before the wait is over, no answer and ${words ? 'not done: told once on the page you are on' : 'done: nothing is told'}`, { loses }, async (it) => {
    await LINK.go(it);
    await goesAway(it, LINK);
    if (!words) await wait(GIVEN_UP_MS + 1500);
    await it.told(words);
    if (words) await closesIt(it);
    await wait(800);
    same([it.at.asked.length, it.at.reads, await it.tells(), it.path()], [1, 1, '', '/people'], 'sent, looked up, told and where at the end');
  });
row(INVITE, 'pressed again after the page was left and opened, no answer and not done: sent once, told once', { waits: 9000 }, async (it) => {
  await LINK.go(it);
  await it.goes('/people');
  await it.page.locator('#join-go').waitFor({ state: 'detached' });
  await it.goes('/join/abc');
  await LINK.go(it);
  await it.told(says(INVITE), 14000);
  await closesIt(it);
  await wait(800);
  same([it.at.asked.length, await it.tells()], [1, ''], 'sent, and told after ok');
});
row(INVITE, 'the page was left and opened, no answer and the group cannot be read: told without a verdict on the page you came back to', { loses: 'answer', waits: 5000 }, async (it) => {
  it.at.readsFail = true;
  await LINK.go(it);
  await it.goes('/people');
  await it.page.locator('#join-go').waitFor({ state: 'detached' });
  await it.goes('/join/abc');
  await it.page.locator('#join-go').waitFor();
  await it.told(says(INVITE));
  same([await it.notices(), it.at.asked.length], [1, 1], 'how many notices and requests');
});
row(INVITE, 'no answer: nothing is told before 20 seconds are over', { waits: 20000 }, async (it) => {
  await LINK.go(it);
  await wait(18500);
  same(await it.tells(), '', 'what is told after 18.5 seconds');
  await it.told(says(INVITE));
});
const leavesPage = async (it, phone) => {
  if (phone) await it.press('#group-drawer-open');
  await it.press('#room-leave');
  await it.press('#room-leave-confirm-yes');
};
CASES.push(['a leave on the page of the group, then a join in the list, both without an answer: the join is shown and nothing is told', { path: '/groups/garden' }, { mine: true, loses: 'answer', waits: 7000 }, async (it, phone) => {
  await leavesPage(it, phone);
  await it.goes('/groups');
  await PLACES['the featured group'].go(it);
  await isIn(it, PLACES['the featured group']);
  await wait(1500);
  same([it.at.asked, it.at.mine, it.path(), await it.tells(), await it.notices()], [['garden/leave', 'garden/join'], true, '/groups/garden', '', 0], 'sent, stored, where and told');
}]);
CASES.push(['a leave on the page of the group, then a join in the list, both without an answer and only the leave done: told once, as a join', { path: '/groups/garden' }, { mine: true, loses: 'answer', waits: 7000 }, async (it, phone) => {
  await leavesPage(it, phone);
  await it.goes('/groups');
  it.at.loses = 'request';
  await PLACES['the featured group'].go(it);
  await it.told(says('the featured group'), 14000);
  await closesIt(it);
  await wait(1500);
  same([it.at.asked, it.at.mine, await it.tells(), await it.notices()], [['garden/leave', 'garden/join'], false, '', 0], 'sent, stored and told');
}]);

CASES.push(['a join on the page of the group, no answer and the group cannot be read: told without a verdict', { path: '/groups/garden' }, { loses: 'answer' }, async (it, phone) => {
  if (phone) await it.press('#group-drawer-open');
  await it.press('#group-join');
  it.at.readsFail = true;
  await it.told('join group no answer');
  same([await it.notices(), it.at.asked], [1, ['garden/join']], 'how many notices and what was sent');
}]);
const NOTICE = '#group-action-error';
const HEARD = async (it) => [await it.tells(), await it.page.locator(`${NOTICE}-icon svg`).count(), await it.page.evaluate((id) => ['labelledby', 'describedby'].map((by) => document.getElementById(document.querySelector(id).getAttribute(`aria-${by}`))?.innerText.trim()).join(' / '), NOTICE)];
for (const [what, end, why] of [
  ['the connection is cut', CUT, 'could not reach the server'],
  ['the server breaks', [500, { error: 'server trouble' }], 'server trouble']
])
  for (const [where, place, name, go] of [
    ['on the page of the group', { path: '/groups/garden' }, 'ask to join', async (it, phone) => {
      if (phone) await it.press('#group-drawer-open');
      await it.press('#group-join');
    }],
    ['by an invite that asks', LINK, 'garden · ask to join', LINK.go]
  ])
    CASES.push([`an ask ${where}, ${what} and the group cannot be read: told by the name of the button over the reason`, place, { kind: 'private', auto: false, answers: [end] }, async (it, phone) => {
      if (place !== LINK) await it.page.locator('#group-room').waitFor();
      it.at.readsFail = true;
      await go(it, phone);
      await it.told(`${name} ${why}`);
      same([await HEARD(it), await it.notices(), it.at.asked.length], [[`${name} ${why}`, 1, `${name} / ${why}`], 1, 1], 'the notice, its mark, its name, how many and what was sent');
    }]);
CASES.push(['a leave on the page of the group, no answer and the group cannot be read: told without a verdict on the page you are on', { path: '/groups/garden' }, { mine: true, loses: 'answer', waits: 5000 }, async (it, phone) => {
  await leavesPage(it, phone);
  it.at.readsFail = true;
  await it.goes('/people');
  await it.told('garden · leave no answer');
  same([await it.notices(), it.at.asked], [1, ['garden/leave']], 'how many notices and what was sent');
}]);
CASES.push(['a leave on the page of the group, left and opened again, no answer and the group cannot be read: told without a verdict on that page', { path: '/groups/garden' }, { mine: true, waits: 7000 }, async (it, phone) => {
  await leavesPage(it, phone);
  await it.goes('/people');
  await it.page.locator('#group-room').waitFor({ state: 'detached' });
  await it.goes('/groups/garden');
  await it.page.locator('#group-room').waitFor();
  it.at.readsFail = true;
  await it.told('leave group no answer', 12000);
  same([await it.notices(), it.at.asked], [1, ['garden/leave']], 'how many notices and what was sent');
}]);

const mixedEnds = async (it, phone, also) => {
  await leavesPage(it, phone);
  await it.goes('/people');
  await it.page.locator('#group-room').waitFor({ state: 'detached' });
  await it.goes('/groups/garden');
  await it.page.locator('#group-room').waitFor();
  await wait(1500);
  if (phone) await it.press('#group-drawer-open');
  await it.page.locator('#channel-mute-general').hover();
  await it.press('#channel-mute-general');
  if (also) await it.press('#group-favorite');
};
const FOLLOWS = [
  ['on the page of the group', '', ['leave group', 'not muted'], ''],
  ['on another page', '/people', ['garden · leave', 'garden · #general not muted'], ''],
  ['three of them', '', ['leave group', 'not muted and not favorited'], 'star']
];
for (const [where, to, [first, second], also] of FOLLOWS)
  CASES.push([`a leave nobody can know the end of and a press that was not done, ${where}: two notices, one after the other`, { path: '/groups/garden' }, { mine: true, waits: 7000 }, async (it, phone) => {
    await mixedEnds(it, phone, also);
    if (to) await it.goes(to);
    it.at.readsFail = true;
    await it.told(`${first} no answer`, 12000);
    it.at.readsFail = false;
    await wait(also ? 4500 : 3500);
    same([await HEARD(it), await it.notices()], [[`${first} no answer`, 1, `${first} / no answer`], 1], 'the first notice, its mark, its name and how many');
    await it.press(`${NOTICE}-ok`);
    await it.told(`${second} no answer`);
    same([await HEARD(it), await it.notices()], [[`${second} no answer`, 1, `${second} / no answer`], 1], 'the second notice, its mark, its name and how many');
    await closesIt(it);
    await wait(500);
    same([await it.tells(), it.at.asked], ['', ['garden/leave']], 'what is told at the end and what was sent');
  }]);
for (const [where, to, first, second] of [
  ['on the page of the group', '', 'not muted', 'not favorited'],
  ['on another page', '/people', 'garden · #general not muted', 'garden · not favorited']
])
  CASES.push([`a mute and a star that were not done, the star ends while the notice of the mute is up, ${where}: the open notice keeps its words, the star is told after it`, { path: '/groups/garden' }, { mine: true, waits: 6000 }, async (it, phone) => {
    if (phone) await it.press('#group-drawer-open');
    await it.page.locator('#channel-mute-general').hover();
    await it.press('#channel-mute-general');
    await wait(2000);
    await it.press('#group-favorite');
    if (to) await it.goes(to);
    await it.told(`${first} no answer`, 12000);
    const open = [`${first} no answer`, 1, `${first} / no answer`];
    same(await HEARD(it), open, 'the notice when it opens, its mark, its name and what it says');
    const node = await it.page.locator(NOTICE).elementHandle();
    await wait(4000);
    same([await HEARD(it), await it.notices(), await node.evaluate((now, id) => now === document.querySelector(id), NOTICE)], [open, 1, true], 'the open notice once the star has ended');
    await it.press(`${NOTICE}-ok`);
    await it.told(`${second} no answer`);
    same([await HEARD(it), await it.notices()], [[`${second} no answer`, 1, `${second} / no answer`], 1], 'the second notice, its mark, its name and how many');
    await closesIt(it);
    await wait(500);
    same(await it.tells(), '', 'what is told at the end');
  }]);

const BROKE = [500, { error: 'server trouble' }];
const until = async (came, what) => {
  for (const end = Date.now() + PATIENT_MS; !(await came()); await wait(10)) if (Date.now() > end) throw new Error(`${what} never came`);
};
const mutes = async (it, name) => {
  await it.page.locator(`#channel-mute-${name}`).hover();
  await it.press(`#channel-mute-${name}`);
  await until(() => it.at.held[name], `the mute of ${name}`);
};
const GATHER_MS = 300;
const STRETCHED_MS = 1500;
const stretches = (it) =>
  it.page.evaluate(
    ([usual, longer]) => {
      const real = window.setTimeout.bind(window);
      window.setTimeout = (run, ms, ...rest) => real(run, ms === usual ? longer : ms, ...rest);
    },
    [GATHER_MS, STRETCHED_MS]
  );
const watches = (it) =>
  it.page.evaluate((id) => {
    window.noticed = [];
    new MutationObserver(() => {
      const words = document.querySelector(id)?.innerText.replace(/\s+/g, ' ').replace(/ ok $|ok$/, '').trim() ?? '';
      if (words !== (window.noticed.at(-1)?.words ?? '')) window.noticed.push({ words, at: Date.now() });
    }).observe(document, { childList: true, subtree: true, characterData: true });
  }, NOTICE);
const noticed = (it) => it.page.evaluate(() => window.noticed);
const breaks = async (it, name) => {
  const { reads } = it.at;
  it.at.held[name](BROKE);
  await until(() => it.at.reads > reads, `the look after ${name}`);
};
for (const [where, to, both] of [
  ['on the page of the group', '', 'not muted and not favorited'],
  ['on another page', '/people', 'garden · #general not muted and not favorited']
])
  CASES.push([`a mute and a star that end less than 300 ms apart, ${where}: one notice for both, not before the 300 ms are over, and it keeps its words`, { path: '/groups/garden' }, { mine: true, waits: 20000 }, async (it, phone) => {
    if (phone) await it.press('#group-drawer-open');
    await mutes(it, 'general');
    await it.press('#group-favorite');
    await until(() => it.at.held.star, 'the star');
    if (to) await it.goes(to);
    await wait(500);
    await watches(it);
    await stretches(it);
    const since = Date.now();
    await breaks(it, 'general');
    await wait(60);
    it.at.held.star(BROKE);
    await it.told(`${both} server trouble`);
    const open = [`${both} server trouble`, 1, `${both} / server trouble`];
    const [first] = await noticed(it);
    same([await HEARD(it), await it.notices(), first.at - since >= STRETCHED_MS], [open, 1, true], `the notice, how many, and whether it waited (${first.at - since} ms)`);
    await wait(1500);
    same([await HEARD(it), (await noticed(it)).length], [open, 1], 'the notice later and how often its words changed');
    await closesIt(it);
    await wait(STRETCHED_MS + 500);
    same([await it.tells(), (await noticed(it)).map(({ words }) => words)], ['', [`${both} server trouble`, '']], 'what is told at the end and what was told in all');
  }]);
CASES.push(['a leave without an answer and a mute that was not done, less than 300 ms apart: two notices, one after the other', { path: '/groups/garden' }, { mine: true, waits: 20000 }, async (it, phone) => {
  if (phone) await it.press('#group-drawer-open');
  await mutes(it, 'general');
  await it.page.evaluate((ms) => (window.givenUpMs = ms), GIVEN_UP_MS);
  await it.press('#room-leave');
  await it.press('#room-leave-confirm-yes');
  await until(() => it.at.asked.length, 'the leave');
  await it.goes('/people');
  await stretches(it);
  const { reads } = it.at;
  await until(() => it.at.reads > reads, 'the look after the leave');
  const since = Date.now();
  await breaks(it, 'general');
  same(Date.now() - since < STRETCHED_MS, true, `both ended in time (${Date.now() - since} ms)`);
  for (const [name, why] of [['garden · leave', 'no answer'], ['garden · #general not muted', 'server trouble']]) {
    await it.told(`${name} ${why}`);
    same([await HEARD(it), await it.notices()], [[`${name} ${why}`, 1, `${name} / ${why}`], 1], 'the notice, its mark, its name and how many');
    await wait(NEXT_TAP_MS);
    await it.press(`${NOTICE}-ok`);
  }
  await it.told('');
  await wait(STRETCHED_MS + 500);
  same([await it.tells(), it.at.asked], ['', ['garden/leave']], 'what is told at the end and what was sent');
}]);
CASES.push(['the own error of the page, a newer one while it is up: the first keeps its words, the second comes after ok', { path: '/groups/garden' }, { mine: true, music: true, waits: 20000 }, async (it, phone) => {
  if (phone) await it.press('#group-drawer-open');
  await mutes(it, 'general');
  await mutes(it, 'music');
  await watches(it);
  it.at.held.general([403, { error: 'not allowed' }]);
  await it.told('not allowed');
  const first = await HEARD(it);
  same(first[2].split(' / ')[0], 'not allowed', 'the name of the first notice');
  it.at.held.music([404, { error: 'no such channel' }]);
  await wait(1200);
  same([await HEARD(it), await it.notices()], [first, 1], 'the open notice once the second one is refused');
  await it.press(`${NOTICE}-ok`);
  await it.told('no such channel');
  same([(await HEARD(it))[2].split(' / ')[0], await it.notices()], ['no such channel', 1], 'the name of the second notice and how many');
  await closesIt(it);
  await wait(800);
  same([await it.tells(), (await noticed(it)).map(({ words }) => words).filter(Boolean)], ['', ['not allowed', 'no such channel']], 'what is told at the end and what was told in all');
}]);
CASES.push(['three presses whose errors come one after the other once all are pressed: the first keeps its words, after ok only the newest, then nothing', { path: '/groups/garden' }, { mine: true, music: 'and art', waits: 20000 }, async (it, phone) => {
  if (phone) await it.press('#group-drawer-open');
  for (const name of ['general', 'music', 'art']) await mutes(it, name);
  await watches(it);
  const gone = (name) => it.page.waitForResponse((res) => res.url().endsWith(`/${name}/mute`));
  it.at.held.general([403, { error: 'not allowed' }]);
  await it.told('not allowed');
  const first = await HEARD(it);
  for (const [name, error] of [['music', 'no such channel'], ['art', 'channel is locked']]) {
    const came = gone(name);
    it.at.held[name]([404, { error }]);
    await came;
    await wait(300);
    same([await HEARD(it), await it.notices()], [first, 1], `the open notice once ${name} is refused`);
  }
  await it.press(`${NOTICE}-ok`);
  await it.told('channel is locked');
  same([(await HEARD(it))[2].split(' / ')[0], await it.notices()], ['channel is locked', 1], 'the name of the second notice and how many');
  await closesIt(it);
  await wait(800);
  same([await it.tells(), (await noticed(it)).map(({ words }) => words).filter(Boolean)], ['', ['not allowed', 'channel is locked']], 'what is told at the end and what was told in all');
}]);
CASES.push(['a mute that was not done and another account within 300 ms: nothing is told, not even for a moment', { path: '/groups/garden' }, { mine: true, waits: 20000 }, async (it, phone) => {
  if (phone) await it.press('#group-drawer-open');
  await mutes(it, 'general');
  await it.goes('/people');
  await wait(500);
  await watches(it);
  await stretches(it);
  const since = Date.now();
  await breaks(it, 'general');
  it.at.me = 2;
  const asked = it.page.waitForResponse((res) => new URL(res.url()).pathname === '/api/me');
  await it.page.evaluate(() => {
    const [came, gone] = (localStorage.getItem('login-mark') ?? '0 0').split(' ');
    const mark = `${Date.now()}.other ${gone ?? came}`;
    localStorage.setItem('login-mark', mark);
    dispatchEvent(new StorageEvent('storage', { key: 'login-mark', newValue: mark }));
  });
  await asked;
  same(Date.now() - since < STRETCHED_MS, true, `the account changed in time (${Date.now() - since} ms)`);
  await wait(STRETCHED_MS + 500);
  same([await noticed(it), await it.tells()], [[], ''], 'what was told');
}]);

const run = async () => {
  const playwright = require('./browser');
  let failed = 0;
  for (const engine of ENGINES) {
    const browser = await playwright[engine].launch();
    try {
      const jobs = CASES.filter(([name]) => ONLY.test(name)).flatMap((one) => ['phone', 'computer'].filter((size) => (one[1].only ?? size) === size).map((size) => [size === 'phone', one]));
      if (!jobs.length) failed += 1;
      await Promise.all(
        Array.from({ length: LANES }, async () => {
          for (let job = jobs.shift(); job; job = jobs.shift()) {
            const [phone, [name, place, how, check]] = job;
            const at = `${engine}-${phone ? 390 : 1280}: ${name}`;
            const start = Date.now();
            let it;
            let why = '';
            try {
              it = await open(browser, phone, place, how);
              await check(it, phone);
            } catch (e) {
              failed += 1;
              why = `: ${e.message.split('\n')[0]}`;
            } finally {
              await it?.context.close();
            }
            console.log(`${why ? 'FAIL' : 'PASS'}  ${at}${why}  ${Date.now() - start} ms`);
          }
        })
      );
    } finally {
      await browser.close();
    }
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
};
if (require.main === module) run();
module.exports = { open, PLACES };
