import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';

import { tab } from './fake-history.ts';
import { pass, says, setStage, stage } from './fake-page.ts';

type Held = Partial<Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>>;
type Link = { id: string; to: string; target?: string; replace?: boolean; state?: object; 'data-prefetch'?: string; 'data-brings'?: string };

const LINKS: Link[] = [
  { id: 'home', to: '/' },
  { id: 'thread', to: '/board/pol/t1' },
  { id: 'thread again', to: '/board/pol/t1' },
  { id: 'reply', to: '/board/pol/t1#p5' },
  { id: 'home in a new tab', to: '/', target: '_blank' },
  { id: 'home in a popup', to: '/', 'data-prefetch': 'off' },
  { id: 'home with a search', to: '/?view=boards' },
  { id: 'home with a hash', to: '/#news' },
  { id: 'home with a note', to: '/', state: { make: true }, 'data-brings': 'make' },
  { id: 'boards', to: '/board' },
  { id: 'boards in this place', to: '/board', replace: true },
  { id: 'boards in a new tab', to: '/board', target: '_blank' },
  { id: 'boards in a popup', to: '/board', 'data-prefetch': 'off' },
  { id: 'people', to: '/people' },
  { id: 'groups', to: '/groups' },
  { id: 'create group', to: '/groups', state: { make: true }, 'data-brings': 'make' }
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
    ...[
      ['board/stage', 'BoardStage'],
      ['board/index-page', 'BoardIndex'],
      ['explore/ExplorePage', 'ExplorePage']
    ].map(([file, name]): [RegExp, string] => [new RegExp(`/${file}\\.tsx$`), page(name!, `use(globalThis.waitFor('${name}'));`)])
  ],
  '/',
  /\/(router|lazy-part)\.tsx$/
);
stage.answer = () => says(200, {});
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
Object.defineProperty(performance, 'now', { configurable: true, value: () => Date.now() });

const on = tab([null]);
Object.assign(globalThis, {
  history: on.history,
  sessionStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
  addEventListener: on.window.addEventListener,
  removeEventListener: () => undefined
});
Object.defineProperty(globalThis, 'location', { configurable: true, get: () => on.window.location });

const FakeElement = globalThis.Element as unknown as new () => object;
class FakeAnchor extends FakeElement {}
Object.assign(globalThis, { HTMLAnchorElement: FakeAnchor });
Object.assign(document, { defaultView: globalThis });

const { createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { RouterProvider } = await import('react-router-dom');
const { pageWaits } = await import('../src/infra/lazy-load.ts');
const { holdBack } = await import('../src/infra/sheet-back.ts');
const { router } = await import('../src/router.tsx');
await Promise.all([import('../src/app/home/HomePage.tsx'), import('../src/app/board/stage.tsx'), import('../src/app/board/index-page.tsx'), import('../src/app/explore/ExplorePage.tsx')]);

const root = createRoot(document.createElement('div'));
root.render(createElement(RouterProvider, { router }));
await pass(500);

const address = () => on.path() + on.window.location.hash;
async function back() {
  on.history.back();
  await rest();
}
async function arrive(name: string) {
  gate(name).arrive();
  await pass(500);
}
async function rest() {
  const done = on.settle();
  await pass(500);
  await done;
}
function click(id: string, held: Held = {}) {
  const link = LINKS.find((one) => one.id === id)!;
  const { origin, pathname, search, hash } = new URL(link.to, on.window.location);
  const dataset = { prefetch: link['data-prefetch'], brings: link['data-brings'] };
  const anchor = Object.assign(new FakeAnchor(), { origin, pathname, search, hash, dataset, target: link.target ?? '', hasAttribute: () => false, closest: () => anchor });
  const e = Object.assign(new Event('click', { cancelable: true }), { button: 0, ...held });
  Object.defineProperty(e, 'target', { value: anchor });
  document.dispatchEvent(e);
  const node = nodes.get(id)!;
  const props = node[Object.keys(node).find((key) => key.startsWith('__reactProps$'))!] as { onClick: (e: Event) => void };
  props.onClick(e);
  return e.defaultPrevented;
}
async function press(id: string, held: Held = {}) {
  const taken = click(id, held);
  await rest();
  return taken;
}

afterEach(async () => {
  for (const { arrive } of gates.values()) arrive();
  await pass(100);
  while (on.where() > 0) await back();
  gates.clear();
  await pass(500);
  assert.deepEqual(stage.shown, ['HomePage']);
});

const steps = on.where;

test('a link pressed again while its page loads adds that page once', async () => {
  await press('thread');
  assert.deepEqual([steps(), address(), stage.shown], [1, '/board/pol/t1', ['HomePage']]);
  await press('thread');
  await press('thread again');
  assert.equal(steps(), 1);
  await arrive('BoardStage');
  assert.deepEqual([steps(), address(), stage.shown], [1, '/board/pol/t1', ['BoardStage']]);
  await back();
  assert.deepEqual([address(), stage.shown], ['/', ['HomePage']]);
});

const HELD: [string, Held][] = [
  ['ctrl', { ctrlKey: true }],
  ['cmd', { metaKey: true }],
  ['shift', { shiftKey: true }],
  ['alt', { altKey: true }],
  ['the middle button', { button: 1 }]
];
for (const [name, held] of HELD)
  test(`a press with ${name} on the page on its way is left to the browser`, async () => {
    await press('thread');
    assert.equal(await press('thread', held), false);
    assert.equal(steps(), 1);
  });

test('a link that opens a new tab is left to the browser', async () => {
  await press('boards');
  assert.equal(await press('boards in a new tab'), false);
  assert.equal(steps(), 1);
});

test('a link whose press does something of its own keeps it', async () => {
  await press('boards');
  await press('boards in a popup');
  assert.equal(steps(), 2);
});

test('a link elsewhere still goes there, and back to the first one too', async () => {
  await press('thread');
  await press('boards');
  assert.deepEqual([steps(), address()], [2, '/board']);
  await press('thread');
  assert.deepEqual([steps(), address()], [3, '/board/pol/t1']);
  await arrive('BoardStage');
  assert.deepEqual(stage.shown, ['BoardStage']);
});

test('a link to one post of the thread on its way still goes to that post', async () => {
  await press('thread');
  await press('reply');
  assert.deepEqual([steps(), address()], [2, '/board/pol/t1#p5']);
  await press('reply');
  assert.equal(steps(), 2);
});

test('"create group" still opens its window when the groups page is on its way', async () => {
  await press('groups');
  await press('create group');
  assert.deepEqual([steps(), router.state.location.state], [2, { make: true }]);
  await press('create group');
  assert.equal(steps(), 2);
});

test('a page that could not load offline is asked for again by a second press', async () => {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'test', onLine: false, sendBeacon: () => true } });
  await press('people');
  assert.equal(pageWaits(), true);
  await press('people');
  assert.equal(steps(), 2);
});

test('a link to the page already shown keeps its one place', async () => {
  const { key } = router.state.location;
  await press('home');
  assert.equal(steps(), 0);
  assert.notEqual(router.state.location.key, key);
});

const place = () => [steps(), address(), router.state.location.key, stage.shown];

test('a link to the shown page gives up the page on its way', async () => {
  const home = place();
  await press('thread');
  await press('home');
  assert.deepEqual(place(), home);
  await arrive('BoardStage');
  assert.deepEqual(place(), home);
  await press('thread');
  assert.deepEqual([steps(), address(), stage.shown], [1, '/board/pol/t1', ['BoardStage']]);
});

test('a link to the shown page gives up every page on its way', async () => {
  const home = place();
  await press('thread');
  await press('boards');
  assert.equal(steps(), 2);
  await press('home');
  assert.deepEqual(place(), home);
});

test('a double press on the shown page steps back once', async () => {
  await press('thread');
  await arrive('BoardStage');
  const thread = place();
  await press('boards');
  click('thread');
  click('thread');
  await rest();
  assert.deepEqual(place(), thread);
});

test('a page that arrived stays when its own link or an older one is pressed', async () => {
  await press('thread');
  await arrive('BoardStage');
  await press('thread');
  assert.deepEqual([steps(), stage.shown], [1, ['BoardStage']]);
  await press('home');
  assert.deepEqual([steps(), address(), stage.shown], [2, '/', ['HomePage']]);
});

