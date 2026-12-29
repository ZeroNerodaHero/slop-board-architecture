const { expect, runAll, tooSlow, until, wait, wordsOf } = require('./about-mock');

const REST = ' and we go to the sea at ten';
const LINE = 'we all go to the sea  ok';
const DELAY = { delay: 110 };
const SEARCH = '#friends-search';
const CHAT = '#friend-chat-text';

const same = (got, wanted, what) => expect(JSON.stringify(got) === JSON.stringify(wanted), `${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
const box = ({ tab }) => tab.locator('#about-block-modal [contenteditable="true"]');
const boxWords = async (at) => (await box(at).innerText()).replace(/\u00a0/g, ' ').trim();
const shut = async (at) => {
  await at.press('#about-modal-close');
  await at.tab.locator('#about-block-modal').waitFor({ state: 'detached' });
};
const focus = ({ tab }) => tab.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
const inNotice = ({ tab }, id) => tab.evaluate((one) => document.getElementById(one)?.contains(document.activeElement) === true, id);
const saveByKeys = async ({ tab }) => {
  const mac = await tab.evaluate(() => /mac|iphone/i.test(navigator.userAgentData?.platform || `${navigator.platform} ${navigator.userAgent}`));
  await tab.keyboard.press(mac ? 'Meta+s' : 'Control+s');
};
const go = ({ tab }, path) =>
  tab.evaluate((to) => {
    history.pushState(null, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);

const otherTypes = async (at, words) => {
  const other = await at.device();
  await other.edit();
  await other.write(words);
  await until(() => wordsOf(at.api.draft)?.includes(words), 'the other device saves');
};

const isGiven = async (at, own, theirs) => {
  await at.notice.waitFor();
  await until(async () => (await at.shows()).includes(theirs.trim()), 'the newer draft is on the grid');
  await wait(1200);
  expect(await at.notice.count(), 'the notice is gone unread');
  expect(wordsOf(at.api.draft).includes(theirs), `the newer draft is lost: ${wordsOf(at.api.draft)}`);
  await at.press('#about-newer-draft-ok');
  await at.notice.waitFor({ state: 'detached' });
  await wait(400);
  await at.press('#about-undo');
  await until(() => wordsOf(at.api.draft) === own, `undo saves the own words, the draft is ${wordsOf(at.api.draft)}`);
  await wait(400);
  await at.press('#about-redo');
  await until(() => wordsOf(at.api.draft).includes(theirs), 'redo brings the newer draft');
};

const sentence = ({ pause, first }) => async (at) => {
  const { api, tab } = at;
  if (first === 'other') await Promise.all([at.edit(), wait(0)]);
  else await at.edit();
  if (first === 'own') {
    await at.write(' first words');
    await until(() => wordsOf(api.draft).includes('first words'), 'the first words are saved');
    await otherTypes(at, ' THEIRS');
    await tab.keyboard.type(' more', DELAY);
  } else {
    await otherTypes(at, ' THEIRS');
    await at.write(' first words');
  }
  await wait(pause);
  await tab.keyboard.type(REST, DELAY);
  await wait(1500);
  const own = `old words first words${first === 'own' ? ' more' : ''}${REST}`;
  same([await boxWords(at), await at.notice.count(), await tab.evaluate(() => document.activeElement?.isContentEditable)], [own, 0, true], 'the block, notices and the cursor');
  expect(wordsOf(api.draft).includes('THEIRS'), `the newer draft is lost: ${wordsOf(api.draft)}`);
  await shut(at);
  await isGiven(at, `${own}|second`, ' THEIRS');
};

const openChat = async (at) => {
  const { tab } = at;
  const size = tab.viewportSize();
  if (at.phone) await tab.setViewportSize({ width: size.height, height: size.width });
  if (at.phone) await wait(700);
  await tab.locator('#user-panel').waitFor({ state: 'attached' });
  await tab.keyboard.press('Tab');
  await tab.locator('#you').focus();
  await wait(300);
  await tab.locator('#friend-chat-pal').first().focus();
  await tab.keyboard.press('Enter');
  await tab.locator(CHAT).waitFor();
  await wait(300);
  if (at.phone) await tab.setViewportSize(size);
  await wait(700);
};
const openSettings = async ({ tab }) => {
  await tab.keyboard.press('Tab');
  await tab.locator('#you').focus();
  await wait(300);
  await tab.locator('#settings').first().focus();
  await tab.keyboard.press('Enter');
  await tab.locator('#tab-security').click();
  await tab.locator('#sec-new').waitFor();
  await wait(500);
};
const openProfile = async (at, field = '#profile-bio:not([disabled])') => {
  const { tab, press, phone } = at;
  if (await tab.locator('#profile-bio').count()) return;
  if (phone) {
    await press('#user-drawer-open');
    await wait(600);
    await press('#settings');
    await wait(500);
  } else {
    await tab.keyboard.press('Tab');
    await tab.locator('#you').focus();
    await wait(300);
    await tab.locator('#settings').first().focus();
    await tab.keyboard.press('Enter');
  }
  if (!(await tab.locator('#profile-bio').count())) await press('#tab-profile');
  await tab.locator(field).waitFor();
  await wait(500);
};
const openLinks = async (at) => {
  await openProfile(at);
  if (await at.tab.locator('#socials-url-0').count()) return;
  await at.press('#socials-edit');
  await at.press('#socials-add-github');
  await at.tab.locator('#socials-url-0').waitFor();
};
const withHeading = async (at) => {
  const { blocks } = at.api.draft;
  blocks.push({ ...blocks[0], id: 'held9', kind: 'heading', title: 'my page', md: '', row: 11 });
  await at.reload();
  await at.tab.locator('#about-edit:not([disabled])').waitFor();
  await wait(700);
};
const editing = async (at) => {
  if (!(await at.tab.locator('#about-undo').count())) await at.edit();
};
const openBlock = (id) => async (at) => {
  const { tab } = at;
  await editing(at);
  await at.press(`[data-block="${id}"] > [role=button]`);
  await tab.locator('#about-block-modal').waitFor();
  await wait(700);
};
const openClub = async (at) => {
  await clubAnswers(at);
  await go(at, '/groups/club');
};
const BOARD = { slug: 'random', title: 'random', hue: 210, slots: 100, threads: 1, posts: 1, images: 0, archived: 0, postMax: 2000 };
const openThread = async (at) => {
  const { tab } = at;
  const posts = [{ id: 1, text: 'a first line', at: 1765000000000, op: true, images: [], audio: null, file: null, reply: null }];
  await tab.route(/\/api\/boards(\/|$)/, (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/boards') return json(route, { boards: [BOARD], totals: BOARD, at: 1 });
    if (p.endsWith('/mine')) return json(route, { postIds: [] });
    if (/\/threads\/[^/]+$/.test(p)) return json(route, { board: BOARD, thread: { subject: 'a thread', archived: false, closed: false, posts, hasMoreAfter: false } });
    return json(route, { board: BOARD, threads: [], next: null });
  });
  await go(at, '/board/random/one');
};
const openDrawer = async (at) => {
  await at.press('#user-drawer-open');
  await wait(700);
};
const FIELDS = {
  drawer: { sel: SEARCH, open: openDrawer },
  comment: { sel: '#reply-text', open: openThread },
  room: { sel: '#group-search', open: openClub },
  window: { sel: '#sec-new', open: openSettings },
  search: { sel: SEARCH, open: async () => undefined },
  chat: { sel: CHAT, open: openChat },
  text: { sel: '#about-modal-ink-held1-md', open: openBlock('held1') },
  title: { sel: '#about-modal-ink-held9-title', first: withHeading, open: openBlock('held9') },
  link: { sel: '#about-set-href', open: openBlock('held1') },
  bio: { sel: '#profile-bio', open: openProfile },
  name: { sel: '#profile-new-name', open: openProfile },
  url: { sel: '#socials-url-0', open: openLinks },
  password: { sel: '#profile-rename-password', open: async () => undefined }
};
const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }).catch(() => undefined);
const DOWN = { error: 'down for a moment' };
const VPN = { error: 'turn off your vpn to post. you can still read.', code: 'vpn' };
const FULL = { error: 'this channel is full' };
const refused = async ({ tab }, url, method = 'PUT', body = DOWN) => {
  let let_;
  let asked = false;
  const got = [];
  const held = new Promise((done) => (let_ = done));
  await tab.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    asked = true;
    got.push(route.request());
    await held;
    await (body ? json(route, body, body === DOWN ? 503 : 403) : route.abort().catch(() => undefined));
  });
  return { let_, got, out: () => until(() => asked, 'the press is out') };
};
const startsBio = async (at, answer) => {
  const { let_, out, got } = await refused(at, '**/api/users/ann', 'PUT', answer);
  at.bios = got;
  await openProfile(at);
  await at.press('#profile-bio');
  await at.tab.keyboard.type('one day', DELAY);
  await out();
  return let_;
};
const DOT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SHIELD = { enabled: { keys: true, dms: true, media: false, groups: false, unfurl: false, passkeys: true, link: true, optin: true }, allowed: true, rp_id: 'localhost', moderation_keys: [], limits: {} };
const asked = async ({ tab, reload }) => {
  const from = { name: 'pal', avatar: null, verified: true };
  await tab.route('**/api/notifications', (route) => json(route, { settings: {}, items: [{ id: 9, kind: 'friend_ask', name: 'pal', actor: 'pal', verified: true, avatar: null, at: Date.now() - 60000, read: false, text: 'ask1', session: null }] }));
  await tab.route('**/api/anon-requests', (route) => json(route, { requests: [{ id: 'ask1', board: 'random', slug: 'hello', postId: 7, status: 'pending', incoming: true, from }] }));
  await reload();
  await tab.locator('#notifications').waitFor();
  await wait(700);
};
const GROUP = {
  name: 'club', slug: 'club', title: 'club', tag: 100, badge: 'club', color: '#4f8bff', text_color: null, about: 'words', icon: null, banner: null, public: true, members: 1, mine: true, made_by: 'ann', created_at: 1, score: 1, muted: [],
  channels: [{ name: 'general', about: 'talk', home: true, can_delete: false, can_edit: true }, { name: 'talk', kind: 'voice', about: '', home: false, can_delete: true, can_edit: true }]
};
const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true };
const ROOM = { ...GROUP, owner: true, owner_role: 'owner', perms: PERMS, roles: [], favorite: false, tab_title: null, pins: {}, voice: {}, roster: [{ name: 'ann', owner: true, avatar: null, joined: 1700000000000, roles: [], timeout: null }], roster_next: null, holders: {}, ban_count: 0, shield: null, join: null };
const clubAnswers = async ({ tab }) => {
  await tab.route(/\/api\/groups\/club([/?]|$)/, (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === '/api/groups/club') return json(route, ROOM);
    if (p.endsWith('/messages')) return json(route, { general: [] });
    if (p.endsWith('/members')) return json(route, { members: ROOM.roster, next: null });
    if (p.endsWith('/emotes')) return json(route, { emotes: [], max: 50, manage: true });
    return json(route, null, 404);
  });
};
const LANDS = {
  newer: {
    id: 'about-newer-draft',
    lands: async (at) => {
      await at.edit();
      const let_ = at.holdRead();
      at.elsewhere('old words THEIRS', 'second');
      await at.write(' mine');
      await shut(at);
      await until(() => at.api.log.includes('save 409'), 'the save is refused');
      return let_;
    }
  },
  unsent: {
    id: 'about-unsent-notice',
    lands: async (at) => {
      const { api, tab } = at;
      await at.edit();
      const let_ = at.hold('publishes');
      api.publish = 'down';
      await at.press('#about-done');
      await until(() => api.sent > 0, 'the publish is out');
      await go(at, '/no-such-page');
      await tab.locator('#profile-page').waitFor({ state: 'detached' });
      await go(at, new URL(at.home).pathname);
      await tab.locator('#about-edit:not([disabled])').waitFor();
      await wait(500);
      return let_;
    }
  },
  reason: {
    id: 'about-status-notice',
    lands: async (at) => {
      await at.edit();
      const let_ = at.hold('publishes');
      at.api.publish = 'down';
      await at.press('#about-done');
      await until(() => at.api.sent > 0, 'the publish is out');
      return let_;
    }
  },
  preset: {
    id: 'about-preset-error',
    lands: async (at) => {
      const { let_, out } = await refused(at, '**/about-blocks/presets/1');
      await editing(at);
      await at.press('#about-save-preset');
      await at.press('#about-save-preset-1');
      await out();
      return let_;
    }
  },
  status: {
    id: 'profile-status-error',
    lands: async (at) => {
      const { let_, out } = await refused(at, '**/api/users/ann/presence');
      await at.press('#profile-picture');
      await at.press('#profile-status-dnd');
      await out();
      return let_;
    }
  },
  picture: {
    id: 'friend-chat-picture-error',
    lands: async (at) => {
      const { let_, out } = await refused(at, /\/api\/[^?]*(images|pictures|media)[^?]*\?(.*&)?kind=dm/, 'POST');
      await openChat(at);
      await at.tab.locator('#friend-chat-picture-file').setInputFiles({ name: 'sea.png', mimeType: 'image/png', buffer: DOT });
      await out();
      return let_;
    }
  },
  vpn: {
    id: 'vpn',
    lands: async (at) => {
      const { let_, out } = await refused(at, '**/api/dm/pal', 'POST', VPN);
      await openChat(at);
      await at.tab.locator(CHAT).click();
      await at.tab.keyboard.type('hello');
      await at.tab.keyboard.press('Enter');
      await out();
      return let_;
    }
  },
  offline: {
    id: 'offline',
    lands: async (at) => {
      const { let_, out } = await refused(at, /\/assets\/UserModal-[^/]*\.js/, 'GET', null);
      await at.reload();
      await at.tab.locator('#you').waitFor();
      await at.tab.keyboard.press('Tab');
      await at.tab.locator('#you').focus();
      await wait(300);
      await at.tab.locator('#settings').first().focus();
      await at.tab.keyboard.press('Enter');
      await out();
      return async () => {
        await at.tab.route(/\/assets\//, (route) => route.abort().catch(() => undefined));
        let_();
      };
    }
  },
  call: {
    id: 'voice-fail',
    lands: async (at) => {
      const { tab } = at;
      await clubAnswers(at);
      const { let_, out } = await refused(at, /\/api\/groups\/club\/voice\//, 'POST', FULL);
      await go(at, '/groups/club');
      await tab.locator('#group-voice-talk').first().click();
      await tab.locator('#voice-room-join').click();
      await out();
      return let_;
    }
  },
  bio: { id: 'profile-bio-status-dialog', lands: (at) => startsBio(at) },
  left: {
    id: 'profile-bio-status-dialog',
    lands: async (at) => {
      const let_ = await startsBio(at);
      await (at.phone ? at.tab.goBack() : at.tab.keyboard.press('Escape'));
      await at.tab.locator('#profile-bio').waitFor({ state: 'detached', timeout: 3000 });
      return let_;
    }
  },
  follow: {
    id: 'friends-note',
    lands: async (at) => {
      const { let_, out } = await refused(at, '**/api/users/pal/unfollow', 'POST');
      await at.press(SEARCH);
      await wait(500);
      await at.press('#friend-unfollow-pal');
      await out();
      return let_;
    }
  },
  cut: { id: 'profile-bio-status-dialog', lands: (at) => startsBio(at, null) },
  bioLeft: {
    id: 'profile-bio-status-dialog',
    lands: async (at) => {
      const { let_, out } = await refused(at, '**/api/users/ann');
      await openProfile(at);
      await at.press('#profile-bio');
      await at.tab.keyboard.type('one day', DELAY);
      await at.tab.locator('label:has(#presence-online) input').focus();
      await out();
      return let_;
    }
  },
  unlock: {
    id: 'shield-unlock-sheet',
    lands: async (at) => {
      const { tab } = at;
      const let_ = at.hold('shield');
      const held = at.api.shield;
      await tab.route('**/api/dm/pal', (route) => json(route, { name: 'pal', friends: true, lines: [], shield: { on: true, by: 'pal', at: 1, pending: null } }));
      await tab.route('**/api/shield/**', async (route) => {
        await held;
        return json(route, route.request().url().endsWith('/config') ? SHIELD : { passkeys: [], key: { kid: 'A'.repeat(22), created_ms: 1 }, history: [], logins: 2 });
      });
      await at.reload();
      await openChat(at);
      return let_;
    }
  },
  presence: {
    id: 'presence-note-dialog',
    lands: async (at) => {
      const { let_, out } = await refused(at, '**/api/users/ann/presence');
      await openProfile(at);
      await at.press('label:has(#presence-dnd)');
      await out();
      return let_;
    }
  },
  elsewhere: {
    id: 'presence-note-dialog',
    lands: async (at) => {
      const let_ = await LANDS.status.lands(at);
      await openProfile(at);
      return let_;
    }
  },
  rename: {
    id: 'profile-rename-status-dialog',
    lands: async (at) => {
      const { let_, out } = await refused(at, '**/api/name', 'POST');
      await at.tab.route('**/api/me', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...at.api.who, renamed_at: null, has_password: false, held: [], oauth_verified: true }) }));
      await at.reload();
      await at.tab.locator('#about-edit:not([disabled])').waitFor();
      await wait(700);
      await openProfile(at);
      await at.press('#profile-new-name');
      await at.tab.keyboard.press('ControlOrMeta+a');
      await at.tab.keyboard.type('annie');
      await at.press('#profile-rename');
      await out();
      return let_;
    }
  },
  confirm: {
    id: 'profile-rename-confirm-error-dialog',
    lands: async (at) => {
      const { let_, out } = await refused(at, '**/api/name', 'POST');
      await openProfile(at);
      await at.press('#profile-new-name');
      await at.tab.keyboard.press('ControlOrMeta+a');
      await at.tab.keyboard.type('annie');
      await at.press('#profile-rename');
      await at.press('#profile-rename-password');
      await at.tab.keyboard.type('made up words');
      await at.press('#profile-rename-confirm-yes');
      await out();
      return let_;
    }
  },
  avatar: {
    id: 'profile-avatar-status-dialog',
    lands: async (at) => {
      await at.tab.route('**/api/users/ann/avatar/use', (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 200, contentType: 'application/json', body: '{"avatar":5,"custom_avatar":5}' }) : route.fallback()));
      const { let_, out } = await refused(at, '**/api/users/ann/avatar/use');
      await openProfile(at);
      await at.press('#profile-avatar-open');
      await at.press('label:has(#avatar-dialog-generated)');
      await at.press('#avatar-dialog-save');
      await out();
      await at.tab.locator('#avatar-dialog-cancel:not([disabled])').waitFor();
      await at.press('#avatar-dialog-cancel');
      await at.tab.locator('#avatar-dialog').waitFor({ state: 'detached' });
      return let_;
    }
  },
  links: {
    id: 'socials-status-dialog',
    lands: async (at) => {
      const { let_, out } = await refused(at, '**/api/users/ann/socials');
      await openLinks(at);
      await at.press('#socials-url-0');
      await at.tab.keyboard.type('github.com/ann');
      await at.press('#socials-save');
      await out();
      return let_;
    }
  }
};
const shutsSettings = async ({ tab, press, phone }) => {
  if (phone) await press('#user-modal-close');
  else for (let n = 0; n < 3 && (await tab.locator('#user-modal').count()); n += 1, await wait(300)) await tab.keyboard.press('Escape');
  await tab.locator('#user-modal').waitFor({ state: 'detached', timeout: 3000 });
  await wait(300);
  if (phone && (await tab.locator('[data-drawer-open]').count())) await tab.goBack();
  await wait(500);
};
const LATE = { links: 'links', rename: 'username', presence: 'presence', avatar: 'picture' };
for (const [what, save] of Object.entries(LATE))
  LANDS[`${what}Left`] = {
    id: `${save}-refused-dialog`,
    lands: async (at) => {
      const land = await LANDS[what].lands(at);
      await shutsSettings(at);
      return land;
    }
  };
const valueOf = ({ tab }, sel) => tab.locator(sel).first().evaluate((el) => (el.value ?? el.innerText).replace(/\u200b|\n/g, '').replace(/\u00a0/g, ' '));

LANDS.bioShut = {
  id: LANDS.bio.id,
  lands: async (at) => {
    const land = await LANDS.bio.lands(at);
    await shutsSettings(at);
    return land;
  }
};

const typesIn = (field, what, type) => async (at) => {
  const { sel, first, open } = FIELDS[field];
  const { id, lands } = LANDS[what];
  const { tab } = at;
  await first?.(at);
  const land = await lands(at);
  await open(at);
  await tab.locator(sel).first().click();
  await until(async () => `#${await focus(at)}` === sel, 'the cursor is in the field');
  await tab.keyboard.press('ControlOrMeta+a');
  await type(at, land, sel);
  const notice = tab.locator(`#${id}`);
  await notice.waitFor({ timeout: 3000 }).catch(() => undefined);
  return { notice, id, sel };
};
const wholeLine = async ({ tab }, land) => {
  await tab.keyboard.type(LINE.slice(0, 5), DELAY);
  setTimeout(land, 130);
  await tab.keyboard.type(LINE.slice(5), DELAY);
};
const stays = async (at, { notice, id, sel }, line = LINE) => {
  await wait(700);
  same([await valueOf(at, sel), await notice.count(), `#${await focus(at)}`], [line, 1, sel], 'the words, the notice and the cursor');
  const said = await at.tab.evaluate(() => [...document.querySelectorAll('[role=alert]')].map((el) => el.textContent).join(' '));
  expect(/newer draft|not published|not saved|did not go up|down for a moment|unlock private|vpn detected|offline|failed to join/.test(said), `a screen reader hears nothing of ${id}: ${said}`);
};

