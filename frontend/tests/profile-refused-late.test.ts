import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import './fetch-xhr.ts';
import { body, createElement, find, mount, nothing, page, press, wait } from './fake-dialog.ts';

const text = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
const LINKS = { layout: 'row', size: 'medium', links: [] };
const WHO = { id: 'id-1', name: 'ann', renamed_at: null, has_password: false, held: [], oauth_verified: true };
let me: typeof WHO | { id: string; name: string } = WHO;
let failure: () => Response = () => text(503, { error: 'down for a moment' });
const sent: string[] = [];
const held: (() => void)[] = [];
let silent = false;
let limits: { ms: number; end: () => void }[] = [];
AbortSignal.timeout = (ms) => {
  const cut = new AbortController();
  limits.push({ ms, end: () => cut.abort(new DOMException('The operation timed out.', 'TimeoutError')) });
  return cut.signal;
};
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (init?.method === 'PUT' || init?.method === 'POST') {
    sent.push(path);
    if (silent) await new Promise((_, stop) => init.signal?.addEventListener('abort', () => stop(init.signal!.reason)));
    await new Promise<void>((done, stop) => {
      held.push(done);
      init.signal?.addEventListener('abort', () => stop(init.signal!.reason));
    });
    return failure();
  }
  if (path === '/api/me') return text(200, me);
  if (path.endsWith('/avatar/use')) return text(200, { avatar: 5, custom_avatar: 5 });
  if (path.startsWith('/api/users/')) return text(200, { name: path.split('/')[3], bio: '', avatar: 5, socials: LINKS });
  return text(200, path === '/api/groups' ? [] : {});
}) as typeof fetch;
class Watcher {
  observe = nothing;
  disconnect = nothing;
}
Object.assign(page, { getElementById: () => null });
Object.assign(globalThis, { ResizeObserver: Watcher, location: new URL('http://local/'), localStorage: { getItem: () => null, setItem: nothing, removeItem: nothing } });

const { MemoryRouter } = await import('react-router-dom');
const { store } = await import('../src/infra/store.ts');
const { meAtom, reloadMe } = await import('../src/infra/atoms/auth-atoms.ts');
const { identifiedAs, presenceChoiceAtom } = await import('../src/infra/atoms/presence-atoms.ts');
const { cropRequestAtom } = await import('../src/infra/atoms/crop-atoms.ts');
const { ProfileTab } = await import('../src/shared-components/user-modal/ProfileTab.tsx');
const { MyPicture } = await import('../src/app/profile/ProfileHeader.tsx');
const { WindowKeeper } = await import('../src/shared-components/WindowKeeper.tsx');
const { ProfileNotices } = await import('../src/shared-components/ProfileNotices.tsx');

let stage: ReturnType<typeof mount> | null = null;
const draw = (tab: boolean) => stage!.draw(createElement(MemoryRouter, null, tab && createElement(ProfileTab), createElement(ProfileNotices)));
const open = async () => {
  me = WHO;
  store.set(meAtom, undefined);
  stage = mount();
  await reloadMe();
  identifiedAs('ann', 'online', 'online');
  await draw(true);
  await wait(200);
};
const all = () => [...stage!.root.all(), ...body.all()];
const at = (id: string) => all().find((node) => node.props.id === id)!;
const change = async (id: string, value = '') => {
  (at(id).props.onChange as (e: unknown) => void)({ target: { value } });
  await wait(50);
};
const click = async (id: string) => {
  (at(id).props.onClick as (e: unknown) => void)({ target: at(id), currentTarget: at(id), preventDefault: nothing, stopPropagation: nothing });
  await wait(50);
};
const words = (node: unknown): string => {
  const { children } = ((node as { props?: { children?: unknown } })?.props ?? {}) as { children?: unknown };
  return [children].flat(9).map((one) => (typeof one === 'string' ? one : one ? words(one) : '')).join('');
};
const notices = () => all().filter((node) => node.nodeName === 'DIALOG' && node.open && /-(dialog|error)$/.test(String(node.props.id)) && node.props.id !== 'avatar-dialog').map((node) => {
  const id = String(node.props.id);
  return [words(find(`${id}-title`)), words(find(`${id}-message`))].filter(Boolean).join(': ');
});
const answer = async (count = held.length) => {
  for (const go of held.splice(0, count)) go();
  await wait(300);
};
afterEach(async () => {
  await stage?.drop();
  stage = null;
  sent.length = 0;
  held.length = 0;
  silent = false;
  failure = () => text(503, { error: 'down for a moment' });
});

