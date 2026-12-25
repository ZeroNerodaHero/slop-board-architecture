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
