import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { createBrowserRouter } from 'react-router-dom';

import { dropWindow, raiseWindow, stackOrder } from '../src/infra/window-stack.ts';
import type { Low } from '../src/infra/sheet-back.ts';
import { tab } from './fake-history.ts';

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

test('back from a page opened in a sheet keeps a sheet that is up again before the step back lands', async () => {
  const on = tab([page('people'), page('board')]);
  const { holdBack } = await boot(on);
  const letGo = holdBack({ dismiss: () => undefined });
  await on.settle();
  on.history.pushState(page('thread'), '');
  letGo();
  await on.settle();
  let shut = 0;
  let up = false;
  on.window.addEventListener('popstate', () => {
    if (!up) holdBack({ dismiss: () => void (shut += 1) });
    up = true;
  });
  on.history.back();
  await on.settle();
  assert.equal(shut, 0);
  assert.deepEqual(on.history.state, sheet('board'));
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
  assert.match(read('shared-components/MobileSheet.tsx'), /const mine = sheetComes\(make\);/);
});

test('back closes the about preview through the same code', () => {
  const preview = readFileSync(join(import.meta.dirname, '../src/shared-components/about/AboutPreview.tsx'), 'utf8');
  assert.match(preview, /^  useSheetBack\(onClose, true, 'about-preview'\);$/m);
  assert.doesNotMatch(preview, /history|popstate|holdBack/);
});

