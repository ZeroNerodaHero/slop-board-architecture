import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, test } from 'node:test';

import { tab } from './fake-history.ts';

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const boot = /\?boot=\d+$/.exec(context.parentURL ?? '')?.[0];
    return boot && found.url.endsWith('/sheet-back.ts') ? { ...found, url: found.url + boot } : found;
  }
});

const nothing = () => undefined;
const nodeOf = (nodeName: string): Record<string, unknown> => ({
  nodeType: 1,
  nodeName,
  tagName: nodeName,
  namespaceURI: 'http://www.w3.org/1999/xhtml',
  ownerDocument: page,
  addEventListener: nothing,
  removeEventListener: nothing
});
const page: Record<string, unknown> = { nodeType: 9, nodeName: '#document', activeElement: null, addEventListener: nothing, removeEventListener: nothing };
Object.assign(page, { documentElement: nodeOf('HTML'), body: nodeOf('BODY') });

let on = tab([null]);
let leave = nothing;
const kept = new Map<string, string>();
Object.assign(globalThis, {
  window: on.window,
  document: page,
  sessionStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
});

const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { createBrowserRouter, RouterProvider } = await import('react-router-dom');

let boots = 0;
async function open() {
  on.unload();
  Object.assign(globalThis, { window: Object.assign(on.window, { document: page, HTMLIFrameElement: class {} }) });
  const boot = `?boot=${++boots}`;
  const sheets = (await import(`../src/infra/sheet-back.ts${boot}`)) as typeof import('../src/infra/sheet-back.ts');
  const trails = (await import(`../src/infra/back-trail.ts${boot}`)) as typeof import('../src/infra/back-trail.ts');
  type Arrow = { to: string; label: string; replace?: boolean; onClick?: (e: never) => void };
  let arrows: { phone: Arrow; wide: Arrow };
  const Page = () => {
    arrows = { phone: trails.usePhoneBack(), wide: trails.useBackTarget() };
    return null;
  };
  sheets.watchSheetPages();
  const router = createBrowserRouter([{ path: '*', element: createElement(Page) }], { window: on.window as unknown as Window & typeof globalThis });
  sheets.trackSheetPages(router);
  trails.trackBackTrails(router);
  const root = createRoot(nodeOf('DIV') as unknown as Element);
  flushSync(() => root.render(createElement(RouterProvider, { router })));
  sheets.installSheetBack();
  const settle = async () => {
    await on.settle();
    for (let i = 0; i < 12; i++) await new Promise((done) => setImmediate(done));
  };
  await settle();
  leave = () => {
    leave = nothing;
    flushSync(() => root.unmount());
    router.dispose();
  };
  const at = () => router.state.location.pathname + router.state.location.search;
  const go = async (to: string, replace = false) => {
    await router.navigate(to, { replace });
    await settle();
  };
  return {
    at,
    go,
    fromSheet: async (to: string) => {
      const close = sheets.holdBack({ dismiss: nothing });
      await router.navigate(to);
      close();
      await settle();
    },
    label: () => arrows.phone.label,
    signOut: async () => {
      trails.leaveTrails();
      await router.navigate('.', { replace: true });
      await settle();
    },
    arrow: async (which: 'phone' | 'wide' = 'phone') => {
      const { to, replace, onClick } = arrows[which];
      let stopped = false;
      onClick?.({ button: 0, preventDefault: () => (stopped = true) } as never);
      if (!stopped) return go(to, replace).then(at);
      await settle();
      return at();
    },
    back: async () => {
      on.history.back();
      await settle();
      return at();
    }
  };
}

async function visit(...paths: string[]) {
  on = tab([null]);
  const shown = await open();
  for (const path of paths) await shown.go(path);
  return shown;
}

afterEach(() => leave());

