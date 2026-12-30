import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { followed, glideTo, leanOf, mediaGlide, type Motion, motionAt, pitchOf, placesOf, reachOf, restAt } from '../src/infra/media-glide.ts';
import { type Hand, listenSteps, paceOf, type Step } from '../src/infra/media-steps.ts';

const WIDTH = 390;
const PITCH = pitchOf(WIDTH);

test('the picture is under the finger between its neighbours and gives way less and less past the last one', () => {
  for (const to of [-380, -120, 0, 1, 380]) assert.equal(followed(to, -380, 380), to);
  const past = [40, 120, 400, 4000].map((over) => followed(380 + over, -380, 380) - 380);
  assert.ok(
    past.every((give, i) => give > (past[i - 1] ?? 0) && give < 120),
    String(past)
  );
  assert.ok(past[0]! < 40 && past[0]! > 10);
  assert.equal(followed(-420, -380, 380), -380 - past[0]!);
});

test('a picture caught past the last one goes on from where it is', () => {
  for (const over of [-300, -8, 0, 25, 300]) {
    const at = followed(380 + over, 0, 380);
    assert.ok(Math.abs(followed(reachOf(at, 0, 380), 0, 380) - at) < 1e-6, `${over}`);
  }
});

test('a glide begins where the picture is, at the speed of the finger, and is short', () => {
  for (const [from, to, speed] of [
    [190, 380, 1.2],
    [190, 380, 6],
    [350, 380, 3],
    [30, 0, 0],
    [60, 0, 0.3],
    [-700, 0, 0.5]
  ] as const) {
    const { at, ms } = glideTo(from, to, speed);
    const name = `${from} to ${to} at ${speed}`;
    assert.equal(at(0), from, name);
    assert.ok(Math.abs((at(0.01) - at(0)) / 0.01 - speed) < 0.02, `${name}: begins at ${(at(0.01) - at(0)) / 0.01}`);
    assert.ok(ms <= 480, `${name}: ${ms} ms`);
    assert.equal(at(ms), to, name);
  }
});

test('a glide to the finger never goes past its end', () => {
  for (const speed of [0, 0.5, 2, 8, 20]) {
    const { at, ms } = glideTo(200, 380, speed);
    let last = 200;
    for (let t = 0; t <= ms; t += 4) {
      assert.ok(at(t) >= last - 1e-9 && at(t) <= 380, `${speed} at ${t}: ${at(t)}`);
      last = at(t);
    }
  }
  assert.equal(glideTo(380.2, 380, 0).ms, 0);
});

test('three places are drawn, and they lean back while the glide is more than one behind', () => {
  assert.deepEqual([leanOf(3, 3), leanOf(3, 2.2), leanOf(3, 1.6), leanOf(3, 4.4)], [0, 0, -1, 1]);
  const lying = { ...restAt(3), moving: true };
  assert.deepEqual(placesOf(lying), [2, 3, 4]);
  assert.deepEqual(placesOf({ ...lying, lean: -1 }), [1, 2, 3]);
  assert.deepEqual(placesOf({ ...lying, lean: 1 }), [3, 4, 5]);
});

test('a step of the glide goes on moving, any other one is at rest at once', () => {
  const gliding: Motion = { place: 2, origin: 2, goal: 3, moving: true, lean: 0 };
  assert.equal(motionAt(gliding, 2), gliding);
  assert.deepEqual(motionAt(gliding, 3), { ...gliding, place: 3 });
  assert.deepEqual(motionAt(gliding, 7), restAt(7));
  assert.deepEqual(motionAt(restAt(2), 3), restAt(3));
});

test('the speed is that of the last moment, and none after a rest', () => {
  const marks = [
    { x: 300, at: 0 },
    { x: 290, at: 400 },
    { x: 250, at: 420 },
    { x: 210, at: 440 }
  ];
  assert.equal(paceOf(marks, 445), -2);
  assert.equal(paceOf(marks, 520), 0);
  assert.equal(paceOf([{ x: 300, at: 0 }], 10), 0);
  assert.equal(paceOf([], 0), 0);
});

const kept = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame, window: globalThis.window };
let frames: (() => void)[] = [];
let sized: (() => void) | null = null;
let went: string[] = [];
beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  frames = [];
  went = [];
  Object.assign(globalThis, {
    requestAnimationFrame: (run: () => void) => frames.push(run),
    cancelAnimationFrame: (id: number) => void (frames[id - 1] = () => undefined),
    window: { addEventListener: (_: string, run: () => void) => (sized = run), removeEventListener: () => (sized = null) }
  });
});
afterEach(() => {
  mock.timers.reset();
  Object.assign(globalThis, kept);
});

