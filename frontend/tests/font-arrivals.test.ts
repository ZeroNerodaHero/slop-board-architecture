import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

const { onFontArrives } = await import('../src/infra/font-arrivals.ts');

const settle = () => new Promise((done) => setImmediate(done));
const face = () => {
  let arrive = () => undefined as void;
  const loaded = new Promise<void>((done) => {
    arrive = done;
  });
  return { status: 'loading', loaded, arrive };
};

test('a late font reaches every open editor once and no closed one', async () => {
  const late = face();
  Object.assign(globalThis, { document: { fonts: [late] } });
  const heard: string[] = [];
  const close = onFontArrives(() => heard.push('closed'));
  onFontArrives(() => heard.push('one'));
  onFontArrives(() => heard.push('two'));
  close();
  late.arrive();
  await settle();
  assert.deepEqual(heard, ['one', 'two']);
});

test('an editor that closes and opens another while they are told is told once', async () => {
  const late = face();
  Object.assign(globalThis, { document: { fonts: [late] } });
  const heard: string[] = [];
  const again = (name: string) => {
    const close = onFontArrives(() => {
      heard.push(name);
      close();
      if (heard.length < 5) again(`after ${name}`);
    });
  };
  again('first');
  late.arrive();
  await settle();
  assert.deepEqual(heard, ['first']);
});

test('a closed editor leaves memory although its fonts never arrive', async () => {
  setFlagsFromString('--expose-gc');
  const clean = runInNewContext('gc') as () => void;
  Object.assign(globalThis, { document: { fonts: [face(), face()] } });
  const editors = Array.from({ length: 20 }, () => {
    const editor = { blocks: Array.from({ length: 1000 }, () => 0) };
    onFontArrives(() => void editor.blocks.length)();
    return new WeakRef(editor);
  });
  await settle();
  clean();
  await settle();
  clean();
  assert.equal(editors.filter((editor) => editor.deref()).length, 0, 'closed editors stay in memory until the tab is reloaded');
});
