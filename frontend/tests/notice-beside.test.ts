import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { body, Box, createElement, find, mount, page, press } from './fake-dialog.ts';

const { NoticeDialog } = await import('../src/shared-components/NoticeDialog.tsx');

const ID = 'about-newer-draft';
let stage: ReturnType<typeof mount>;
let closed = 0;
let onKey: (e: object) => void;
const typesIn = (window: Box | null) => Object.assign(page, { activeElement: Object.assign(new Box('div', page), { isContentEditable: true, closest: () => window }) });
const show = () => stage.draw(createElement(NoticeDialog, { id: ID, title: 'newer draft saved elsewhere', keeps: () => false, onClose: () => void (closed += 1) }));
const noticesIn = (at: Box) => at.all().filter((one) => one.props.id === ID && one.open).length;
let front: ReturnType<typeof mock.method>;

beforeEach(() => {
  closed = 0;
  front = mock.method(Box.prototype, 'showModal');
  mock.method(globalThis, 'addEventListener', (name: string, run: typeof onKey) => void (name === 'keydown' && (onKey = run)));
  stage = mount();
});
afterEach(async () => {
  Object.assign(page, { activeElement: null });
  await stage.drop();
  mock.restoreAll();
});

test('a notice beside somebody who types goes with its page: nobody has read it', async () => {
  typesIn(null);
  await show();
  assert.deepEqual([find(ID)?.open, front.mock.callCount()], [true, 0]);
  await stage.draw(null);
  assert.equal(closed, 0);
});

test('a notice that had the focus goes with its page: it was read', async () => {
  await show();
  assert.equal(front.mock.callCount(), 1);
  await stage.draw(null);
  assert.equal(closed, 1);
});

test('the window somebody typed in goes: the notice comes to the front on the page, not in that window', async () => {
  const window = new Box('dialog', page);
  typesIn(window);
  await show();
  assert.deepEqual([noticesIn(window), front.mock.callCount()], [1, 0]);
  Object.assign(page, { activeElement: null });
  onKey({ key: 'Tab', target: null });
  await show();
  assert.deepEqual([noticesIn(window), noticesIn(body), front.mock.callCount(), closed], [0, 1, 1, 0]);
  await press(`${ID}-ok`);
  assert.equal(closed, 1);
});
