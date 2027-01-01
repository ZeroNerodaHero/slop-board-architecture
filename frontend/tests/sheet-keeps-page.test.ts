import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';

import { tab } from './fake-history.ts';
import { pass, says, setStage, stage } from './fake-page.ts';

const LINKS = [
  { id: 'home', to: '/' },
  { id: 'thread', to: '/board/pol/t1' },
  { id: 'boards', to: '/board' },
  { id: 'people', to: '/people' },
  { id: 'about me', to: '/about-me/ann' }
];
const nodes = new Map<string, Record<string, unknown>>();
const gates = new Map<string, { arrived: Promise<void>; arrive: () => void }>();
const gate = (page: string) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  if (!gates.has(page)) gates.set(page, { arrived: promise, arrive: resolve });
  return gates.get(page)!;
};
Object.assign(globalThis, { links: LINKS, nodes, waitFor: (page: string) => gate(page).arrived });

const CUT = "throw new TypeError('Importing a module script failed.'); export const PeoplePage = null";
const page = (name: string, waits: string) =>
  `import { createElement, use } from 'react'; import { Link } from 'react-router-dom'; export const ${name} = () => { ${waits} shows('${name}'); return globalThis.links.map((link) => createElement(Link, { ...link, key: link.id, ref: (node) => void (node && globalThis.nodes.set(link.id, node)) })) }`;
await setStage(
  [
    [/\/people\/PeoplePage\.tsx$/, CUT],
    [/\/home\/HomePage\.tsx$/, page('HomePage', '')],
    [/\/about-me\/AboutMePage\.tsx$/, page('AboutMePage', '')],
    ...[
      ['board/stage', 'BoardStage'],
      ['board/index-page', 'BoardIndex']
    ].map(([file, name]): [RegExp, string] => [new RegExp(`/${file}\\.tsx$`), page(name!, `use(globalThis.waitFor('${name}'));`)])
  ],
  '/',
  /\/(router|lazy-part)\.tsx$/
);
stage.answer = () => says(200, {});
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
Object.defineProperty(performance, 'now', { configurable: true, value: () => Date.now() });

const on = tab([null]);
const listen = (name: string, run: () => void) =>
  on.window.addEventListener(name, () => {
    Object.assign(globalThis, { event: { type: name } });
    run();
    setImmediate(() => Object.assign(globalThis, { event: undefined }));
  });
Object.assign(globalThis, {
  history: on.history,
  sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
  addEventListener: listen,
  removeEventListener: () => undefined
});
Object.defineProperty(globalThis, 'location', { configurable: true, get: () => on.window.location });

Object.assign(document, { defaultView: globalThis });

const { createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RouterProvider } = await import('react-router-dom');
const { pageShown, pageWaits } = await import('../src/infra/lazy-load.ts');
const { holdBack } = await import('../src/infra/sheet-back.ts');
const { router } = await import('../src/router.tsx');
await Promise.all([import('../src/app/home/HomePage.tsx'), import('../src/app/board/stage.tsx'), import('../src/app/board/index-page.tsx'), import('../src/app/about-me/AboutMePage.tsx')]);

const root = createRoot(document.createElement('div'));
root.render(createElement(RouterProvider, { router }));
await pass(500);

async function rest() {
  const done = on.settle();
  await pass(500);
  await done;
}
async function back() {
  on.history.back();
  await rest();
}
async function arrive(name: string) {
  gate(name).arrive();
  await pass(500);
}
async function press(id: string) {
  const node = nodes.get(id)!;
  const props = node[Object.keys(node).find((key) => key.startsWith('__reactProps$'))!] as { onClick: (e: Event) => void };
  props.onClick(Object.assign(new Event('click', { cancelable: true }), { button: 0 }));
  await rest();
}
const sheet = () => {
  const seen = { shut: 0, close: () => {} };
  seen.close = holdBack({ dismiss: () => void (seen.shut += 1) });
  return seen;
};
const now = () => [on.path(), on.where(), pageShown(), stage.shown];

