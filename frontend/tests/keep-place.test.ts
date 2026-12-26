import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

await import('./alias.ts');
const { KeepPlace } = await import('../src/app/profile/KeepPlace.ts');

type Block = { id: string; dataset: { block?: string }; getBoundingClientRect: () => { top: number; bottom: number } };
const blocks = (win: { scrollY: number }, editing: boolean, tops: [string, number, number][]): Block[] =>
  tops.map(([id, top, h]) => ({ id: `profile-ann-${id}`, dataset: editing ? { block: id } : {}, getBoundingClientRect: () => ({ top: top - win.scrollY, bottom: top + h - win.scrollY }) }));

function page(top: number, locked = false, view: [string, number, number][] = [], grid: [string, number, number][] = []) {
  const frames = new Map<number, () => void>();
  let last = 0;
  const scrollTo = ({ top: to, behavior }: ScrollToOptions) => {
    if (behavior === 'instant') win.scrollY = Math.min(to ?? 0, win.end);
  };
  const win = { scrollY: top, end: 5000, scrollTo };
  Object.assign(globalThis, {
    window: win,
    document: {
      documentElement: { hasAttribute: () => locked },
      querySelector: () => ({ getBoundingClientRect: () => ({ bottom: 64 }) }),
      querySelectorAll: (what: string) => blocks(win, what.startsWith('#about-canvas'), what.startsWith('#about-canvas') ? grid : view)
    },
    requestAnimationFrame: (run: () => void) => {
      last += 1;
      frames.set(last, run);
      return last;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id)
  });
  const turn = (from: boolean, to: boolean, swap: () => void) => {
    const keep = new KeepPlace({ name: 'ann', editing: to });
    const at = keep.getSnapshotBeforeUpdate({ editing: from });
    swap();
    keep.componentDidUpdate(null, null, at);
    return keep;
  };
  return { win, frames, turn };
}

test('the place comes back when the swap drops the page to the top', () => {
  const p = page(600);
  p.turn(true, false, () => (p.win.scrollY = 0));
  assert.equal(p.win.scrollY, 600);
  p.win.scrollY = 701;
  p.frames.forEach((run) => run());
  assert.equal(p.win.scrollY, 600);
});

test('a page left right after an edit scrolls nothing on the next page', () => {
  const p = page(600);
  const keep = p.turn(true, false, () => (p.win.scrollY = 0));
  keep.componentWillUnmount();
  p.win.scrollY = 0;
  p.frames.forEach((run) => run());
  assert.equal(p.win.scrollY, 0);
});

test('a shorter page ends at its end', () => {
  const p = page(1200);
  p.win.end = 549;
  p.turn(true, false, () => (p.win.scrollY = 0));
  assert.equal(p.win.scrollY, 549);
});

test('the block under the header stays where it is, in the editor and back', () => {
  const p = page(300, false, [['a', 80, 200], ['b', 290, 200], ['c', 500, 200]], [['a', 90, 100], ['b', 190, 100], ['c', 290, 400]]);
  p.turn(false, true, () => (p.win.scrollY = 0));
  assert.equal(p.win.scrollY, 200);
  p.turn(true, false, () => undefined);
  assert.equal(p.win.scrollY, 300);
});

test('the way back ends at the block the edit began at, unless the grid was scrolled', () => {
  const view: [string, number, number][] = [['a', 80, 100], ['b', 190, 100]];
  const grid: [string, number, number][] = [['a', 90, 100], ['b', 90, 100], ['c', 200, 900]];
  for (const [moved, wanted] of [[0, 140], [20, 50]] as const) {
    const p = page(140, false, view, grid);
    const keep = p.turn(false, true, () => (p.win.scrollY = 0));
    assert.equal(p.win.scrollY, 40);
    p.win.scrollY += moved;
    Object.assign(keep, { props: { name: 'ann', editing: false } });
    keep.componentDidUpdate(null, null, keep.getSnapshotBeforeUpdate({ editing: true }));
    assert.equal(p.win.scrollY, wanted);
  }
});

test('a page at its top stays at its top when an edit starts', () => {
  const p = page(0, false, [['a', 80, 200]], [['a', 95, 200]]);
  p.turn(false, true, () => undefined);
  assert.equal(p.win.scrollY, 0);
});

test('an edit from the home puts the block where the tab had it', () => {
  const p = page(0, false, [], [['a', 80, 300], ['b', 400, 300]]);
  new KeepPlace({ name: 'ann', editing: true, from: { id: 'b', top: 120 } }).componentDidMount();
  assert.equal(p.win.scrollY, 280);
});

test('no change of the editor, and a page locked for typing, are left alone', () => {
  for (const [from, to, locked] of [
    [false, false, false],
    [true, true, false],
    [true, false, true]
  ] as const) {
    const p = page(600, locked);
    p.turn(from, to, () => (p.win.scrollY = 0));
    assert.equal(p.win.scrollY, 0);
  }
});

test('the profile keeps its place on a phone and on a computer', () => {
  assert.match(readFileSync(new URL('../src/app/profile/ProfilePage.tsx', import.meta.url), 'utf8'), /<KeepPlace name=\{name\} editing=\{editing\} from=\{from\} \/>/);
});
