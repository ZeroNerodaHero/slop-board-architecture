import assert from 'node:assert/strict';
import { test } from 'node:test';

await import('./alias.ts');
const { keepResized, resizedNow } = await import('../src/infra/keep-place.ts');

function chat(margin = 18) {
  const frames = new Map<number, () => void>();
  const watchers = new Set<() => void>();
  let last = 0;
  const world = { grown: 0, below: 9000, margin, scroll: 500, stuck: false, done: 0, painted: [] as number[] };
  const lifted = () => Number(/translateY\((-?[\d.]+)px\)/.exec(list.style.transform)?.[1] ?? 0);
  const list = {
    style: {
      transform: '',
      get marginTop() {
        return `${world.margin}px`;
      }
    }
  };
  const row = { dataset: { id: 'read' }, getBoundingClientRect: () => ({ top: 582 + world.grown + world.margin - world.scroll + lifted() }) };
  const el = {
    corrected: 0,
    get scrollHeight() {
      return world.below + world.grown + lifted();
    },
    clientHeight: 400,
    get scrollTop() {
      return world.scroll;
    },
    set scrollTop(to: number) {
      if (!world.stuck) world.scroll = Math.min(to, this.scrollHeight - this.clientHeight);
    },
    scrollBy(_: number, by: number) {
      this.scrollTop += by;
    },
    getBoundingClientRect: () => ({ top: 0, height: 400 }),
    querySelectorAll: () => [row],
    querySelector: () => row
  };
  const requestAnimationFrame = (run: () => void) => {
    frames.set((last += 1), run);
    return last;
  };
  Object.assign(globalThis, {
    CSS: { escape: String },
    getComputedStyle: () => ({ transform: '' }),
    DOMMatrixReadOnly: class {
      m42 = lifted();
    },
    ResizeObserver: class {
      run: () => void;
      constructor(run: () => void) {
        this.run = run;
      }
      observe() {
        watchers.add(this.run);
      }
      disconnect() {
        watchers.delete(this.run);
      }
    },
    requestAnimationFrame,
    cancelAnimationFrame: (id: number) => frames.delete(id)
  });
  const frame = (before?: () => void, after?: () => void) => {
    const due = [...frames.values()];
    frames.clear();
    before?.();
    for (const run of due) run();
    after?.();
    for (const run of watchers) run();
    world.painted.push(row.getBoundingClientRect().top);
  };
  const grows = (waits?: () => boolean, ends?: () => boolean) => {
    const was = resizedNow(el as unknown as HTMLElement);
    world.grown = 26;
    const keeps = () => keepResized(el as unknown as HTMLElement, list as unknown as HTMLElement, was, () => (world.done += 1), waits, ends);
    return { stop: keeps(), keeps };
  };
  const endsAt = (height: number) => {
    world.below = height;
    world.scroll = Math.min(world.scroll, el.scrollHeight - el.clientHeight);
  };
  const listMovesUp = () => {
    world.scroll -= 18;
    el.corrected -= 18;
  };
  const offsetGoes = () => (world.margin -= 18);
  return { world, frame, grows, endsAt, frames, watchers, listMovesUp, offsetGoes };
}

test('a line that grows above the text leaves the text in place, and the watch ends after six frames', () => {
  const { world, frame, grows, frames, watchers } = chat(0);
  grows();
  for (let n = 0; n < 7; n++) frame();
  assert.deepEqual(new Set(world.painted), new Set([82]));
  assert.equal(world.done, 1);
  assert.equal(frames.size + watchers.size, 0);
});

test('while the list still owes space the watch goes on, for 30 frames at most, and ends soon after it is paid', () => {
  const owing = chat();
  owing.grows();
  for (let n = 0; n < 29; n++) owing.frame();
  assert.equal(owing.world.done, 0);
  owing.frame();
  owing.frame();
  assert.equal(owing.world.done, 1);
  assert.equal(owing.frames.size + owing.watchers.size, 0);
  const paid = chat();
  paid.grows();
  for (let n = 0; n < 20; n++) paid.frame(...(n === 9 ? [paid.listMovesUp, paid.offsetGoes] : []));
  assert.deepEqual(new Set(paid.world.painted), new Set([100]));
  assert.equal(paid.world.done, 1);
});

