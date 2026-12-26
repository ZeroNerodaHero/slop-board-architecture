import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { soundStep } from '../src/infra/chat-audio.ts';
import { drawWhileSeen } from '../src/infra/draw-loop.ts';
import { restUnseen } from '../src/infra/endless.ts';
import { dropLoopEnds } from '../src/infra/loop-ends.ts';

type Entry = { target: unknown; isIntersecting: boolean };
let look: ((entries: Entry[]) => void) | null = null;
let watched: unknown[] = [];

class FakeObserver {
  constructor(tell: (entries: Entry[]) => void) {
    look = tell;
  }
  observe(el: unknown) {
    watched.push(el);
  }
  unobserve(el: unknown) {
    watched = watched.filter((one) => one !== el);
  }
  disconnect() {
    look = null;
    watched = [];
  }
}

class FakeElement {
  isConnected = true;
  style = { animationPlayState: '' };
  moves: { playState: string; startTime: number | null; effect: { getComputedTiming: () => { iterations: number } } }[] = [];
  inFace = false;
  closest() {
    return this.inFace ? this : null;
  }
  getAnimations() {
    for (const one of this.moves) {
      const to = this.style.animationPlayState === 'paused' ? 'paused' : 'running';
      if (one.playState !== to) Object.assign(one, { playState: to, startTime: null });
    }
    return this.moves;
  }
}

const move = (iterations: number, startTime: number) => ({ playState: 'running', startTime, effect: { getComputedTiming: () => ({ iterations }) } });
const globals = globalThis as unknown as Record<string, unknown>;
globals.IntersectionObserver = FakeObserver;
globals.Element = FakeElement;

afterEach(() => {
  look = null;
  watched = [];
});

function page() {
  let started: (e: unknown) => void = () => undefined;
  restUnseen({ addEventListener: (_: string, fn: (e: unknown) => void) => (started = fn) } as unknown as Document);
  return (el: FakeElement, pseudoElement = '') => started({ target: el, pseudoElement });
}

test('an endless animation rests out of sight and goes on in step with the others', () => {
  const start = page();
  const el = new FakeElement();
  el.moves = [move(Infinity, 1200)];
  start(el);
  assert.deepEqual(watched, [el]);
  look?.([{ target: el, isIntersecting: true }]);
  assert.equal(el.style.animationPlayState, '');
  look?.([{ target: el, isIntersecting: false }]);
  assert.equal(el.style.animationPlayState, 'paused');
  look?.([{ target: el, isIntersecting: true }]);
  assert.equal(el.style.animationPlayState, '');
  assert.equal(el.moves[0]?.startTime, 1200);
});

test('animations with an end, faces and parts taken off the page are not watched', () => {
  const start = page();
  const short = new FakeElement();
  short.moves = [move(1, 0)];
  const face = new FakeElement();
  face.moves = [move(Infinity, 0)];
  face.inFace = true;
  start(short);
  start(face);
  assert.deepEqual(watched, []);
  const gone = new FakeElement();
  gone.moves = [move(Infinity, 0)];
  start(gone);
  gone.isConnected = false;
  look?.([{ target: gone, isIntersecting: false }]);
  assert.deepEqual(watched, []);
  assert.equal(gone.style.animationPlayState, '');
});

function clock() {
  const frames = new Map<number, (now: number) => void>();
  const timers = new Map<number, () => void>();
  let id = 0;
  let now = 0;
  const win = {
    performance: { now: () => now },
    requestAnimationFrame: (fn: (now: number) => void) => (frames.set(++id, fn), id),
    cancelAnimationFrame: (n: number) => frames.delete(n),
    setTimeout: (fn: () => void) => (timers.set(++id, fn), id),
    clearTimeout: (n: number) => timers.delete(n)
  };
  const run = (all: Map<number, (now: number) => void>, ms: number) => {
    now += ms;
    const due = [...all.values()];
    all.clear();
    for (const fn of due) fn(now);
  };
  return { el: { ownerDocument: { defaultView: win } } as unknown as Element, frames, timers, frame: () => run(frames, 16), timer: () => run(timers, 60) };
}

test('a level draws on every second frame, calms down in silence and stops out of sight', () => {
  const at = clock();
  let draws = 0;
  let loud = true;
  const stop = drawWhileSeen(at.el, () => {
    draws += 1;
    return loud;
  });
  assert.equal(at.frames.size, 0);
  look?.([{ target: at.el, isIntersecting: true }]);
  for (let i = 0; i < 20; i++) at.frame();
  assert.equal(draws, 10);
  loud = false;
  for (let i = 0; i < 40 && at.frames.size; i++) at.frame();
  assert.equal(at.frames.size, 0);
  assert.equal(at.timers.size, 1);
  loud = true;
  at.timer();
  assert.equal(at.frames.size, 1);
  look?.([{ target: at.el, isIntersecting: false }]);
  assert.equal(at.frames.size + at.timers.size, 0);
  look?.([{ target: at.el, isIntersecting: true }]);
  assert.equal(at.frames.size, 1);
  stop();
  assert.equal(at.frames.size + at.timers.size, 0);
});

test('a playing sound is drawn once per step it can show', () => {
  assert.equal(soundStep(20_000, 256), 78.125);
  assert.equal(soundStep(2_000, 512), 16);
  assert.equal(soundStep(120_000, 256), 100);
  assert.equal(soundStep(1_000, 0), 100);
});

test('only the end of a loop is not listened for', () => {
  const heard: unknown[] = [];
  const at = {
    addEventListener(this: unknown, ...all: unknown[]) {
      heard.push([this === at, ...all]);
    }
  };
  dropLoopEnds(at as unknown as EventTarget);
  const run = () => undefined;
  at.addEventListener('animationiteration', run, false);
  at.addEventListener('animationend', run, { once: true });
  assert.deepEqual(heard, [[true, 'animationend', run, { once: true }]]);
});