const CLOSERS = { 'shield-unlock-sheet': '#shield-sheet-close', 'voice-fail': '#voice-fail-close', offline: '#offline-close' };
const typing = (field, what) => async (at) => {
  const up = await typesIn(field, what, wholeLine)(at);
  await stays(at, up);
  await at.shot(at.tab, 'typed');
  await at.press(CLOSERS[up.id] ?? `#${up.id}-ok`);
  await up.notice.waitFor({ state: 'detached' });
  same([await valueOf(at, up.sel), `#${await focus(at)}`], [LINE, up.sel], 'the words and the cursor after ok');
  await at.tab.keyboard.type(' go');
  same(await valueOf(at, up.sel), `${LINE} go`, 'typing goes on after ok');
};
const composing = (field, what) => async (at) => {
  const up = await typesIn(field, what, async ({ tab, context }, land) => {
    const cdp = await context.newCDPSession(tab);
    const step = (text) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    await step('に');
    await wait(150);
    land();
    for (const text of ['にほ', 'にほん', 'にほんご']) {
      await wait(300);
      await step(text);
    }
    await cdp.send('Input.insertText', { text: '日本語' });
  })(at);
  await stays(at, up, '日本語');
};
const atRest = (what) => async (at) => {
  const { id, lands } = LANDS[what];
  const { tab } = at;
  const land = await lands(at);
  await wait(400);
  const before = await focus(at);
  land();
  const notice = tab.locator(`#${id}`);
  await notice.waitFor();
  await until(async () => (await focus(at)) === `${id}-ok`, 'the notice has the focus');
  await wait(700);
  await tab.keyboard.press('Enter');
  await notice.waitFor({ state: 'detached', timeout: 3000 });
  await wait(300);
  same(await focus(at), before, 'the focus after ok');
};
const closes = (how) => async (at) => {
  const up = await typesIn('chat', 'newer', wholeLine)(at);
  const { tab } = at;
  await tab.keyboard.press('Escape');
  await wait(300);
  same([await up.notice.count(), await tab.locator(CHAT).count(), await valueOf(at, CHAT)], [1, 1, LINE], 'the notice, the chat and its words after an escape right behind a letter');
  if (how === 'rest') {
    await tab.locator(CHAT).focus().catch(() => undefined);
    await wait(700);
    await tab.keyboard.press('Escape');
  } else {
    expect(await inNotice(at, up.id), 'the notice has the focus once the typing is over');
    await wait(700);
    await tab.keyboard.press(how);
  }
  await up.notice.waitFor({ state: 'detached', timeout: 3000 });
  await wait(300);
  same([await tab.locator(CHAT).count(), await valueOf(at, CHAT), `#${await focus(at)}`], [1, LINE, CHAT], 'the chat, its words and the cursor');
};

const pressedBeside = async (at) => {
  const up = await typesIn('chat', 'newer', wholeLine)(at);
  const { tab, phone } = at;
  await stays(at, up);
  await (phone ? tab.touchscreen.tap(195, 60) : tab.mouse.click(300, 60));
  await up.notice.waitFor({ state: 'detached', timeout: 3000 });
  await wait(300);
  same([await tab.locator(CHAT).count(), await valueOf(at, CHAT), `#${await focus(at)}`], [1, LINE, CHAT], 'the chat, its words and the cursor');
  await tab.keyboard.type(' go');
  same(await valueOf(at, CHAT), `${LINE} go`, 'typing goes on');
};
const leftField = async (at) => {
  const up = await typesIn('chat', 'newer', wholeLine)(at);
  await stays(at, up);
  await at.tab.evaluate(() => document.activeElement.blur());
  await until(() => inNotice(at, up.id), 'the notice takes the focus');
  await at.tab.keyboard.press('Enter');
  await up.notice.waitFor({ state: 'detached', timeout: 3000 });
  same([await at.tab.locator(CHAT).count(), await valueOf(at, CHAT)], [1, LINE], 'the chat and its words');
};

