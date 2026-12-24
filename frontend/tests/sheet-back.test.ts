import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { createBrowserRouter } from 'react-router-dom';

type State = Record<string, unknown> | null;

function tab(entries: State[], at = entries.length - 1) {
  const pops: (() => void)[] = [];
  const queue: number[] = [];
  const list = [...entries];
  const urls = list.map(() => 'http://site.test/');
  let index = at;
  const address = (url?: string | null) => new URL(url || urls[index]!, urls[index]).href;
  const history = {
    get state() {
      return list[index];
    },
    get length() {
      return list.length;
    },
    pushState(state: State, _?: string, url?: string | null) {
      const to = address(url);
      list.splice(index + 1);
      urls.splice(index + 1);
      list.push(state);
      urls.push(to);
      index++;
    },
    replaceState(state: State, _?: string, url?: string | null) {
      list[index] = state;
      urls[index] = address(url);
    },
    go: (by: number) => queue.push(by),
    back: () => queue.push(-1),
    forward: () => queue.push(1)
  };
  const window = {
    history,
    setTimeout,
    get location() {
      return new URL(urls[index]!);
    },
    addEventListener: (name: string, run: () => void) => void (name === 'popstate' && pops.push(run)),
    removeEventListener: () => undefined
  };
  const settle = async () => {
    await new Promise((done) => setTimeout(done, 1));
    while (queue.length > 0) {
      const to = index + (queue.shift() ?? 0);
      if (to < 0 || to >= list.length) continue;
      index = to;
      for (const run of pops) run();
      await new Promise((done) => setTimeout(done, 1));
    }
  };
  return { window, history, settle, where: () => index, list, path: () => window.location.pathname + window.location.search };
}

let boots = 0;
async function load(on: ReturnType<typeof tab>) {
  (globalThis as { window?: unknown }).window = on.window;
  const file = `../src/infra/sheet-back.ts?boot=${++boots}`;
  return (await import(file)) as typeof import('../src/infra/sheet-back.ts');
}
async function boot(on: ReturnType<typeof tab>) {
  const code = await load(on);
  code.installSheetBack();
  return code;
}

const page = (key: string) => ({ key });
const sheet = (key: string) => ({ key, mobileSheet: true });

test('a reload with a sheet open steps back to the page, so the next back leaves it', async () => {
  const on = tab([page('people'), page('profile'), sheet('profile')]);
  await boot(on);
  await on.settle();
  assert.equal(on.where(), 1);
  on.history.back();
  await on.settle();
  assert.equal(on.where(), 0);
});

test('forward after that never rests on the entry of a sheet that is gone', async () => {
  const on = tab([page('people'), page('profile'), sheet('profile')]);
  await boot(on);
  await on.settle();
  on.history.forward();
  await on.settle();
  assert.equal(on.where(), 1);
});

test('back from a page opened in a sheet skips the sheet, also when that page was reloaded', async () => {
  const on = tab([page('people'), page('home'), sheet('home'), page('group')]);
  await boot(on);
  await on.settle();
  assert.equal(on.where(), 3);
  on.history.back();
  await on.settle();
  assert.equal(on.where(), 1);
});

test('a sheet that opens by itself while the page loads stays open and closes with one back', async () => {
  const on = tab([page('people'), page('profile'), sheet('profile')]);
  const { holdBack } = await boot(on);
  let shut = 0;
  holdBack({ dismiss: () => shut++ });
  await on.settle();
  assert.equal(shut, 0);
  assert.deepEqual(on.history.state, sheet('profile'));
  on.history.back();
  await on.settle();
  assert.equal(shut, 1);
  assert.equal(on.where(), 1);
});

test('a sheet that opens and closes while the page loads goes back once, not twice', async () => {
  const on = tab([page('people'), page('profile'), sheet('profile')]);
  const { holdBack } = await boot(on);
  holdBack({ dismiss: () => undefined })();
  await on.settle();
  assert.equal(on.where(), 1);
});

test('without a sheet nothing is added to the history or changed in it', async () => {
  const on = tab([page('people'), page('profile')]);
  await boot(on);
  await on.settle();
  assert.equal(on.where(), 1);
  assert.deepEqual(on.list, [page('people'), page('profile')]);
});