const SAVES = {
  links: async () => {
    await click('socials-edit');
    if (!at('socials-url-0')) await click('socials-add-github');
    await change('socials-url-0', 'github.com/ann');
    await click('socials-save');
  },
  username: async () => {
    await change('profile-new-name', 'annie');
    const form = all().find((node) => node.nodeName === 'FORM')!;
    (form.props.onSubmit as (e: unknown) => void)({ preventDefault: nothing });
    await wait(50);
  },
  presence: () => change('presence-dnd'),
  picture: async () => {
    await click('profile-avatar-open');
    await change('avatar-dialog-generated');
    await click('avatar-dialog-save');
  }
};

for (const [save, start] of Object.entries(SAVES)) {
  test(`${save} refused after settings is closed: told once, with its name and the reason`, async () => {
    await open();
    await start();
    assert.equal(sent.length, 1);
    await draw(false);
    assert.deepEqual(notices(), []);
    await answer();
    assert.deepEqual(notices(), [`${save} not saved: down for a moment`]);
    await press(`${save}-refused-dialog-ok`);
    assert.deepEqual(notices(), []);
    await draw(true);
    await wait(300);
    assert.deepEqual(notices(), []);
    assert.equal(store.get(presenceChoiceAtom), 'online');
  });

  test(`${save} that gets no answer after settings is closed says so`, async () => {
    silent = true;
    await open();
    limits = [];
    await start();
    await draw(false);
    const own = limits.filter(({ ms }) => ms === (save === 'username' ? 120_000 : 20_000));
    assert.equal(own.length, 1);
    own[0]!.end();
    await wait(300);
    assert.deepEqual(notices(), [`${save} not saved: no answer`]);
  });

  test(`${save} refused after settings is closed is not told to the next account`, async () => {
    for (const early of [true, false]) {
      await open();
      await start();
      await draw(false);
      if (!early) await answer();
      assert.equal(notices().length, early ? 0 : 1);
      me = { id: 'id-2', name: 'bob' };
      await reloadMe();
      identifiedAs('bob', 'offline', 'invisible');
      await wait(100);
      if (early) await answer();
      await draw(true);
      await wait(300);
      assert.deepEqual([notices(), store.get(presenceChoiceAtom), sent.length], [[], 'invisible', 1]);
      sent.length = 0;
      await stage!.drop();
    }
    stage = null;
  });

  test(`${save} refused while settings is open again is told once, there or by the shell`, async () => {
    await open();
    await start();
    await draw(false);
    await draw(true);
    await answer();
    assert.equal(notices().length, 1);
    const id = String(all().find((node) => node.nodeName === 'DIALOG' && node.open)!.props.id);
    await press(`${id}-ok`);
    await draw(false);
    await draw(true);
    await wait(300);
    assert.deepEqual(notices(), []);
  });
}

test('two refusals after settings is closed are both told', async () => {
  await open();
  await SAVES.presence();
  await SAVES.username();
  await draw(false);
  await answer();
  assert.deepEqual(notices().sort(), ['presence not saved: down for a moment', 'username not saved: down for a moment']);
});

test('two picks of the presence, both refused: the one the server has is shown', async () => {
  await open();
  await change('presence-dnd');
  await change('presence-invisible');
  await draw(false);
  await answer();
  assert.deepEqual([sent.length, notices()], [2, []]);
  await answer();
  assert.deepEqual([store.get(presenceChoiceAtom), notices()], ['online', ['presence not saved: down for a moment']]);
});

test('a refusal told in settings after an older save went through is not told again once settings is closed', async () => {
  await open();
  await change('presence-dnd');
  await change('presence-invisible');
  failure = () => text(200, { status: 'dnd', presence: 'dnd' });
  await answer(1);
  failure = () => text(503, { error: 'down for a moment' });
  await answer();
  assert.deepEqual(notices(), ['not saved: down for a moment']);
  await press('presence-note-dialog-ok');
  await draw(false);
  await wait(300);
  assert.deepEqual([notices(), store.get(presenceChoiceAtom)], [[], 'dnd']);
});