const pictureAtRest = async (at) => {
  const { tab } = at;
  const land = await LANDS.picture.lands(at);
  await tab.evaluate(() => document.activeElement?.blur());
  land();
  await tab.locator('#friend-chat-picture-error').waitFor();
  await until(async () => (await focus(at)) === 'friend-chat-picture-error-ok', 'the notice has the focus');
  await wait(700);
  await tab.keyboard.press('Enter');
  await tab.locator('#friend-chat-picture-error').waitFor({ state: 'detached', timeout: 3000 });
};
const vpnAtOnce = async (at) => {
  const land = await LANDS.vpn.lands(at);
  land();
  await until(async () => (await focus(at)) === 'vpn-ok', 'the answer to the message has the focus');
};
const sentLate = async (at) => {
  const { tab } = at;
  let land;
  const held = new Promise((done) => (land = done));
  await tab.route('**/api/dm/pal', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await held;
    await json(route, { id: 2, from: 'ann', to: 'pal', text: 'hello', at: Date.now(), images: [], reply: null });
  });
  await openChat(at);
  await tab.locator(CHAT).click();
  await tab.keyboard.type('hello');
  await tab.keyboard.press('Enter');
  await tab.locator(SEARCH).click();
  await wholeLine(at, land);
  await wait(700);
  same([await valueOf(at, SEARCH), await valueOf(at, CHAT), `#${await focus(at)}`], [LINE, '', SEARCH], 'the search, the chat box and the cursor');
};
const accepted = async (at) => {
  const { tab } = at;
  await asked(at);
  let land;
  const held = new Promise((done) => (land = done));
  await tab.route('**/api/anon-requests/ask1/accept', async (route) => {
    await held;
    await json(route, { name: 'pal' });
  });
  await at.press('#notifications');
  await at.press('#notification-9-yes');
  await tab.locator(SEARCH).click();
  await wholeLine(at, land);
  await tab.locator(CHAT).waitFor();
  await wait(700);
  same([await valueOf(at, SEARCH), await valueOf(at, CHAT), `#${await focus(at)}`], [LINE, '', SEARCH], 'the search, the chat box and the cursor');
  await tab.locator(CHAT).click();
  await tab.keyboard.type('hi', DELAY);
  same(await valueOf(at, CHAT), 'hi', 'the chat takes words once it is pressed');
};
const passwordSent = async (at) => {
  const { tab } = at;
  await tab.route('**/api/password', (route) => json(route, { error: 'wrong password' }, 403));
  await openSettings(at);
  for (const [field, words] of [['old', 'old-words-1!'], ['new', 'new-words-1!'], ['again', 'new-words-1!']]) await tab.locator(`#sec-${field}`).fill(words);
  await tab.locator('#sec-again').press('Enter');
  await until(async () => (await focus(at)) === 'sec-status-dialog-ok', 'the refusal has the focus');
  await wait(700);
  await tab.keyboard.press('Enter');
  await tab.locator('#sec-status-dialog').waitFor({ state: 'detached', timeout: 3000 });
};
const count = ({ tab }, id) => tab.locator(`#${id}`).count();
const wholeBio = async (at) => {
  const { id, lands } = LANDS.bio;
  const { tab } = at;
  const land = await lands(at);
  await tab.evaluate((one) => {
    window.came = 0;
    let up = false;
    new MutationObserver(() => {
      const now = document.getElementById(one) !== null;
      if (now && !up) window.came += 1;
      up = now;
    }).observe(document, { childList: true, subtree: true });
  }, id);
  const came = () => tab.evaluate(() => window.came);
  const sends = (words) => until(() => at.bios.at(-1).postDataJSON().bio === words, 'the bio is sent whole');
  let words = 'one day';
  const type = async (more) => {
    await tab.keyboard.type(more, DELAY);
    words += more;
  };
  await type(' we');
  land();
  await type(' all go to the sea');
  await sends(words);
  await wait(500);
  same([await valueOf(at, '#profile-bio'), await count(at, id), await came(), `#${await focus(at)}`], [words, 1, 1, '#profile-bio'], 'the bio, the notice, how often it came and the cursor');
  await at.press(`#${id}-ok`);
  await tab.locator(`#${id}`).waitFor({ state: 'detached' });
  for (const more of [' at ten', ' or so']) {
    await type(more);
    await sends(words);
    await wait(500);
    same([await valueOf(at, '#profile-bio'), await count(at, id), await came()], [words, 0, 1], 'the bio, the notice and how often it came after ok');
  }
  const saves = (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const sent = route.request().postDataJSON();
    at.bios.push(route.request());
    at.api.bio = sent.bio;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'ann', bio: sent.bio }) });
  };
  await tab.route('**/api/users/ann', saves);
  await type(' and swim');
  await sends(words);
  await wait(500);
  same([await valueOf(at, '#profile-bio'), await count(at, id)], [words, 0], 'the bio and the notice once it is saved');
  await tab.unroute('**/api/users/ann', saves);
  await type(' again');
  await tab.locator(`#${id}`).waitFor();
  same([await valueOf(at, '#profile-bio'), await came()], [words, 2], 'the bio and how often it came when the line is bad again');
};
const bioServer = async (at, words, start = '') => {
  const { tab } = at;
  const bios = { sent: [], kept: start, out: [], held: true };
  await tab.route('**/api/users/ann', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const { bio } = route.request().postDataJSON();
    bios.sent.push(bio);
    if (bios.held) await new Promise((done) => bios.out.push(done));
    if (!words(bio)) return json(route, DOWN, 503);
    bios.kept = bio;
    at.api.bio = bio;
    return json(route, { name: 'ann', bio });
  });
  bios.answer = async (which) => {
    const go = which === 'oldest' ? bios.out.shift() : bios.out.pop();
    go?.();
    await wait(500);
  };
  return bios;
};
const BIO = '#profile-bio';
const TOLD = 'profile-bio-status-dialog';
const cardOf = ({ tab }) => tab.locator('#profile-line').first().textContent();
const overlap = (older, newer, first) => async (at) => {
  const { tab } = at;
  const bios = await bioServer(at, (bio) => (bio === 'one day' ? older : newer));
  await openProfile(at);
  await at.press(BIO);
  await tab.keyboard.type('one day', DELAY);
  await until(() => bios.sent.length === 1, 'the first save is out');
  await tab.keyboard.type(' we go', DELAY);
  await wait(1200);
  while (bios.out.length) await bios.answer(first);
  const kept = newer ? 'one day we go' : older ? 'one day' : '';
  same([bios.sent, bios.kept, await valueOf(at, BIO), await count(at, TOLD), `#${await focus(at)}`], [['one day', 'one day we go'], kept, 'one day we go', newer ? 0 : 1, BIO], 'the saves, the bio the server keeps, the field, the notice and the cursor');
  if (kept) same((await cardOf(at)).trim(), kept, 'the card');
};
const leavesMidSave = (words) => async (at) => {
  const { tab, phone } = at;
  const bios = await bioServer(at, words);
  await openProfile(at);
  await at.press(BIO);
  await tab.keyboard.type('one day', DELAY);
  await until(() => bios.sent.length === 1, 'the first save is out');
  await tab.keyboard.type(' we go', DELAY);
  await (phone ? tab.goBack() : tab.keyboard.press('Escape'));
  await tab.locator(BIO).waitFor({ state: 'detached', timeout: 3000 });
  while (bios.out.length) await bios.answer('newest');
  const newest = words('one day we go');
  same([bios.sent, bios.kept, await count(at, TOLD)], [['one day', 'one day we go'], newest ? 'one day we go' : 'one day', newest ? 0 : 1], 'the saves, the bio the server keeps and the notice');
};
const refusedAndClosed = async (at) => {
  const { tab } = at;
  const bios = await bioServer(at, () => false);
  bios.held = false;
  await openProfile(at);
  await at.press(BIO);
  await tab.keyboard.type('one day', DELAY);
  await tab.locator(`#${TOLD}`).waitFor();
  await at.press(`#${TOLD}-ok`);
  await tab.locator(`#${TOLD}`).waitFor({ state: 'detached' });
  await tab.keyboard.type(' we go', DELAY);
  await until(() => bios.sent.at(-1) === 'one day we go', 'the newest words are sent');
  await wait(500);
  same([await count(at, TOLD), await valueOf(at, BIO), `#${await focus(at)}`], [0, 'one day we go', BIO], 'the notice, the bio and the cursor while typing goes on');
  return bios;
};
const tidyBio = async (at, { start = '', held = false } = {}) => {
  const { tab } = at;
  const bios = await bioServer(at, () => true, start);
  bios.held = held;
  await tab.route('**/api/users/ann', async (route) => {
    const put = route.request().method() === 'PUT';
    if (put) bios.sent.push(route.request().postDataJSON().bio);
    if (put && bios.held) await new Promise((done) => bios.out.push(done));
    if (put) bios.kept = bios.sent.at(-1).trim().split(/\s+/).join(' ');
    return json(route, { name: 'ann', bio: bios.kept, verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true });
  });
  if (start) await at.reload();
  if (start) await tab.locator('#about-edit:not([disabled])').waitFor();
  await openProfile(at);
  await at.press(BIO);
  return bios;
};
const spaceStays = ({ start, caret, first, then, field, kept, sent }) => async (at) => {
  const { tab, phone } = at;
  const bios = await tidyBio(at, { start });
  if (start) await until(async () => (await valueOf(at, BIO)) === start, 'the saved bio is in the field');
  if (caret !== undefined) await tab.locator(BIO).evaluate((el, to) => el.setSelectionRange(to, to), caret);
  await tab.keyboard.type(first, DELAY);
  await wait(1700);
  const early = await valueOf(at, BIO);
  await tab.keyboard.type(then, DELAY);
  await until(() => bios.kept === kept, `the whole bio is saved: ${bios.kept}`);
  await wait(1200);
  await at.shot(tab, 'typed');
  same([await valueOf(at, BIO), `#${await focus(at)}`, bios.sent], [field, BIO, sent], `the field, the cursor and the saves (after the pause: ${JSON.stringify(early)})`);
  await tab.locator(BIO).evaluate((el) => el.blur());
  await wait(1200);
  same(await valueOf(at, BIO), kept, 'the field once it is left');
  await (phone ? tab.goBack() : tab.keyboard.press('Escape'));
  await tab.locator(BIO).waitFor({ state: 'detached', timeout: 3000 });
  await wait(900);
  same([(await cardOf(at)).trim(), bios.sent.length, await count(at, TOLD)], [kept, sent.length, 0], 'the card, the saves and the notice once settings is closed');
};
const spaceLate = async (at) => {
  const { tab } = at;
  const bios = await tidyBio(at, { held: true });
  await tab.keyboard.type('one ', DELAY);
  await until(() => bios.out.length === 1, 'the save is out');
  await tab.keyboard.type('d', DELAY);
  bios.held = false;
  bios.out.shift()();
  await tab.keyboard.type('ay', DELAY);
  await until(() => bios.kept === 'one day', 'the whole bio is saved');
  await wait(500);
  same([await valueOf(at, BIO), bios.sent], ['one day', ['one', 'one day']], 'the field and the saves');
};
const spaceClosed = async (at) => {
  const { tab, phone } = at;
  const bios = await tidyBio(at);
  await tab.keyboard.type('one ', DELAY);
  await until(() => bios.kept === 'one', 'the word is saved');
  await wait(500);
  await (phone ? tab.goBack() : tab.keyboard.press('Escape'));
  await tab.locator(BIO).waitFor({ state: 'detached', timeout: 3000 });
  await wait(900);
  same([(await cardOf(at)).trim(), bios.sent, await count(at, TOLD)], ['one', ['one'], 0], 'the card, the saves and the notice');
};
const spaceElsewhere = async (at) => {
  const { tab } = at;
  const bios = await tidyBio(at);
  const windowGets = (type) => tab.locator(BIO).evaluate((el, what) => el.dispatchEvent(new FocusEvent(what, { bubbles: true })), type);
  await tab.keyboard.type('one ', DELAY);
  await until(() => bios.kept === 'one', 'the word is saved');
  await wait(500);
  await windowGets('focusout');
  await wait(500);
  await windowGets('focusin');
  await tab.keyboard.type('day', DELAY);
  await until(() => bios.kept === 'one day', `the whole bio is saved: ${bios.kept}`);
  same([await valueOf(at, BIO), bios.sent], ['one day', ['one', 'one day']], 'the field and the saves');
};
const spaceComposed = async (at) => {
  const { tab, context } = at;
  const bios = await tidyBio(at);
  await tab.keyboard.type('one ', DELAY);
  await until(() => bios.kept === 'one', 'the word is saved');
  await wait(700);
  const cdp = await context.newCDPSession(tab);
  for (const text of ['に', 'にほ', 'にほんご']) {
    await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    await wait(500);
  }
  await cdp.send('Input.insertText', { text: '日本語' });
  await until(() => bios.kept === 'one 日本語', 'the composed word is saved');
  await wait(300);
  same(await valueOf(at, BIO), 'one 日本語', 'the field');
};
const pasted = ({ start, pick, text, back = false, field, caret }) => async (at) => {
  const { tab } = at;
  const bios = await tidyBio(at, { start });
  await until(async () => (await valueOf(at, BIO)) === start, 'the saved bio is in the field');
  const placed = () => tab.locator(BIO).evaluate((el) => `${el.value.slice(0, el.selectionStart)}[${el.value.slice(el.selectionStart, el.selectionEnd)}]${el.value.slice(el.selectionEnd)}`);
  await tab.locator(BIO).evaluate(
    (el, { from, to, words }) => {
      el.setSelectionRange(from, to, 'backward');
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', words);
      const given = document.createElement('span');
      given.style.whiteSpace = 'pre';
      given.textContent = words;
      if (el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))) document.execCommand('insertHTML', false, given.outerHTML);
    },
    { from: pick[0], to: pick[1], words: text }
  );
  const early = await placed();
  await wait(300);
  await at.shot(tab, 'pasted');
  if (back) await tab.keyboard.press('Backspace');
  await tab.keyboard.type('X', DELAY);
  await wait(1700);
  await tab.keyboard.type('Y', DELAY);
  const kept = field.trim().split(/\s+/).join(' ');
  await until(() => bios.kept === kept, `the whole bio is saved: ${bios.kept}, right after the paste ${early}`);
  await wait(300);
  same([await placed(), `#${await focus(at)}`], [`${field.slice(0, caret)}[]${field.slice(caret)}`, BIO], `the words round the cursor and the focus (right after the paste: ${early})`);
};
const LONG_BIO = 'abcdefgh '.repeat(21).trim();
const savedBio = async (at, start) => {
  const { tab, api } = at;
  const server = { kept: start, sent: [], late: false, waits: [], renamed: null, down: false, lands: false, fails: false };
  await tab.route(/\/api\/users\/ann(ie)?$/, async (route) => {
    const put = route.request().method() === 'PUT';
    if (put && server.down) {
      if (server.lands) server.kept = route.request().postDataJSON().bio.trim();
      await wait(700);
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'down for a moment' }) });
    }
    if (put) server.kept = route.request().postDataJSON().bio.trim();
    if (put) server.sent.push(server.kept);
    const bio = server.kept;
    if (!put && server.late) await new Promise((done) => server.waits.push(done));
    if (!put && server.fails) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'down for a moment' }) });
    return json(route, { name: api.who.name, bio, verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true });
  });
  await tab.route('**/api/me', (route) => json(route, { ...api.who, renamed_at: server.renamed, has_password: false, held: [], oauth_verified: true }));
  await tab.route('**/api/name', (route) => {
    api.who = { ...api.who, name: route.request().postDataJSON().name };
    server.renamed = new Date().toISOString();
    return json(route, { id: api.who.id, name: api.who.name, renamed_at: server.renamed });
  });
  server.land = async () => {
    server.late = false;
    for (const go of server.waits.splice(0)) go();
    await wait(700);
  };
  return server;
};
const pressesBio = async ({ tab, phone }) => {
  const { x, y, width, height } = await tab.locator(BIO).boundingBox();
  await (phone ? tab.touchscreen.tap(x + width / 2, y + height / 2) : tab.mouse.click(x + width / 2, y + height / 2));
  await wait(300);
  await tab.locator(BIO).evaluate((el) => document.activeElement === el && el.setSelectionRange(el.value.length, el.value.length));
};
const newerBio = ({ open, typed, wins }) => async (at) => {
  const { tab } = at;
  const server = await savedBio(at, 'old words');
  await at.reload();
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await openProfile(at);
  same(await valueOf(at, BIO), 'old words', 'the bio when settings opens');
  if (!open) await shutsSettings(at);
  server.kept = 'new words';
  if (!open) await openProfile(at);
  if (wins) server.late = true;
  await pressesBio(at);
  if (typed) await tab.keyboard.type(typed, DELAY);
  if (wins) await server.land();
  await wait(1200);
  await at.press('#profile-new-name');
  await wait(1200);
  await at.shot(tab, 'left');
  const kept = `${wins ? 'old' : 'new'} words${typed}`;
  same([await valueOf(at, BIO), server.kept, server.sent, await count(at, TOLD)], [kept, kept, typed ? [kept] : [], 0], 'the field, the server, the saves and the notice');
};
const PICKS = {
  all: [0, 9],
  'the first word': [0, 3],
  'the last word': [4, 9]
};
const pickIn = ({ tab }) => tab.locator(BIO).evaluate((el) => [el.value, el.selectionStart, el.selectionEnd]);
const picksBio = async (at, what) => {
  const { tab } = at;
  const [from, to] = PICKS[what];
  if (what === 'all') await tab.keyboard.press('ControlOrMeta+a');
  else {
    await tab.locator(BIO).evaluate((el, place) => el.setSelectionRange(place, place), from);
    for (let n = from; n < to; n += 1) await tab.keyboard.press('Shift+ArrowRight');
  }
  same(await pickIn(at), ['old words', from, to], 'the pick');
};
const PICK_ENDS = {
  typed: async (at) => {
    await at.tab.keyboard.type('zz', DELAY);
  },
  erased: ({ tab }) => tab.keyboard.press('Backspace'),
  caret: ({ tab }) => tab.keyboard.press('ArrowRight'),
  pressed: ({ tab }) => tab.locator(BIO).click({ position: { x: 12, y: 11 } }),
  left: (at) => at.press('#profile-new-name'),
  closed: shutsSettings
};
const pickedBio = (what, end, leaves) => async (at) => {
  const { tab } = at;
  const server = await savedBio(at, 'old words');
  await at.reload();
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await openProfile(at);
  server.kept = 'new words';
  server.late = true;
  await pressesBio(at);
  await until(() => server.waits.length, 'the read is out');
  await picksBio(at, what);
  await server.land();
  same(await pickIn(at), ['old words', ...PICKS[what]], 'the words and the pick once the newer bio has come');
  await at.shot(tab, 'landed');
  await PICK_ENDS[end](at);
  await wait(300);
  const words = leaves ?? 'new words';
  if (end !== 'closed') same((await valueOf(at, BIO)).trim(), words, 'the field once the pick has ended');
  if (end === 'caret' || end === 'pressed') same(await pickIn(at), [words, 9, 9], 'the cursor once the pick has ended');
  if (leaves !== undefined) await until(() => server.sent.length, 'what the person left is saved');
  await at.shot(tab, 'ended');
  await openProfile(at);
  await at.press('#profile-new-name');
  await wait(1200);
  same([await valueOf(at, BIO), server.kept, server.sent, await count(at, TOLD)], [words, words, leaves === undefined ? [] : [words], 0], 'the field, the server, the saves and the notice');
};
const bioNotYet = async (at) => {
  const { tab } = at;
  const server = await savedBio(at, 'old words');
  server.late = true;
  await at.reload();
  await openProfile(at, BIO);
  await at.shot(tab, 'loading');
  await pressesBio(at);
  await tab.keyboard.type('hi', DELAY);
  await wait(1200);
  same([server.sent, await valueOf(at, BIO)], [[], ''], 'the saves and the field before the bio is there');
  await server.land();
  same(await valueOf(at, BIO), 'old words', 'the field once the bio is there');
  await pressesBio(at);
  await tab.keyboard.type(' x', DELAY);
  await until(() => server.sent.length, 'the bio is saved');
  same([server.sent, await valueOf(at, BIO), await count(at, TOLD)], [['old words x'], 'old words x', 0], 'the saves, the field and the notice');
};
const bioAfterRename = async (at) => {
  const { tab } = at;
  const server = await savedBio(at, 'old words');
  await at.reload();
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await openProfile(at);
  server.late = true;
  await at.press('#profile-new-name');
  await tab.keyboard.press('ControlOrMeta+a');
  await tab.keyboard.type('annie');
  await at.press('#profile-rename');
  await until(() => server.renamed, 'the rename is accepted');
  await wait(700);
  await pressesBio(at);
  await tab.keyboard.type(' x', DELAY);
  await wait(1200);
  await server.land();
  same([server.sent, server.kept, await valueOf(at, BIO), await count(at, TOLD)], [['old words x'], 'old words x', 'old words x', 0], 'the saves, the server, the field and the notice');
};
const leavesSettings = async ({ tab, phone }) => {
  await (phone ? tab.goBack() : tab.keyboard.press('Escape'));
  await tab.locator(BIO).waitFor({ state: 'detached', timeout: 3000 });
  await wait(900);
};
const okGone = async (at) => {
  await at.press(`#${TOLD}-ok`);
  await at.tab.locator(`#${TOLD}`).waitFor({ state: 'detached' });
};
const toldAtOpen = async (at) => {
  const { tab } = at;
  const server = await savedBio(at, 'before');
  server.down = true;
  await at.reload();
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await openProfile(at);
  await pressesBio(at);
  await tab.keyboard.press('ControlOrMeta+a');
  await tab.keyboard.type('one day', DELAY);
  await tab.locator(`#${TOLD}`).waitFor();
  await wait(600);
  await okGone(at);
  await shutsSettings(at);
  same(await count(at, TOLD), 0, 'the notice once settings is closed');
  server.down = false;
  for (const time of ['first', 'second']) {
    await openProfile(at);
    await tab.locator(`#${TOLD}`).waitFor({ timeout: 3000 });
    await wait(600);
    await at.shot(tab, `opened again, ${time} time`);
    same([await valueOf(at, BIO), server.kept, server.sent], ['one day', 'before', []], `the field, the server and the saves, ${time} time`);
    await okGone(at);
    if (time === 'first') await shutsSettings(at);
  }
  await pressesBio(at);
  await at.press('#profile-new-name');
  await until(() => server.kept === 'one day', 'pressed and left, the words are saved');
  await wait(300);
  await shutsSettings(at);
  await openProfile(at);
  await wait(900);
  same([await valueOf(at, BIO), server.sent, await count(at, TOLD)], ['one day', ['one day'], 0], 'the field, the saves and the notice once the words are saved');
};
const enterRefused = async (at) => {
  const { tab } = at;
  const bios = await bioServer(at, () => false);
  await openProfile(at);
  await at.press(BIO);
  await tab.keyboard.type('one day', DELAY);
  await tab.keyboard.press('Enter');
  await until(() => bios.out.length === 1, 'the save is out');
  await bios.answer('oldest');
  await until(async () => (await focus(at)) === `${TOLD}-ok`, 'the refusal has the focus');
  await wait(700);
  await tab.keyboard.press('Enter');
  await tab.locator(`#${TOLD}`).waitFor({ state: 'detached', timeout: 3000 });
  same([await valueOf(at, BIO), bios.sent], ['one day', ['one day']], 'the bio and the saves');
};
const toldAtBlur = async (at) => {
  const { tab } = at;
  const bios = await refusedAndClosed(at);
  bios.held = true;
  await at.press('#profile-new-name');
  await tab.keyboard.press('ControlOrMeta+a');
  await wholeLine(at, () => bios.answer('oldest'));
  await stays(at, { notice: tab.locator(`#${TOLD}`), id: TOLD, sel: '#profile-new-name' });
  bios.held = false;
  await okGone(at);
  const sent = bios.sent.length;
  await leavesSettings(at);
  same([await count(at, TOLD), bios.sent.length], [0, sent], 'the notice and the saves once settings is closed');
};
const toldAtClose = async (at) => {
  const { tab, phone } = at;
  const bios = await refusedAndClosed(at);
  await leavesSettings(at);
  same(await count(at, TOLD), 1, 'the notice after settings is closed');
  await at.shot(tab, 'told');
  await okGone(at);
  const sent = bios.sent.length;
  if (phone) {
    await at.press('#tab-profile');
    await tab.locator(BIO).waitFor();
  }
  await openProfile(at);
  if (!phone) await tab.locator(`#${TOLD}`).waitFor({ timeout: 3000 });
  await at.shot(tab, 'told again');
  same([await valueOf(at, BIO), await count(at, TOLD), bios.sent.length], ['one day we go', phone ? 0 : 1, sent], 'the words that wait in settings, the notice and the saves');
  if (!phone) await okGone(at);
  await leavesSettings(at);
  same([await count(at, TOLD), bios.sent.length], [0, sent], 'the notice and the saves the next time');
  if (!phone) same(await tab.locator('#user-modal').count(), 0, 'settings');
};
const savedLinks = async (at) => {
  const up = await typesIn('url', 'links', async ({ tab }, land) => {
    await tab.keyboard.press('ArrowRight');
    await tab.keyboard.type('/', DELAY);
    setTimeout(land, 130);
    await tab.keyboard.type('sea', DELAY);
  })(at);
  const { tab } = at;
  await up.notice.waitFor();
  let go;
  const held = new Promise((done) => (go = done));
  let sent = null;
  await tab.route('**/api/users/ann/socials', async (route) => {
    sent = route.request().postDataJSON();
    await held;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'ann', socials: sent }) });
  });
  same(`#${await focus(at)}`, up.sel, 'the cursor before the keys');
  await saveByKeys(at);
  await until(() => sent, 'the links are sent again');
  await tab.keyboard.type('s', DELAY);
  same(await up.notice.count(), 1, 'the notice before the answer');
  go();
  await up.notice.waitFor({ state: 'detached', timeout: 3000 });
  same([sent.links[0].url, await valueOf(at, up.sel), `#${await focus(at)}`], ['https://github.com/ann/sea', 'github.com/ann/seas', up.sel], 'the saved link, the field and the cursor');
};
const closesFirst = async (at) => {
  const up = await typesIn('bio', 'bio', wholeLine)(at);
  const { tab, phone } = at;
  await stays(at, up);
  await wait(600);
  const leave = () => (phone ? tab.goBack() : tab.keyboard.press('Escape'));
  await leave();
  await up.notice.waitFor({ state: 'detached', timeout: 3000 });
  await wait(700);
  same([await count(at, 'user-modal'), await valueOf(at, up.sel), `#${await focus(at)}`], [1, LINE, up.sel], 'settings, the bio and the cursor');
  await leave();
  await tab.locator('#profile-bio').waitFor({ state: 'detached', timeout: 3000 });
};
const KEPT = {
  links: [({ tab }) => tab.locator('#socials-edit').innerText(), 'add links'],
  rename: [({ tab }) => tab.locator('#profile-new-name').inputValue(), 'ann'],
  presence: [({ tab }) => tab.locator('#presence-online').isChecked(), true],
  avatar: [({ tab }) => tab.locator('#profile-avatar-open img').getAttribute('src'), '/api/users/ann/avatar?v=5']
};
const notices = ({ tab }) => tab.evaluate(() => [...document.querySelectorAll('dialog[open][id$="-dialog"]')].map((el) => [el.querySelector('h2').textContent, el.querySelector('[id$="-message"]')?.textContent ?? '']));
const toldOnce = (what) => async (at) => {
  const { id, lands } = LANDS[`${what}Left`];
  const land = await lands(at);
  same(await notices(at), [], 'the notices before the answer');
  land();
  await at.tab.locator(`#${id}`).waitFor({ timeout: 3000 });
  await wait(300);
  same(await notices(at), [[`${LATE[what]} not saved`, 'down for a moment']], 'the notice');
  await at.shot(at.tab, 'told');
  await at.press(`#${id}-ok`);
  await at.tab.locator(`#${id}`).waitFor({ state: 'detached' });
  await openProfile(at);
  const [shown, kept] = KEPT[what];
  await until(async () => (await shown(at)) === kept, `the field shows ${kept}`);
  await wait(900);
  same([await notices(at), await shown(at)], [[], kept], 'the notices and the field once settings is opened again');
};
const DOWN_LINE = 'down for a moment';
const named = (field, what, title) => async (at) => {
  const up = await typesIn(field, what, wholeLine)(at);
  await stays(at, up);
  await at.shot(at.tab, 'named');
  same([await at.tab.locator(`#${up.id}-title`).innerText(), await at.tab.locator(`#${up.id}-message`).innerText()], [title, DOWN_LINE], 'the notice');
};
const bioOnAnotherTab = async (at) => {
  const land = await LANDS.bioLeft.lands(at);
  await at.press('#tab-security');
  await at.tab.locator(BIO).waitFor({ state: 'detached' });
  land();
  await at.tab.locator(`#${TOLD}`).waitFor({ timeout: 3000 });
  await wait(300);
  same(await notices(at), [['status not saved', DOWN_LINE]], 'the notice');
};
const bioAtTheField = async (at) => {
  const land = await LANDS.bioLeft.lands(at);
  land();
  await at.tab.locator(`#${TOLD}`).waitFor({ timeout: 3000 });
  await wait(300);
  same(await notices(at), [['not saved', DOWN_LINE]], 'the notice');
};
const reopened = (what) => async (at) => {
  const land = await LANDS[`${what}Left`].lands(at);
  await openProfile(at);
  land();
  await until(async () => (await notices(at)).length > 0, 'the notice');
  await wait(700);
  const told = await notices(at);
  same([told.length, told[0][1] || told[0][0]], [1, 'down for a moment'], 'the notices over settings');
  await at.tab.keyboard.press('Enter');
  await until(async () => (await notices(at)).length === 0, 'the notice goes');
  await shutsSettings(at);
  await openProfile(at);
  await wait(500);
  same(await notices(at), [], 'the notices once settings is opened again');
};
const logsOut = async (at) => {
  const { tab, api } = at;
  await tab.route('**/api/logout', (route) => {
    api.who = { id: null, name: null };
    return route.fulfill({ status: 204 });
  });
  if (at.phone) await at.press('#user-drawer-open');
  else {
    await tab.locator('#you').focus();
    await wait(300);
  }
  await wait(600);
  await at.press('#logout');
  await until(() => api.who.name === null, 'the log out');
  await tab.locator('#logout').waitFor({ state: 'detached' });
};
const toldAfterLogout = (what) => async (at) => {
  const land = await LANDS[`${what}Left`].lands(at);
  await logsOut(at);
  land();
  await wait(1500);
  same(await notices(at), [], 'the notices once ann is gone');
};
const heldSaves = async ({ tab }, url) => {
  const saves = [];
  await tab.route(url, (route) => (route.request().method() === 'PUT' ? void saves.push({ route, sent: route.request().postDataJSON() }) : route.fallback()));
  return saves;
};
const CHOICES = ['online', 'dnd', 'invisible'];
const SAVE_WAIT_MS = 20000;
const ENDS = {
  'down for a moment': ({ route }) => json(route, DOWN, 503),
  'could not reach the server': ({ route }) => route.abort().catch(() => undefined),
  'no answer': async ({ route }, tab) => {
    await tab.evaluate(() => window.endWaits());
    await until(() => route.request().failure(), 'the limit ends the save');
  }
};
const takes = ({ route, sent }) => json(route, { status: sent.status, presence: sent.status === 'invisible' ? 'offline' : sent.status }, 200);
const picksOneByOne = async ({ tab }) => {
  const saves = Object.assign([], { atOnce: 0 });
  await tab.route('**/api/users/ann/presence', (route) => {
    saves.push({ route, sent: route.request().postDataJSON(), out: true });
    saves.atOnce = Math.max(saves.atOnce, saves.filter(({ out }) => out).length);
  });
  await tab.evaluate((wait) => {
    const limit = AbortSignal.timeout.bind(AbortSignal);
    const waits = [];
    AbortSignal.timeout = (ms) => {
      if (ms !== wait) return limit(ms);
      waits.push(new AbortController());
      return waits.at(-1).signal;
    };
    window.endWaits = () => waits.splice(0).forEach((one) => one.abort(new DOMException('the wait is over', 'TimeoutError')));
  }, SAVE_WAIT_MS);
  return saves;
};
const twoPicks = (closed, ends, tellings, keeps) => async (at) => {
  const { tab } = at;
  const saves = await picksOneByOne(at);
  let kept = 'online';
  for (const [why, refuses] of Object.entries(ENDS)) {
    await openProfile(at);
    const picks = CHOICES.filter((choice) => choice !== kept);
    Object.assign(saves, { length: 0, atOnce: 0 });
    for (const pick of picks) {
      await at.press(`label:has(#presence-${pick})`);
      await tab.locator(`#presence-${pick}:checked`).waitFor({ state: 'attached' });
      await until(() => saves.length, 'the first pick is out');
    }
    if (closed) await shutsSettings(at);
    const told = [];
    for (const [n, saved] of ends.entries()) {
      await until(() => saves.length > n, `pick ${n + 1} is out`);
      await wait(300);
      same([saves.length, saves.atOnce], [n + 1, 1], 'the saves that were sent, and how many were out at once');
      saves[n].out = false;
      await (saved ? takes : refuses)(saves[n], tab);
      if (tellings && n === ends.length - 1) await until(async () => (await notices(at)).length, 'the refusal is told');
      await wait(500);
      for (const [title, message] of await notices(at)) {
        told.push([title, message]);
        await tab.keyboard.press('Enter');
        await wait(300);
      }
    }
    kept = [kept, ...picks][keeps + 1];
    await openProfile(at);
    await wait(500);
    const shown = await tab.locator('input[name=presence]:checked').getAttribute('id');
    same([told, shown, await notices(at), saves.length], [Array.from({ length: tellings }, () => [closed ? 'presence not saved' : 'not saved', why]), `presence-${kept}`, [], picks.length], `refused by ${why}: what is told, the choice, the notices left and the saves`);
  }
};
const presenceServer = async ({ tab }, phase) => {
  const server = { kept: 'online', sent: [], first: null };
  const first = new Promise((done) => (server.first = done));
  await tab.route('**/api/users/ann/presence', async (route) => {
    const { status } = route.request().postDataJSON();
    const older = server.sent.push(status) === 1;
    if (older && phase === 'before') await first;
    server.kept = status;
    if (older && phase === 'after') await first;
    return takes({ route, sent: { status } });
  });
  return server;
};
const STATUS = '#profile-picture';
const picksStatus = async (at, where, choice) => {
  if (where === 'settings') {
    await openProfile(at);
    return at.press(`label:has(#presence-${choice})`);
  }
  if (await count(at, 'user-modal')) await shutsSettings(at);
  await at.press(STATUS);
  return at.press(`#profile-status-${choice}`);
};
const markedStatus = async (at) => {
  const { tab } = at;
  const settings = await count(at, 'user-modal');
  if (settings) return (await tab.locator('input[name=presence]:checked').getAttribute('id')).replace('presence-', '');
  await at.press(STATUS);
  const marked = (await tab.locator('[id^=profile-status-][aria-checked=true]').getAttribute('id')).replace('profile-status-', '');
  await tab.keyboard.press('Escape');
  await tab.locator('#profile-status-dnd').waitFor({ state: 'detached' });
  await wait(550);
  return marked;
};
const lastPickStays = (phase, ...picks) => async (at) => {
  const server = await presenceServer(at, phase);
  for (const [where, choice] of picks) {
    await picksStatus(at, where, choice);
    await until(() => server.sent.length, 'the first pick is out');
    await wait(300);
  }
  const last = picks.at(-1)[1];
  same(await markedStatus(at), last, 'the choice marked before the answers');
  await at.shot(at.tab, 'waits');
  server.first();
  await wait(1200);
  await at.shot(at.tab, 'answered');
  same([server.kept, await markedStatus(at), await notices(at), server.sent], [last, last, [], [picks[0][1], last]], 'the server, the choice, the notices and what was sent');
};
const OWN_LINK = 'main a[href^="https://example.com"][aria-label]';
const linksElsewhere = async (at) => {
  const { tab, api } = at;
  Object.assign(api.live.blocks[0], { kind: 'socials', md: '', title: '' });
  api.draft = null;
  const server = await linksServer(at, true);
  const page = async () => (await tab.locator(OWN_LINK).evaluateAll((all) => all.map((a) => a.getAttribute('aria-label').split(',')[0]))).join(' ');
  const visits = async () => {
    await go(at, '/board');
    await tab.locator('#about-edit').waitFor({ state: 'detached' });
    await wait(400);
    await go(at, '/profile/ann');
    await tab.locator('#about-edit:not([disabled])').waitFor();
    await wait(700);
    return page();
  };
  await openProfile(at);
  await labelLink(at, 'sea');
  await at.press('#socials-save');
  await until(() => server.puts.length === 1, 'the links are sent');
  await server.answer();
  await shutsSettings(at);
  const saved = await page();
  server.kept = { ...server.kept, links: [{ ...server.kept.links[0], label: 'lake' }] };
  const seen = [await visits(), await visits()];
  await openProfile(at);
  await wait(500);
  await at.shot(tab, 'settings');
  const settings = await linksShown(at);
  await shutsSettings(at);
  await at.shot(tab, 'page');
  same([saved, ...seen, settings, await page()], ['sea', 'lake', 'lake', 'lake', 'lake'], 'the own page once saved, twice after the change, settings, and the own page behind it');
  server.kept = { ...server.kept, links: [{ ...server.kept.links[0], label: 'river' }] };
  await openProfile(at);
  await wait(500);
  await shutsSettings(at);
  same(await page(), 'river', 'the own page once settings has read newer links');
};
const twoTabs = (phase) => async (at) => {
  const { context, tab, phone } = at;
  const server = { kept: 'online', sent: [], lines: new Set() };
  const tells = (line) => line.send(JSON.stringify({ type: 'me', name: 'ann', presence: server.kept === 'invisible' ? 'offline' : server.kept, status: server.kept }));
  const stores = (status) => {
    server.kept = status;
    for (const line of server.lines) tells(line);
  };
  let answer;
  const held = new Promise((done) => (answer = done));
  await context.routeWebSocket(/.*/, (line) => {
    line.onMessage((data) => {
      if (!/"hello"/.test(String(data))) return;
      line.send(JSON.stringify({ type: 'ready', v: 1, beat: 20000 }));
      server.lines.add(line);
      tells(line);
    });
    line.onClose(() => server.lines.delete(line));
  });
  await context.route('**/api/users/ann/presence', async (route) => {
    const { status } = route.request().postDataJSON();
    const first = server.sent.push(status) === 1;
    if (first && phase === 'before') await held;
    stores(status);
    if (first && phase === 'after') await held;
    return takes({ route, sent: { status } });
  });
  await at.reload();
  await tab.locator('#about-edit:not([disabled])').waitFor();
  const second = await context.newPage();
  await second.goto(at.home);
  await second.locator('#about-edit:not([disabled])').waitFor();
  const other = { ...at, tab: second, press: (selector) => (phone ? second.locator(selector).first().tap() : second.locator(selector).first().click()) };
  await until(() => server.lines.size >= 2, 'both tabs have a line');
  await tab.bringToFront();
  await picksStatus(at, 'settings', 'dnd');
  await until(() => server.sent.length === 1, 'the pick of the first tab is out');
  await second.bringToFront();
  await picksStatus(other, 'settings', 'invisible');
  await until(() => server.sent.length === 2, 'the pick of the second tab is out');
  await wait(500);
  await tab.bringToFront();
  same(await markedStatus(at), 'dnd', 'the first tab while its save is out');
  answer();
  await wait(700);
  const last = phase === 'after' ? 'invisible' : 'dnd';
  await at.shot(tab, 'answered');
  const marked = [server.kept, await markedStatus(at)];
  await shutsSettings(at);
  const mark = await tab.locator('#profile-picture').getAttribute('aria-label');
  await second.bringToFront();
  same([...marked, mark.includes(last === 'dnd' ? 'do not disturb' : 'offline'), await markedStatus(other)], [last, last, true, last], 'the server, the first tab, the mark on its page and the second tab');
};
const bioElsewhere = async (at) => {
  const { tab } = at;
  const server = await savedBio(at, 'old words');
  await at.reload();
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await wait(500);
  same((await cardOf(at)).trim(), 'old words', 'the bio on the own page');
  server.kept = 'new words';
  await openProfile(at);
  await wait(500);
  same(await valueOf(at, BIO), 'new words', 'the bio in settings');
  await shutsSettings(at);
  await at.shot(tab, 'page');
  same([(await cardOf(at)).trim(), server.sent], ['new words', []], 'the bio on the own page behind settings, and the saves');
};
const OLD = { words: 'old words', link: 'hill', avatar: 1 };
const NEW = { words: 'new words', link: 'lake', avatar: 2 };
const ownServer = async (at) => {
  const { tab, api } = at;
  Object.assign(api.live.blocks[0], { kind: 'socials', md: '', title: '' });
  api.draft = null;
  const server = { kept: OLD, holds: false, waits: [], asked: [], rev: undefined };
  const stamped = (body) => ({ ...body, rev: server.rev });
  const socials = () => ({ layout: 'row', size: 'medium', links: [{ kind: 'web', url: `https://example.com/${server.kept.link}`, label: server.kept.link }] });
  tab.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/')) server.asked.push(`${request.method()} ${pathname}`);
  });
  await tab.route('**/api/users/ann', async (route) => {
    const read = () => stamped({ name: 'ann', bio: server.kept.words, verified: true, avatar: server.kept.avatar, presence: 'online', followers: 3, following: 2, has_page: true, socials: socials() });
    if (!server.holds) return json(route, read());
    const one = { store: () => (one.data ??= read()) };
    await new Promise((done) => {
      one.answer = done;
      server.waits.push(one);
    });
    return json(route, one.store());
  });
  const about = () => stamped({ ...api.live, pcols: 3, followers: 3, joined: '2026-10-01T00:00:00Z', avatar: server.kept.avatar, socials: socials() });
  await tab.route('**/api/users/ann/about-blocks', (route) => (route.request().method() === 'GET' ? json(route, about()) : route.fallback()));
  await tab.route('**/api/users/ann/about-blocks/draft', (route) => json(route, { ...about(), cut: false, changed: false, version: api.version, age: Date.now() - api.at, now: Date.now(), owner: api.who.id }));
  await tab.route('**/api/users/ann/avatar?v=*', (route) => route.fulfill({ contentType: 'image/png', body: DOT }));
  await tab.route('**/api/users/ann/avatar/use', (route) => json(route, stamped({ avatar: server.kept.avatar, custom_avatar: server.kept.avatar })));
  await at.reload();
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await wait(700);
  return server;
};
const pictureOf = ({ tab }, where) => tab.evaluate((id) => Number(/[?&]v=(\d+)/.exec(document.querySelector(`${id} img`)?.src ?? '')?.[1] ?? 0), where);
const ownPage = async (at) => ({ words: (await cardOf(at)).trim(), link: (await at.tab.locator(OWN_LINK).evaluateAll((all) => all.map((a) => a.getAttribute('aria-label').split(',')[0]))).join(' '), avatar: await pictureOf(at, '#profile-picture') });
const ownSettings = async (at) => ({ words: await valueOf(at, BIO), link: await linksShown(at), avatar: await pictureOf(at, '#profile-avatar-open') });
const readsCross = (read, answered) => async (at) => {
  const server = await ownServer(at);
  same(await ownPage(at), OLD, 'the own page before');
  server.asked.length = 0;
  server.holds = true;
  await openProfile(at);
  await until(() => server.waits.length === 2, 'two reads of the profile are out');
  server.holds = false;
  const both = server.waits.splice(0);
  both[read].store();
  server.kept = NEW;
  both[1 - read].store();
  both[answered].answer();
  await wait(700);
  const first = await ownPage(at);
  both[1 - answered].answer();
  await wait(1200);
  await at.shot(at.tab, 'both answered');
  same([await ownPage(at), await ownSettings(at)], [NEW, NEW], `the own page and settings, the page showed ${JSON.stringify(first)} first`);
  const reads = server.asked.filter((what) => what === 'GET /api/users/ann').length;
  expect(reads <= 3, `the profile was asked ${reads} times`);
  server.asked.length = 0;
  await wait(3000);
  same(server.asked, [], 'what is asked while nobody does anything');
};
const readsLag = async (at) => {
  const server = await ownServer(at);
  const opened = async (kept, rev) => {
    Object.assign(server, { kept, rev });
    await shutsSettings(at);
    server.asked.length = 0;
    await openProfile(at);
    await wait(1200);
    return server.asked.filter((what) => what === 'GET /api/users/ann').length;
  };
  await openProfile(at);
  const usual = await opened(OLD, 4);
  same([await opened(NEW, 5), await ownPage(at), await ownSettings(at)], [usual, NEW, NEW], 'the reads, the own page and settings after the change');
  const reads = await opened(OLD, 4);
  await at.shot(at.tab, 'answered from a copy that lags');
  same([reads, await ownPage(at), await ownSettings(at)], [usual, NEW, NEW], 'the reads, the own page and settings once the server answers from an older state');
  server.asked.length = 0;
  await wait(3000);
  same(server.asked, [], 'what is asked while nobody does anything');
  const later = { words: 'later words', link: 'sea', avatar: 3 };
  same([await opened(later, 6), await ownPage(at), await ownSettings(at)], [usual, later, later], 'the reads, the own page and settings after one more change');
};
const stampsCross = (answered) => async (at) => {
  const server = await ownServer(at);
  server.asked.length = 0;
  Object.assign(server, { holds: true, rev: 4 });
  await openProfile(at);
  await until(() => server.waits.length === 2, 'two reads of the profile are out');
  server.holds = false;
  const both = server.waits.splice(0);
  both[1].store();
  Object.assign(server, { kept: NEW, rev: 5 });
  both[0].store();
  both[answered].answer();
  await wait(700);
  both[1 - answered].answer();
  await wait(1200);
  same([await ownPage(at), await ownSettings(at)], [NEW, NEW], 'the own page and settings');
  same(server.asked.filter((what) => what === 'GET /api/users/ann').length, 2, 'the reads of the profile');
};
const visitedAgain = async (at) => {
  const { tab, api } = at;
  const server = await ownServer(at);
  await tab.route('**/api/users/pal', (route) => json(route, { name: 'pal', bio: server.kept.words, verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true }));
  await tab.route('**/api/users/pal/about-blocks', (route) => json(route, { ...api.live, pcols: 3, followers: 3, joined: '2026-10-01T00:00:00Z', avatar: null, socials: { layout: 'row', size: 'medium', links: [] } }));
  const visit = async (name) => {
    await go(at, '/board');
    await tab.locator('#profile-line').waitFor({ state: 'detached' });
    await wait(300);
    server.asked.length = 0;
    await go(at, `/profile/${name}`);
    await tab.locator('#profile-line').waitFor();
    await wait(700);
    return server.asked.filter((what) => /^GET \/api\/users\/\w+$/.test(what));
  };
  same([await ownPage(at), await visit('pal')], [OLD, ['GET /api/users/pal']], 'the own page before, and the cards a first visit to somebody else asks for');
  server.kept = NEW;
  const asked = await visit('ann');
  await at.shot(tab, 'visited again');
  same([await ownPage(at), asked], [NEW, ['GET /api/users/ann']], 'the own page visited again and the cards it asked for');
  same([await visit('pal'), (await cardOf(at)).trim()], [[], OLD.words], 'the cards a second visit to somebody else asks for, and the kept one');
  await wait(700);
  server.asked.length = 0;
  await wait(3000);
  same(server.asked, [], 'what is asked while nobody does anything');
};
const waitingPickLeft = async (at) => {
  const server = await presenceServer(at, 'before');
  await picksStatus(at, 'settings', 'dnd');
  await until(() => server.sent.length, 'the first pick is out');
  await picksStatus(at, 'settings', 'invisible');
  await shutsSettings(at);
  await logsOut(at);
  server.first();
  await wait(1500);
  same([server.sent, await notices(at)], [['dnd'], []], 'what was sent and the notices once ann is gone');
};
const TWICE = {
  links: {
    url: '**/api/users/ann/socials',
    save: async (at) => {
      await openProfile(at);
      await at.press('#socials-edit');
      if (!(await at.tab.locator('#socials-url-0').count())) await at.press('#socials-add-github');
      await at.press('#socials-url-0');
      await at.tab.keyboard.press('ControlOrMeta+a');
      await at.tab.keyboard.type('github.com/ann');
      await at.press('#socials-save');
    },
    takes: ({ route, sent }) => json(route, { name: 'ann', socials: sent }, 200)
  },
  avatar: {
    url: '**/api/users/ann/avatar/use',
    save: async (at) => {
      await openProfile(at);
      await at.press('#profile-avatar-open');
      await at.press('label:has(#avatar-dialog-generated)');
      await at.press('#avatar-dialog-save');
      await at.tab.locator('#avatar-dialog-cancel:not([disabled])').waitFor();
      await at.press('#avatar-dialog-cancel');
      await at.tab.locator('#avatar-dialog').waitFor({ state: 'detached' });
    },
    takes: ({ route }) => json(route, { avatar: null, custom_avatar: 5 }, 200)
  }
};
const olderRefused = (what) => async (at) => {
  const { url, save, takes: taken } = TWICE[what];
  if (what === 'avatar') await at.tab.route(url, (route) => json(route, { avatar: 5, custom_avatar: 5 }, 200));
  const saves = await heldSaves(at, url);
  await at.tab.evaluate(() => {
    const limit = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => limit(ms * 5);
  });
  const oneByOne = what === 'links';
  for (const count of [1, 2]) {
    await save(at);
    if (count === 1 || !oneByOne) await until(() => saves.length === count, `save ${count} is out`);
    await shutsSettings(at);
  }
  if (oneByOne) {
    same(saves.length, 1, 'the saves that are out at once');
    await json(saves[0].route, DOWN, 503);
    await until(() => saves.length === 2, 'the newer save goes out');
    same(await notices(at), [], 'the notices after the older refusal');
  }
  await taken(saves[1]);
  await wait(300);
  if (!oneByOne) await json(saves[0].route, DOWN, 503);
  await wait(1000);
  same(await notices(at), [], 'the notices after the newer save');
};
const linksServer = async (at, onPage = false) => {
  const { tab, api } = at;
  const kept = { layout: 'row', size: 'medium', links: [{ kind: 'web', url: 'https://example.com/hill', label: 'hill' }] };
  const server = { kept, puts: [], waits: [], renames: [], renamed: null, down: false };
  await tab.route(/\/api\/users\/ann(ie)?$/, (route) =>
    route.request().method() !== 'GET' ? route.fallback() : server.down ? json(route, { error: 'down for a moment' }, 503) : json(route, { name: api.who.name, bio: '', verified: true, avatar: null, presence: 'online', followers: 3, following: 2, has_page: true, socials: server.kept })
  );
  await tab.route(/\/api\/users\/ann(ie)?\/socials$/, async (route) => {
    const doc = route.request().postDataJSON();
    server.puts.push(doc.links.map((link) => link.label).join(' '));
    if (await new Promise((done) => server.waits.push(done))) return json(route, { error: 'down for a moment' }, 503);
    server.kept = doc;
    return json(route, { name: api.who.name, socials: doc });
  });
  if (onPage) {
    await tab.route('**/api/users/ann/about-blocks', async (route) =>
      route.request().method() === 'GET' ? json(route, { ...api.live, pcols: 3, followers: 3, joined: '2026-10-01T00:00:00Z', avatar: null, socials: server.kept }) : route.fallback()
    );
  }
  await tab.route('**/api/me', (route) => json(route, { ...api.who, renamed_at: server.renamed, has_password: false, held: [], oauth_verified: true }));
  await tab.route('**/api/name', async (route) => {
    const { name } = route.request().postDataJSON();
    await new Promise((done) => server.renames.push(done));
    api.who = { ...api.who, name };
    server.renamed = new Date().toISOString();
    return json(route, { id: api.who.id, name, renamed_at: server.renamed });
  });
  server.answer = async (refused = false) => {
    await until(() => server.waits.length, 'a save of the links is out');
    server.waits.shift()(refused);
    await wait(700);
  };
  await at.reload();
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await wait(700);
  return server;
};
const linksShown = ({ tab }) => tab.evaluate(() => [...document.querySelectorAll('#profile-links a[data-kind]')].map((a) => a.textContent).join(' '));
const labelRow = async (at, row, words) => {
  await at.press(`#socials-label-${row}`);
  await at.tab.keyboard.press('ControlOrMeta+a');
  await at.tab.keyboard.type(words, DELAY);
};
const labelLink = async (at, words) => {
  if (!(await at.tab.locator('#socials-label-0').count())) await at.press('#socials-edit');
  await labelRow(at, 0, words);
};
const savesLinksAndLeaves = async (at) => {
  const server = await linksServer(at);
  await openProfile(at);
  await labelLink(at, 'sea');
  await at.press('#socials-save');
  await until(() => server.puts.length === 1, 'the links are sent');
  await shutsSettings(at);
  await openProfile(at);
  await wait(400);
  return server;
};
const linksKept = async (at) => {
  const server = await savesLinksAndLeaves(at);
  await server.answer();
  await at.shot(at.tab, 'answered');
  same([await linksShown(at), await notices(at)], ['sea', []], 'the links once they are saved');
  await at.press('#socials-edit');
  await at.press('#socials-save');
  await at.tab.locator('#socials-editor').waitFor({ state: 'detached' });
  same([server.puts, await linksShown(at)], [['sea'], 'sea'], 'what a second press with nothing changed sends, and the links');
};
const linksKeptInEditor = async (at) => {
  const server = await savesLinksAndLeaves(at);
  await at.press('#socials-edit');
  await server.answer();
  same(await valueOf(at, '#socials-label-0'), 'sea', 'the open editor once they are saved');
  await at.press('#socials-add-github');
  await at.tab.keyboard.type('github.com/ann', DELAY);
  await at.press('#socials-save');
  await server.answer();
  same(server.puts, ['sea', 'sea '], 'the links that were sent');
};
const linkOf = (word) => ({ kind: 'web', url: `https://example.com/${word}`, label: word });
const linksOnTwo = ({ there, here = async () => undefined, sends = null, shown, refused = false }) => async (at) => {
  const server = await linksServer(at);
  server.kept = { ...server.kept, links: ['hill', 'wood'].map(linkOf) };
  await openProfile(at);
  await wait(400);
  await at.press('#socials-edit');
  await at.press('#socials-url-0');
  server.kept = { ...server.kept, links: there.map(linkOf) };
  await here(at);
  if (refused) {
    server.down = true;
    await at.press('#socials-save');
    await at.tab.locator('#socials-status-dialog').waitFor();
    await at.shot(at.tab, 'refused');
    same([server.puts, server.kept.links.map((link) => link.label), (await notices(at)).length], [[], there, 1], 'the saves, the server and the notices while the newest links can not be read');
    server.down = false;
    await wait(600);
    await at.press('#socials-status-dialog-ok');
    await at.tab.locator('#socials-status-dialog').waitFor({ state: 'detached' });
    await wait(600);
  }
  await at.press('#socials-save');
  if (sends) await server.answer();
  await at.tab.locator('#socials-editor').waitFor({ state: 'detached' });
  await wait(300);
  await at.shot(at.tab, 'saved');
  same([server.puts, server.kept.links.map((link) => link.label).join(' '), await linksShown(at), await notices(at)], [sends ? [sends] : [], shown, shown, []], 'the saves, the server, settings and the notices');
};
const addsLake = async (at) => {
  await at.press('#socials-add-web');
  await at.tab.keyboard.type('example.com/lake', DELAY);
  await at.press('#socials-label-2');
  await at.tab.keyboard.type('lake', DELAY);
};
const linksPromised = async (at) => {
  const { tab } = at;
  const server = await linksServer(at);
  server.kept = { ...server.kept, size: 'medium', links: ['hill', 'wood'].map(linkOf) };
  await openProfile(at);
  await wait(400);
  await at.press('#socials-edit');
  await addsLake(at);
  await at.press('label:has(#socials-size-large)');
  await at.press('#socials-save');
  await server.answer(true);
  await tab.locator('#socials-status-dialog').waitFor();
  server.kept = { ...server.kept, links: ['hill', 'wood', 'lake'].map(linkOf) };
  await at.press('#socials-status-dialog-ok');
  await tab.locator('#socials-status-dialog').waitFor({ state: 'detached' });
  await wait(600);
  await at.press('#socials-save');
  await server.answer();
  await tab.locator('#socials-editor').waitFor({ state: 'detached' });
  await wait(300);
  await at.shot(tab, 'saved');
  same([server.puts, server.kept.size, await linksShown(at), await notices(at)], [['hill wood lake', 'hill wood lake'], 'large', 'hill wood lake', []], 'the saves, the size on the server, settings and the notices');
};
const linksRefusedInSettings = async (at) => {
  const server = await savesLinksAndLeaves(at);
  await server.answer(true);
  same([(await notices(at)).length, await linksShown(at)], [1, 'hill'], 'the notice and the links once they are refused');
};
const linksTwice = (refused) => async (at) => {
  const server = await savesLinksAndLeaves(at);
  await labelLink(at, 'lake');
  await at.press('#socials-save');
  await wait(500);
  same(server.puts, ['sea'], 'the saves that are out at once');
  await server.answer(refused);
  same(await valueOf(at, '#socials-label-0'), 'lake', 'the newer words after the older answer');
  await server.answer();
  same([server.puts, server.kept.links[0].label, await linksShown(at), await notices(at)], [['sea', 'lake'], 'lake', 'lake', []], 'the saves, the server, the links and the notices');
};
const linksSavedWhileTyping = async (at) => {
  const { tab } = at;
  const server = await linksServer(at);
  await openProfile(at);
  await labelLink(at, 'sea');
  await at.press('#socials-save');
  await until(() => server.puts.length === 1, 'the links are sent');
  await at.press(BIO);
  await tab.keyboard.type('good mor', DELAY);
  server.waits.shift()(false);
  await tab.keyboard.type('ning all of you', DELAY);
  await wait(1000);
  same([await valueOf(at, BIO), await focus(at), await count(at, 'socials-editor'), await linksShown(at)], ['good morning all of you', 'profile-bio', 0, 'sea'], 'the bio, the cursor, the links editor and the links');
};
const linksSavedWhileNaming = async (at) => {
  const { tab } = at;
  const server = await linksServer(at);
  await openProfile(at);
  await labelLink(at, 'sea');
  await at.press('#socials-save');
  await until(() => server.puts.length === 1, 'the links are sent');
  await at.press('#profile-new-name');
  await tab.keyboard.press('ControlOrMeta+a');
  await tab.keyboard.type('annie', DELAY);
  server.waits.shift()(false);
  await tab.keyboard.type('-by-the-sea', DELAY);
  await wait(1000);
  same([await valueOf(at, '#profile-new-name'), await focus(at), await count(at, 'socials-editor'), await linksShown(at)], ['annie-by-the-sea', 'profile-new-name', 0, 'sea'], 'the name, the cursor, the links editor and the links');
};
const linksCorrectedWhileTyping = async (at) => {
  const { tab } = at;
  const server = await linksServer(at);
  await openProfile(at);
  await labelLink(at, 'se');
  await at.press('#socials-save');
  await until(() => server.puts.length === 1, 'the first links are sent');
  await labelLink(at, 'sea');
  await at.press('#socials-save');
  let kept = null;
  await tab.route(/\/api\/users\/ann$/, async (route) => {
    if (route.request().method() === 'PUT') kept = route.request().postDataJSON().bio;
    return route.fallback();
  });
  await at.press(BIO);
  await tab.keyboard.type('good mor', DELAY);
  server.waits.shift()(true);
  await tab.keyboard.type('ning all ', DELAY);
  await until(() => server.waits.length, 'the correction is out');
  server.waits.shift()(false);
  await tab.keyboard.type('of you', DELAY);
  await until(() => kept === 'good morning all of you', 'the whole status is saved');
  await wait(500);
  same([await valueOf(at, BIO), await focus(at), await count(at, 'socials-editor'), await linksShown(at), await notices(at)], ['good morning all of you', 'profile-bio', 0, 'sea', []], 'the status, the cursor, the links editor, the links and the notices');
};
const SHUTS_LINKS = {
  press: (at) => at.press('#socials-save'),
  enter: async ({ tab }) => {
    await tab.locator('#socials-save').focus();
    await tab.keyboard.press('Enter');
  },
  keys: saveByKeys,
  cancel: (at) => at.press('#socials-cancel'),
  discard: async (at) => {
    await at.press('#socials-cancel');
    await at.tab.locator('#socials-discard-confirm-yes').waitFor();
    await wait(600);
    await at.press('#socials-discard-confirm-yes');
  }
};
const linksShutAtRest = (how) => async (at) => {
  const { tab } = at;
  const server = await linksServer(at);
  await openProfile(at);
  if (how === 'cancel') await at.press('#socials-edit');
  else await labelLink(at, 'sea');
  await SHUTS_LINKS[how](at);
  if (how !== 'cancel' && how !== 'discard') await server.answer();
  await tab.locator('#socials-editor').waitFor({ state: 'detached' });
  await wait(300);
  same(await focus(at), 'socials-edit', 'the focus once the links editor is shut');
  await tab.keyboard.press('Enter');
  await tab.locator('#socials-editor').waitFor();
};
const linksAgain = (how, leaves = false) => async (at) => {
  const { tab } = at;
  const server = await linksServer(at);
  await openProfile(at);
  await labelLink(at, 'sea');
  await SHUTS_LINKS[how](at);
  await until(() => server.puts.length === 1, 'the links are sent');
  await labelLink(at, 'lake');
  await wait(600);
  await SHUTS_LINKS[how](at);
  await wait(500);
  same(server.puts, ['sea'], 'the saves that are out at once');
  if (leaves) await shutsSettings(at);
  await server.answer();
  await until(() => server.puts.length === 2, 'the newer links are sent');
  if (!leaves) same([await valueOf(at, '#socials-label-0'), await notices(at)], ['lake', []], 'the newer words and the notices after the older answer');
  await server.answer();
  if (!leaves) {
    await tab.locator('#socials-editor').waitFor({ state: 'detached' });
    await wait(300);
    same(await focus(at), 'socials-edit', 'the focus once the links editor is shut');
  } else await openProfile(at);
  same([server.puts, server.kept.links[0].label, await linksShown(at), await notices(at)], [['sea', 'lake'], 'lake', 'lake', []], 'the saves, the server, the links and the notices');
};
const renamedWhileTyping = async (at) => {
  const { tab } = at;
  const server = await linksServer(at);
  await openProfile(at);
  await labelLink(at, 'sea');
  await at.press('#profile-new-name');
  await tab.keyboard.press('ControlOrMeta+a');
  await tab.keyboard.type('annie');
  await at.press('#profile-rename');
  await until(() => server.renames.length, 'the rename is out');
  await at.press('#socials-label-0');
  await tab.keyboard.press('End');
  await tab.keyboard.type(' and', DELAY);
  server.renames.shift()();
  await until(async () => (await tab.locator('#profile-new-name').last().inputValue()) === 'annie' && (await tab.locator('#profile-new-name').last().isDisabled()), 'the rename is accepted');
  await wait(700);
  await tab.keyboard.type(' hill', DELAY);
  await at.shot(tab, 'renamed');
  const heads = await tab.locator('#user-modal h3').allTextContents();
  same([heads.filter((head) => head === 'links').length, heads.filter((head) => head === 'username').length], [1, 1], 'the links and the username sections');
  same([await valueOf(at, '#socials-label-0'), await focus(at)], ['sea and hill', 'socials-label-0'], 'the typed link and the cursor');
  await at.press('#socials-save');
  await server.answer();
  same([server.puts, await linksShown(at)], [['sea and hill'], 'sea and hill'], 'the links that are sent');
};
const openSecurity = async (at) => {
  await openProfile(at);
  await at.press('#tab-security');
  await at.tab.locator('#profile-bio').waitFor({ state: 'detached' });
  await wait(500);
};
const backToProfile = async (at) => {
  await at.press('#tab-profile');
  await at.tab.locator('#profile-bio:not([disabled])').waitFor();
  await wait(500);
};
const pickedOnPage = (id, ...steps) => async (at) => {
  const { tab, phone } = at;
  const land = await LANDS.status.lands(at);
  for (const step of steps) await step(at);
  const settings = await count(at, 'user-modal');
  same(await notices(at), [], 'the notices before the answer');
  land();
  await tab.locator(`#${id}`).waitFor({ timeout: 3000 });
  await wait(700);
  const told = () => tab.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((el) => el.id).filter((one) => one !== 'user-modal'));
  same(await told(), [id], 'the notices');
  same(await tab.locator(`#${id}`).innerText().then((words) => words.includes('down for a moment')), true, 'the reason in the notice');
  await at.shot(tab, 'told');
  await (phone ? tab.goBack() : tab.keyboard.press('Escape'));
  await tab.locator(`#${id}`).waitFor({ state: 'detached', timeout: 3000 });
  await wait(700);
  same([await told(), await count(at, 'user-modal')], [[], settings], 'the notices and settings after one escape or back');
  if (settings) await shutsSettings(at);
  await openProfile(at);
  await wait(900);
  same([await told(), await KEPT.presence[0](at)], [[], true], 'the notices and the presence once settings is opened again');
};
const CROP_LINE = 'go - to the = sea';
const CROP_LINK = 'example.com/go-to-the=sea';
const PICTURE = 'held9';
const HREF = '#about-set-href';
const INK = '#about-modal-ink-held1-md';
const box9 = ({ api }) => api.draft.blocks.find((b) => b.id === PICTURE);
const asksCrop = async (at, first) => {
  const { tab, api } = at;
  const { blocks } = api.draft;
  blocks.push({ ...blocks[0], id: PICTURE, kind: 'image', md: '', file: 7, row: 11 });
  const picture = await tab.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 600, height: 300 });
    const draw = canvas.getContext('2d');
    for (const [i, color] of ['teal', 'gold', 'coral', 'navy'].entries()) {
      draw.fillStyle = color;
      draw.fillRect(i * 150, 0, 150, 300);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  });
  let let_;
  let asked = false;
  let held = null;
  await tab.route(/\/api\/users\/ann\/about-file/, async (route) => {
    if (route.request().method() === 'PUT') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: 99, type: 'image/webp', src: '/api/users/ann/about-file/99' }) });
    asked = held !== null;
    await held;
    await route.fulfill({ contentType: 'image/png', headers: { 'cache-control': 'no-store' }, body: Buffer.from(picture, 'base64') }).catch(() => undefined);
  });
  await at.reload();
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await wait(700);
  await first?.();
  await openBlock(PICTURE)(at);
  held = new Promise((done) => (let_ = done));
  await at.press('#about-change-image');
  await until(() => asked, 'the picture is asked for');
  return let_;
};
const cropBox = ({ tab }) => tab.locator('#crop-box').evaluate((el) => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight].join(' '));
const restingBox = async (at) => {
  await at.press('#crop-reset');
  await wait(200);
  return cropBox(at);
};
const typesOver = async (at, sel, line = CROP_LINE) => {
  const { tab } = at;
  await tab.locator(sel).click();
  await until(async () => `#${await focus(at)}` === sel, 'the cursor is in the field');
  await tab.keyboard.press('ControlOrMeta+a');
  const land = at.land;
  await tab.keyboard.type(line.slice(0, 3), DELAY);
  setTimeout(land, 60);
  await tab.keyboard.type(line.slice(3), DELAY);
  await tab.locator('#crop-box').waitFor({ timeout: 3000 });
};
const cropFocus = (at) => until(async () => (await focus(at)) === 'crop-box', 'the crop window takes the focus');
const cropOver = (field) => async (at) => {
  const { tab, api } = at;
  at.land = await asksCrop(at);
  const sel = field === 'link' ? HREF : INK;
  if (field === 'text') {
    await shut(at);
    await openBlock('held1')(at);
  }
  const line = field === 'link' ? CROP_LINK : CROP_LINE;
  await typesOver(at, sel, line);
  same([await valueOf(at, sel), `#${await focus(at)}`], [line, sel], 'the words and the cursor while the crop window stands');
  await at.shot(tab, 'typed');
  await cropFocus(at);
  same(await valueOf(at, sel), line, 'the words once the crop window has the focus');
  const found = await cropBox(at);
  await tab.keyboard.press('ArrowRight');
  await tab.keyboard.press('+');
  expect((await cropBox(at)) !== found, 'the keys of the crop window do nothing');
  same(found, await restingBox(at), 'the box after the typing');
  await at.press('#crop-use');
  await tab.locator('#crop').waitFor({ state: 'detached' });
  await until(() => box9(at).file === 99, 'the cut picture is saved');
  const { blocks } = api.draft;
  same([box9(at).href, blocks.find((b) => b.id === 'held1').md, blocks.filter((b) => b.file).length], field === 'link' ? [`https://${CROP_LINK}`, 'old words', 1] : ['', CROP_LINE, 1], 'the saved draft');
  same(`#${await focus(at)}`, sel, 'the cursor after the crop');
};
const cropAtRest = async (at) => {
  const land = await asksCrop(at);
  await wait(400);
  land();
  const { tab } = at;
  await tab.locator('#crop-box').waitFor();
  await wait(150);
  same([await focus(at), await tab.locator('#crop').evaluate((el) => el.matches(':modal'))], ['crop-box', true], 'the focus');
  await tab.keyboard.press('ArrowRight');
  await tab.keyboard.press('Escape');
  await tab.locator('#crop').waitFor({ state: 'detached' });
  expect(await tab.locator('#about-block-modal').count(), 'escape closed the block too');
};
const cropLeft = (how) => async (at) => {
  const { tab } = at;
  at.land = await asksCrop(at);
  await typesOver(at, HREF);
  await (how === 'back' ? tab.goBack() : tab.keyboard.press('Escape'));
  await tab.locator('#crop').waitFor({ state: 'detached', timeout: 3000 });
  await wait(300);
  await tab.keyboard.type(' ok', DELAY);
  same([await valueOf(at, HREF), `#${await focus(at)}`, box9(at).file], [`${CROP_LINE} ok`, HREF, 7], 'the words, the cursor and the picture');
};
const cropPressed = async (at) => {
  const { tab } = at;
  at.land = await asksCrop(at);
  await typesOver(at, HREF);
  const found = await cropBox(at);
  await tab.keyboard.press('End');
  await at.press('#crop-zoom-in');
  await wait(200);
  expect(await tab.evaluate(() => document.activeElement?.closest('dialog:modal')?.id === 'crop'), 'the pressed window does not take the focus at once');
  expect((await cropBox(at)) !== found, 'the press did nothing');
  await at.press('#crop-cancel');
  await tab.locator('#crop').waitFor({ state: 'detached' });
  same([await valueOf(at, HREF), `#${await focus(at)}`], [CROP_LINE, HREF], 'the words and the cursor');
};
const cropInForm = async (at) => {
  const tab = await at.context.newPage();
  const form = { tab, phone: at.phone };
  let land;
  const held = new Promise((done) => (land = done));
  await tab.route(/\/CropDialog-[^/]*\.js$/, async (route) => {
    await held;
    await route.fallback().catch(() => undefined);
  });
  const answers = (path, body) => tab.route(`**${path}`, (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) }));
  await answers('/api/explore', { yours: [], discover: [], groups_per_owner: 2 });
  await answers('/api/groups/trending', { updated_at: 1, groups: [] });
  await tab.goto(new URL('/groups', at.home).href);
  await tab.evaluate(() => history.replaceState({ usr: { make: true }, key: 'linked', idx: 0 }, ''));
  await tab.reload();
  const field = tab.locator('#groups-make-name');
  await field.waitFor({ timeout: 15000 });
  const picture = await tab.evaluate(() => Object.assign(document.createElement('canvas'), { width: 600, height: 300 }).toDataURL('image/png').split(',')[1]);
  await tab.locator('#groups-make-icon-pick').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') });
  await field.click();
  await tab.keyboard.type('sea', DELAY);
  land();
  await tab.keyboard.type('-side-people', DELAY);
  await tab.locator('#crop-box').waitFor({ timeout: 3000 });
  same([await field.inputValue(), await focus(form)], ['sea-side-people', 'groups-make-name'], 'the name and the cursor');
  await cropFocus(form);
  await tab.locator('#crop-use').click();
  await tab.locator('#crop').waitFor({ state: 'detached' });
  same([await field.inputValue(), await focus(form), await tab.locator('#groups-make img[src^="blob:"]').count() > 0], ['sea-side-people', 'groups-make-name', true], 'the name, the cursor and the picture');
};
const cropComposed = async (at) => {
  const { tab, context } = at;
  at.land = await asksCrop(at);
  await shut(at);
  await openBlock('held1')(at);
  await tab.locator(INK).click();
  await tab.keyboard.press('ControlOrMeta+a');
  const cdp = await context.newCDPSession(tab);
  const step = (text) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  await step('に');
  await wait(150);
  at.land();
  await wait(300);
  await step('にほ');
  await tab.locator('#crop-box').waitFor();
  await wait(1800);
  same(`#${await focus(at)}`, INK, 'the cursor while a word is being composed');
  await step('にほんご');
  await cdp.send('Input.insertText', { text: '日本語' });
  await cropFocus(at);
  same(await valueOf(at, INK), '日本語', 'the composed word');
};
const layers = ({ tab }, ids) =>
  tab.evaluate((all) => {
    const how = (el) => (!el ? 'gone' : el.tagName !== 'DIALOG' ? 'up' : !el.matches(':modal') ? 'beside' : el.contains(document.activeElement) ? 'has the focus' : 'modal');
    return all.map((id) => `${id}: ${how(document.getElementById(id))}`).join(', ');
  }, ids);
