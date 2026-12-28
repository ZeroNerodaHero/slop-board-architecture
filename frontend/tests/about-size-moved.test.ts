import assert from 'node:assert/strict';
import { test } from 'node:test';

import { engine } from './fake-editor.ts';

const { applySize, selectionSize } = await import('../src/shared-components/about/format.ts');
const { htmlToMarkdown } = await import('../src/infra/about-blocks.ts');

engine.styles = true;

type Size = Parameters<typeof applySize>[1];

function boxOf(html: string) {
  document.body.innerHTML = `<div>${html}</div>`;
  const root = document.body.children[0] as HTMLElement;
  const words = (part: string) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) if (n.data.includes(part)) return [n, n.data.indexOf(part)] as const;
    throw new Error(`no ${part}`);
  };
  return {
    root,
    caret: (part: string) => window.getSelection()!.collapse(...words(part)),
    pick: (from: string, to = from) => {
      const [last, at] = words(to);
      window.getSelection()!.setBaseAndExtent(...words(from), last, at + to.length);
    }
  };
}

const PLAIN = '<p><span data-size="lg">moon ston</span><span style="font-size: 0.875rem;">he end</span></p>';
const BOLD = '<p><span data-size="lg">moon ston</span><strong style="font-size: 14px;">he end</strong></p>';
const COMPOSED = '<p><em>gr日本</em><strong style="font-size: min(1.5em, 8rem);">er tea</strong></p>';
const COLORED = '<p><span data-size="lg">moon</span><span style="font-size: 0.875rem; font-weight: 700;">he end</span></p>';

const WHOLE: [name: string, html: string, size: Size, want: string, md: string][] = [
  ['a large and a plain line', PLAIN, 'lg', '<p><span data-size="lg">moon stonhe end</span></p>', '{lg|moon stonhe end}'],
  ['a large and a plain line, smaller', PLAIN, 'sm', '<p><span data-size="sm">moon stonhe end</span></p>', '{sm|moon stonhe end}'],
  ['a large and a plain line, normal', PLAIN, null, '<p>moon stonhe end</p>', 'moon stonhe end'],
  ['a large and a bold line', BOLD, 'lg', '<p><span data-size="lg">moon ston<strong>he end</strong></span></p>', '{lg|moon ston**he end**}'],
  ['a line and an extra large bold one', COMPOSED, 'lg', '<p><span data-size="lg"><em>gr日本</em><strong>er tea</strong></span></p>', '{lg|*gr日本***er tea**}'],
  ['words that keep another look', COLORED, 'lg', '<p><span data-size="lg">moon<span style="font-weight: 700;">he end</span></span></p>', '{lg|moon**he end**}']
];

for (const [name, html, size, want, md] of WHOLE)
  test(`a size over ${name} is the only size left`, () => {
    for (const how of ['caret', 'pick'] as const) {
      const box = boxOf(html);
      if (how === 'caret') box.caret(box.root.textContent!.slice(0, 2));
      else window.getSelection()!.selectAllChildren(box.root);
      assert.ok(applySize(box.root, size));
      assert.equal(box.root.innerHTML, want);
      assert.equal(htmlToMarkdown(box.root.innerHTML), md);
    }
  });

test('words beside the pick keep the size they are drawn in', () => {
  const plain = boxOf(PLAIN);
  plain.pick('end');
  assert.ok(applySize(plain.root, 'xl'));
  assert.equal(plain.root.innerHTML, '<p><span data-size="lg">moon ston</span>he <span data-size="xl">end</span></p>');
  const composed = boxOf(COMPOSED);
  composed.pick('tea');
  assert.ok(applySize(composed.root, '2xl'));
  assert.equal(composed.root.innerHTML, '<p><em>gr日本</em><strong><span data-size="xl">er </span><span data-size="2xl">tea</span></strong></p>');
  const other = boxOf(PLAIN);
  other.pick('moon');
  assert.ok(applySize(other.root, 'xl'));
  assert.equal(other.root.innerHTML, PLAIN.replace('moon ston', 'moon</span><span data-size="lg"> ston').replace('"lg"', '"xl"'));
});

test('the size of picked words is the one they are drawn in', () => {
  const composed = boxOf(COMPOSED);
  composed.pick('tea');
  assert.equal(selectionSize(composed.root), 'xl');
  composed.pick('gr');
  assert.equal(selectionSize(composed.root), null);
  const plain = boxOf(PLAIN);
  plain.pick('he end');
  assert.equal(selectionSize(plain.root), null);
});

test('the elements that stood there are left as they were, for the undo', () => {
  const box = boxOf(COMPOSED);
  const strong = box.root.querySelector('strong')!;
  box.caret('tea');
  assert.ok(applySize(box.root, 'lg'));
  assert.notEqual(box.root.querySelector('strong'), strong);
  assert.equal(strong.getAttribute('style'), 'font-size: min(1.5em, 8rem);');
});
