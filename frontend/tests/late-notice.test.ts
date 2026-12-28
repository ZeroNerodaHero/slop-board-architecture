import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

await import('./alias.ts');

class El extends EventTarget {
  isContentEditable = false;
  readOnly = false;
  disabled = false;
  type = 'text';
  kind: string;
  up: El | null;
  constructor(kind = 'div', up: El | null = null) {
    super();
    this.kind = kind;
    this.up = up;
  }
  contains = (one: El | null): boolean => one === this || (!!one?.up && this.contains(one.up));
  closest(asked: string): El | null {
    if (asked.split(', ').includes(this.kind)) return this;
    return this.up?.closest(asked) ?? null;
  }
}
class Input extends El {}
class Area extends El {}

const heard = new EventTarget();
const body = new El('body');
const page = { activeElement: body as El | null, body };
Object.assign(globalThis, { window: heard, document: page, Element: El, HTMLElement: El, HTMLInputElement: Input, HTMLTextAreaElement: Area });

const { comesBeside, typesElsewhere } = await import('../src/infra/late-notice.ts');

const chat = new El('form', body);
const box = new Area('textarea', chat);
const inChat = new El('span', chat) as unknown as Element;
const elsewhere = new El('span', body) as unknown as Element;
const send = new El('button', chat);

const tell = (type: string, target: El, more: object = {}) => {
  const e = Object.assign(new Event(type), { isComposing: false, keyCode: 0, ...more });
  Object.defineProperty(e, 'target', { value: target });
  heard.dispatchEvent(e);
};
const key = (name: string, more: object = {}) => tell('keydown', (page.activeElement ?? body) as El, { key: name, ...more });
const places = () => [comesBeside(elsewhere, 'cursor'), comesBeside(inChat, 'cursor'), comesBeside(elsewhere, 'typing'), typesElsewhere(elsewhere)];

beforeEach(() => {
  page.activeElement = box;
  key('a');
});

test('somebody who types keeps the cursor, whatever comes', () => {
  assert.deepEqual(places(), [true, true, true, true]);
});

test('with the cursor in no field every window takes the focus', () => {
  page.activeElement = body;
  assert.deepEqual(places(), [false, false, false, false]);
});

test('after enter the answer to that form takes the focus, a notice of another place does not', () => {
  key('Enter');
  assert.deepEqual(places(), [true, false, false, true]);
});

test('after a press on send with the keyboard still up it is the same, and nobody types elsewhere', () => {
  tell('pointerdown', send);
  assert.deepEqual(places(), [true, false, false, false]);
});

test('the next letter after enter or a press is typing again', () => {
  for (const ask of [() => key('Enter'), () => tell('pointerdown', send), () => key('s', { code: 'KeyS', metaKey: true })]) {
    ask();
    assert.equal(comesBeside(inChat, 'cursor'), false);
    key('b');
    assert.deepEqual(places(), [true, true, true, true]);
  }
});

test('a new line in the text, a word being composed and a bare shift are no sending', () => {
  key('Enter', { shiftKey: true });
  key('Enter', { isComposing: true });
  key('Enter', { keyCode: 229 });
  key('Shift');
  assert.deepEqual(places(), [true, true, true, true]);
  key('Enter');
  tell('input', box);
  assert.deepEqual(places(), [true, true, true, true]);
});

test('a press into the field is typing, a press on bare page changes nothing', () => {
  key('Enter');
  tell('pointerdown', body);
  assert.equal(comesBeside(elsewhere, 'typing'), false);
  tell('pointerdown', box);
  assert.equal(comesBeside(elsewhere, 'typing'), true);
});

test('the windows of the whole app that can open late stand beside somebody who types', async () => {
  const { readFile } = await import('node:fs/promises');
  const from = (path: string) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8');
  for (const path of ['VpnDialog.tsx', 'IpBannedDialog.tsx', 'lazy-part.tsx', 'user-modal/SecurityTab.tsx']) assert.match(await from(`shared-components/${path}`), /\blate="typing"/, path);
  assert.match(await from('app/explore/VoiceFailDialog.tsx'), /useNoticePlace\('typing'\)/);
  assert.match(await from('app/board/failure.tsx'), /\blate="typing"/);
});