test('without a reload one back closes the sheet and the next leaves the page', async () => {
  const on = tab([page('people'), page('profile')]);
  const { holdBack } = await boot(on);
  let shut = 0;
  const drop = holdBack({ dismiss: () => shut++ });
  assert.equal(on.where(), 2);
  on.history.back();
  await on.settle();
  drop();
  await on.settle();
  assert.deepEqual([shut, on.where()], [1, 1]);
  on.history.back();
  await on.settle();
  assert.equal(on.where(), 0);
});

test('a marked entry with nothing behind it becomes a plain one', async () => {
  const on = tab([sheet('profile')]);
  await boot(on);
  await on.settle();
  assert.equal(Boolean(on.history.state?.mobileSheet), false);
});

test('the site installs it at the start, and every sheet goes through it', () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
  assert.match(read('main.tsx'), /^installSheetBack\(\);$/m);
  assert.match(read('shared-components/MobileSheet.tsx'), /return holdBack\(/);
});

test('back closes the about preview through the same code', () => {
  const preview = readFileSync(join(import.meta.dirname, '../src/shared-components/about/AboutPreview.tsx'), 'utf8');
  assert.match(preview, /^  useSheetBack\(onClose, true, true\);$/m);
  assert.doesNotMatch(preview, /history|popstate|holdBack/);
});