test('the preview footer takes a second row before its link gets too narrow', () => {
  const preview = readFileSync(join(import.meta.dirname, '../src/shared-components/about/AboutPreview.tsx'), 'utf8');
  assert.match(preview, /id="about-preview-link" className=\{cn\('flex min-w-\[5\.5rem\] max-w-\[380px\] flex-1 bubble:min-w-\[5\.75rem\] /);
  assert.match(preview, /id="about-preview-footer"\s+className="relative flex shrink-0 flex-wrap /);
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
  code.movesAfterSheets?.(router);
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

const tick = () => new Promise((done) => setTimeout(done, 1));

async function closed(...paths: string[]) {
  const all = await visit(...paths);
  all.holdBack({ dismiss: () => undefined })();
  await tick();
  return all;
}

test('a page opened while the closed sheet still steps back stays open, and back finds the page before it', async () => {
  const { on, router, at, back, forward } = await closed('/news', '/groups/club');
  void router.navigate('/groups');
  await on.settle();
  assert.equal(at(), '/groups');
  assert.equal(on.path(), '/groups');
  assert.equal(await back(), '/groups/club');
  assert.equal(await forward(), '/groups');
  assert.equal(await back(), '/groups/club');
  assert.equal(await back(), '/news');
});

test('a press twice while the closed sheet steps back opens the page once', async () => {
  const { on, router, back } = await closed('/news', '/groups/club');
  const moves = [router.navigate('/groups'), router.navigate('/groups')];
  await on.settle();
  await Promise.all(moves);
  assert.equal(on.path(), '/groups');
  assert.equal(await back(), '/groups/club');
});

test('pages opened and replaced while the closed sheet steps back come in their order', async () => {
  const { on, router, at, back } = await closed('/news', '/groups/club');
  const moves = [router.navigate('/groups'), router.navigate('/people', { replace: true })];
  await on.settle();
  await Promise.all(moves);
  assert.equal(at(), '/people');
  assert.equal(await back(), '/groups/club');
});

test('a step back over the page while the closed sheet still steps back leaves that page', async () => {
  const { on, router, at } = await closed('/news', '/groups/club');
  void router.navigate(-1);
  await on.settle();
  assert.equal(at(), '/news');
  assert.equal(on.path(), '/news');
});

test('a sheet opened while a page waits for the step back lies on the new page', async () => {
  const { on, router, holdBack, at, back } = await closed('/news', '/groups/club');
  void router.navigate('/groups');
  await on.settle();
  let shut = 0;
  holdBack({ dismiss: () => shut++ });
  assert.equal(await back(), '/groups');
  assert.equal(shut, 1);
  assert.equal(at(), '/groups');
  assert.equal(await back(), '/groups/club');
});

test('a page opened right after a reload with a sheet open waits for the step off the sheet', async () => {
  const on = tab([page('people'), page('profile'), sheet('profile')]);
  const code = await load(on);
  code.watchSheetPages();
  const router = createBrowserRouter([{ path: '*', element: null }], { window: on.window as unknown as Window & typeof globalThis });
  code.trackSheetPages(router);
  code.movesAfterSheets?.(router);
  code.installSheetBack();
  void router.navigate('/groups');
  await on.settle();
  assert.equal(on.path(), '/groups');
  assert.equal(on.where(), 2);
});

test('a step back that never lands holds a page for one second at most', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { on, router, holdBack, at } = await visit('/news', '/groups/club');
  on.history.back = () => 0;
  holdBack({ dismiss: () => undefined })();
  t.mock.timers.tick(0);
  void router.navigate('/groups');
  t.mock.timers.tick(999);
  assert.equal(at(), '/groups/club');
  t.mock.timers.tick(1);
  assert.equal(at(), '/groups');
});

test('without a sheet a page opens at once', async () => {
  const { router, at } = await visit('/news');
  void router.navigate('/groups');
  assert.equal(at(), '/groups');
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
  assert.match(router, /^trackSheetPages\(router\);\nmovesAfterSheets\(router\);$/m);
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

const WINDOWS: Record<string, { low?: Low; nth?: number }> = {
  search: { low: true, nth: 0 },
  pins: { low: true },
  account: { low: true },
  group: { low: true },
  chat: { low: 'dm' },
  bell: { low: 'notifications' },
  block: { low: 'about-block' },
  preview: { low: 'about-preview' },
  call: { low: 'voice' },
  dialog: {}
};
const closesAfter = async (names: string[], turns: number, builtLast: string[] = []) => {
  const on = tab([page('people'), page('group')]);
  const { holdBack, nextSheet } = await boot(on);
  const closed: string[] = [];
  const held = names.map((name) => {
    const { low, nth = nextSheet() } = WINDOWS[name]!;
    if (typeof low === 'string') raiseWindow(low);
    const entry = { low, nth, turned: false, dismiss: () => void closed.push(name) };
    return { name, entry, letGo: holdBack(entry) };
  });
  await on.settle();
  for (let i = 0; i < turns; i += 1) {
    for (const one of held) one.letGo(true);
    await new Promise((done) => setTimeout(done, 1));
    await on.settle();
    for (const one of [...held].reverse()) {
      if (builtLast.includes(one.name)) one.entry.nth = nextSheet();
      one.entry.turned = !builtLast.includes(one.name);
      one.letGo = holdBack(one.entry);
    }
    await on.settle();
  }
  for (let i = 1; i <= names.length; i += 1) {
    on.history.back();
    await on.settle();
    assert.equal(closed.length, i, 'one back closes one window');
  }
  assert.equal(on.where(), 1);
  for (const id of stackOrder()) dropWindow(id);
  return closed.join(' ');
};

for (const turns of [0, 1, 3]) {
  for (const [opened, closes] of [
    ['pins chat bell', 'bell chat pins'],
    ['group chat bell', 'bell chat group'],
    ['account chat bell', 'bell chat account'],
    ['pins account chat bell', 'bell chat account pins'],
    ['search account chat', 'chat account search'],
    ['chat pins bell', 'bell chat pins'],
    ['pins block chat preview', 'preview chat block pins']
  ] as const)
    test(`${opened} close from the front after ${turns} turns`, async () => {
      assert.equal(await closesAfter(opened.split(' '), turns, ['account']), closes);
    });

  test(`of any two windows the one in front closes first after ${turns} turns`, async () => {
    const under: Record<string, string[]> = { chat: ['pins', 'account', 'group'] };
    for (const first of Object.keys(WINDOWS))
      for (const then of Object.keys(WINDOWS)) {
        if (first === then || then === 'search' || first === 'dialog') continue;
        const order = under[first]?.includes(then) ? [first, then] : [then, first];
        assert.equal(await closesAfter([first, then], turns), order.join(' '), `${first}, then ${then}`);
      }
  });
}

const presses = async (on: ReturnType<typeof tab>, times = 1) => {
  for (let i = 0; i < times; i += 1) {
    on.pressBack();
    await on.settle();
  }
};

test('the fake browser skips an entry nobody touched for, and the page it was written on', async () => {
  const on = tab([page('people'), page('profile')]);
  on.untouched();
  on.history.pushState(sheet('profile'), '');
  await presses(on);
  assert.equal(on.where(), 0);
});

test('two windows opened with a touch close with one back each, however long nobody touches the page', async () => {
  const on = tab([page('people'), page('profile')]);
  const { holdBack } = await boot(on);
  const closed: string[] = [];
  for (const name of ['drawer', 'window']) holdBack({ dismiss: () => void closed.push(name) });
  on.untouched();
  await presses(on);
  assert.deepEqual([closed, on.where()], [['window'], 2]);
  await presses(on);
  assert.deepEqual([closed, on.where()], [['window', 'drawer'], 1]);
  await presses(on);
  assert.equal(on.where(), 0);
});

for (const how of ['there and back', 'back before the step is done'])
  test(`a window that lets go for a turn and holds again without a touch closes with one back: ${how}`, async () => {
    const on = tab([page('people'), page('profile')]);
    const { holdBack } = await boot(on);
    let shut = 0;
    const entry = { dismiss: () => void (shut += 1) };
    let letGo = holdBack(entry);
    on.untouched();
    for (let i = 0; i < 3; i += 1) {
      letGo(true);
      await new Promise((done) => setTimeout(done, 1));
      if (how === 'there and back') {
        await on.settle();
        assert.equal(on.where(), 1);
      }
      letGo = holdBack(entry);
      await on.settle();
      assert.deepEqual([shut, on.where(), on.list.length], [0, 2, 3]);
    }
    await presses(on);
    assert.deepEqual([shut, on.where()], [1, 1]);
  });

test('a page that moves on while the phone is turned is the page after it, and back closes the window over it', async () => {
  const { holdBack, on, router, at } = await visit('/news', '/groups/club/talk');
  let shut = 0;
  const entry = { dismiss: () => void (shut += 1) };
  const letGo = holdBack(entry);
  on.untouched();
  letGo(true);
  await on.settle();
  await router.navigate('/groups/club/calm', { replace: true });
  holdBack(entry);
  await on.settle();
  assert.deepEqual([at(), on.path()], ['/groups/club/calm', '/groups/club/calm']);
  await presses(on);
  assert.deepEqual([shut, at(), on.path()], [1, '/groups/club/calm', '/groups/club/calm']);
  await presses(on);
  assert.equal(at(), '/news');
});

test('a window that closes while the page steps on to its entry leaves the page as it was', async () => {
  const on = tab([page('people'), page('profile')]);
  const { holdBack } = await boot(on);
  const letGo = holdBack({ dismiss: () => undefined });
  letGo(true);
  await on.settle();
  holdBack({ dismiss: () => undefined })();
  await on.settle();
  assert.equal(on.where(), 1);
  assert.deepEqual(on.history.state, page('profile'));
});

for (const replace of [false, true])
  test(`a page ${replace ? 'replaced' : 'opened'} while the page steps on to the entry of a window waits for it`, async () => {
    const { holdBack, on, router, at, back } = await visit('/news', '/groups/club');
    const letGo = holdBack({ dismiss: () => undefined });
    letGo(true);
    await on.settle();
    const drop = holdBack({ dismiss: () => undefined });
    void router.navigate('/people', { replace });
    drop();
    await on.settle();
    assert.deepEqual([at(), on.path()], ['/people', '/people']);
    assert.equal(await back(), replace ? '/news' : '/groups/club');
  });

test('a page opened while the phone is turned leaves no old entry to step on to', async () => {
  const { holdBack, on, router, at, back } = await visit('/news', '/groups/club');
  const entry = { dismiss: () => undefined };
  holdBack(entry)(true);
  await on.settle();
  await router.navigate('/people');
  holdBack(entry);
  await on.settle();
  assert.equal(at(), '/people');
  assert.equal(await back(), '/people');
  assert.equal(await back(), '/groups/club');
});

test('a step on that never lands writes the entry after one second', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const on = tab([page('people'), page('profile')]);
  const { holdBack } = await boot(on);
  const closed: string[] = [];
  for (const name of ['drawer', 'window']) holdBack({ dismiss: () => void closed.push(name) });
  on.history.forward = () => 0;
  on.history.back();
  const landed = on.settle();
  for (let i = 0; i < 5; i += 1) {
    t.mock.timers.tick(1);
    await Promise.resolve();
  }
  await landed;
  assert.deepEqual([closed, on.where()], [['window'], 1]);
  t.mock.timers.tick(1000);
  assert.deepEqual([on.where(), on.history.state], [2, sheet('profile')]);
});

for (const [when, early] of [['while the browser steps back', true], ['after the step back', false]] as const) {
  test(`a back before the window just drawn holds its place closes that window, held ${when}`, async () => {
    const on = tab([page('people'), page('profile')]);
    const code = await load(on);
    const closed: string[] = [];
    let hold = () => undefined as unknown;
    code.watchSheetPages();
    on.window.addEventListener('popstate', () => void (early && hold()));
    code.installSheetBack();
    code.holdBack({ dismiss: () => void closed.push('account') });
    const settings = code.sheetComes(() => ({ dismiss: () => void closed.push('settings') }));
    let letGo: ((turned?: boolean) => void) | null = null;
    hold = () => (letGo ??= settings.hold());
    on.history.back();
    await on.settle();
    hold();
    letGo!();
    await on.settle();
    assert.deepEqual(closed, ['settings']);
    assert.deepEqual([on.where(), on.history.state, on.list.length], [2, sheet('profile'), 3]);
    on.history.back();
    await on.settle();
    assert.deepEqual([closed, on.where()], [['settings', 'account'], 1]);
    on.history.back();
    await on.settle();
    assert.equal(on.where(), 0);
  });
}

test('a window that goes before it holds its place is not closed by a later back', async () => {
  const on = tab([page('people'), page('profile')]);
  const { holdBack, sheetComes } = await boot(on);
  const closed: string[] = [];
  holdBack({ dismiss: () => void closed.push('account') });
  sheetComes(() => ({ dismiss: () => void closed.push('settings') })).drop();
  on.history.back();
  await on.settle();
  assert.deepEqual([closed, on.where()], [['account'], 1]);
});

test('a window that goes after a back counted it in, and never held its place, takes no later back', async () => {
  const on = tab([page('people'), page('profile')]);
  const { holdBack, sheetComes } = await boot(on);
  const closed: string[] = [];
  holdBack({ dismiss: () => void closed.push('account') });
  const under = sheetComes(() => ({ dismiss: () => void closed.push('under') }));
  sheetComes(() => ({ dismiss: () => void closed.push('top') }));
  on.history.back();
  await on.settle();
  under.drop();
  on.history.back();
  await on.settle();
  assert.deepEqual([closed, on.where()], [['top', 'account'], 1]);
});

test('a step out of a page goes past the sheet that is open on it', async () => {
  const on = tab([page('home'), page('thread'), page('profile')]);
  const { holdBack, stepOut } = await boot(on);
  let shut = 0;
  const letGo = holdBack({ dismiss: () => void shut++ });
  await on.settle();
  assert.equal(on.where(), 3);
  stepOut(1);
  await on.settle();
  assert.equal(on.where(), 1);
  letGo();
  await on.settle();
  assert.equal(on.where(), 1);
  assert.equal(shut, 1);
});

test('a step out waits for a sheet that is just closing and counts it once', async () => {
  const on = tab([page('home'), page('thread'), page('profile')]);
  const { holdBack, stepOut } = await boot(on);
  const letGo = holdBack({ dismiss: () => undefined });
  await on.settle();
  letGo();
  stepOut(1);
  await on.settle();
  await on.settle();
  assert.equal(on.where(), 1);
});

test('a step out onto a page opened from a sheet lands under that sheet', async () => {
  const on = tab([page('people'), page('thread'), sheet('thread'), page('profile')]);
  const { stepOut } = await boot(on);
  await on.settle();
  stepOut(1);
  await on.settle();
  await on.settle();
  assert.equal(on.where(), 1);
});