test('a refusal told to the next account is not told again by a save of the one before', async () => {
  await open();
  await change('presence-dnd');
  const older = held.shift()!;
  me = { id: 'id-2', name: 'bob' };
  await reloadMe();
  await wait(100);
  await change('presence-invisible');
  await answer();
  assert.deepEqual([notices(), store.get(presenceChoiceAtom)], [['not saved: down for a moment'], 'online']);
  await press('presence-note-dialog-ok');
  await draw(false);
  older();
  await wait(300);
  assert.deepEqual(notices(), []);
});

const both = (header: boolean, tab: boolean) =>
  stage!.draw(createElement(MemoryRouter, null, header && createElement(WindowKeeper, null, createElement(MyPicture, { name: 'ann', avatar: null })), tab && createElement(ProfileTab), createElement(ProfileNotices)));
const told = () => all().filter((node) => node.nodeName === 'DIALOG' && node.open).map((node) => node.props.id);
const pickOnPage = async (choice: string) => {
  await click('profile-picture');
  await click(`profile-status-${choice}`);
};

for (const [where, stays] of [['the profile page is left', false], ['the profile page is still there', true]] as const)
  test(`a status picked on the profile page and refused once ${where}: told once`, async () => {
    await open();
    await draw(false);
    const page = (up: boolean) => stage!.draw(createElement(MemoryRouter, null, up && createElement(WindowKeeper, null, createElement(MyPicture, { name: 'ann', avatar: null })), createElement(ProfileNotices)));
    await page(true);
    await click('profile-picture');
    await click('profile-status-dnd');
    assert.equal(sent.length, 1);
    if (!stays) await page(false);
    await answer();
    const told = all().filter((node) => node.nodeName === 'DIALOG' && node.open).map((node) => node.props.id);
    assert.deepEqual(told, [stays ? 'profile-status-error' : 'presence-refused-dialog']);
    assert.deepEqual(notices(), ['presence not saved: down for a moment']);
  });

const REFUSALS = {
  'an answer': { why: 'down for a moment', end: async () => answer(1) },
  'the connection cut': {
    why: 'could not reach the server',
    end: async () => {
      failure = () => {
        throw new TypeError('Failed to fetch');
      };
      await answer(1);
    }
  },
  'the time limit': {
    why: 'no answer',
    end: async () => {
      held.shift();
      limits.splice(0, 1)[0]!.end();
      await wait(300);
    }
  }
};
const ACCEPTED: Record<string, unknown> = {
  links: { name: 'ann', socials: LINKS },
  username: { id: 'id-1', name: 'annie', renamed_at: '2026-12-01T00:00:00Z' },
  picture: { avatar: null, custom_avatar: 5 }
};
const saveIt = async (data: unknown) => {
  failure = () => text(200, data);
  limits.shift();
  await answer(1);
  failure = () => text(503, { error: 'down for a moment' });
};
const tellings = async () => {
  const told = notices();
  for (const node of all().filter((one) => one.nodeName === 'DIALOG' && one.open && String(one.props.id) !== 'avatar-dialog')) await press(`${node.props.id}-ok`);
  assert.deepEqual(notices(), []);
  return told;
};

for (const [kind, { why, end }] of Object.entries(REFUSALS))
  for (const tab of [true, false]) {
    const said = [`${tab ? '' : 'presence '}not saved: ${why}`];
    const twoPicks = async () => {
      await open();
      sent.length = 0;
      limits = [];
      await change('presence-dnd');
      await change('presence-invisible');
      assert.deepEqual([sent.length, limits.length], [1, 1]);
      if (!tab) await draw(false);
    };
    const later = { status: 'invisible', presence: 'offline' };
    const where = `settings ${tab ? 'open' : 'closed'}, two quick picks of the presence, refused by ${kind}`;

    test(`${where}: the first refused, then the second saved, nothing is told`, async () => {
      await twoPicks();
      await end();
      assert.deepEqual([await tellings(), store.get(presenceChoiceAtom), sent.length], [[], 'invisible', 2]);
      await saveIt(later);
      assert.deepEqual([await tellings(), store.get(presenceChoiceAtom)], [[], 'invisible']);
    });

    test(`${where}: both refused, told once`, async () => {
      await twoPicks();
      await end();
      assert.deepEqual([await tellings(), store.get(presenceChoiceAtom)], [[], 'invisible']);
      await end();
      assert.deepEqual([await tellings(), store.get(presenceChoiceAtom)], [said, 'online']);
    });

    test(`${where}: the first saved, then the second refused, told once`, async () => {
      await twoPicks();
      await saveIt({ status: 'dnd', presence: 'dnd' });
      await end();
      assert.deepEqual([await tellings(), store.get(presenceChoiceAtom)], [said, 'dnd']);
    });
  }

