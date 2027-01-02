import assert from 'node:assert/strict';
import { test } from 'node:test';

import { attempt, decide, fire, isMacLike, isSaveCombo, saveKeys, type SaveContext, type SaveKeyEvent, shouldIgnore } from '../src/infra/save-shortcut.ts';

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

type Form = SaveContext<Box> & { field: Box; saves: number; closes: number; close: () => void };

function context(parent: Box, over: Partial<SaveContext<Box>> = {}): Form {
  const root = new Box(parent);
  const anchor = new Box(root);
  const field = new Box(root);
  const form: Form = {
    anchor,
    root,
    field,
    dirty: true,
    busy: false,
    disabled: false,
    saves: 0,
    closes: 0,
    close: () => {
      form.closes++;
    },
    save: () => {
      form.saves++;
    },
    ...over
  };
  return form;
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
  assert.deepEqual(fire(key({ metaKey: true, isComposing: true }), true, [form], null, form.field), { preventDefault: false, saving: [] });
  assert.deepEqual(fire(key({ ctrlKey: true, keyCode: 229 }), false, [form], null, form.field), { preventDefault: false, saving: [] });
  assert.equal(form.saves, 0);
});

test('other keys pass through', () => {
  const page = new Box();
  const form = context(page);
  assert.deepEqual(fire(key({ metaKey: true, key: 'a', code: 'KeyA' }), true, [form], null, form.field), { preventDefault: false, saving: [] });
  assert.equal(form.saves, 0);
});

test('the shortcut calls save and prevents the browser save', () => {
  const page = new Box();
  const form = context(page);
  const out = fire(MAC_S, true, [form], null, form.field);
  assert.equal(out.preventDefault, true);
  assert.deepEqual(
    out.saving.map((s) => s.context),
    [form]
  );
  assert.equal(form.saves, 1);
});

test('the shortcut never calls close or done', () => {
  const page = new Box();
  const form = context(page);
  fire(PC_S, false, [form], null, form.field);
  fire(PC_S, false, [form], null, null);
  assert.equal(form.saves, 2);
  assert.equal(form.closes, 0);
});

test('a clean context is a no-op that still prevents the browser save', () => {
  const page = new Box();
  const form = context(page, { dirty: false });
  assert.deepEqual(fire(PC_S, false, [form], null, form.field), { preventDefault: true, saving: [] });
  assert.equal(form.saves, 0);
});

test('busy or disabled is a no-op', () => {
  const page = new Box();
  const busy = context(page, { busy: true });
  const disabled = context(page, { disabled: true });
  assert.deepEqual(fire(MAC_S, true, [busy], null, busy.field), { preventDefault: true, saving: [] });
  assert.deepEqual(fire(MAC_S, true, [disabled], null, disabled.field), { preventDefault: true, saving: [] });
  assert.equal(busy.saves + disabled.saves, 0);
});

test('a repeat press while a save is in flight is ignored', async () => {
  const page = new Box();
  let finish = () => {};
  const form = context(page);
  form.save = () => {
    form.saves++;
    return new Promise<void>((done) => {
      finish = done;
    });
  };
  const first = fire(MAC_S, true, [form], null, form.field);
  form.busy = true;
  const again = fire(MAC_S, true, [form], null, form.field);
  assert.equal(again.preventDefault, true);
  assert.deepEqual(again.saving, []);
  assert.equal(form.saves, 1);
  finish();
  await first.saving[0]?.done;
  form.busy = false;
  fire(MAC_S, true, [form], null, form.field);
  assert.equal(form.saves, 2);
});

test('a failing save rejects instead of throwing', async () => {
  const page = new Box();
  const sync = context(page, {
    save: () => {
      throw new Error('nope');
    }
  });
  const async = context(page, { save: () => Promise.reject(new Error('down')) });
  const out = fire(MAC_S, true, [sync, async], null, null);
  await assert.rejects(out.saving[0]!.done, /nope/);
  await assert.rejects(out.saving[1]!.done, /down/);
  await assert.doesNotReject(attempt(() => undefined));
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
  assert.deepEqual(fire(MAC_S, true, [form], modal, inModal), { preventDefault: true, saving: [] });
  assert.equal(form.saves, 0);
});

test('only contexts inside the top modal are eligible', () => {
  const page = new Box();
  const behind = context(page);
  const modal = new Box();
  const front = context(modal);
  assert.deepEqual(decide(MAC_S, true, [behind, front], modal, null).run, [front]);
});

test('the focused context wins', () => {
  const page = new Box();
  const a = context(page);
  const b = context(page);
  fire(MAC_S, true, [a, b], null, b.field);
  assert.equal(a.saves, 0);
  assert.equal(b.saves, 1);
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

test('the keys tell a form with nothing to save that they were pressed', () => {
  const page = new Box();
  let idle = 0;
  const clean = context(page, { dirty: false, idle: () => void idle++ });
  const other = context(page, { dirty: true, idle: () => void idle++ });
  fire(key({ metaKey: false, ctrlKey: false }), false, [clean], null, clean.field);
  assert.equal(idle, 0);
  assert.deepEqual([fire(PC_S, false, [clean, other], null, clean.field).saving.length, idle], [0, 1]);
  assert.deepEqual([fire(PC_S, false, [clean, other], null, other.field).saving.length, idle], [1, 1]);
});