const HEADING = 'held8';
const UNDER = {
  ...FIELDS,
  title: { sel: `#about-modal-ink-${HEADING}-title`, first: async ({ api }) => void api.draft.blocks.push({ ...api.draft.blocks[0], id: HEADING, kind: 'heading', title: 'my page', md: '', row: 16 }), open: openBlock(HEADING) }
};
const newerOverCrop = async (at) => {
  const { api, tab } = at;
  const { blocks } = api.draft;
  const let_ = at.holdRead();
  at.elsewhere('old words', 'second THEIRS');
  api.draft.blocks.push(blocks.find((b) => b.id === PICTURE));
  await openBlock('held1')(at);
  await tab.locator(INK).click();
  await tab.keyboard.type(' mine');
  await shut(at);
  await until(() => api.log.includes('save 409'), 'the save is refused');
  return let_;
};
const BEFORE_EDIT = new Set(['status', 'presenceLeft']);
const cropUnder = async (at, field, what, quiet = false, { before, after } = {}) => {
  const { tab } = at;
  const { sel, first, open } = UNDER[field];
  const { id } = LANDS[what];
  const land = {};
  await first?.(at);
  land.crop = await asksCrop(at, async () => {
    if (BEFORE_EDIT.has(what)) land.over = await LANDS[what].lands(at);
  });
  await shut(at);
  if (what === 'newer') land.over = await newerOverCrop(at);
  else if (!BEFORE_EDIT.has(what)) land.over = await LANDS[what].lands(Object.assign(at, { edit: () => editing(at) }));
  await before?.(at);
  await open(at);
  await after?.(at);
  await (after || before ? tab.locator(sel).first().focus() : tab.locator(sel).first().click());
  await until(async () => `#${await focus(at)}` === sel, 'the cursor is in the field');
  await tab.keyboard.press('ControlOrMeta+a');
  setTimeout(land.crop, 130);
  await tab.keyboard.type('we go - to', DELAY);
  await tab.locator('#crop-box').waitFor({ timeout: 3000 });
  if (quiet) {
    await cropFocus(at);
    land.over();
  } else {
    setTimeout(land.over, 130);
    await tab.keyboard.type(' the = sea', DELAY);
  }
  await tab.locator(`#${id}`).waitFor({ timeout: 3000 });
  const up = { sel, id, ids: field === 'chat' ? [id, 'crop', 'friend-chat'] : [id, 'crop', 'about-block-modal'], words: quiet ? 'we go - to' : 'we go - to the = sea' };
  await wait(1200);
  same(await layers(at, up.ids), `${id}: ${quiet ? 'has the focus' : 'beside'}, crop: ${quiet ? 'modal' : 'beside'}, ${up.ids[2]}: up`, 'the windows before the first press');
  return up;
};
const stand = async (at, up, notice, crop, when) => same(await layers(at, up.ids), `${up.id}: ${notice}, crop: ${crop}, ${up.ids[2]}: up`, `the windows ${when}`);
const CROP_WAITS = 'this picture is waiting';
const hearsWindows = ({ tab }) =>
  tab.evaluate(() => {
    window.windowsTold = [];
    new MutationObserver((changes) => {
      for (const { target, addedNodes } of changes)
        for (const node of addedNodes) if (target.id && /-(said|again)$/.test(target.id) && node.textContent.trim()) window.windowsTold.push(node.textContent.trim());
    }).observe(document, { childList: true, subtree: true });
  });
