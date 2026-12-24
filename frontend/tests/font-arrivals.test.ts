import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

const { onFontArrives } = await import('../src/infra/font-arrivals.ts');

const settle = () => new Promise((done) => setImmediate(done));
const face = () => {
  let arrive = () => undefined as void;
  let fail: (why: Error) => void = () => undefined;
  const loaded = new Promise<void>((done, failed) => {
    arrive = done;
    fail = failed;
  });
  return { status: 'loading', loaded, arrive, fail };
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

test('an editor closed or opened while a font is being told changes only the next round', async () => {
  const [first, second] = [face(), face()];
  Object.assign(globalThis, { document: { fonts: [first, second] } });
  const heard: string[] = [];
  const stops: (() => void)[] = [];
  stops.push(
    onFontArrives(() => {
      heard.push('closes the next one');
      stops[1]!();
      if (stops.length === 2) stops.push(onFontArrives(() => heard.push('opened')));
    })
  );
  stops.push(onFontArrives(() => heard.push('closed')));
  first.arrive();
  await settle();
  const round = heard.splice(0);
  second.arrive();
  await settle();
  stops.forEach((stop) => stop());
  assert.deepEqual(round, ['closes the next one', 'closed'], 'an editor is left out or told too early');
  assert.deepEqual(heard, ['closes the next one', 'opened']);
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
  const kept = () => editors.filter((editor) => editor.deref()).length;
  for (let round = 0; round < 100 && kept() > 0; round++) {
    await settle();
    clean();
  }
  assert.equal(kept(), 0, 'closed editors stay in memory until the tab is reloaded');
});

test('a font that fails to load is no uncaught error, and the next font is still told', async () => {
  const [lost, late] = [face(), face()];
  Object.assign(globalThis, { document: { fonts: [lost, late] } });
  const uncaught: unknown[] = [];
  const listen = (reason: unknown) => void uncaught.push(reason);
  process.on('unhandledRejection', listen);
  const heard: string[] = [];
  const close = onFontArrives(() => heard.push('told'));
  lost.fail(new Error('A network error occurred.'));
  await settle();
  await settle();
  const early = heard.length;
  late.arrive();
  await settle();
  close();
  process.off('unhandledRejection', listen);
  assert.deepEqual(uncaught, []);
  assert.equal(early, 0);
  assert.deepEqual(heard, ['told']);
});
