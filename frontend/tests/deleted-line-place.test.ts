import assert from 'node:assert/strict';
import { test } from 'node:test';

await import('./alias.ts');
const { offPlace, resizedNow, rowOnScreen, shiftToStay } = await import('../src/infra/keep-place.ts');

const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ({ id: `${from + i}` }));
const without = (lines: { id: string }[], from: number, to = from) => lines.filter(({ id }) => Number(id) < from || Number(id) > to);
const lines = run(100, 200);

for (const [what, now, shift] of [
  ['nothing went', lines, 0],
  ['a line above went', without(lines, 140), 1],
  ['the first line went', without(lines, 100), 1],
  ['a run above went', without(lines, 110, 149), 40],
  ['a line below went', without(lines, 160), 0],
  ['the line being read went', without(lines, 150), 1],
  ['the line being read went with a run around it', without(lines, 130, 170), 41],
  ['an older page came', run(50, 200), -50],
  ['an older page came as a run above went', without(run(50, 200), 141, 149), -41]
] as const)
  test(`${what}: the text being read keeps its number`, () => assert.equal(shiftToStay(lines, now, '150'), shift));

test('a line above that comes back is counted', () => assert.equal(shiftToStay(without(lines, 140), lines, '150'), -1));

test('without a line to stay by there is no number to keep', () => {
  assert.equal(shiftToStay(lines, without(lines, 150, 200), '150'), null);
  assert.equal(shiftToStay(lines, lines, '99'), null);
  assert.equal(shiftToStay(lines, lines, undefined), null);
});

function chat(rows: { id: string; top: number; bottom: number }[]) {
  const all = rows.map((row) => ({ dataset: { id: row.id }, getBoundingClientRect: () => ({ top: row.top + 10, bottom: row.bottom + 10 }) }));
  const drawn = () => all;
  return {
    scrollTop: 500,
    getBoundingClientRect: () => ({ top: 10, bottom: 110, height: 100 }),
    querySelectorAll: drawn,
    querySelector: (at: string) => drawn().find(({ dataset }) => at.includes(`"${dataset.id}"`)) ?? null
  } as unknown as HTMLElement;
}
Object.assign(globalThis, { CSS: { escape: String } });

test('a name that comes on top of the line being read leaves its words in place', () => {
  const rows = [{ id: 'a', top: -20, bottom: 0 }, { id: 'b', top: 0, bottom: 20 }, { id: 'c', top: 20, bottom: 40 }];
  const was = resizedNow(chat(rows), 0, 'bottom');
  assert.equal(offPlace(chat([{ id: 'b', top: -20, bottom: 20 }, { id: 'c', top: 20, bottom: 40 }]), was), 0);
  assert.equal(offPlace(chat([{ id: 'b', top: 0, bottom: 40 }, { id: 'c', top: 40, bottom: 60 }]), was), 20);
});

test('a row of reactions under the line being read leaves its top in place', () => {
  const was = resizedNow(chat([{ id: 'b', top: 0, bottom: 20 }]));
  assert.equal(offPlace(chat([{ id: 'b', top: 0, bottom: 46 }]), was), 0);
});

test('when every line on screen went, the next one below keeps its place', () => {
  const was = resizedNow(chat([{ id: 'b', top: 0, bottom: 50 }, { id: 'c', top: 50, bottom: 100 }, { id: 'd', top: 130, bottom: 150 }]), 0, 'bottom');
  assert.equal(offPlace(chat([{ id: 'd', top: 30, bottom: 50 }]), was), -100);
});

test('a hold that is still on is taken out of the noted place', () => {
  const was = resizedNow(chat([{ id: 'b', top: 26, bottom: 46 }]), 26, 'bottom');
  assert.equal(offPlace(chat([{ id: 'b', top: 0, bottom: 20 }]), was), 0);
});

const jumped = [{ id: 'a', top: 0, bottom: 20 }, { id: 'b', top: 20, bottom: 40 }, { id: 'c', top: 40, bottom: 60 }];

test('the line of a jump is the one that keeps its place, also when a line on screen above it grows', () => {
  const el = chat(jumped);
  const was = resizedNow(el, 0, 'top', rowOnScreen(el, 'c'));
  assert.deepEqual(was.place.map(({ id }) => id), ['c']);
  assert.equal(offPlace(chat([jumped[0]!, { id: 'b', top: 20, bottom: 107 }, { id: 'c', top: 107, bottom: 127 }]), was), 67);
  assert.equal(offPlace(chat([jumped[0]!, { id: 'b', top: 20, bottom: 107 }, { id: 'c', top: 107, bottom: 127 }]), resizedNow(el)), 0);
});

test('the line of a jump counts as on screen by the place it is held at', () => {
  assert.equal(rowOnScreen(chat(jumped), null), null);
  assert.equal(rowOnScreen(chat(jumped), 'z'), null);
  assert.equal(rowOnScreen(chat([{ id: 'c', top: -60, bottom: -40 }]), 'c'), null);
  assert.equal(rowOnScreen(chat([{ id: 'c', top: -60, bottom: -40 }]), 'c', -100)?.dataset.id, 'c');
  assert.equal(rowOnScreen(chat([{ id: 'c', top: 130, bottom: 150 }]), 'c'), null);
});

test('a list cut short at its end does not carry the line of a jump along, a scroll of the reader does', () => {
  const el = chat(jumped);
  const was = resizedNow(el, 0, 'top', rowOnScreen(el, 'c'));
  const cut = Object.assign(chat([{ id: 'c', top: 147, bottom: 167 }]), { scrollTop: 393, scrollHeight: 493, clientHeight: 100 });
  assert.equal(offPlace(cut, was), 107);
  const turned = Object.assign(chat([{ id: 'c', top: 130, bottom: 150 }]), { scrollTop: 303, scrollHeight: 900, clientHeight: 100 });
  assert.equal(offPlace(turned, was), 0);
});