const windowsTold = ({ tab }) => tab.evaluate(() => window.windowsTold.splice(0));
const pressesOut = (at, how) => (how === 'back' ? at.tab.goBack() : at.tab.keyboard.press('Escape'));
const typesOn = (field, what, how = 'escape') => async (at) => {
  const { tab } = at;
  const up = await cropUnder(at, field, what);
  await hearsWindows(at);
  await pressesOut(at, how);
  await wait(200);
  await tab.keyboard.type(' and - on = we go', DELAY);
  await stand(at, up, 'gone', 'beside', 'while typing goes on');
  same([await valueOf(at, up.sel), `#${await focus(at)}`], [`${up.words} and - on = we go`, up.sel], 'the words and the cursor after one press');
  await at.shot(tab, 'typed-on');
  await cropFocus(at);
  same(await windowsTold(at), [CROP_WAITS], 'what a screen reader is told after one press');
  same(await cropBox(at), await restingBox(at), 'the box after the typing');
  await at.press('#crop-use');
  await tab.locator('#crop').waitFor({ state: 'detached' });
  await until(() => box9(at).file === 99, 'the cut picture is saved');
  same([await valueOf(at, up.sel), `#${await focus(at)}`], [`${up.words} and - on = we go`, up.sel], 'the words and the cursor after the crop');
};
const settingsSeen = async (at) => {
  await openProfile(at, '#profile-new-name');
  await at.tab.keyboard.press('Escape');
  await at.tab.locator('#user-modal').waitFor({ state: 'detached' });
  await wait(500);
};
const MOVES = {
  chat: { sel: CHAT, from: 'text', after: openChat },
  block: { sel: '#about-modal-ink-held1-md', from: 'chat', before: openBlock('held1') },
  search: { sel: SEARCH, from: 'text', turned: true },
  settings: { sel: '#profile-new-name', opens: '#settings', from: 'text', turned: true, before: settingsSeen }
};
const movesOn = (where, gap) => async (held) => {
  const { tab } = held;
  const { sel, opens, from, turned, ...order } = MOVES[where];
  const at = turned && held.phone ? Object.assign(held, { phone: false }) : held;
  const { width, height } = tab.viewportSize();
  if (turned && width < height) await tab.setViewportSize({ width: height, height: width });
  const up = await cropUnder(at, from, 'preset', false, order);
  await hearsWindows(at);
  await tab.keyboard.press('Escape');
  await wait(200);
  await tab.evaluate(() => {
    window.keyAt = [];
    window.quietFrom = [];
    addEventListener('keydown', () => window.keyAt.push(performance.now()), true);
    for (const kind of ['keydown', 'input', 'focusin']) addEventListener(kind, () => window.quietFrom.push(performance.now()), true);
    document.addEventListener('focusin', () => (window.cropAt ??= document.activeElement.closest('#crop') ? performance.now() : undefined));
  });
  await tab.keyboard.type(' and', DELAY);
  await tab.evaluate(
    ([to, button]) =>
      new Promise((done) => {
        const go = () => {
          const field = document.querySelector(to);
          if (!field || field.disabled) return;
          drawn.disconnect();
          field.focus({ preventScroll: true });
          if (field.select) field.select();
          else getSelection().selectAllChildren(field);
          done();
        };
        const drawn = new MutationObserver(go);
        setTimeout(() => {
          drawn.observe(document, { childList: true, subtree: true, attributeFilter: ['disabled'] });
          if (button) document.querySelector(button).click();
          go();
        }, 700 - (performance.now() - window.keyAt.at(-1)));
      }),
    [sel, opens]
  );
  await wait(gap);
  await tab.keyboard.type('we go - on', DELAY);
  const [old, typed, cursor, windows] = await Promise.all([valueOf(at, up.sel), valueOf(at, sel), focus(at), layers(at, [up.id, 'crop'])]);
  const waits = await tab.evaluate(() => {
    const from = [...window.quietFrom.filter((time) => time >= window.keyAt[3]), performance.now()];
    return from.slice(1).map((time, n) => Math.round(time - from[n]));
  });
  if (Math.max(...waits) >= 950) throw tooSlow(waits.filter((ms) => ms > 50), [old, typed, cursor, windows]);
  same([old, typed, `#${cursor}`], [`${up.words} and`, 'we go - on', sel], 'the words of both fields and the cursor');
  same(windows, `${up.id}: gone, crop: beside`, 'the windows while typing goes on');
  await at.shot(tab, 'moved-on');
  await cropFocus(at);
  const rest = await tab.evaluate(() => window.cropAt - window.keyAt.at(-1));
  expect(rest > 950 && rest < 2000, `the crop window came ${Math.round(rest)} ms after the last key`);
  same(await windowsTold(at), [CROP_WAITS], 'what a screen reader is told');
  same(await cropBox(at), await restingBox(at), 'the box after the typing');
  same(await valueOf(at, sel), 'we go - on', 'the words once the crop window has the focus');
};
const twoPresses = (gap, how = 'escape', quiet = false, what = 'preset') => async (at) => {
  const { tab } = at;
  const up = await cropUnder(at, 'text', what, quiet);
  await tab.evaluate(() => {
    window.heardAt = [];
    for (const kind of ['keydown', 'popstate']) addEventListener(kind, () => window.heardAt.push(performance.now()), true);
  });
  await hearsWindows(at);
  await pressesOut(at, how);
  await wait(gap);
  await pressesOut(at, how);
  await wait(400);
  const [first, ...others] = await tab.evaluate(() => window.heardAt);
  if (others.some((later) => later - first > 950)) return console.log(`the second press came too late to judge, ${gap} ms`);
  await stand(at, up, 'gone', 'has the focus', 'after two presses');
  same(await windowsTold(at), quiet ? [] : [CROP_WAITS], 'what a screen reader is told after two presses');
  await wait(1000);
  await pressesOut(at, how);
  await wait(400);
  await stand(at, up, 'gone', 'gone', 'after the third press');
  same([await valueOf(at, up.sel), `#${await focus(at)}`, box9(at).file], [up.words, up.sel, 7], 'the words, the cursor and the picture');
};
const holdsEscape = async ({ tab }) => {
  await tab.keyboard.down('Escape');
  await wait(500);
  for (let n = 0; n < 30; n += 1, await wait(33)) await tab.keyboard.down('Escape');
  await tab.keyboard.up('Escape');
  await wait(400);
};
const heldOverCrop = (quiet) => async (at) => {
  const up = await cropUnder(at, 'text', 'preset', quiet);
  await hearsWindows(at);
  await holdsEscape(at);
  await stand(at, up, 'gone', 'has the focus', 'after a held escape');
  same(await windowsTold(at), quiet ? [] : [CROP_WAITS], 'what a screen reader is told after a held escape');
  await holdsEscape(at);
  await stand(at, up, 'gone', 'gone', 'after a second held escape');
  await holdsEscape(at);
  same(await layers(at, up.ids), `${up.id}: gone, crop: gone, about-block-modal: gone`, 'the windows after a third held escape');
};
const heldOverPicker = async (at) => {
  const { tab } = at;
  const ids = ['about-newer-draft', 'about-cell-picker'];
  const land = await LANDS.newer.lands(at);
  await tab.locator('#about-canvas [data-cell]').first().focus();
  await tab.keyboard.press('Enter');
  await tab.locator('#about-cell-picker').waitFor();
  land();
  await at.notice.waitFor();
  await wait(1200);
  await holdsEscape(at);
  same(await layers(at, ids), 'about-newer-draft: gone, about-cell-picker: up', 'the windows after a held escape');
  await holdsEscape(at);
  same(await layers(at, ids), 'about-newer-draft: gone, about-cell-picker: gone', 'the windows after a second held escape');
};
const heldOverUnlock = async (at) => {
  const { tab } = at;
  const ids = ['profile-status-error', 'shield-unlock-sheet', 'friend-chat'];
  const unlock = await LANDS.unlock.lands(at);
  const status = await LANDS.status.lands(at);
  await tab.locator(SEARCH).first().click();
  for (const [land, id] of [[unlock, ids[1]], [status, ids[0]]]) {
    setTimeout(land, 130);
    await tab.keyboard.type('we all go', DELAY);
    await tab.locator(`#${id}`).waitFor({ timeout: 3000 });
  }
  await wait(1200);
  await holdsEscape(at);
  same(await layers(at, ids), 'profile-status-error: gone, shield-unlock-sheet: beside, friend-chat: up', 'the windows after a held escape');
  same([await valueOf(at, SEARCH), `#${await focus(at)}`], ['we all gowe all go', SEARCH], 'the words and the cursor');
  await holdsEscape(at);
  same(await layers(at, ids), 'profile-status-error: gone, shield-unlock-sheet: gone, friend-chat: up', 'the windows after a second held escape');
};
const heldOverSettings = async (at) => {
  const land = await LANDS.presence.lands(at);
  land();
  await at.tab.locator('#presence-note-dialog').waitFor();
  await wait(1200);
  await holdsEscape(at);
  same(await layers(at, ['presence-note-dialog', 'user-modal']), 'presence-note-dialog: gone, user-modal: has the focus', 'the windows after a held escape');
  await holdsEscape(at);
  same(await layers(at, ['presence-note-dialog', 'user-modal']), 'presence-note-dialog: gone, user-modal: gone', 'the windows after a second held escape');
};
const SETS_OFF = ['presence', 'links', 'bio', 'unlock', 'unsent', 'status', 'newer', 'reason', 'preset'];
const stateOf = async ({ tab }, whats, sel) => {
  const got = await tab.evaluate(([ids, field]) => {
    const how = (el) => (!el?.open ? 'gone' : !el.matches(':modal') ? 'beside' : el.contains(document.activeElement) ? 'has the focus' : 'modal');
    return [...ids.map((id) => how(document.getElementById(id))), document.activeElement === document.querySelector(field) ? 'typing' : 'not typing'];
  }, [whats.map((what) => LANDS[what].id), sel]);
  return got.map((how, n) => `${whats[n] ?? 'cursor'}: ${how}`).join(', ');
};
const drawnOnTop = ({ tab }, id) =>
  tab.evaluate((one) => {
    const { left, top, width, height } = document.getElementById(one).getBoundingClientRect();
    return document.elementFromPoint(left + width / 2, top + height / 2)?.closest('dialog')?.id;
  }, id);
