import './alias.ts';

import assert from 'node:assert/strict';
import { test } from 'node:test';

const { followsEnd, stuckAfterScroll, userScrolling, watchScrollIntent } = await import('../src/infra/keyboard.ts');

const DRAWN_AT = [0, 1, 300, 599, 600, 5000];

function chat(at: number, t: { mock: { method: (on: Performance, name: 'now', run: () => number) => unknown } }) {
  const clock = { now: at };
  t.mock.method(performance, 'now', () => clock.now);
  const win = new EventTarget();
  Object.assign(globalThis, { window: win });
  const el = Object.assign(new EventTarget(), { ownerDocument: { defaultView: win }, scrollTop: 400, scrollHeight: 1000, clientHeight: 600 }) as unknown as HTMLElement;
  watchScrollIntent(el, () => true);
  const send = (type: string, more: object = {}) => el.dispatchEvent(Object.assign(new Event(type), more));
  return { el, win, clock, send };
}

test('a chat drawn in the first moments of a page is not under a hand', (t) => {
  for (const at of DRAWN_AT) {
    const { el, clock } = chat(at, t);
    assert.equal(userScrolling(el), false, `drawn ${at} ms after the page started`);
    clock.now += 100;
    assert.equal(userScrolling(el), false, `100 ms after it was drawn at ${at} ms`);
  }
});

test('rows that grow in the first moments of a page leave the chat following its end', (t) => {
  for (const at of DRAWN_AT) {
    const { el, send } = chat(at, t);
    Object.assign(el, { scrollTop: 380, scrollHeight: 1100 });
    send('scroll');
    assert.equal(stuckAfterScroll(el, true, 48), true, `drawn at ${at} ms`);
    assert.equal(followsEnd(el), true, `drawn at ${at} ms`);
  }
});

test('a real hand wins in the first moments of a page', (t) => {
  const hands: Record<string, (send: (type: string, more?: object) => void, win: EventTarget) => void> = {
    'a wheel up': (send) => send('wheel', { deltaY: -120 }),
    'a key up': (send) => send('keydown', { key: 'PageUp' }),
    'a press on the scrollbar': (send) => send('pointerdown'),
    'a finger still down': (send) => send('touchstart', { touches: [{}] }),
    'a finger just lifted': (send, win) => {
      send('pointerdown');
      win.dispatchEvent(new Event('pointerup'));
    }
  };
  for (const at of DRAWN_AT)
    for (const [name, move] of Object.entries(hands)) {
      const { el, win, clock, send } = chat(at, t);
      move(send, win);
      clock.now += 100;
      assert.equal(userScrolling(el), true, `${name} at ${at} ms`);
      el.scrollTop = 200;
      send('scroll');
      assert.equal(stuckAfterScroll(el, true, 48), false, `${name} at ${at} ms`);
      assert.equal(followsEnd(el), false, `${name} at ${at} ms`);
    }
});