test('the arrow of a thread opened from a sheet over another thread never opens that other thread', async () => {
  const ways: [string, string, string[]][] = [
    ['/board/tech', '/board/tech/two', ['/tech/ /board/tech', 'bulletin /?view=bulletin']],
    ['/board/tech', '/board/soc/three', ['/soc/ /board/soc', '/tech/ /board/tech', 'bulletin /?view=bulletin']],
    ['/?view=boards', '/board/tech/two', ['/tech/ /board/tech', 'boards /?view=boards']],
    ['/?view=boards', '/board/soc/three', ['/soc/ /board/soc', 'boards /?view=boards']]
  ];
  for (const [from, second, wanted] of ways) {
    const { fromSheet, arrow, label } = await visit('/news', '/?view=bulletin', from, '/board/tech/one');
    await fromSheet(second);
    const seen: string[] = [];
    for (const _ of wanted) seen.push(`${label()} ${await arrow()}`);
    assert.deepEqual(seen, wanted, `${from} to ${second}`);
    leave();
  }
});

test('on a wide window the arrow of that thread opens the page the first one was opened from', async () => {
  for (const from of ['/board/tech', '/?view=boards']) {
    const { fromSheet, arrow, back } = await visit('/news', from, '/board/tech/one');
    await fromSheet('/board/tech/two');
    assert.equal(await arrow('wide'), from);
    assert.equal(await back(), '/news');
    leave();
  }
});

test('every sheet on the way is counted, one under the first page too', async () => {
  const { fromSheet, go, arrow, back } = await visit('/news', '/board/tech');
  await fromSheet('/board/tech/one');
  await fromSheet('/board/tech/two');
  await go('/board/tech/three');
  await fromSheet('/board/tech/four');
  assert.equal(await arrow('wide'), '/board/tech');
  assert.equal(await back(), '/news');
});

test('a thread opened from another without a sheet still steps over both', async () => {
  const { arrow, back } = await visit('/news', '/board/tech', '/board/tech/one', '/board/tech/two');
  assert.equal(await arrow(), '/board/tech');
  assert.equal(await back(), '/news');
});

test('after a reload in a thread the arrow steps back to its board, so one more back leaves the board', async () => {
  for (const board of ['/board/tech', '/board/tech/archive']) {
    await visit('/?view=boards', board, '/board/tech/one');
    leave();
    const { arrow, back } = await open();
    assert.equal(await arrow(), board);
    assert.equal(await back(), '/?view=boards');
    leave();
  }
});

test('after a reload a thread opened from a sheet over another still steps back to the board under both', async () => {
  const { fromSheet } = await visit('/?view=boards', '/board/tech', '/board/tech/one');
  await fromSheet('/board/tech/two');
  leave();
  const { arrow, back } = await open();
  assert.equal(await arrow(), '/board/tech');
  assert.equal(await back(), '/?view=boards');
});

test('after a reload a thread opened from anywhere else gives its place to its board, which never leads back to it', async () => {
  for (const from of ['/people', '/profile/ann', '/board/soc', '/board/soc/three']) {
    await visit('/news', from, '/board/tech/one');
    leave();
    const { arrow, back } = await open();
    assert.equal(await arrow(), '/board/tech', from);
    assert.equal(await back(), from);
    leave();
  }
});

test('a thread opened straight from its link gives its place to its board, also after a reload', async () => {
  for (const reloaded of [false, true]) {
    on = tab([null]);
    on.history.replaceState(null, '', '/board/tech/one');
    let shown = await open();
    if (reloaded) {
      leave();
      shown = await open();
    }
    assert.equal(await shown.arrow(), '/board/tech');
    assert.equal(await shown.arrow(), '/?view=boards');
    assert.equal(await shown.back(), '/board/tech');
    leave();
  }
});

const STARTS = ['/?view=groups', '/?view=boards', '/', '/board/tech', '/board/tech/one', '/board/tech/archive', '/profile/ann', '/groups', '/news', '/news/hello', '/people'];

