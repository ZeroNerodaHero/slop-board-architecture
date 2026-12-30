import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import * as React from 'react';
import ts from 'typescript';

registerHooks({
  load(url, context, next) {
    const [path] = url.split('?') as [string];
    if (!path.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(path), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

type Heard = (e: object) => void;
type Hand = Record<string, Heard> & { 'data-shown'?: string };
type Piece = { props: Hand; children: { props: { ref: { current: unknown } } } };

class FakeElement {
  nodeType = 1;
  focused = 0;
  matches = () => true;
  closest = () => null;
  querySelector = () => inCard;
  focus = () => void (this.focused += 1);
}

const heard: Record<string, Heard[]> = {};
const body = new FakeElement();
const button = new FakeElement();
const card = new FakeElement();
const inCard = new FakeElement();
Object.assign(globalThis, {
  Element: FakeElement,
  Node: FakeElement,
  document: { body, addEventListener: (type: string, run: Heard) => (heard[type] ??= []).push(run) }
});

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const inside = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

async function on(userAgent: string) {
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent }, configurable: true });
  for (const type of Object.keys(heard)) delete heard[type];
  const { Tooltip } = (await import(`../src/shared-components/Tooltip.tsx?${encodeURIComponent(userAgent)}`)) as { Tooltip: (props: object) => { props: { children: Piece[] } } };
  const listens = { ...heard };
  return (props: object = {}) => {
    const kept: unknown[] = [];
    let at = 0;
    let hand: Hand;
    const keep = (first: () => unknown) => {
      const i = at++;
      if (!(i in kept)) kept[i] = first();
      return i;
    };
    const draw = () => {
      at = 0;
      const before = inside.H;
      inside.H = {
        useState(first: unknown) {
          const i = keep(() => first);
          return [
            kept[i],
            (next: unknown) => {
              kept[i] = next;
              draw();
            }
          ];
        },
        useRef: (current: unknown) => kept[keep(() => ({ current }))],
        useEffect: () => undefined,
        useLayoutEffect: () => undefined
      };
      try {
        const [wrapper, portal] = Tooltip({ content: 'why', children: null, ...props }).props.children as [Piece, Piece | null];
        hand = wrapper.props;
        if (portal) portal.children.props.ref.current = card;
      } finally {
        inside.H = before;
      }
    };
    draw();
    const key = (name: string, held: object = {}) => {
      const e = { key: name, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, currentTarget: button, prevented: false, preventDefault: () => void (e.prevented = true), ...held };
      for (const run of listens.keydown ?? []) run(e);
      return e;
    };
    return {
      click: () => listens.pointerdown?.forEach((run) => run({})),
      key,
      keyOnIt: (name: string, held?: object) => {
        const e = key(name, held);
        hand.onKeyDown?.(e);
        return e.prevented;
      },
      shownAtFocus: () => {
        hand.onFocus?.({ currentTarget: button, target: button });
        mock.timers.tick(1000);
        return hand['data-shown'] === 'focus';
      }
    };
  };
}

const onMac = await on(MAC);
const onWindows = await on(WINDOWS);
const OPTION = { altKey: true };
const BACK = { altKey: true, shiftKey: true };

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
afterEach(() => mock.timers.reset());

function after(make: typeof onMac, name: string, held?: object) {
  const it = make();
  it.key('Tab');
  it.click();
  it.key(name, held);
  return it.shownAtFocus();
}

test('after a click, tab with option shows the tooltip of the button it reaches, forth and back', () => {
  assert.equal(after(onMac, 'Tab', OPTION), true);
  assert.equal(after(onMac, 'Tab', BACK), true);
});

test('after a click, option alone or with another key shows none, and neither does tab with cmd or ctrl', () => {
  assert.equal(after(onMac, 'Alt', OPTION), false);
  assert.equal(after(onMac, 'å', OPTION), false);
  assert.equal(after(onMac, 'ArrowDown', OPTION), false);
  assert.equal(after(onMac, 'Tab', { ...OPTION, metaKey: true }), false);
  assert.equal(after(onMac, 'Tab', { ctrlKey: true }), false);
});

test('plain tab shows the tooltip on every computer, a click alone does not', () => {
  for (const make of [onMac, onWindows]) {
    assert.equal(after(make, 'Tab'), true);
    assert.equal(after(make, 'Tab', { shiftKey: true }), true);
    const it = make();
    it.key('Tab');
    it.click();
    assert.equal(it.shownAtFocus(), false);
  }
});

test('changing windows with alt and tab on windows shows no tooltip', () => {
  assert.equal(after(onWindows, 'Tab', OPTION), false);
  assert.equal(after(onWindows, 'Tab', BACK), false);
});

test('tab with option enters a card with buttons in it on a mac, the way back never does', () => {
  const enters = (make: typeof onMac, name: string, held?: object) => {
    const before = inCard.focused;
    const kept = make({ reach: 'preview' }).keyOnIt(name, held);
    assert.equal(inCard.focused - before, kept ? 1 : 0);
    return kept;
  };
  assert.equal(enters(onMac, 'Tab'), true);
  assert.equal(enters(onMac, 'ArrowDown'), true);
  assert.equal(enters(onMac, 'Tab', OPTION), true);
  assert.equal(enters(onMac, 'Tab', BACK), false);
  assert.equal(enters(onMac, 'ArrowDown', OPTION), false);
  assert.equal(enters(onWindows, 'Tab', OPTION), false);
  assert.equal(enters(onWindows, 'Tab'), true);
});

test('a browser that does not know popovers is not asked about them, and shows the tooltip', () => {
  const asked: string[] = [];
  Object.assign(button, {
    closest: (selector: string) => {
      asked.push(selector);
      if (selector.includes(':popover-open')) throw new SyntaxError(`'${selector}' is not a valid selector.`);
      return null;
    }
  });
  try {
    const it = onMac();
    it.key('Tab');
    assert.equal(it.shownAtFocus(), true);
    assert.deepEqual(asked, ['dialog:modal']);
  } finally {
    Object.assign(button, { closest: () => null });
  }
});
