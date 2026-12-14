import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { grabBlocked, isModal, type ModalHost, underModal } from '../src/infra/modal-guard.ts';

class Fake {
  parent: Fake | null;
  modal: boolean;
  layer: boolean;
  constructor(parent: Fake | null = null, modal = false, layer = false) {
    this.parent = parent;
    this.modal = modal;
    this.layer = layer;
  }
  contains(other: Fake | null): boolean {
    for (let at = other; at; at = at.parent) if (at === this) return true;
    return false;
  }
  matches(selector: string): boolean {
    if (selector === ':modal') return this.modal;
    if (selector === '[data-modal-layer]') return this.layer;
    return false;
  }
}

const body = new Fake();
const chat = new Fake(body);
const header = new Fake(chat);
const title = new Fake(header);

test('a chat header grabs when no modal is open', () => {
  const closed = new Fake(body, false);
  assert.equal(grabBlocked(title, header, [closed]), false);
});

test('an open modal dialog blocks dragging a window behind it', () => {
  const confirm = new Fake(body, true);
  assert.equal(grabBlocked(title, header, [confirm]), true);
  assert.equal(underModal(header, [confirm]), true);
});

test('an overlay marked as a modal layer blocks dragging too', () => {
  const overlay = new Fake(body, false, true);
  assert.equal(grabBlocked(title, header, [overlay]), true);
});

test('dragging works again once the modal closes', () => {
  const confirm = new Fake(body, true);
  assert.equal(grabBlocked(title, header, [confirm]), true);
  confirm.modal = false;
  assert.equal(grabBlocked(title, header, [confirm]), false);
});

test('a press that reaches the header through a portal never grabs', () => {
  const portal = new Fake(body, false);
  const backdrop = new Fake(portal);
  assert.equal(grabBlocked(backdrop, header, []), true);
  assert.equal(grabBlocked(null, header, []), true);
});

test('a draggable inside the open modal still grabs', () => {
  const dialog = new Fake(body, true);
  const crop = new Fake(dialog);
  const handle = new Fake(crop);
  assert.equal(grabBlocked(handle, crop, [dialog]), false);
});

test('a browser without :modal still honors modal layers', () => {
  const old: ModalHost = {
    contains: () => false,
    matches: (s: string) => {
      if (s === ':modal') throw new SyntaxError('unsupported');
      return s === '[data-modal-layer]';
    }
  };
  assert.equal(isModal(old), true);
});

test('every floating window drag start goes through the modal guard', () => {
  const files = [
    'src/shared-components/FriendChat.tsx',
    'src/shared-components/ChatSlot.tsx',
    'src/shared-components/CornerPlayer.tsx',
    'src/app/explore/VoicePip.tsx',
    'src/shared-components/debug/PerfHud.tsx',
    'src/shared-components/debug/useDialogBox.ts'
  ];
  for (const f of files) assert.match(readFileSync(new URL('../' + f, import.meta.url), 'utf8'), /cantGrab\(e\)/, f);
});