afterEach(async () => {
  for (const { arrive } of gates.values()) arrive();
  await pass(100);
  while (on.where() > 0) await back();
  gates.clear();
  await pass(500);
  assert.deepEqual(now(), ['/', 0, true, ['HomePage']]);
});

const WAITING = ['/board/pol/t1', 1, true, ['HomePage']];
const OPENED = ['/board/pol/t1', 1, true, ['BoardStage']];

test('a sheet closed by its x keeps the shown page until the next one is there', async () => {
  await press('thread');
  assert.deepEqual(now(), WAITING);
  sheet().close();
  await rest();
  assert.deepEqual(now(), WAITING);
  await arrive('BoardStage');
  assert.deepEqual(now(), OPENED);
  await back();
  assert.deepEqual(now(), ['/', 0, true, ['HomePage']]);
});

test('a sheet closed by the back button keeps the shown page until the next one is there', async () => {
  await press('thread');
  const open = sheet();
  await back();
  assert.deepEqual([open.shut, now()], [1, WAITING]);
  await arrive('BoardStage');
  assert.deepEqual(now(), OPENED);
});

test('two sheets closed one after the other keep the shown page', async () => {
  await press('thread');
  const low = sheet();
  const top = sheet();
  await back();
  assert.deepEqual([low.shut, top.shut, now().slice(2)], [0, 1, [true, ['HomePage']]]);
  await back();
  assert.deepEqual([low.shut, now()], [1, WAITING]);
  sheet().close();
  await rest();
  assert.deepEqual(now(), WAITING);
  await arrive('BoardStage');
  assert.deepEqual(now(), OPENED);
});

test('a sheet opened before the press and closed after it keeps the shown page', async () => {
  const open = sheet();
  await press('thread');
  open.close();
  sheet().close();
  await rest();
  assert.deepEqual(now().slice(2), [true, ['HomePage']]);
  await arrive('BoardStage');
  assert.deepEqual(now().slice(2), [true, ['BoardStage']]);
});

test('a page outside the shell stays too when a sheet closes', async () => {
  await press('about me');
  assert.deepEqual(now(), ['/about-me/ann', 1, true, ['AboutMePage']]);
  await press('thread');
  sheet().close();
  await rest();
  assert.deepEqual(now(), ['/board/pol/t1', 2, true, ['AboutMePage']]);
  await arrive('BoardStage');
  assert.deepEqual(now(), ['/board/pol/t1', 2, true, ['BoardStage']]);
});

test('the shown page still answers after the sheet closed', async () => {
  await press('thread');
  sheet().close();
  await rest();
  await press('boards');
  assert.deepEqual(now(), ['/board', 2, true, ['HomePage']]);
  await arrive('BoardIndex');
  assert.deepEqual(now(), ['/board', 2, true, ['BoardIndex']]);
});

test('a sheet closed while a page waits offline keeps the shown page and the wait', async () => {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', onLine: false, sendBeacon: () => true } });
  await press('people');
  assert.equal(pageWaits(), true);
  sheet().close();
  await rest();
  assert.deepEqual([pageWaits(), now()], [true, ['/people', 1, true, ['HomePage']]]);
  await back();
  assert.deepEqual([pageWaits(), now()], [false, ['/', 0, true, ['HomePage']]]);
});

test('a real step back to a page still on its way leaves the shown page, also after a sheet there', async () => {
  await press('thread');
  await press('boards');
  await arrive('BoardIndex');
  assert.deepEqual(now(), ['/board', 2, true, ['BoardIndex']]);
  await back();
  assert.deepEqual(now().slice(0, 3), ['/board/pol/t1', 1, false]);
  sheet().close();
  await rest();
  assert.deepEqual(now().slice(0, 3), ['/board/pol/t1', 1, false]);
  await arrive('BoardStage');
  assert.deepEqual(now(), OPENED);
});