test('a hand that turns the wheel is not fought: the text is held without a scroll until it rests', () => {
  const { world, frame, grows, frames, watchers } = chat(0);
  let turns = true;
  grows(() => turns);
  for (let n = 0; n < 50; n++) frame();
  assert.deepEqual([world.scroll, world.done], [500, 0]);
  turns = false;
  for (let n = 0; n < 7; n++) frame();
  assert.deepEqual(new Set(world.painted), new Set([82]));
  assert.deepEqual([world.scroll, world.done], [526, 1]);
  assert.equal(frames.size + watchers.size, 0);
});

for (const at of [1, 3, 5, 6])
  test(`the list half through a step of its own in frame ${at} of the watch does not leave the text off its place`, () => {
    const { world, frame, grows, frames, watchers, listMovesUp, offsetGoes } = chat();
    grows();
    for (let n = 0; n < 20; n++) frame(...(n === at ? [listMovesUp, offsetGoes] : []));
    assert.deepEqual(new Set(world.painted), new Set([100]));
    assert.equal(world.done, 1);
    assert.equal(frames.size + watchers.size, 0);
  });

for (const late of [1, 2, 6, 15])
  test(`the list takes its space back ${late} frames after its scroll and the text comes back to its place`, () => {
    const { world, frame, grows, frames, watchers, listMovesUp, offsetGoes } = chat();
    grows();
    for (let n = 0; n < 40; n++) frame(n === 6 ? listMovesUp : undefined, n === 6 + late ? offsetGoes : undefined);
    assert.deepEqual(new Set(world.painted), new Set([100]));
    assert.equal(world.done, 1);
    assert.equal(frames.size + watchers.size, 0);
  });

test('the watch ends when the text cannot be moved, and when something else never stops moving it', () => {
  const stuck = chat(0);
  stuck.world.stuck = true;
  stuck.grows();
  for (let n = 0; n < 7; n++) stuck.frame();
  assert.equal(stuck.world.done, 1);
  const pushed = chat();
  pushed.grows();
  for (let n = 0; n < 40; n++) pushed.frame(() => (pushed.world.scroll += 5));
  assert.equal(pushed.world.done, 1);
  assert.equal(pushed.frames.size + pushed.watchers.size, 0);
});

test('a watch that ends with the hand lets go before its next scroll write', () => {
  for (const moment of ['start', 'end'] as const) {
    const { world, frame, grows, frames, watchers } = chat(0);
    let moves = false;
    grows(undefined, () => moves);
    frame();
    const turns = () => (moves = true);
    if (moment === 'start') frame(turns);
    else frame(undefined, turns);
    const { scroll } = world;
    world.grown += 12;
    for (let n = 0; n < 7; n++) frame();
    assert.equal(world.scroll, scroll, moment);
    assert.equal(world.done, 1, moment);
    assert.equal(frames.size + watchers.size, 0, moment);
  }
});

for (const ended of [false, true])
  test(`a list cut short at its end while it is shifted keeps the text in place once it is long again${ended ? ', also when the watch is ended and begun anew' : ''}`, () => {
    const { world, frame, grows, endsAt, frames, watchers } = chat(0);
    endsAt(950);
    const { stop, keeps } = grows();
    frame();
    const cut = () => endsAt(890);
    if (ended) {
      cut();
      assert.equal(world.scroll, 490);
      stop();
      keeps();
    } else {
      frame(cut);
    }
    frame();
    endsAt(950);
    for (let n = 0; n < 8; n++) frame();
    assert.equal(world.scroll, 526);
    assert.equal(world.painted.at(-1), 82);
    assert.equal(world.done, 1);
    assert.equal(frames.size + watchers.size, 0);
  });