test('the preview footer takes a second row before its link gets too narrow', () => {
  const preview = readFileSync(join(import.meta.dirname, '../src/shared-components/about/AboutPreview.tsx'), 'utf8');
  assert.match(preview, /id="about-preview-link" className="flex min-w-\[5\.5rem\] max-w-\[380px\] flex-1 bubble:min-w-\[5\.75rem\]"/);
  assert.match(preview, /id="about-preview-footer"\s+className="flex shrink-0 flex-wrap /);
});

test('a sheet that lets go and holds again while the step back is on its way stays open', async () => {
  const on = tab([page('people'), page('profile')]);
  const { holdBack } = await boot(on);
  let closed = 0;
  const entry = { dismiss: () => (closed += 1) };
  const letGo = holdBack(entry);
  assert.equal(on.where(), 2);
  letGo();
  await new Promise((done) => setTimeout(done, 1));
  holdBack(entry);
  await on.settle();
  assert.equal(closed, 0);
  assert.equal(on.where(), 2);
  on.history.back();
  await on.settle();
  assert.equal(closed, 1);
  assert.equal(on.where(), 1);
});

test('sheets that hold again after a turn close in the order they opened, whichever holds first', async () => {
  const on = tab([page('people'), page('profile')]);
  const { holdBack, nextSheet } = await boot(on);
  const closed: string[] = [];
  const [outer, inner] = ['outer', 'inner'].map((name) => ({ dismiss: () => void closed.push(name), nth: nextSheet() }));
  holdBack(inner!);
  holdBack(outer!);
  on.history.back();
  await on.settle();
  assert.deepEqual(closed, ['inner']);
  on.history.back();
  await on.settle();
  assert.deepEqual(closed, ['inner', 'outer']);
});

test('a sheet opened and closed while the step back is on its way takes no second step', async () => {
  const on = tab([page('people'), page('profile')]);
  const { holdBack } = await boot(on);
  const tick = () => new Promise((done) => setTimeout(done, 1));
  holdBack({ dismiss: () => undefined })();
  await tick();
  holdBack({ dismiss: () => undefined })();
  await tick();
  await on.settle();
  assert.equal(on.where(), 1);
});

async function visit(...paths: string[]) {
  const on = tab([null]);
  const code = await load(on);
  code.watchSheetPages();
  const router = createBrowserRouter([{ path: '*', element: null }], { window: on.window as unknown as Window & typeof globalThis });
  code.trackSheetPages(router);
  code.installSheetBack();
  const at = () => router.state.location.pathname + router.state.location.search;
  for (const path of paths) await router.navigate(path);
  const go = async (way: 'back' | 'forward') => {
    on.history[way]();
    await on.settle();
    assert.equal(on.path(), at(), 'the page shown is the page in the address bar');
    return at();
  };
  return { ...code, on, router, at, back: () => go('back'), forward: () => go('forward') };
}

for (const how of ['its own button', 'back']) {
  test(`a page that moves on under an open sheet leaves nothing behind when the sheet closes with ${how}`, async () => {
    const { holdBack, on, router, at, back, forward } = await visit('/groups', '/groups/club?manage');
    let shut = 0;
    const letGo = holdBack({ dismiss: () => shut++ });
    await router.navigate('/groups/club', { replace: true });
    if (how === 'back') await back();
    letGo();
    await on.settle();
    assert.equal(shut, how === 'back' ? 1 : 0);
    assert.equal(at(), '/groups/club');
    assert.equal(on.path(), '/groups/club');
    assert.equal(await back(), '/groups');
    assert.equal(await forward(), '/groups/club');
  });
}

test('two sheets over a page that moves on close one at a time, then back leaves the page', async () => {
  const { holdBack, router, back } = await visit('/news', '/groups/club/talk');
  const closed: string[] = [];
  holdBack({ dismiss: () => closed.push('drawer') });
  holdBack({ dismiss: () => closed.push('rename') });
  await router.navigate('/groups/club/calm', { replace: true });
  assert.equal(await back(), '/groups/club/calm');
  assert.deepEqual(closed, ['rename']);
  assert.equal(await back(), '/groups/club/calm');
  assert.deepEqual(closed, ['rename', 'drawer']);
  assert.equal(await back(), '/news');
});

test('a page that moves on while the closed sheet still steps back is the only one left', async () => {
  const { holdBack, on, router, at, back } = await visit('/news', '/groups/club/talk');
  holdBack({ dismiss: () => undefined })();
  await new Promise((done) => setTimeout(done, 1));
  await router.navigate('/groups/club/calm', { replace: true });
  await on.settle();
  assert.equal(at(), '/groups/club/calm');
  assert.equal(await back(), '/news');
});

test('back from a page opened in a sheet finds the page as it moved on under that sheet', async () => {
  const { holdBack, router, back } = await visit('/news', '/groups/club/talk');
  const letGo = holdBack({ dismiss: () => undefined });
  await router.navigate('/groups/club/calm', { replace: true });
  await router.navigate('/profile/ann');
  letGo();
  assert.equal(await back(), '/groups/club/calm');
  assert.equal(await back(), '/news');
});

test('a reload under the sheet keeps the page it moved on to', async () => {
  const first = await visit('/news', '/groups/club/talk');
  first.holdBack({ dismiss: () => undefined });
  await first.router.navigate('/groups/club/calm', { replace: true });
  await boot(first.on);
  await first.on.settle();
  assert.equal(first.on.path(), '/groups/club/calm');
  first.on.history.back();
  await first.on.settle();
  assert.equal(first.on.path(), '/news');
});

test('a page that moves on after its sheet closed is not put back by forward', async () => {
  const { holdBack, on, router, forward, back } = await visit('/news', '/?view=boards');
  holdBack({ dismiss: () => undefined })();
  await on.settle();
  await router.navigate('/?view=groups', { replace: true });
  assert.equal(await forward(), '/?view=groups');
  assert.equal(await back(), '/news');
});

test('forward goes on to a page that was opened in a sheet, also after a reload', async () => {
  const { holdBack, on, router, back, forward } = await visit('/news', '/board/pol');
  const letGo = holdBack({ dismiss: () => undefined });
  await router.navigate('/profile/ann');
  letGo();
  assert.equal(await back(), '/board/pol');
  assert.equal(await forward(), '/profile/ann');
  assert.equal(await back(), '/board/pol');
  await boot(on);
  on.history.forward();
  await on.settle();
  assert.equal(on.path(), '/profile/ann');
});

test('the sheets see a step back before the router does, and hear when a page moves on', () => {
  const router = readFileSync(join(import.meta.dirname, '../src/router.tsx'), 'utf8');
  assert.match(router, /^watchSheetPages\(\);\nexport const router = createBrowserRouter\(/m);
  assert.match(router, /^trackSheetPages\(router\);$/m);
});

test('a window that will not close yet stays the first that back closes, and the sheet under it stays', async () => {
  const on = tab([page('people'), page('group')]);
  const { holdBack } = await boot(on);
  const closed: string[] = [];
  let busy = true;
  holdBack({ dismiss: () => void closed.push('drawer') });
  holdBack({
    dismiss: () => {
      if (busy) return false;
      closed.push('window');
    }
  });
  const back = async () => {
    on.history.back();
    await on.settle();
  };
  for (let i = 0; i < 3; i += 1) await back();
  assert.deepEqual(closed, []);
  assert.deepEqual(on.history.state, sheet('group'));
  busy = false;
  await back();
  assert.deepEqual(closed, ['window']);
  await back();
  assert.deepEqual(closed, ['window', 'drawer']);
  assert.equal(on.where(), 1);
  await back();
  assert.equal(on.where(), 0);
});
