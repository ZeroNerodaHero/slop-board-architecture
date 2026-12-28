import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { body, Box, createElement, find, mount, page, press, wait } from './fake-dialog.ts';

Object.assign(page, { getElementById: () => null });
const { cropPicture, dropCrop } = await import('../src/infra/atoms/crop-atoms.ts');
const { ConfirmDialog } = await import('../src/shared-components/ConfirmDialog.tsx');
const { CropDialog } = await import('../src/shared-components/CropDialog.tsx');
const { NoticeDialog } = await import('../src/shared-components/NoticeDialog.tsx');
const { Status } = await import('../src/shared-components/user-modal/parts.tsx');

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

const flat = (node: unknown): string => (Array.isArray(node) ? node.map(flat).join('') : typeof node === 'object' && node ? flat((node as { props: { children?: unknown } }).props.children) : typeof node === 'string' ? node : '');
const wordsIn = (one: Box) => flat(one.props.children).trim();
const isLive = ({ props }: Box) => ['alert', 'status'].includes(props.role as string) || ['polite', 'assertive'].includes(props['aria-live'] as string);
const told = () =>
  [stage.root, body]
    .flatMap((at) => at.all())
    .filter((one) => isLive(one) && wordsIn(one))
    .map((one) => `${one.props.id}, ${one.props.role}: ${wordsIn(one)}`);
const notices = (...ids: string[]) => stage.draw(ids.map((id) => createElement(NoticeDialog, { key: id, id, title: `${id} words`, keeps: () => false, onClose: () => undefined })));
const nth = (id: string) => ((find(`${id}-again`)!.props.children || null) as { key: string } | null)?.key ?? null;

test('a notice under another one is told once more, politely, when that one goes, and nothing is told for the one that is gone', async () => {
  typesIn(null);
  await notices('a');
  assert.deepEqual(told(), ['a-said, alert: a words']);
  await notices('a', 'b');
  assert.deepEqual(told(), ['a-said, alert: a words', 'b-said, alert: b words']);
  await notices('a');
  await wait(100);
  assert.deepEqual([told(), nth('a')], [['a-again, status: a words'], '1']);
  await wait(3000);
  assert.equal(nth('a'), '1');
  await notices('a', 'c');
  await notices('a');
  await wait(100);
  assert.deepEqual([told(), nth('a')], [['a-again, status: a words'], '2']);
  await notices();
  assert.deepEqual(told(), []);
});

test('a notice behind that goes by itself has nothing told again', async () => {
  typesIn(null);
  await notices('a', 'b');
  await notices('b');
  await wait(100);
  assert.deepEqual(told(), ['b-said, alert: b words']);
});

test('a notice that has the focus is told by the focus alone', async () => {
  await notices('a');
  assert.deepEqual(told(), []);
});

for (const [who, at] of [
  ['somebody types', 'beside'],
  ['nobody types', 'in front']
] as const)
  test(`a refusal in settings is told by its notice alone while ${who}`, async () => {
    if (at === 'beside') typesIn(null);
    await stage.draw(createElement(Status, { id: 'note', text: 'not saved: down for a moment', quiet: true }));
    assert.deepEqual(told(), at === 'beside' ? ['note-dialog-said, alert: not saved down for a moment'] : []);
  });

test('a refusal in a question is told by its notice alone', async () => {
  const ask = (error: string) => stage.draw(createElement(ConfirmDialog, { id: 'ask', title: 'rename?', stayOpen: true, yes: 'yes', error, onYes: () => undefined, onNo: () => undefined }));
  await ask('');
  typesIn(null);
  await ask('down for a moment');
  assert.deepEqual(told(), ['ask-error-dialog-said, alert: down for a moment']);
});

test('a crop window beside somebody who types is told once, politely, and by the focus alone once it has it', async () => {
  typesIn(null);
  void cropPicture(new File(['png'], 'a.png', { type: 'image/png' }), { title: 'this picture', size: { width: 1, height: 1 }, qualities: [1], max: 1 });
  await stage.draw(createElement(CropDialog));
  await wait(100);
  assert.deepEqual([told(), front.mock.callCount()], [['crop-said, status: this picture is waiting'], 0]);
  Object.assign(page, { activeElement: null });
  onKey({ key: 'Tab', target: null });
  await wait(100);
  assert.deepEqual([told(), front.mock.callCount()], [[], 1]);
  dropCrop();
  await wait(100);
});

test('a crop window that is closed at once is not told', async () => {
  typesIn(null);
  void cropPicture(new File(['png'], 'a.png', { type: 'image/png' }), { title: 'this picture', size: { width: 1, height: 1 }, qualities: [1], max: 1 });
  await stage.draw(createElement(CropDialog));
  dropCrop();
  await wait(200);
  assert.deepEqual(told(), []);
});

test('a notice that moves to another window while somebody types is told once', async () => {
  const window = new Box('dialog', page);
  typesIn(null);
  await notices('a');
  assert.deepEqual(told(), ['a-said, alert: a words']);
  typesIn(window);
  await notices('a', 'b');
  await notices('a');
  await wait(100);
  const inWindow = window.all().filter((one) => isLive(one));
  assert.deepEqual([told(), inWindow.length, inWindow.map(wordsIn)], [[], 2, ['', '']]);
});
