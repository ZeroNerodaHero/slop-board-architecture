import assert from 'node:assert/strict';
import { test } from 'node:test';

import { copyText } from '../src/infra/copy-text.ts';

const refused = { writeText: () => Promise.reject(new Error('no')) };

interface Area {
  value: string;
  place: string;
  removed: boolean;
}

function fakeDocument(works: boolean, { windows = [] as string[], takes = windows.at(-1) ?? 'page', selected = '' } = {}) {
  const added: Area[] = [];
  const steps: string[] = [];
  const node = { isConnected: true };
  const button = { name: 'button', focus: () => void ((doc.activeElement = button), steps.push('focus back')) };
  const host = (place: string) => ({
    appendChild(el: Area) {
      el.place = place;
      if (!added.includes(el)) added.push(el);
    }
  });
  const selection = {
    anchorNode: selected ? node : null,
    anchorOffset: 1,
    focusNode: selected ? node : null,
    focusOffset: 4,
    setBaseAndExtent: (from: object, start: number, to: object, end: number) => void steps.push(`select ${from === node && to === node} ${start} ${end}`),
    removeAllRanges: () => void steps.push('select nothing')
  };
  const doc = {
    activeElement: button as object,
    copied: '',
    body: host('page'),
    querySelectorAll: () => windows.map(host),
    getSelection: () => selection,
    createElement() {
      const el = {
        value: '',
        place: '',
        removed: false,
        style: {} as Record<string, string>,
        setAttribute() {},
        focus() {
          if (el.place === takes) doc.activeElement = el;
        },
        select() {},
        setSelectionRange() {},
        remove() {
          el.removed = true;
        }
      };
      return el;
    },
    execCommand(cmd: string) {
      const at = doc.activeElement as Partial<Area>;
      doc.copied = at.value ?? selected;
      return works && cmd === 'copy';
    }
  };
  return { doc: doc as unknown as Document, added, steps, copied: () => doc.copied, focused: () => (doc.activeElement === button ? 'button' : 'elsewhere') };
}

test('the clipboard api is used first and is called before any await', async () => {
  const seen: string[] = [];
  const { doc, added } = fakeDocument(true);
  const done = copyText('hi', { clipboard: { writeText: (t: string) => (seen.push(t), Promise.resolve()) }, document: doc });
  assert.deepEqual(seen, ['hi']);
  assert.equal(await done, true);
  assert.equal(added.length, 0);
});

test('a refused clipboard falls back to a hidden textarea', async () => {
  const { doc, added } = fakeDocument(true);
  const ok = await copyText('hello', { clipboard: { writeText: () => Promise.reject(new Error('no')) }, document: doc });
  assert.equal(ok, true);
  assert.equal(added.length, 1);
  assert.equal(added[0]?.value, 'hello');
  assert.equal(added[0]?.removed, true);
});

test('no clipboard api copies by command right away', async () => {
  const { doc, added } = fakeDocument(true);
  const done = copyText('x', { clipboard: null, document: doc });
  assert.equal(added.length, 1);
  assert.equal(await done, true);
});

test('a clipboard that throws falls back too', async () => {
  const { doc } = fakeDocument(true);
  const ok = await copyText('x', {
    clipboard: {
      writeText: () => {
        throw new Error('blocked');
      }
    },
    document: doc
  });
  assert.equal(ok, true);
});

test('when both ways fail it says so', async () => {
  const { doc } = fakeDocument(false);
  assert.equal(await copyText('x', { clipboard: { writeText: () => Promise.reject(new Error('no')) }, document: doc }), false);
  assert.equal(await copyText('x', { clipboard: null, document: null }), false);
});

test('a copy from an open window takes the words of the copy, also with others selected there', async () => {
  for (const selected of ['', 'words selected in the window']) {
    const at = fakeDocument(true, { windows: ['window'], selected });
    assert.equal(await copyText('hello', { clipboard: refused, document: at.doc }), true);
    assert.equal(at.copied(), 'hello');
    assert.deepEqual(at.added.map((el) => [el.place, el.removed]), [['window', true]]);
  }
});

test('with two windows open the one that can take the focus is used', async () => {
  for (const takes of ['first', 'second']) {
    const at = fakeDocument(true, { windows: ['first', 'second'], takes });
    assert.equal(await copyText('hello', { clipboard: refused, document: at.doc }), true);
    assert.equal(at.copied(), 'hello');
    assert.equal(at.added[0]?.place, takes);
  }
});

test('where nothing can take the focus it says so and copies nothing else', async () => {
  const at = fakeDocument(true, { windows: ['window'], takes: 'nowhere', selected: 'other words' });
  assert.equal(await copyText('hello', { clipboard: refused, document: at.doc }), false);
  assert.equal(at.copied(), '');
  assert.equal(at.added[0]?.removed, true);
});

test('the focus and the selected words are back afterwards', async () => {
  for (const [selected, back] of [['words', 'select true 1 4'], ['', 'select nothing']]) {
    const at = fakeDocument(true, { windows: ['window'], selected });
    await copyText('hello', { clipboard: refused, document: at.doc });
    assert.equal(at.focused(), 'button');
    assert.deepEqual(at.steps, ['focus back', back]);
  }
});
