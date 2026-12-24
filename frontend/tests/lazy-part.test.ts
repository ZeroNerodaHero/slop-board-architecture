import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { leave, openPage, pass, says, setStage, stage } from './fake-page.ts';

interface Dialog {
  title: string;
  yes: string;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
}
const drawn = globalThis as unknown as { dialog: Dialog };

await setStage([[/\/shared-components\/ConfirmDialog\.tsx$/, "export const ConfirmDialog = (props) => { globalThis.dialog = props; return shows('notice') }"]], '/');

const { Component, createElement, Suspense, useEffect, useState } = await import('react');
const { flushSync } = await import('react-dom');
const { lazyPart } = await import('../src/shared-components/lazy-part.tsx');
const { WhenUsed } = await import('../src/shared-components/WhenUsed.tsx');
const { makePage, onBackOnline, pageWaits, retryPages, trackHeldPages } = await import('../src/infra/lazy-load.ts');

const drawnNow = () => pass(400);
const failed = () => new TypeError('Importing a module script failed.');
const setOnline = (onLine: boolean) => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', onLine, sendBeacon: () => true } });

function News() {
  useEffect(() => {
    stage.shown.push('news');
    return () => void stage.shown.splice(stage.shown.indexOf('news'), 1);
  }, []);
  return null;
}

class Catch extends Component<{ children: unknown }> {
  state = { broke: false };
  static getDerivedStateFromError = () => ({ broke: true });
  componentDidCatch = () => void stage.shown.push('crash');
  render = () => (this.state.broke ? null : (this.props.children as null));
}

async function open(load: () => Promise<{ default: typeof News }>, sheet = true) {
  const seen = { loads: 0, closed: 0, press: (() => {}) as (on: boolean) => void };
  const counted = () => {
    seen.loads += 1;
    return load();
  };
  const close = () => {
    seen.closed += 1;
    seen.press(false);
  };
  const Part = sheet ? lazyPart(counted, close) : lazyPart(counted, 'quiet');
  const Page = () => {
    const [on, setOn] = useState(false);
    useEffect(() => {
      seen.press = (next) => flushSync(() => setOn(next));
    }, []);
    return createElement(Catch, null, createElement(WhenUsed, { on } as never, createElement(Part)));
  };
  await openPage('/', { '/': Page });
  return seen;
}

const connected = { on: false };
const load = async () => {
  if (!connected.on) throw failed();
  return { default: News };
};
const connect = () => {
  connected.on = true;
  setOnline(true);
};

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  connected.on = false;
  setOnline(false);
  stage.answer = () => says(200, {});
});
afterEach(() => {
  leave();
  stage.shown.length = 0;
  mock.timers.reset();
});

test('an offline press shows a notice, and the part opens by itself once back online', async () => {
  const seen = await open(load);
  seen.press(true);
  await drawnNow();
  assert.deepEqual(stage.shown, ['notice']);
  assert.equal(drawn.dialog.title, "you're offline");
  assert.equal(drawn.dialog.yes, 'try again');
  connect();
  dispatchEvent(new Event('online'));
  await pass(400);
  assert.deepEqual(stage.shown, ['news']);
  assert.equal(seen.closed, 0);
});

test('try again keeps the notice while offline, then opens the part', async () => {
  const seen = await open(load);
  seen.press(true);
  await drawnNow();
  flushSync(() => drawn.dialog.onYes());
  assert.equal(drawn.dialog.busy, true);
  await pass(500);
  assert.equal(drawn.dialog.busy, false);
  assert.deepEqual(stage.shown, ['notice']);
  connect();
  drawn.dialog.onYes();
  await pass(400);
  assert.deepEqual(stage.shown, ['news']);
});

test('a closed notice stays closed back online, and the next press starts over', async () => {
  const seen = await open(load);
  for (let round = 1; round <= 3; round += 1) {
    seen.press(true);
    await drawnNow();
    assert.deepEqual(stage.shown, ['notice'], `press ${round}`);
    drawn.dialog.onNo();
    await drawnNow();
    assert.deepEqual(stage.shown, []);
    assert.equal(seen.closed, round);
  }
  connect();
  dispatchEvent(new Event('online'));
  await pass(7000);
  assert.deepEqual(stage.shown, []);
  seen.press(true);
  await drawnNow();
  assert.deepEqual(stage.shown, ['news']);
});

test('a file that fails once while online opens with no notice', async () => {
  setOnline(true);
  let tries = 0;
  const seen = await open(async () => {
    tries += 1;
    if (tries === 1) throw failed();
    return { default: News };
  });
  seen.press(true);
  await drawnNow();
  assert.deepEqual(stage.shown, ['news']);
});

test('a missing file is handed to the crash page, which reloads', async () => {
  setOnline(true);
  const seen = await open(load);
  mock.method(console, 'error', () => {});
  seen.press(true);
  await drawnNow();
  assert.deepEqual(stage.shown, ['crash']);
  assert.equal(seen.loads, 2);
});

test('a part nobody pressed stays quiet and loads once back online', async () => {
  const seen = await open(load, false);
  seen.press(true);
  await drawnNow();
  assert.deepEqual(stage.shown, []);
  connect();
  dispatchEvent(new Event('online'));
  await pass(400);
  assert.deepEqual(stage.shown, ['news']);
});

test('a page opened offline waits, and leaving it starts it over', async () => {
  Object.assign(globalThis, { history: { state: { idx: 0 } } });
  let moved: (state: { location: { key: string } }) => void = () => {};
  trackHeldPages({ state: { location: { key: 'a' } }, subscribe: (run) => (moved = run) });
  const body = makePage(load);
  const first = body();
  const Page = () => createElement(Suspense, { fallback: null }, createElement(first));
  await openPage('/', { '/': Page });
  await drawnNow();
  assert.equal(pageWaits(), true);
  moved({ location: { key: 'a' } });
  assert.equal(body(), first);
  moved({ location: { key: 'b' } });
  assert.equal(pageWaits(), false);
  assert.notEqual(body(), first);
});

test('a page still waiting opens once back online', async () => {
  const body = makePage(load);
  const Page = () => createElement(Suspense, { fallback: null }, createElement(body()));
  await openPage('/', { '/': Page });
  await drawnNow();
  assert.equal(pageWaits(), true);
  const stop = onBackOnline(retryPages);
  connect();
  dispatchEvent(new Event('online'));
  await pass(400);
  stop();
  assert.equal(pageWaits(), false);
  assert.deepEqual(stage.shown, ['news']);
});