const caretToEnd = ({ tab }) =>
  tab.evaluate(() => {
    const el = document.activeElement;
    if (el.isContentEditable) {
      getSelection().selectAllChildren(el);
      getSelection().collapseToEnd();
    } else el.setSelectionRange?.(el.value.length, el.value.length);
  });
const inTurn = (field, whats, how) => async (at) => {
  const { sel, open } = FIELDS[field];
  const { tab } = at;
  const land = {};
  for (const what of SETS_OFF.filter((one) => whats.includes(one))) land[what] = await LANDS[what].lands(at);
  await open(at);
  await tab.locator(sel).first().click();
  await until(async () => `#${await focus(at)}` === sel, 'the cursor is in the field');
  await tab.keyboard.press('ControlOrMeta+a');
  let words = '';
  const type = async (more) => {
    if (words) await caretToEnd(at);
    words += more;
    await tab.keyboard.type(more, DELAY);
  };
  for (const what of whats) {
    setTimeout(land[what], 130);
    await type(words ? ' to sea' : 'we all go');
    await tab.locator(`#${LANDS[what].id}`).waitFor({ timeout: 3000 });
  }
  same(await drawnOnTop(at, LANDS[whats.at(-1)].id), LANDS[whats.at(-1)].id, 'the notice drawn on top');
  const got = [];
  const wanted = [];
  const see = async (after, states, cursor) => {
    await wait(400);
    await at.shot(tab, after.replaceAll(' ', '-') + got.length);
    got.push(`${after} > ${await stateOf(at, whats, sel)}`);
    wanted.push(`${after} > ${whats.map((what, n) => `${what}: ${states[n]}`).join(', ')}, cursor: ${cursor}`);
  };
  const states = whats.map(() => 'beside');
  await see('at rest', states, 'typing');
  for (let front = whats.length - 1; front >= 0; front -= 1) {
    if (how === 'right behind a letter') {
      await type('n');
      await tab.keyboard.press('Escape');
      states[front] = 'has the focus';
      await see('escape right behind a letter', states, 'not typing');
      await wait(400);
      await tab.keyboard.press('Escape');
    } else {
      await wait(800);
      await (how === 'back' ? tab.goBack() : tab.keyboard.press('Escape'));
    }
    states[front] = 'gone';
    await see(how === 'back' ? 'back' : 'escape', states, 'typing');
  }
  expect(JSON.stringify(got) === JSON.stringify(wanted), `after ${got.join(' | ')} -- wanted ${wanted.join(' | ')}`);
  await type(' ok');
  same([await valueOf(at, sel), `#${await focus(at)}`], [words, sel], 'the words and the cursor');
};
const cursorOf = ({ tab }, sel) =>
  tab.evaluate((one) => {
    const el = document.querySelector(one);
    if (document.activeElement !== el) return 'no cursor';
    if (!el.isContentEditable) return `${el.selectionStart} to ${el.selectionEnd}, ${el.selectionDirection === 'backward' ? 'backwards' : 'forwards'}`;
    const { anchorNode, anchorOffset, focusNode, focusOffset } = getSelection();
    const [from, to] = [[anchorNode, anchorOffset], [focusNode, focusOffset]].map(([node, offset]) => {
      const before = document.createRange();
      before.setStart(el, 0);
      before.setEnd(node, offset);
      return before.toString().replace(/\u200b/g, '').length;
    });
    return `${Math.min(from, to)} to ${Math.max(from, to)}, ${to < from ? 'backwards' : 'forwards'}`;
  }, sel);
