import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

type State = Record<string, unknown> | null;

function tab(entries: State[], at = entries.length - 1) {
  const pops: (() => void)[] = [];
  const queue: number[] = [];
  const list = [...entries];
  let index = at;
  const history = {
    get state() {
      return list[index];
    },
    get length() {
      return list.length;
    },
    pushState(state: State) {
      list.splice(index + 1);
      list.push(state);
      index++;
    },
    replaceState(state: State) {
      list[index] = state;
    },
    back: () => queue.push(-1),
    forward: () => queue.push(1)
  };
  const window = { history, setTimeout, addEventListener: (_: string, run: () => void) => pops.push(run) };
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
  return { window, history, settle, where: () => index, list };
}

let boots = 0;
async function boot(on: ReturnType<typeof tab>) {
  (globalThis as { window?: unknown }).window = on.window;
  const file = `../src/infra/sheet-back.ts?boot=${++boots}`;
  const code = (await import(file)) as typeof import('../src/infra/sheet-back.ts');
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
