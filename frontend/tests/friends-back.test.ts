import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { down, focus, link, pass, says, see, setStage, stage } from './fake-page.ts';

await setStage([], '/');
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { followingAtom, followingFailedAtom, forgetFollowing, loadFollowing, searchResultsAtom, setSearchQuery } = await import('../src/infra/atoms/follow-atoms.ts');
const { startEvents } = await import('../src/infra/events.ts');
const { store } = await import('../src/infra/store.ts');

const TRIES = 5;
const RETRY_AFTER = 5;
const FRIENDS = '/api/following';
const SEARCH = '/api/search';
const refused = () => says(429, { error: 'slow down', retry_after: RETRY_AFTER });
let answer: (nth: number) => Response = down;
const timesOf = (path: string) => stage.asks.filter((ask) => ask.path === path).map((ask) => ask.at);

const returns = {
  'the live connection opens': () => {
    link(false);
    link(true);
  },
  'the tab gets the focus': focus,
  'the tab is shown': async () => {
    await see('hidden');
    const shown = see('visible');
    focus();
    await shown;
  },
  'the network is back': () => void globalThis.dispatchEvent(new Event('online'))
};

stage.answer = (path) => {
  if (path === '/api/me') return says(200, { name: 'ann', account: true, id: 'id-ann' });
  if (path === FRIENDS || path === SEARCH) return answer(timesOf(path).length);
  return says(200, []);
};

const outage = async () => {
  answer = down;
  void loadFollowing();
  setSearchQuery('bobby');
  await pass(120_000);
  for (const path of [FRIENDS, SEARCH]) assert.equal(timesOf(path).length, TRIES);
  assert.equal(store.get(followingFailedAtom), true);
  assert.equal(store.get(searchResultsAtom).failed, true);
  stage.asks.length = 0;
};

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 });
startEvents();
link(true);

beforeEach(() => {
  store.set(meAtom, 'ann');
  forgetFollowing();
  stage.asks.length = 0;
});
afterEach(async () => {
  forgetFollowing();
  await pass(5_000);
});

for (const [how, comeBack] of Object.entries(returns)) {
  for (const [what, first, gap] of [
    ['503', down, 1_000],
    ['429', refused, RETRY_AFTER * 1_000]
  ] as const) {
    test(`after the last try ${how}, the first answer is ${what}: friends and search come back`, async () => {
      await outage();
      answer = (nth) => (nth === 1 ? first() : says(200, []));
      await comeBack();
      await pass(120_000);
      for (const path of [FRIENDS, SEARCH]) {
        const times = timesOf(path);
        assert.equal(times.length, 2, path);
        assert.ok(times[1]! - times[0]! >= gap, path);
      }
      assert.equal(store.get(followingFailedAtom), false);
      assert.deepEqual(store.get(followingAtom), []);
      assert.deepEqual(store.get(searchResultsAtom), { hits: [], settled: true });
    });
  }

  test(`the server stays down and ${how}: two asks each time, not more`, async () => {
    await outage();
    for (let i = 1; i <= 3; i++) {
      await comeBack();
      await pass(300_000);
      for (const path of [FRIENDS, SEARCH]) assert.equal(timesOf(path).length, i * 2, path);
    }
    assert.equal(store.get(followingFailedAtom), true);
    assert.equal(store.get(searchResultsAtom).failed, true);
  });
}

for (const [what, first] of [
  ['503', down],
  ['429', refused]
] as const) {
  test(`after the last try the viewer is sure again, the first answer is ${what}: friends come back`, async () => {
    await outage();
    answer = (nth) => (nth === 1 ? first() : says(200, []));
    store.set(viewerUnsureAtom, true);
    store.set(viewerUnsureAtom, false);
    await pass(120_000);
    assert.equal(timesOf(FRIENDS).length, 2);
    assert.equal(store.get(followingFailedAtom), false);
  });
}