for (const [name, held] of HELD)
  test(`a press with ${name} on the shown page is left to the browser`, async () => {
    await press('thread');
    assert.equal(await press('home', held), false);
    assert.deepEqual([steps(), address()], [1, '/board/pol/t1']);
  });

test('a link to the shown page in a new tab leaves the page on its way', async () => {
  await press('thread');
  assert.equal(await press('home in a new tab'), false);
  assert.deepEqual([steps(), address()], [1, '/board/pol/t1']);
});

test('a link to the shown page that does or brings something of its own keeps it', async () => {
  await press('thread');
  await press('home in a popup');
  assert.deepEqual([steps(), address()], [1, '/']);
  await back();
  await press('thread');
  await press('home with a note');
  assert.deepEqual([steps(), router.state.location.state], [1, { make: true }]);
});

for (const id of ['home with a search', 'home with a hash'])
  test(`${id} is another place`, async () => {
    await press('thread');
    await press(id);
    assert.deepEqual([steps(), address()], [2, LINKS.find((one) => one.id === id)!.to]);
  });

test('a shown page whose place was taken is never confused with the page that took it', async () => {
  await press('thread');
  await arrive('BoardStage');
  await press('boards in this place');
  await press('groups');
  assert.deepEqual([steps(), stage.shown], [2, ['BoardStage']]);
  await press('thread');
  assert.deepEqual([steps(), address(), stage.shown], [2, '/board/pol/t1', ['BoardStage']]);
});

test('a page that could not load offline is given up too, and can be asked for again', async () => {
  const home = place();
  await press('people');
  assert.equal(pageWaits(), true);
  await press('home');
  assert.deepEqual([pageWaits(), place()], [false, home]);
  await press('people');
  assert.deepEqual([pageWaits(), steps(), address()], [true, 1, '/people']);
});

const sheet = () => {
  const seen = { shut: 0, close: () => {} };
  seen.close = holdBack({ dismiss: () => void (seen.shut += 1) });
  return seen;
};
const onSheet = () => Boolean((on.history.state as { mobileSheet?: boolean }).mobileSheet);

async function onGroups(run: (groups: unknown[]) => Promise<void>) {
  await press('thread');
  await arrive('BoardStage');
  await press('groups');
  await arrive('ExplorePage');
  await run(place());
}

test('a sheet opened over the page on its way stays open on the shown page', () =>
  onGroups(async (groups) => {
    await press('boards');
    const open = sheet();
    await press('groups');
    assert.deepEqual([open.shut, onSheet(), place()], [0, true, [3, ...groups.slice(1)]]);
    open.close();
    await rest();
    assert.deepEqual([onSheet(), place()], [false, groups]);
  }));

test('a sheet that closes with the press steps back once', () =>
  onGroups(async (groups) => {
    await press('boards');
    const open = sheet();
    click('groups');
    open.close();
    await rest();
    assert.deepEqual([onSheet(), place()], [false, groups]);
  }));

test('a sheet that is closing when the press comes steps back once', () =>
  onGroups(async (groups) => {
    await press('boards');
    const open = sheet();
    open.close();
    await pass(0);
    click('groups');
    click('groups');
    await rest();
    assert.deepEqual([onSheet(), place()], [false, groups]);
  }));

test('a sheet just closed steps back once', () =>
  onGroups(async (groups) => {
    await press('boards');
    const open = sheet();
    open.close();
    click('groups');
    await rest();
    assert.deepEqual([onSheet(), place()], [false, groups]);
  }));

test('a sheet open on the shown page before the press is still open, and one that closed leaves no entry', () =>
  onGroups(async (groups) => {
    const open = sheet();
    await press('boards');
    await press('groups');
    assert.deepEqual([open.shut, onSheet(), router.state.location.key], [0, true, groups[2]]);
    open.close();
    await rest();
    assert.deepEqual([onSheet(), place()], [false, groups]);
    const other = sheet();
    await press('boards');
    other.close();
    await press('groups');
    assert.deepEqual([onSheet(), place()], [false, groups]);
  }));
