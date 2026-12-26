import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { open, pageOf } from './fake-editor.ts';

const { ownSteps } = await import('../src/shared-components/about/own-steps.ts');

setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as () => void;

class HistoryInput extends Event {
  inputType: string;
  constructor(inputType: string) {
    super('input');
    this.inputType = inputType;
  }
}
Object.assign(globalThis, { InputEvent: HistoryInput });
open('');

function boxOf(html: string) {
  const page = pageOf(`<div>${html}</div>`);
  const root = page.children[0]!;
  const steps = ownSteps(root as unknown as HTMLElement, () => undefined);
  const caret = () => {
    const s = window.getSelection()!;
    return [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset];
  };
  return {
    root,
    steps,
    pick: (line: number, from: number, to = from) => {
      const words = root.children[line]!.all.find((node) => node.nodeType === 3) as unknown as Node;
      window.getSelection()!.setBaseAndExtent(words, from, words, to);
    },
    seen: () => ({ html: root.innerHTML, nodes: root.all, caret: caret() }),
    history: (back: boolean) => {
      const hidden = page.children[1]!;
      hidden.textContent = 'x'.repeat(hidden.textContent.length + (back ? -1 : 1));
      for (const one of hidden.heard) if (one.type === 'input') one.run(new HistoryInput(back ? 'historyUndo' : 'historyRedo'));
    }
  };
}

type Box = ReturnType<typeof boxOf>;

const mark =
  ({ root }: Box, line: number) =>
  () => {
    const words = root.children[line]!;
    const span = document.createElement('span') as unknown as (typeof root.children)[number];
    span.append(...words.childNodes.slice());
    words.append(span);
    return true;
  };

const lines = (count: number) => Array.from({ length: count }, (_, i) => `<p>line <strong>number</strong> ${i} with <em>some</em> words</p>`).join('');

test('many size presses in a long text keep little of it', () => {
  const box = boxOf(lines(180));
  const words = box.root.children[0]!.all.find((node) => node.nodeType === 3) as unknown as Text;
  box.pick(0, 0, 4);
  const press = (i: number) =>
    box.steps.press(() => {
      words.data = i % 2 ? 'LINE ' : 'line ';
      return true;
    });
  press(1);
  collect();
  const open = process.memoryUsage().heapUsed;
  for (let i = 2; i <= 201; i += 1) press(i);
  collect();
  const kept = (process.memoryUsage().heapUsed - open) / 200 / 1024;
  assert.ok(kept < 40, `${kept.toFixed(1)} KB a press`);
  for (let i = 0; i < 201; i += 1) box.history(true);
  assert.equal(box.root.innerHTML, lines(180));
});

test('undo and redo lead through every step with the same text, parts and caret', () => {
  const box = boxOf(lines(4));
  const before = [];
  const after = [];
  for (let i = 0; i < 12; i += 1) {
    box.pick(i % 4, i % 3, (i % 3) + (i % 2));
    if (i % 5 === 4) (box.root.children[1]!.all.find((node) => node.nodeType === 3) as unknown as Text).data += 'x';
    before.push(box.seen());
    assert.ok(box.steps.press(mark(box, i % 4)));
    after.push(box.seen());
  }
  for (let round = 0; round < 2; round += 1) {
    for (let i = 11; i >= 0; i -= 1) {
      box.history(true);
      assert.deepEqual(box.seen(), before[i], `undo of step ${i}`);
    }
    for (let i = 0; i < 12; i += 1) {
      box.history(false);
      assert.deepEqual(box.seen(), after[i], `redo of step ${i}`);
    }
  }
});

test('a step after some undos starts from what the box shows', () => {
  const box = boxOf(lines(3));
  const states = [box.seen().html];
  for (let i = 0; i < 3; i += 1) {
    box.pick(i, 0);
    box.steps.press(mark(box, i));
    states.push(box.seen().html);
  }
  box.history(true);
  box.history(true);
  assert.equal(box.seen().html, states[1]);
  box.steps.press(mark(box, 2));
  const now = box.seen().html;
  box.history(true);
  assert.equal(box.seen().html, states[1]);
  box.history(false);
  assert.equal(box.seen().html, now);
  box.history(true);
  box.history(true);
  assert.equal(box.seen().html, states[0]);
});

test('a press that changes nothing puts the box back and is no step', () => {
  const box = boxOf(lines(2));
  box.pick(0, 0);
  box.steps.press(mark(box, 0));
  const was = box.seen();
  const words = box.root.children[1]!.all.find((node) => node.nodeType === 3) as unknown as Text;
  assert.equal(
    box.steps.press(() => {
      words.data = 'other';
      return false;
    }),
    false
  );
  assert.deepEqual(box.seen(), was);
  box.history(true);
  assert.equal(box.root.innerHTML, lines(2));
});