const WAYS = {
  escape: ({ tab }) => tab.keyboard.press('Escape'),
  ok: (at, id) => at.press(`#${id}-ok`),
  x: (at, id) => at.press(`#${id}-close`),
  beside: ({ tab, phone }) => (phone ? tab.touchscreen.tap(195, 60) : tab.mouse.click(300, 60))
};
const cursorBack = (field, whats, how, pick = 0) => async (at) => {
  const { sel, first, open } = FIELDS[field];
  const { tab } = at;
  await first?.(at);
  const land = {};
  for (const what of [...SETS_OFF, 'left', 'follow'].filter((one) => whats.includes(one))) land[what] = await LANDS[what].lands(at);
  await open(at);
  await tab.locator(sel).first().click();
  await until(async () => `#${await focus(at)}` === sel, 'the cursor is in the field');
  await tab.keyboard.press('ControlOrMeta+a');
  await tab.keyboard.type('one', DELAY);
  for (const what of whats) {
    land[what]();
    await tab.locator(`#${LANDS[what].id}`).waitFor({ timeout: 4000 });
  }
  await tab.keyboard.type(' two six', DELAY);
  for (let n = 0; n < 4; n += 1) await tab.keyboard.press('ArrowLeft');
  for (let n = 0; n < pick; n += 1) await tab.keyboard.press('Shift+ArrowLeft');
  const place = pick ? `${7 - pick} to 7, backwards` : '7 to 7, forwards';
  same([await valueOf(at, sel), await cursorOf(at, sel)], ['one two six', place], 'the words and the cursor before the escape');
  for (const id of whats.map((what) => LANDS[what].id).reverse()) {
    await tab.keyboard.press('Escape');
    await until(() => inNotice(at, id), 'the notice has the focus');
    await wait(700);
    await WAYS[how](at, id);
    await tab.locator(`#${id}`).waitFor({ state: 'detached', timeout: 3000 });
    await wait(400);
    same([await valueOf(at, sel), await cursorOf(at, sel)], ['one two six', place], `the words and the cursor after ${id} is closed`);
  }
  await at.shot(tab, 'closed');
  await tab.keyboard.type('!');
  same(await valueOf(at, sel), `${'one two'.slice(0, 7 - pick)}! six`, 'where the next letter lands');
};
const threeAtRest = (presses) => async (at) => {
  const { tab } = at;
  const whats = ['preset', 'status', 'follow'];
  const ids = whats.map((what) => LANDS[what].id);
  const land = {};
  for (const what of whats) land[what] = await LANDS[what].lands(at);
  await tab.mouse.click(640, 8);
  await wait(300);
  for (const what of whats) {
    land[what]();
    await wait(250);
  }
  await wait(1200);
  const seen = [];
  for (let n = 0; n <= ids.length; n += 1) {
    if (n && presses) await tab.locator(`#${ids[ids.length - n]}-title`).click();
    if (n) await tab.keyboard.press('Escape');
    if (n) await wait(700);
    seen.push(await tab.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((el) => el.id)));
  }
  same(seen.map((up) => ids.filter((id) => up.includes(id))), [3, 2, 1, 0].map((left) => ids.slice(0, left)), 'the notices at first and after each escape');
};
const leftWithTwo = async (at) => {
  const { tab } = at;
  const land = { status: await LANDS.status.lands(at), newer: await LANDS.newer.lands(at) };
  await tab.locator(SEARCH).first().click();
  for (const what of ['newer', 'status']) {
    land[what]();
    await tab.keyboard.type('we go', DELAY);
    await tab.locator(`#${LANDS[what].id}`).waitFor();
  }
  await tab.evaluate(() => document.activeElement.blur());
  await wait(700);
  const both = ['newer', 'status'];
  same(await stateOf(at, both, SEARCH), 'newer: beside, status: has the focus, cursor: not typing', 'the notices once the field is left');
  await tab.keyboard.press('Enter');
  await wait(700);
  same(await stateOf(at, both, SEARCH), 'newer: has the focus, status: gone, cursor: not typing', 'the notices after enter');
  await tab.keyboard.press('Enter');
  await wait(400);
  same(await stateOf(at, both, SEARCH), 'newer: gone, status: gone, cursor: not typing', 'the notices after the second enter');
};
const listens = ({ tab }) =>
  tab.evaluate(() => {
    const words = () => new Map([...document.querySelectorAll('[role=alert], [role=status], [aria-live]')].filter((el) => el.getAttribute('aria-live') !== 'off').map((el) => [el, el.textContent.replace(/\s+/g, ' ').trim()]));
    window.told = [];
    let was = words();
    new MutationObserver(() => {
      const now = words();
      for (const [el, says] of now) if (says && was.get(el) !== says) window.told.push(`${el.id}, ${el.getAttribute('role') === 'alert' ? 'alert' : 'polite'}: ${says}`);
      was = now;
    }).observe(document, { attributes: true, characterData: true, childList: true, subtree: true });
  });
const toldSince = ({ tab }) => tab.evaluate(() => window.told.splice(0));
const SAYS = {
  bio: 'not saved down for a moment',
  presence: 'not saved down for a moment',
  avatar: 'not saved down for a moment',
  links: 'not saved down for a moment',
  rename: 'down for a moment',
  confirm: 'down for a moment',
  reason: 'not published down for a moment',
  newer: 'newer draft saved elsewhere undo brings yours back',
  preset: 'preset not saved',
  status: 'presence not saved down for a moment'
};
const came = (what) => `${LANDS[what].id}-said, alert: ${SAYS[what]}`;
const again = (what) => `${LANDS[what].id}-again, polite: ${SAYS[what]}`;
const NEWS = { reason: ['about-draft, polite: draft'] };
const heardInTurn = (field, whats) => async (at) => {
  const { sel, open } = FIELDS[field];
  const { tab } = at;
  const land = {};
  for (const what of [...SETS_OFF, 'avatar', 'rename', 'confirm'].filter((one) => whats.includes(one))) land[what] = await LANDS[what].lands(at);
  await open(at);
  await tab.locator(sel).first().click();
  await until(async () => `#${await focus(at)}` === sel, 'the cursor is in the field');
  await tab.keyboard.press('ControlOrMeta+a');
  await listens(at);
  for (const what of whats) {
    setTimeout(land[what], 60);
    await tab.keyboard.type('we go', DELAY);
    await tab.locator(`#${LANDS[what].id}`).waitFor({ timeout: 3000 });
    await wait(400);
    same(await toldSince(at), [came(what)], `what is told when ${what} comes`);
  }
  await wait(800);
  for (let front = whats.length - 1; front >= 0; front -= 1) {
    await tab.keyboard.press('Escape');
    await tab.locator(`#${LANDS[whats[front]].id}`).waitFor({ state: 'detached', timeout: 3000 });
    await wait(1100);
    same([await toldSince(at), `#${await focus(at)}`], [front ? [again(whats[front - 1])] : (NEWS[whats[0]] ?? []), sel], `what is told once ${whats[front]} is closed, and the cursor`);
  }
};
const heardByFocus = (what) => async (at) => {
  const land = await LANDS[what].lands(at);
  await listens(at);
  land();
  await until(async () => (await focus(at)) === `${LANDS[what].id}-ok`, 'the notice has the focus');
  await wait(400);
  same(await toldSince(at), [], 'what is told beside the focus');
};
const looksFor = ({ tab }, id) =>
  tab.evaluate((id) => {
    window.looked = [];
    const look = () => {
      const notice = document.getElementById(id);
      const now = !notice ? 'gone' : notice.contains(document.activeElement) ? 'in front' : 'drawn';
      if (now !== (window.looked.at(-1) ?? 'gone')) window.looked.push(now);
    };
    new MutationObserver(look).observe(document, { attributes: true, childList: true, subtree: true });
    document.addEventListener('focusin', look);
  }, id);
const bioReread = ({ finds, typing }) => async (at) => {
  const { tab } = at;
  const server = await savedBio(at, 'before');
  Object.assign(server, { down: true, lands: finds });
  await at.reload();
  await tab.locator('#about-edit:not([disabled])').waitFor();
  await openProfile(at);
  await pressesBio(at);
  await tab.keyboard.press('ControlOrMeta+a');
  await tab.keyboard.type('one day', DELAY);
  await tab.locator(`#${TOLD}`).waitFor();
  await wait(600);
  await okGone(at);
  await shutsSettings(at);
  Object.assign(server, { down: false, late: true, fails: !finds });
  await listens(at);
  await looksFor(at, TOLD);
  const heard = async () => [await toldSince(at), await tab.evaluate(() => window.looked)];
  await openProfile(at);
  if (typing) {
    await at.press('#profile-new-name');
    await tab.keyboard.press('ControlOrMeta+a');
    await tab.keyboard.type('we go', DELAY);
  }
  await wait(1000);
  expect(server.waits.length, 'the read that settings starts is held');
  same([await heard(), await valueOf(at, BIO), (await tab.locator('#profile-bio-status').textContent()).trim()], [[[], []], 'one day', ''], 'what is told and seen while the read is out, the field and its status line');
  await at.shot(tab, 'held');
  await server.land();
  await wait(500);
  await at.shot(tab, 'answered');
  if (finds) return same([await heard(), await valueOf(at, BIO), server.sent], [[[], []], 'one day', []], 'what is told and seen once the read has found the words, the field and the saves');
  same(await heard(), typing ? [[came('bio')], ['drawn']] : [[], ['in front']], 'what is told and seen once the read has failed');
  if (typing) same([await valueOf(at, '#profile-new-name'), `#${await focus(at)}`], ['we go', '#profile-new-name'], 'the typed name and the cursor');
  await okGone(at);
  await wait(2500);
  same([await count(at, TOLD), await valueOf(at, BIO), server.sent], [0, 'one day', []], 'the notice, the field and the saves after ok');
};
const cropHeard = async (at) => {
  const { tab } = at;
  at.land = await asksCrop(at);
  await listens(at);
  await typesOver(at, HREF);
  same([await toldSince(at), `#${await focus(at)}`], [['crop-said, polite: this picture is waiting'], HREF], 'what is told while the crop window waits, and the cursor');
  await cropFocus(at);
  await wait(300);
  same(await toldSince(at), [], 'what is told once the crop window has the focus');
};
const NAMES = { newer: 'a newer draft', unsent: 'a refused publish', reason: 'the reason of a refused publish', preset: 'a refused preset', unlock: 'the unlock sheet', bio: 'a refused bio', presence: 'a refused presence', links: 'refused links', status: 'a refused status', left: 'a bio refused after settings is closed', follow: 'a refused unfollow' };
const PLACES = { search: 'the friends search', window: 'the settings window', chat: 'a private chat', text: 'a block', name: 'the name in settings' };
const TOGETHER = [
  ['computer only', 'search', ['newer', 'preset']],
  ['computer only', 'search', ['status', 'newer']],
  ['computer only', 'search', ['unsent', 'status']],
  ['computer only', 'search', ['status', 'preset']],
  ['computer only', 'text', ['preset', 'status']],
  ['computer only', 'search', ['unlock', 'status']],
  ['computer only', 'window', ['newer', 'preset']],
  ['computer only', 'search', ['newer', 'preset', 'status']],
  ['computer only', 'name', ['bio', 'presence']],
  ['computer only', 'name', ['presence', 'links', 'bio']],
  ['phone only', 'name', ['bio', 'presence']],
  ['phone only', 'chat', ['newer', 'preset']],
  ['phone only', 'chat', ['status', 'newer']],
  ['phone only', 'chat', ['unsent', 'status']],
  ['phone only', 'chat', ['reason', 'preset']],
  ['phone only', 'chat', ['reason', 'status']],
  ['phone only', 'text', ['preset', 'status']],
  ['phone only', 'chat', ['newer', 'preset', 'status']]
];
const oneAtATime = Object.fromEntries(
  TOGETHER.flatMap(([on, field, whats]) => {
    const what = (order) => `${on}: typing in ${PLACES[field]}, ${order.map((one) => NAMES[one]).join(', then ')}`;
    const other = [...whats].reverse();
    return [
      [`${what(whats)}, escape closes the front one`, inTurn(field, whats, 'escape')],
      [`${what(other)}, escape right behind a letter gives the front one the focus`, inTurn(field, other, 'right behind a letter')],
      ...(on === 'phone only' ? [[`${what(whats)}, back closes the front one`, inTurn(field, whats, 'back')]] : [])
    ];
  })
);