function viewer({ first = 0, last = 9, still = false } = {}) {
  let place = first;
  let clock = 0;
  let animation: { currentTime: number; cancel: () => void } | null = null;
  const style = { transform: '', willChange: '', set: 0, setProperty: () => undefined, removeProperty: () => undefined };
  const track = {
    clientWidth: WIDTH,
    style,
    animate: (keys: { transform: string }[], { duration }: { duration: number }) => {
      animation = {
        get currentTime() {
          return Math.min(duration, clock);
        },
        cancel: () => (animation = null)
      };
      clock = 0;
      went.push(`glide ${keys.length > 2 ? 'on' : 'short'}`);
      return animation;
    }
  };
  const glide = mediaGlide(track as unknown as HTMLElement, {
    has: (by) => place + by >= 0 && place + by <= last,
    still: () => still,
    touched: () => undefined,
    away: () => went.push('away'),
    ask: (by) => went.push(`ask ${by}`),
    go: (by, lean) => {
      place += by;
      went.push(`go ${by}${lean ? ` lean ${lean}` : ''}`);
      glide.placed(place);
    },
    back: () => went.push('back'),
    lean: (lean) => went.push(`lean ${lean}`),
    land: () => went.push('land')
  });
  glide.placed(place);
  const pass = (ms: number) => {
    clock += ms;
    mock.timers.tick(ms);
  };
  const draw = () => {
    const now = frames;
    frames = [];
    for (const run of now) run();
  };
  return {
    glide,
    style,
    track,
    pass,
    draw,
    place: () => place,
    runs: () => animation !== null,
    shift: () => Number(style.transform.match(/^translate3d\((-?[\d.e-]+)px/)?.[1] ?? 0)
  };
}

test('many moves in one frame are one change of the transform', () => {
  const { glide, style, draw, shift } = viewer({ first: 4 });
  glide.hold();
  assert.equal(style.willChange, '');
  for (const dx of [-5, -20, -60]) glide.follow(dx);
  assert.equal(frames.length, 1);
  assert.equal(style.transform, '');
  draw();
  assert.equal(shift(), -60);
  assert.equal(style.willChange, 'transform');
  assert.deepEqual(went, ['away']);
});

test('a swipe decides at once, glides, and leaves nothing behind when it lands', () => {
  const { glide, style, pass, draw, place, runs } = viewer({ first: 4 });
  glide.hold();
  glide.follow(-200);
  draw();
  glide.leave(1, -1);
  assert.equal(place(), 5);
  assert.deepEqual(went, ['away', 'go 1', 'glide on']);
  assert.ok(runs());
  pass(480);
  assert.equal(went.at(-1), 'land');
  assert.deepEqual([style.transform, style.willChange, runs()], ['', '', false]);
});

test('one that is too short glides back and steps nowhere', () => {
  const { glide, pass, place } = viewer({ first: 4 });
  glide.hold();
  glide.follow(-30);
  glide.leave(0, 0);
  pass(480);
  assert.equal(place(), 4);
  assert.deepEqual(went, ['away', 'back', 'glide on', 'land']);
});

test('a finger catches the glide where it is, holds it, and a tap lets it go on', () => {
  const { glide, pass, draw, runs, shift, place } = viewer({ first: 4 });
  glide.hold();
  glide.follow(-150);
  draw();
  glide.leave(1, -1);
  pass(60);
  assert.equal(glide.hold(), true);
  const caught = shift();
  assert.ok(caught < -150 && caught > -PITCH, String(caught));
  assert.equal(runs(), false);
  pass(1000);
  assert.equal(shift(), caught);
  glide.follow(-30);
  draw();
  assert.ok(Math.abs(shift() - (caught - 30)) < 1e-9);
  glide.leave(0, 0);
  assert.ok(runs());
  pass(480);
  assert.equal(place(), 5);
  assert.equal(went.at(-1), 'land');
  assert.equal(glide.hold(), false);
});

test('ten swipes with no rest between them are ten steps', () => {
  const { glide, pass, draw, place } = viewer({ last: 12 });
  for (let i = 0; i < 10; i += 1) {
    glide.hold();
    glide.follow(-90);
    draw();
    glide.leave(1, -2);
    pass(40);
  }
  assert.equal(place(), 10);
  assert.ok(went.some((what) => what.startsWith('go 1 lean -1')) && went.includes('lean 0'));
  pass(480);
  assert.equal(went.at(-1), 'land');
});

test('at the last one it gives way, asks for more and comes back', () => {
  const { glide, pass, draw, shift, place } = viewer({ first: 9 });
  glide.hold();
  glide.follow(-200);
  draw();
  assert.ok(shift() < -20 && shift() > -110, String(shift()));
  glide.leave(1, -1);
  assert.deepEqual(went, ['away', 'ask 1', 'back', 'glide on']);
  pass(480);
  assert.equal(place(), 9);
});

test('reduced motion lands with no glide', () => {
  const { glide, style, draw, shift, place, runs } = viewer({ first: 4, still: true });
  glide.hold();
  glide.follow(-200);
  draw();
  assert.equal(shift(), -200);
  glide.leave(1, -1);
  assert.deepEqual([place(), style.transform, runs(), went.at(-1)], [5, '', false, 'land']);
});

test('a tap moves nothing and draws nothing', () => {
  const { glide, style } = viewer({ first: 4 });
  glide.hold();
  glide.leave(0, 0);
  assert.deepEqual([went, style.transform, style.willChange], [[], '', '']);
});

test('a step by a button ends the swipe, and the finger that is still down moves nothing', () => {
  const { glide, style, draw } = viewer({ first: 4 });
  glide.hold();
  glide.follow(-80);
  draw();
  glide.placed(6);
  assert.equal(style.transform, '');
  glide.follow(-120);
  draw();
  glide.leave(1, -1);
  assert.deepEqual([style.transform, went], ['', ['away']]);
});

test('a turned phone ends the swipe, a page that only got lower does not', () => {
  const { glide, style, track, draw } = viewer({ first: 4 });
  glide.hold();
  glide.follow(-80);
  draw();
  sized?.();
  assert.notEqual(style.transform, '');
  track.clientWidth = 844;
  sized?.();
  assert.equal(style.transform, '');
});

type Heard = Record<string, (e: object) => void>;
function page(gliding = false) {
  const heard: Heard = {};
  const said: string[] = [];
  Object.assign(globalThis, { Element: class {}, HTMLElement: class {}, window: { innerWidth: WIDTH, visualViewport: { scale: 1 } } });
  const hand: Hand = {
    hold: () => said.push('hold') > 0 && gliding,
    follow: (dx) => said.push(`follow ${dx}`),
    leave: (by, speed) => said.push(`leave ${by} ${speed.toFixed(1)}`)
  };
  listenSteps(
    { addEventListener: (name: string, run: (e: object) => void) => (heard[name] = run) } as unknown as HTMLElement,
    (by: Step) => said.push(`step ${by}`),
    hand
  );
  const send = (name: string, at: number, ...fingers: [number, number][]) =>
    heard[name]!({
      touches: fingers.map(([clientX, clientY]) => ({ clientX, clientY })),
      timeStamp: at,
      target: null,
      cancelable: true,
      preventDefault: () => said.push('kept')
    });
  return { said, send };
}

test('the finger is followed from where the swipe is sure, and lifted by the rule of the swipe', () => {
  const { said, send } = page();
  send('touchstart', 0, [300, 400]);
  send('touchmove', 10, [295, 400]);
  send('touchmove', 20, [280, 402]);
  send('touchmove', 40, [240, 420]);
  send('touchend', 45);
  assert.deepEqual(said, ['hold', 'kept', 'follow -10', 'kept', 'follow -50', 'leave 1 -1.5']);
});

test('up and down, a second finger and a lost touch let go', () => {
  const { said, send } = page();
  send('touchstart', 0, [300, 400]);
  send('touchmove', 20, [302, 430]);
  send('touchmove', 40, [200, 430]);
  send('touchend', 45);
  assert.deepEqual(said.splice(0), ['hold', 'leave 0 0.0']);
  send('touchstart', 100, [300, 400]);
  send('touchmove', 120, [260, 400]);
  send('touchstart', 130, [260, 400], [100, 500]);
  send('touchmove', 140, [200, 400], [160, 500]);
  send('touchend', 150);
  assert.deepEqual(said.splice(0), ['hold', 'kept', 'follow -30', 'leave 0 0.0']);
  send('touchstart', 200, [300, 400]);
  send('touchcancel', 220);
  assert.deepEqual(said, ['hold', 'leave 0 0.0']);
});

test('a tap that stops a glide presses nothing, any other tap does', () => {
  for (const gliding of [true, false]) {
    const { said, send } = page(gliding);
    send('touchstart', 0, [200, 400]);
    send('touchend', 60);
    assert.deepEqual(said, ['hold', 'leave 0 0.0', ...(gliding ? ['kept'] : [])]);
  }
});