for (const [save, start] of Object.entries(SAVES)) {
  test(`${save}: a notice that is up goes once a later save goes through, and not before`, async () => {
    await open();
    await start();
    await draw(false);
    await answer();
    await draw(true);
    await wait(200);
    await start();
    assert.deepEqual([sent.length, notices()], [2, [`${save} not saved: down for a moment`]]);
    await saveIt(ACCEPTED[save] ?? { status: 'dnd', presence: 'dnd' });
    assert.deepEqual(notices(), []);
  });

  test(`${save}: a later refusal takes the place of the notice that is up`, async () => {
    await open();
    await start();
    await draw(false);
    await answer();
    await draw(true);
    await wait(200);
    await start();
    await answer();
    assert.equal(notices().length, 1);
  });
}

const UPLOAD = async () => {
  await click('profile-avatar-open');
  (at('avatar-dialog-file').props.onChange as (e: unknown) => void)({ target: { files: [new Blob(['x'], { type: 'image/jpeg' })], value: '' } });
  await wait(50);
  store.get(cropRequestAtom)!.resolve(new Blob(['x'], { type: 'image/jpeg' }));
  await wait(50);
  await click('avatar-dialog-save');
};
for (const [what, save, start] of [
  ['links', 'links', SAVES.links],
  ['a pick of the picture', 'picture', SAVES.picture],
  ['an upload of the picture', 'picture', UPLOAD]
] as const)
  test(`${what} refused after a newer save went through: nothing is told`, async () => {
    const out = save === 'links' ? 1 : 2;
    for (const older of out === 1 ? [true] : [true, false]) {
      await open();
      await start();
      await draw(false);
      await draw(true);
      await wait(200);
      await SAVES[save]();
      await draw(false);
      assert.deepEqual([sent.length, held.length], [out, out]);
      if (older) await answer(1);
      else held.reverse();
      assert.deepEqual([notices(), sent.length], [[], 2]);
      await saveIt(ACCEPTED[save]);
      await answer();
      assert.deepEqual(notices(), []);
      sent.length = 0;
      await stage!.drop();
    }
    stage = null;
  });

test('a second rename waits for the answer of the first', async () => {
  await open();
  await SAVES.username();
  await draw(false);
  await draw(true);
  await wait(200);
  await SAVES.username();
  assert.equal(sent.length, 1);
  await answer();
});

test('two picks on the profile page, the first saved or refused, then the second refused: told once', async () => {
  for (const saved of [false, true]) {
    await open();
    await draw(false);
    await stage!.draw(createElement(MemoryRouter, null, createElement(WindowKeeper, null, createElement(MyPicture, { name: 'ann', avatar: null })), createElement(ProfileNotices)));
    for (const choice of ['dnd', 'invisible']) {
      await click('profile-picture');
      await click(`profile-status-${choice}`);
    }
    assert.equal(sent.length, 1);
    if (saved) await saveIt({ status: 'dnd', presence: 'dnd' });
    else await answer();
    assert.deepEqual([await tellings(), store.get(presenceChoiceAtom), sent.length], [[], 'invisible', 2]);
    await answer();
    assert.deepEqual([await tellings(), store.get(presenceChoiceAtom)], [['presence not saved: down for a moment'], saved ? 'dnd' : 'online']);
    sent.length = 0;
    await stage!.drop();
  }
  stage = null;
});

test('a notice on the profile page goes once a later pick in settings is saved', async () => {
  await open();
  const both = (tab: boolean) =>
    stage!.draw(createElement(MemoryRouter, null, createElement(WindowKeeper, null, createElement(MyPicture, { name: 'ann', avatar: null })), tab && createElement(ProfileTab), createElement(ProfileNotices)));
  await both(false);
  await click('profile-picture');
  await click('profile-status-dnd');
  await answer();
  const up = () => all().filter((node) => node.nodeName === 'DIALOG' && node.open).map((node) => node.props.id);
  assert.deepEqual(up(), ['profile-status-error']);
  await both(true);
  assert.deepEqual(up(), ['profile-status-error']);
  await change('presence-invisible');
  await saveIt({ status: 'invisible', presence: 'offline' });
  assert.deepEqual(up(), []);
});