const CASES = {
  ...oneAtATime,
  ...Object.fromEntries(
    [
      ...Object.keys(WAYS).map((how) => ['computer only', 'the friends search', 'search', ['status'], how]),
      ['computer only', 'the friends search', 'search', ['newer', 'status'], 'escape'],
      ['computer only', 'the friends search', 'search', ['follow'], 'escape'],
      ['phone only', 'the friends search', 'drawer', ['status'], 'beside'],
      ['', 'a private chat', 'chat', ['newer'], 'escape'],
      ...Object.keys(WAYS).map((how) => ['', 'a block', 'text', ['preset'], how]),
      ['', 'a block', 'text', ['preset', 'status'], 'escape'],
      ['', 'the title of a block', 'title', ['preset'], 'escape'],
      ['', 'the link of a block', 'link', ['preset'], 'beside'],
      ['', 'a comment', 'comment', ['left'], 'escape'],
      ['', 'the name', 'name', ['bio'], 'beside'],
      ['', 'the bio', 'bio', ['presence'], 'beside'],
      ['computer only', 'the search of a group', 'room', ['left'], 'beside']
    ].flatMap(([on, place, field, whats, how]) => {
      const name = (more) => `${on && `${on}: `}escape in the middle of words in ${place}, ${whats.map((what) => NAMES[what]).join(' over ')} closed by ${how === 'beside' ? 'a press beside it' : how}: ${more}`;
      const picks = how === 'escape' && whats.length === 1 && ['search', 'chat', 'text', 'comment'].includes(field);
      return [[name('the caret is back'), cursorBack(field, whats, how)], ...(picks ? [[name('the pick is back'), cursorBack(field, whats, how, 3)]] : [])];
    })
  ),
  'a pause in the middle of a sentence, another device saved before it': sentence({ pause: 850 }),
  'a long pause in the middle of a sentence, another device saved before it': sentence({ pause: 2500 }),
  'a pause in the middle of a sentence, another device saves after the first words': sentence({ pause: 1000, first: 'own' }),
  'computer only: own words wait for the end of the open block: the bar goes on saying saving…': async (at) => {
    const { tab } = at;
    const saving = async () => (await tab.getByText('saving…', { exact: true }).count()) > 0;
    await at.edit();
    await otherTypes(at, ' THEIRS');
    expect(!(await saving()), 'it says saving… with nothing typed');
    await at.write(' first words');
    await until(() => at.api.log.includes('save 409'), 'the save is refused');
    await wait(1500);
    expect(await saving(), 'the bar says nothing of the words that are not saved');
    await shut(at);
    await isGiven(at, 'old words first words|second', ' THEIRS');
    await until(async () => !(await saving()), 'the bar stops saying saving…');
  },
  'a sentence with a pause and a reload in the open block': async (at) => {
    await at.edit();
    await otherTypes(at, ' THEIRS');
    await at.write(' first words');
    await wait(1000);
    await at.tab.keyboard.type(REST, DELAY);
    await wait(1000);
    await at.reload();
    await at.tab.locator('#about-edit:not([disabled])').waitFor();
    await at.edit();
    await isGiven(at, `old words first words${REST}|second`, ' THEIRS');
  },
  'a block closed and opened again, another device saved before it': async (at) => {
    await at.edit();
    await otherTypes(at, ' THEIRS');
    await at.write(' first words');
    await shut(at);
    await wait(350);
    if (await at.notice.count()) return isGiven(at, 'old words first words|second', ' THEIRS');
    await at.write('');
    await wait(250);
    await at.tab.keyboard.type(REST, DELAY);
    await wait(1500);
    same([await boxWords(at), await at.notice.count()], [`old words first words${REST}`, 0], 'the block and notices');
    await shut(at);
    await isGiven(at, `old words first words${REST}|second`, ' THEIRS');
  },
  'computer only: typing in the friends search, a newer draft': typing('search', 'newer'),
  'computer only: typing in the friends search, a refused publish': typing('search', 'unsent'),
  'typing in a private chat, a newer draft': typing('chat', 'newer'),
  'typing in a private chat, a refused publish': typing('chat', 'unsent'),
  'phone only: typing in a private chat, the reason of a refused publish': typing('chat', 'reason'),
  'computer only: a word composed in the friends search, a newer draft': composing('search', 'newer'),
  'a word composed in a private chat, a newer draft': composing('chat', 'newer'),
  'computer only: typing in the settings window, a newer draft': typing('window', 'newer'),
  'typing in a block, a refused preset': typing('text', 'preset'),
  'typing in the title of a block, a refused preset': typing('title', 'preset'),
  'typing in the link of a block, a refused preset': typing('link', 'preset'),
  'computer only: typing in the friends search, a refused preset': typing('search', 'preset'),
  'typing in a private chat, a refused preset': typing('chat', 'preset'),
  'nobody types, a refused preset': atRest('preset'),
  'typing in a block, a refused status': typing('text', 'status'),
  'typing in the title of a block, a refused status': typing('title', 'status'),
  'typing in the link of a block, a refused status': typing('link', 'status'),
  'computer only: typing in the friends search, a refused status': typing('search', 'status'),
  'typing in a private chat, a refused status': typing('chat', 'status'),
  'nobody types, a refused status': atRest('status'),
  'computer only: typing in the friends search, a message of the chat goes out late': sentLate,
  'typing in a private chat, its picture does not go up': typing('chat', 'picture'),
  'computer only: typing in the friends search, a picture of the chat does not go up': typing('search', 'picture'),
  'nobody types, a picture of the chat does not go up': pictureAtRest,
  'computer only: typing in the friends search, a chat turns out to be locked': typing('search', 'unlock'),
  'computer only: typing in the friends search, an accepted request opens its chat': accepted,
  'computer only: typing in the friends search, a message is refused for a vpn': typing('search', 'vpn'),
  'a message is refused for a vpn right after enter': vpnAtOnce,
  'computer only: typing in the friends search, settings cannot load': typing('search', 'offline'),
  'computer only: typing in the friends search, a call does not start': typing('search', 'call'),
  'computer only: a password sent by enter is refused': passwordSent,
  'typing in the bio, the bio is not saved': typing('bio', 'bio'),
  'typing in the bio, the connection is cut while it saves': typing('bio', 'cut'),
  'typing in the name, the bio is not saved': typing('name', 'bio'),
  'typing in a link of the links, the bio is not saved': typing('url', 'bio'),
  'settings closed before the answer, typing in a comment, a refused bio: the notice names it': named('comment', 'bioShut', 'status not saved'),
  'settings closed before the answer, typing in a private chat, a refused bio: the notice names it': named('chat', 'bioShut', 'status not saved'),
  'settings opened on another tab before the answer, a refused bio: the notice names it': bioOnAnotherTab,
  'nobody types in settings, a refused bio: the notice at the field is as short as before': bioAtTheField,
  'computer only: typing in the friends search, a refused status: the notice names it': named('search', 'status', 'presence not saved'),
  'typing in a private chat, a refused status: the notice names it': named('chat', 'status', 'presence not saved'),
  'typing in a block, a refused status: the notice names it': named('text', 'status', 'presence not saved'),
  'typing in the bio, a refused presence': typing('bio', 'presence'),
  'typing in the name, a refused presence': typing('name', 'presence'),
  'typing in a link of the links, a refused presence': typing('url', 'presence'),
  'typing in the bio, a status refused that was picked on the profile': typing('bio', 'elsewhere'),
  'typing in the bio, a refused rename': typing('bio', 'rename'),
  'typing in the name, a refused rename': typing('name', 'rename'),
  'typing in a link of the links, a refused rename': typing('url', 'rename'),
  'typing in the password of a rename, a refused rename': typing('password', 'confirm'),
  'typing in the bio, a refused picture': typing('bio', 'avatar'),
  'typing in the name, a refused picture': typing('name', 'avatar'),
  'typing in a link of the links, a refused picture': typing('url', 'avatar'),
  'typing in the bio, refused links': typing('bio', 'links'),
  'typing in the name, refused links': typing('name', 'links'),
  'typing in a link of the links, refused links': typing('url', 'links'),
  'nobody types, a refused presence': atRest('presence'),
  'nobody types, a refused rename': atRest('rename'),
  'nobody types, a refused picture': atRest('avatar'),
  'nobody types, refused links': atRest('links'),
  'nobody types, the bio is not saved': atRest('bioLeft'),
  'the bio on a bad line: every word is sent, one notice until a save goes through': wholeBio,
  'two saves of the bio, the older saved, the newer saved, the oldest answered first': overlap(true, true, 'oldest'),
  'two saves of the bio, the older saved, the newer saved, the newest answered first': overlap(true, true, 'newest'),
  'two saves of the bio, the older refused, the newer saved, the oldest answered first': overlap(false, true, 'oldest'),
  'two saves of the bio, the older refused, the newer saved, the newest answered first': overlap(false, true, 'newest'),
  'two saves of the bio, the older saved, the newer refused, the oldest answered first': overlap(true, false, 'oldest'),
  'two saves of the bio, the older saved, the newer refused, the newest answered first': overlap(true, false, 'newest'),
  'settings closed while a save of the bio is out, the newest words are saved': leavesMidSave(() => true),
  'settings closed while a save of the bio is out, the newest words are refused': leavesMidSave((bio) => bio === 'one day'),
  'computer only: the bio sent by enter is refused, the notice takes the focus': enterRefused,
  'the bio, a word and a space, a pause, a word': spaceStays({ first: 'one ', then: 'day', field: 'one day', kept: 'one day', sent: ['one', 'one day'] }),
  'the bio, a word and two spaces, a pause, a word': spaceStays({ first: 'one  ', then: 'day', field: 'one  day', kept: 'one day', sent: ['one', 'one  day'] }),
  'the bio, a space and a word, a pause, a word': spaceStays({ first: ' one', then: ' day', field: ' one day', kept: 'one day', sent: ['one', 'one day'] }),
  'the bio, a second space in the middle, a pause, a letter': spaceStays({ start: 'one day', caret: 4, first: ' ', then: 'x', field: 'one  xday', kept: 'one xday', sent: ['one  day', 'one  xday'] }),
  'the bio, a word and a space, a slow answer while the next word is typed': spaceLate,
  'the bio, a word and a space, a pause, settings closed: nothing is sent or told': spaceClosed,
  'the bio, a word and a space, another window for a moment, a word': spaceElsewhere,
  'the bio, a word and a space, a pause, a composed word': spaceComposed,
  'the bio, two lines pasted in the middle, typing goes on behind them': pasted({ start: 'one day', pick: [3, 3], text: ' two\nlines', field: 'one two linesXY day', caret: 15 }),
  'the bio, four lines pasted at the start, typing goes on behind them': pasted({ start: 'one day', pick: [0, 0], text: 'two\n\nlines\r\nand\nmore', field: 'two lines and moreXYone day', caret: 20 }),
  'the bio, two lines pasted over a pick made backwards, typing goes on behind them': pasted({ start: 'one old day', pick: [4, 7], text: 'two\nlines', field: 'one two linesXY day', caret: 15 }),
  'the bio, more lines pasted than fit, the cursor stands behind what fitted': pasted({ start: LONG_BIO, pick: [8, 8], text: ' two\nlines and many\nmore', back: true, field: `abcdefgh two lines X${LONG_BIO.slice(8)}`, caret: 20 }),
  'the bio changed on another device, settings opened again, the bio pressed and left: the newer one stays': newerBio({ typed: '' }),
  'the bio changed on another device, settings opened again, a word typed behind it': newerBio({ typed: ' x' }),
  'the bio changed on another device while settings is open, the bio pressed, a word typed behind it': newerBio({ open: true, typed: ' x' }),
  'the bio changed on another device, a word typed before the newer one has come: the typed words stay': newerBio({ open: true, typed: ' x', wins: true }),
  'the bio changed on another device comes while all of it is picked, letters typed over the pick: they take its place': pickedBio('all', 'typed', 'zz'),
  'the bio changed on another device comes while its first word is picked, letters typed over the pick: they take its place': pickedBio('the first word', 'typed', 'zz words'),
  'the bio changed on another device comes while its last word is picked, the pick erased: the word is gone': pickedBio('the last word', 'erased', 'old'),
  'the bio changed on another device comes while it is picked, a cursor set: the newer one is there': pickedBio('all', 'caret'),
  'computer only: the bio changed on another device comes while it is picked, the pick pressed: the newer one is there': pickedBio('all', 'pressed'),
  'the bio changed on another device comes while it is picked, the bio left: the newer one is there': pickedBio('all', 'left'),
  'the bio changed on another device comes while it is picked, settings closed: the newer one is there': pickedBio('all', 'closed'),
  'the bio has not come yet: nothing can be typed over it, and then it is there': bioNotYet,
  'the bio right after a rename, the profile comes late, a word typed behind it': bioAfterRename,
  'the notice of the bio was closed, settings opened again: told again, and pressed and left it is saved': toldAtOpen,
  'the bio was saved behind an error, settings opened again, the read comes a second late: nothing is told': bioReread({ finds: true }),
  'the bio was saved behind an error, settings opened again, typing in the name, the read comes a second late: nothing is told': bioReread({ finds: true, typing: true }),
  'the bio was refused, settings opened again, the read fails a second late: told once then, in front': bioReread({ finds: false }),
  'the bio was refused, settings opened again, typing in the name, the read fails a second late: told to a screen reader once then': bioReread({ finds: false, typing: true }),
  'the notice of the bio was closed, typing goes on and the bio is left: told once more': toldAtBlur,
  'the notice of the bio was closed, typing goes on and settings is closed: told once more': toldAtClose,
  'computer only: links refused and saved by the keys while the notice stands, it goes': savedLinks,
  'one escape or back closes the notice over settings, the next one settings': closesFirst,
  'settings closed before the answer, refused links: told once, the field is what is saved': toldOnce('links'),
  'settings closed before the answer, nobody types, refused links': atRest('linksLeft'),
  'settings closed before the answer, typing in a private chat, refused links': typing('chat', 'linksLeft'),
  'settings closed and opened again before the answer, refused links: told once': reopened('links'),
  'settings closed and logged out before the answer, refused links: nobody is told': toldAfterLogout('links'),
  'settings closed before the answer, a refused rename: told once, the field is what is saved': toldOnce('rename'),
  'settings closed before the answer, nobody types, a refused rename': atRest('renameLeft'),
  'settings closed before the answer, typing in a private chat, a refused rename': typing('chat', 'renameLeft'),
  'settings closed and opened again before the answer, a refused rename: told once': reopened('rename'),
  'settings closed and logged out before the answer, a refused rename: nobody is told': toldAfterLogout('rename'),
  'settings closed before the answer, a refused presence: told once, the field is what is saved': toldOnce('presence'),
  'settings closed before the answer, nobody types, a refused presence': atRest('presenceLeft'),
  'settings closed before the answer, typing in a private chat, a refused presence': typing('chat', 'presenceLeft'),
  'settings closed and opened again before the answer, a refused presence: told once': reopened('presence'),
  'settings closed and logged out before the answer, a refused presence: nobody is told': toldAfterLogout('presence'),
  'settings closed before the answer, a refused picture: told once, the field is what is saved': toldOnce('avatar'),
  'settings closed before the answer, nobody types, a refused picture': atRest('avatarLeft'),
  'settings closed before the answer, typing in a private chat, a refused picture': typing('chat', 'avatarLeft'),
  'settings closed and opened again before the answer, a refused picture: told once': reopened('avatar'),
  'settings closed and logged out before the answer, a refused picture: nobody is told': toldAfterLogout('avatar'),
  'computer only: settings closed before the answer, typing in the friends search, a refused presence': typing('search', 'presenceLeft'),
  'computer only: settings opened on another tab before the answer, typing a password, a refused rename': typing('window', 'renameLeft'),
  'settings open, two quick picks of the presence, the first refused, then the second saved: nobody is told': twoPicks(false, [false, true], 0, 1),
  'settings open, two quick picks of the presence, both refused: told once': twoPicks(false, [false, false], 1, -1),
  'settings open, two quick picks of the presence, the first saved, then the second refused: told once': twoPicks(false, [true, false], 1, 0),
  'settings closed, two quick picks of the presence, the first refused, then the second saved: nobody is told': twoPicks(true, [false, true], 0, 1),
  'settings closed, two quick picks of the presence, both refused: told once': twoPicks(true, [false, false], 1, -1),
  'settings closed, two quick picks of the presence, the first saved, then the second refused: told once': twoPicks(true, [true, false], 1, 0),
  'two quick picks of the presence in settings, the first is stored late: the last one stays': lastPickStays('before', ['settings', 'dnd'], ['settings', 'invisible']),
  'two quick picks of the presence in settings, the first is answered late: the last one stays': lastPickStays('after', ['settings', 'dnd'], ['settings', 'invisible']),
  'three quick picks of the presence in settings, the first is stored late: the last one stays': lastPickStays('before', ['settings', 'dnd'], ['settings', 'online'], ['settings', 'invisible']),
  'two quick picks of the presence on the profile, the first is stored late: the last one stays': lastPickStays('before', ['page', 'dnd'], ['page', 'invisible']),
  'a pick of the presence on the profile, then one in settings, the first is answered late: the last one stays': lastPickStays('after', ['page', 'dnd'], ['settings', 'invisible']),
  'a pick of the presence in settings, then one on the profile, the first is stored late: the last one stays': lastPickStays('before', ['settings', 'dnd'], ['page', 'invisible']),
  'two quick picks of the presence, logged out before the first answer: the waiting one is not sent': waitingPickLeft,
  'two tabs, the presence picked in the first is answered after a pick in the second: both show the stored one': twoTabs('after'),
  'two tabs, the presence picked in the first is stored after a pick in the second: both show the stored one': twoTabs('before'),
  'links saved here, then changed on another device: the own page shows the changed ones': linksElsewhere,
  'a bio changed on another device and read by settings: the own page shows it': bioElsewhere,
  ...Object.fromEntries(
    ['first', 'second'].flatMap((read, i) =>
      ['first', 'second'].map((answered, n) => [`settings opened, changed on another device between two reads, the ${read} is read first, the ${answered} answered first: the changed ones stay, then nothing is asked`, readsCross(i, n)])
    )
  ),
  'settings opened again, the server answers from a copy that lags: the changed ones stay, nothing more is asked': readsLag,
  'settings opened, two reads with stamps cross, the newer one answered first: it shows, nothing more is asked': stampsCross(0),
  'settings opened, two reads with stamps cross, the older one answered first: the newer one shows, nothing more is asked': stampsCross(1),
  'status, links and picture changed on another device, the own page visited again at once: it shows the changed ones, somebody else keeps their card': visitedAgain,
  'settings closed, links refused after newer ones were saved: nobody is told': olderRefused('links'),
  'settings closed, a picture refused after a newer one was saved: nobody is told': olderRefused('avatar'),
  'settings closed and opened again before the answer, saved links: they show at once': linksKept,
  'settings closed and opened again before the answer, saved links while they are edited': linksKeptInEditor,
  'settings closed and opened again before the answer, refused links: the kept ones show': linksRefusedInSettings,
  'settings closed and opened again, two saves of the links, both saved: the newest stay': linksTwice(false),
  'settings closed and opened again, two saves of the links, the older refused: the newest stay': linksTwice(true),
  'typing in the links while a rename is accepted: one section, every letter stays': renamedWhileTyping,
  'the links are saved while the status is typed: every letter stays': linksSavedWhileTyping,
  'the links are saved while the name is typed: every letter stays': linksSavedWhileNaming,
  'settings open on the links, one added on another device, saved with nothing typed: it stays': linksOnTwo({ there: ['hill', 'wood', 'river'], shown: 'hill wood river' }),
  'settings open on the links, one added on another device and one here: both stay': linksOnTwo({ there: ['hill', 'wood', 'river'], here: addsLake, sends: 'hill wood river lake', shown: 'hill wood river lake' }),
  'settings open on the links, one removed on another device, another changed here: both count': linksOnTwo({ there: ['wood', 'river'], here: (at) => labelRow(at, 1, 'forest'), sends: 'forest river', shown: 'forest river' }),
  'settings open on the links, one removed here, one added on another device: it stays': linksOnTwo({ there: ['hill', 'wood', 'river'], here: (at) => at.press('#socials-remove-1'), sends: 'hill river', shown: 'hill river' }),
  'settings open on the links, the newest can not be read: told, nothing sent, the next press keeps both': linksOnTwo({ there: ['hill', 'wood', 'river'], here: addsLake, refused: true, sends: 'hill wood river lake', shown: 'hill wood river lake' }),
  'settings open on the links, a link and the size lost, the link added on another device: the size is sent again': linksPromised,
  'the links are corrected and saved again, then the status is typed: every letter stays and is saved': linksCorrectedWhileTyping,
  'the links are saved by a press, nobody moves on: the focus is on edit links': linksShutAtRest('press'),
  'the links are saved by enter on save links, nobody moves on: the focus is on edit links': linksShutAtRest('enter'),
  'the links are saved by the save keys, nobody moves on: the focus is on edit links': linksShutAtRest('keys'),
  'the links are corrected and saved again by a press before the answer: the newest are saved': linksAgain('press'),
  'the links are corrected and saved again by the save keys before the answer: the newest are saved': linksAgain('keys'),
  'the links are corrected and saved again, settings closed before the answer: the newest are saved': linksAgain('press', true),
  'the links are cancelled, nobody moves on: the focus is on edit links': linksShutAtRest('cancel'),
  'the links are discarded, nobody moves on: the focus is on edit links': linksShutAtRest('discard'),
  'a status picked on the profile, settings opened before the answer: only settings tells it': pickedOnPage('presence-note-dialog', openProfile),
  'a status picked on the profile, settings opened on another tab, then on the profile one: only settings tells it': pickedOnPage('presence-note-dialog', openSecurity, backToProfile),
  'a status picked on the profile, settings opened on another tab before the answer: told once': pickedOnPage('profile-status-error', openSecurity),
  'a status picked on the profile, settings opened and closed before the answer: told once': pickedOnPage('profile-status-error', openProfile, shutsSettings),
  'typing in the name, a refused bio is told to a screen reader once': heardInTurn('name', ['bio']),
  'typing in the name in settings, a refused picture is told to a screen reader once': heardInTurn('name', ['avatar']),
  'typing in the name in settings, a refused rename is told to a screen reader once': heardInTurn('name', ['rename']),
  'typing in the name, a refused presence, refused links and a refused bio: each is told to a screen reader once, and again when it is uncovered': heardInTurn('name', ['presence', 'links', 'bio']),
  'typing the password of a rename, its refusal is told to a screen reader once': heardInTurn('password', ['confirm']),
  'nobody types in settings, a refused presence is told to a screen reader by the focus alone': heardByFocus('presence'),
  'typing in a private chat, a newer draft, a refused preset and a refused status: each is told to a screen reader once, and again when it is uncovered': heardInTurn('chat', ['newer', 'preset', 'status']),
  'phone only: typing in a private chat, the reason of a refused publish is told to a screen reader once': heardInTurn('chat', ['reason']),
  'typing in the link of a picture, a crop window that waits is told to a screen reader once': cropHeard,
  'typing in the link of a picture, its crop window comes': cropOver('link'),
  'typing in another block, the crop window of a picture comes': cropOver('text'),
  'nobody types, a crop window comes': cropAtRest,
  'escape while typing closes only the crop window': cropLeft('escape'),
  'phone only: back while typing closes only the crop window': cropLeft('back'),
  'a press in the crop window while typing': cropPressed,
  'typing the name of a new group, the crop window of its picture comes': cropInForm,
  'a word composed in another block, a crop window comes': cropComposed,
  'a refused preset over a waiting crop window, one escape, typing in the block goes on': typesOn('text', 'preset'),
  'a refused preset over a waiting crop window, one escape, typing in the title goes on': typesOn('title', 'preset'),
  'a refused preset over a waiting crop window, one escape, typing in the link goes on': typesOn('link', 'preset'),
  'a refused preset over a waiting crop window, one escape, typing in a private chat goes on': typesOn('chat', 'preset'),
  'a refused status over a waiting crop window, one escape, typing in the block goes on': typesOn('text', 'status'),
  'a refused status over a waiting crop window, one escape, typing in the title goes on': typesOn('title', 'status'),
  'a refused status over a waiting crop window, one escape, typing in the link goes on': typesOn('link', 'status'),
  'a refused status over a waiting crop window, one escape, typing in a private chat goes on': typesOn('chat', 'status'),
  'a newer draft over a waiting crop window, one escape, typing in a private chat goes on': typesOn('chat', 'newer'),
  'phone only: the reason of a refused publish over a waiting crop window, one escape, typing in a private chat goes on': typesOn('chat', 'reason'),
  'phone only: a refused preset over a waiting crop window, one step back, typing in the block goes on': typesOn('text', 'preset', 'back'),
  ...Object.fromEntries([150, 300, 500, 800].map((gap) => [`a refused preset over a waiting crop window, two escapes ${gap} ms apart: the crop window stays`, twoPresses(gap)])),
  ...Object.fromEntries([200, 800].map((gap) => [`phone only: a refused preset over a waiting crop window, two steps back ${gap} ms apart: the crop window stays`, twoPresses(gap, 'back')])),
  'a refused preset over a crop window that had the focus, two escapes 300 ms apart: the crop window stays': twoPresses(300, 'escape', true),
  'a presence refused after settings is closed over a crop window that had the focus, two escapes 300 ms apart: the crop window stays': twoPresses(300, 'escape', true, 'presenceLeft'),
  'phone only: a refused preset over a crop window that had the focus, two steps back 200 ms apart: the crop window stays': twoPresses(200, 'back', true),
  ...Object.fromEntries(
    Object.entries({ chat: 'a private chat', search: 'the friends search', block: 'another block', settings: 'the settings' }).flatMap(([where, words]) =>
      [80, 200, 600].map((gap) => [`a refused preset over a waiting crop window, one escape, the cursor moves to ${words} and typing goes on ${gap} ms later`, movesOn(where, gap)])
    )
  ),
  'a refused preset over a waiting crop window, a held escape closes one at a time': heldOverCrop(false),
  'a refused preset over a crop window that had the focus, a held escape closes one at a time': heldOverCrop(true),
  'computer only: a newer draft over the block picker, a held escape closes one at a time': heldOverPicker,
  'computer only: the unlock sheet and a notice over it, a held escape closes one at a time': heldOverUnlock,
  'computer only: a refused presence over settings, a held escape closes one at a time': heldOverSettings,
  'a press beside the notice while typing closes only the notice': pressedBeside,
  'the field is left: the notice takes the focus, enter closes it': leftField,
  'computer only: the field is left with two notices up: the front one takes the focus, enter closes it, then the next one takes it': leftWithTwo,
  'computer only: three refusals come by themselves, nobody types: each escape closes the front one': threeAtRest(false),
  'computer only: three refusals come by themselves, the words of the front one are pressed: each escape closes the front one': threeAtRest(true),
  'phone only: back while typing closes only the notice': async (at) => {
    const up = await typesIn('chat', 'newer', wholeLine)(at);
    await stays(at, up);
    await at.tab.goBack();
    await up.notice.waitFor({ state: 'detached', timeout: 3000 });
    await wait(300);
    same([await at.tab.locator(CHAT).count(), await valueOf(at, CHAT), `#${await focus(at)}`], [1, LINE, CHAT], 'the chat, its words and the cursor');
  },
  'computer only: escape after typing in a chat, then escape': closes('Escape'),
  'computer only: escape after typing in a chat, then enter': closes('Enter'),
  'computer only: escape once nobody types any more': closes('rest'),
  'computer only: the block picker is open, one escape closes the notice, the next the picker': async (at) => {
    const { tab } = at;
    const land = await LANDS.newer.lands(at);
    await tab.locator('#about-canvas [data-cell]').first().focus();
    await tab.keyboard.press('Enter');
    const picker = tab.locator('#about-cell-picker');
    await picker.waitFor();
    land();
    await at.notice.waitFor();
    await wait(800);
    await tab.keyboard.press('Escape');
    await at.notice.waitFor({ state: 'detached', timeout: 3000 });
    await wait(700);
    expect(await picker.count(), 'the escape closed the picker as well');
    await tab.keyboard.press('Escape');
    await picker.waitFor({ state: 'detached', timeout: 3000 });
  }
};

const PARTS = [
  ['pairs on a phone', /^phone only.*front one/],
  ['pairs on a computer', /front one/],
  ['bio', /\bbio\b/],
  ['settings', /settings|presence|rename|\blinks\b|a refused picture|password/],
  ['preset and status', /preset|a refused status/],
  ['rest', /./]
];
const { PART } = process.env;
if (PART && !PARTS.some(([part]) => part === PART)) throw new Error(`no part "${PART}", there are ${PARTS.map(([part]) => part).join(', ')}`);
const partOf = (name) => PARTS.find(([, fits]) => fits.test(name))[0];

runAll(Object.fromEntries(Object.entries(CASES).filter(([name]) => !PART || partOf(name) === PART)), { friends: true });
