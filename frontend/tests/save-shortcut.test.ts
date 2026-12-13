import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decide, isMacLike, isSaveCombo, saveKeys, type SaveContext, type SaveKeyEvent, shouldIgnore } from '../src/infra/save-shortcut.ts';

class Box {
  parent: Box | null;
  constructor(parent: Box | null = null) {
    this.parent = parent;
  }
  contains(other: Box | null): boolean {
    for (let at = other; at; at = at.parent) if (at === this) return true;
    return false;
  }
}

function key(over: Partial<SaveKeyEvent> = {}): SaveKeyEvent {
  return { key: 's', code: 'KeyS', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, keyCode: 83, ...over };
}

const MAC_S = key({ metaKey: true });
const PC_S = key({ ctrlKey: true });

function context(parent: Box, over: Partial<SaveContext<Box>> = {}): SaveContext<Box> & { field: Box } {
  const root = new Box(parent);
  const button = new Box(root);
  const field = new Box(root);
  return { button, root, field, dirty: true, busy: false, disabled: false, ...over };
}

test('cmd s on a mac, ctrl s elsewhere', () => {
  assert.equal(isSaveCombo(MAC_S, true), true);
  assert.equal(isSaveCombo(PC_S, true), false);
  assert.equal(isSaveCombo(PC_S, false), true);
  assert.equal(isSaveCombo(MAC_S, false), false);
  assert.equal(isSaveCombo(key({ metaKey: true, ctrlKey: true }), true), false);
});

test('matches by key or by code, not with alt or shift', () => {
  assert.equal(isSaveCombo(key({ metaKey: true, key: 'S' }), true), true);
  assert.equal(isSaveCombo(key({ ctrlKey: true, key: 'ы' }), false), true);
  assert.equal(isSaveCombo(key({ ctrlKey: true, key: 's', code: 'KeyO' }), false), true);
  assert.equal(isSaveCombo(key({ ctrlKey: true, key: 'd', code: 'KeyD' }), false), false);
  assert.equal(isSaveCombo(key({ ctrlKey: true, altKey: true }), false), false);
  assert.equal(isSaveCombo(key({ ctrlKey: true, shiftKey: true }), false), false);
  assert.equal(isSaveCombo(key(), false), false);
});

test('platform and key hint', () => {
  assert.equal(isMacLike({ platform: 'MacIntel' }), true);
  assert.equal(isMacLike({ platform: 'Win32', userAgent: 'Windows NT 10.0' }), false);
  assert.equal(isMacLike({ userAgentData: { platform: 'macOS' } }), true);
  assert.equal(isMacLike({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' }), false);
  assert.equal(isMacLike({ platform: '', userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }), true);
  assert.equal(isMacLike(undefined), false);
  assert.equal(saveKeys(true), '⌘S');
  assert.equal(saveKeys(false), 'Ctrl S');
});

test('composition is ignored entirely', () => {
  const page = new Box();
  const form = context(page);
  assert.equal(shouldIgnore({ isComposing: true, keyCode: 83 }), true);
  assert.equal(shouldIgnore({ isComposing: false, keyCode: 229 }), true);
  assert.equal(shouldIgnore({ isComposing: false, keyCode: 83 }), false);
  assert.deepEqual(decide(key({ metaKey: true, isComposing: true }), true, [form], null, form.field), { preventDefault: false, run: [] });
  assert.deepEqual(decide(key({ ctrlKey: true, keyCode: 229 }), false, [form], null, form.field), { preventDefault: false, run: [] });
});

test('other keys pass through', () => {
  const page = new Box();
  const form = context(page);
  assert.deepEqual(decide(key({ metaKey: true, key: 'a', code: 'KeyA' }), true, [form], null, form.field), { preventDefault: false, run: [] });
});

test('the shortcut saves a dirty context and prevents the browser save', () => {
  const page = new Box();
  const form = context(page);
  const out = decide(MAC_S, true, [form], null, form.field);
  assert.equal(out.preventDefault, true);
  assert.deepEqual(out.run, [form]);
});

test('a clean context is a no-op that still prevents the browser save', () => {
  const page = new Box();
  const form = context(page, { dirty: false });
  assert.deepEqual(decide(PC_S, false, [form], null, form.field), { preventDefault: true, run: [] });
});

test('busy or disabled is a no-op', () => {
  const page = new Box();
  const busy = context(page, { busy: true });
  const disabled = context(page, { disabled: true });
  assert.deepEqual(decide(MAC_S, true, [busy], null, busy.field).run, []);
  assert.deepEqual(decide(MAC_S, true, [disabled], null, disabled.field).run, []);
});

test('outside any context it still prevents the browser save', () => {
  assert.deepEqual(decide(MAC_S, true, [], null, null), { preventDefault: true, run: [] });
  assert.deepEqual(decide(PC_S, false, [], null, new Box()), { preventDefault: true, run: [] });
});

test('a modal on top without a save is a no-op', () => {
  const page = new Box();
  const form = context(page);
  const modal = new Box();
  const inModal = new Box(modal);
  assert.deepEqual(decide(MAC_S, true, [form], modal, inModal), { preventDefault: true, run: [] });
});

test('only contexts inside the top modal are eligible', () => {
  const page = new Box();
  const behind = context(page);
  const modal = new Box();
  const front = context(modal);
  assert.deepEqual(decide(MAC_S, true, [behind, front], modal, null).run, [front]);
});

test('the focused context is preferred', () => {
  const page = new Box();
  const a = context(page);
  const b = context(page);
  assert.deepEqual(decide(MAC_S, true, [a, b], null, b.field).run, [b]);
});

test('a clean focused context does not fall back to the others', () => {
  const page = new Box();
  const a = context(page);
  const b = context(page, { dirty: false });
  assert.deepEqual(decide(MAC_S, true, [a, b], null, b.field).run, []);
});

test('with focus in none, every dirty context runs', () => {
  const page = new Box();
  const a = context(page);
  const b = context(page, { dirty: false });
  const c = context(page);
  assert.deepEqual(decide(MAC_S, true, [a, b, c], null, new Box(page)).run, [a, c]);
});

test('the innermost focused context wins when nested', () => {
  const page = new Box();
  const outer = context(page);
  const inner = context(outer.root);
  assert.deepEqual(decide(MAC_S, true, [outer, inner], null, inner.field).run, [inner]);
});