test('the bio: newer words go out after the answer, and once they are saved the notice of the older ones goes', async () => {
  await open();
  const type = async (value: string) => {
    await change('profile-bio', value);
    (at('profile-bio').props.onBlur as () => void)();
    await wait(50);
  };
  await type('one');
  await type('two');
  assert.equal(sent.length, 1);
  await answer(1);
  assert.deepEqual([sent.length, notices()], [2, ['not saved: down for a moment']]);
  await saveIt({ name: 'ann', bio: 'two' });
  assert.deepEqual(notices(), []);
});

for (const why of ['down for a moment', 'could not reach the server'])
  test(`the bio refused away from its field names itself, and at the field it does not: ${why}`, async () => {
    failure = () => {
      if (why === 'down for a moment') return text(503, { error: why });
      throw new TypeError('failed to fetch');
    };
    const icon = () => find('profile-bio-status-dialog')!.all().filter((node) => node.nodeName === 'SVG' || node.nodeName === 'svg').map((node) => [node.props.width, node.props.className]);
    const icons: unknown[] = [];
    for (const [away, title] of [[true, 'status not saved'], [false, 'not saved']] as const) {
      await open();
      await change('profile-bio', 'one');
      (at('profile-bio').props.onBlur as () => void)();
      await wait(50);
      assert.equal(sent.length, 1);
      if (away) await draw(false);
      await answer();
      assert.deepEqual(notices(), [`${title}: ${why}`]);
      icons.push(icon());
      await draw(!away);
      assert.deepEqual(notices(), [`${title}: ${why}`]);
      await press('profile-bio-status-dialog-ok');
      assert.deepEqual(notices(), []);
      sent.length = 0;
      me = { id: 'id-2', name: 'bob' };
      await reloadMe();
      await stage!.drop();
    }
    stage = null;
    assert.notDeepEqual(icons[0], []);
    assert.deepEqual(icons[0], icons[1]);
  });

for (const phase of ['opened', 'opened, closed and opened again'])
  test(`a status picked on the profile page and refused once settings is ${phase}: only settings tells it`, async () => {
    await open();
    await both(true, false);
    await pickOnPage('dnd');
    assert.equal(sent.length, 1);
    await both(true, true);
    if (phase !== 'opened') {
      await both(true, false);
      await both(true, true);
    }
    await answer();
    assert.deepEqual(told(), ['presence-note-dialog']);
    await press('presence-note-dialog-ok');
    assert.deepEqual([told(), store.get(presenceChoiceAtom)], [[], 'online']);
    await both(true, false);
    await both(true, true);
    await wait(300);
    assert.deepEqual(told(), []);
  });

test('a status picked on the profile page and refused once settings was opened and closed: only the page tells it', async () => {
  await open();
  await both(true, false);
  await pickOnPage('dnd');
  await both(true, true);
  await both(true, false);
  await answer();
  assert.deepEqual(told(), ['profile-status-error']);
  await press('profile-status-error-ok');
  await both(true, true);
  await wait(300);
  assert.deepEqual(told(), []);
});

test('a status picked in settings over the profile page and refused: only settings tells it', async () => {
  await open();
  await both(true, true);
  await change('presence-dnd');
  await answer();
  assert.deepEqual(told(), ['presence-note-dialog']);
});

test('a status picked on the profile page and refused once settings is open is not told to the next account', async () => {
  await open();
  await both(true, false);
  await pickOnPage('dnd');
  await both(true, true);
  me = { id: 'id-2', name: 'bob' };
  await reloadMe();
  await wait(100);
  await answer();
  assert.deepEqual(told(), []);
});

test('two statuses picked on the profile page and refused for the same reason once settings is open: the last one is told, once', async () => {
  await open();
  await both(true, false);
  await pickOnPage('dnd');
  await pickOnPage('invisible');
  assert.equal(sent.length, 1);
  await both(true, true);
  await answer(1);
  assert.deepEqual([told(), sent.length], [[], 2]);
  await answer();
  assert.deepEqual(told(), ['presence-note-dialog']);
  await press('presence-note-dialog-ok');
  assert.deepEqual([told(), store.get(presenceChoiceAtom)], [[], 'online']);
});

test('a refusal told on the profile page after an older pick was refused stays when settings is opened', async () => {
  await open();
  await both(true, false);
  await pickOnPage('dnd');
  await pickOnPage('invisible');
  await answer(1);
  assert.deepEqual(told(), []);
  await answer();
  assert.deepEqual(told(), ['profile-status-error']);
  await both(true, true);
  await wait(300);
  assert.deepEqual(told(), ['profile-status-error']);
});
