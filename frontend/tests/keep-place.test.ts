import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { KeepPlace } from '../src/app/profile/KeepPlace.ts';

function page(top: number, locked = false) {
  const frames = new Map<number, () => void>();
  let last = 0;
  const scrollTo = ({ top: to, behavior }: ScrollToOptions) => {
    if (behavior === 'instant') win.scrollY = Math.min(to ?? 0, win.end);
  };
  const win = { scrollY: top, end: 5000, scrollTo };
  Object.assign(globalThis, {
    window: win,
    document: { documentElement: { hasAttribute: () => locked } },
    requestAnimationFrame: (run: () => void) => {
      last += 1;
      frames.set(last, run);
      return last;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id)
  });
  const turn = (from: boolean, to: boolean, swap: () => void) => {
    const keep = new KeepPlace({ editing: to });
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

test('starting an edit, and a page locked for typing, are left alone', () => {
  for (const [from, to, locked] of [
    [false, true, false],
    [true, true, false],
    [true, false, true]
  ] as const) {
    const p = page(600, locked);
    p.turn(from, to, () => (p.win.scrollY = 0));
    assert.equal(p.win.scrollY, 0);
  }
});

test('the profile keeps its place on a phone and on a computer', () => {
  assert.match(readFileSync(new URL('../src/app/profile/ProfilePage.tsx', import.meta.url), 'utf8'), /<KeepPlace editing=\{editing && mine\} \/>/);
});