test('the arrow of a group opens the page the group was opened from, whatever was switched inside it, also after a reload', async () => {
  for (const from of STARTS)
    for (const inside of [[], ['/groups/club/side', '/groups/club'], ['/groups/other', '/groups/other/side?voice=lounge']])
      for (const reloaded of [false, true]) {
        let shown = await visit('/link', from, '/groups/club', ...inside);
        if (reloaded) {
          leave();
          shown = await open();
        }
        assert.equal(await shown.arrow(), from, `${from} ${inside} ${reloaded}`);
        assert.equal(await shown.back(), '/link');
        leave();
      }
});

test('sheets a group was opened from are stepped over', async () => {
  for (const reloaded of [false, true]) {
    let shown = await visit('/link', '/board/tech/one');
    await shown.fromSheet('/groups/club');
    await shown.fromSheet('/groups/other');
    await shown.go('/groups/other/side');
    await shown.fromSheet('/groups/club');
    if (reloaded) {
      leave();
      shown = await open();
    }
    assert.equal(await shown.arrow(), '/board/tech/one');
    assert.equal(await shown.back(), '/link');
    leave();
  }
});

test('the arrow and the back of the phone agree on one page and one group', async () => {
  for (const from of STARTS) {
    const { arrow } = await visit('/link', from, '/groups/club');
    const by = await arrow();
    leave();
    const { back } = await visit('/link', from, '/groups/club');
    assert.equal(await back(), by);
    leave();
  }
});

test('a profile or a thread opened in a group goes back to its channel, then to the page before the group', async () => {
  for (const inner of ['/profile/ann', '/board/tech/one', '/news', '/people'])
    for (const reloaded of [false, true]) {
      let shown = await visit('/link', '/board/soc', '/groups/club', '/groups/club/side', inner);
      if (reloaded) {
        leave();
        shown = await open();
      }
      assert.equal(shown.label(), 'group');
      assert.equal(await shown.arrow(), '/groups/club/side', inner);
      assert.equal(await shown.arrow(), '/board/soc', inner);
      leave();
    }
});

test('a group that takes the place of its other address keeps the page before it', async () => {
  const { go, arrow } = await visit('/link', '/board/tech', '/groups/old');
  await go('/groups/new', true);
  assert.equal(await arrow(), '/board/tech');
});

test('a group opened straight from its link gives its place to the groups page of the home', async () => {
  for (const reloaded of [false, true]) {
    on = tab([null]);
    on.history.replaceState(null, '', '/groups/club');
    let shown = await open();
    if (reloaded) {
      leave();
      shown = await open();
    }
    assert.equal(shown.label(), 'groups');
    assert.equal(await shown.arrow(), '/?view=groups');
    assert.equal(on.list.length, 1);
    leave();
  }
});

test('after signing out the arrow opens no page of the account that left', async () => {
  for (const inside of [[], ['/groups/club/side']])
    for (const reloaded of [false, true]) {
      let shown = await visit('/link', '/profile/ann', '/groups/club', ...inside);
      await shown.signOut();
      if (reloaded) {
        leave();
        shown = await open();
      }
      assert.equal(await shown.arrow(), '/?view=groups');
      await shown.go('/groups/other');
      assert.equal(await shown.arrow(), '/?view=groups');
      leave();
    }
});

test('a channel opened after signing out does not bring the old page back', async () => {
  const { signOut, go, arrow } = await visit('/link', '/profile/ann', '/groups/club');
  await signOut();
  await go('/groups/club/side');
  assert.equal(await arrow(), '/?view=groups');
});

test('a news post and the news list never lead to each other in a circle', async () => {
  const { arrow, label } = await visit('/link', '/board/tech', '/news/hello', '/news/older');
  const seen: string[] = [];
  for (let i = 0; i < 2; i++) seen.push(`${label()} ${await arrow()}`);
  assert.deepEqual(seen, ['news /news', '/tech/ /board/tech']);
  leave();
  const listed = await visit('/link', '/news', '/news/hello', '/news/older');
  assert.equal(await listed.arrow(), '/news');
  assert.equal(await listed.back(), '/link');
});

test('the arrow of a wide window still knows only where threads came from', async () => {
  const { arrow } = await visit('/board/tech', '/groups/club');
  assert.equal(await arrow('wide'), '/');
});
