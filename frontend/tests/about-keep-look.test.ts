import assert from 'node:assert/strict';
import { test } from 'node:test';

import { box, fire, open, pick, press, text } from './fake-editor.ts';

const { keepLook, markedLink } = await import('../src/shared-components/about/text-room.ts');

const texts = (node: Node): Node[] => (node.nodeName === '#text' ? [node] : [...node.childNodes].flatMap(texts));

function resets(md: string, on: string[], offset = 0, end = offset, drawn = '', beside = false): number {
  open(md);
  if (drawn) box().innerHTML = drawn;
  const root = box() as unknown as HTMLElement;
  const word = texts(root).at(-1)!;
  const s = window.getSelection()!;
  s.setBaseAndExtent(word, offset, word, end);
  if (beside) s.collapse(root.childNodes[0]!, 2);
  const { queryCommandState } = document;
  const { collapse } = s;
  let count = 0;
  document.queryCommandState = (command) => on.includes(command);
  s.collapse = () => void (count += 1);
  try {
    keepLook(root);
  } finally {
    document.queryCommandState = queryCommandState;
    s.collapse = collapse;
  }
  return count;
}

for (const [md, command] of [
  ['**green**', 'bold'],
  ['*green*', 'italic'],
  ['~~green~~', 'strikeThrough'],
  ['- **green**', 'bold']
] as const) {
  test(`the caret is put back before ${md} when the next letter would lose its look`, () => assert.equal(resets(md, []), 1));
  test(`the caret stays before ${md} when the next letter has its look`, () => assert.equal(resets(md, [command]), 0));
}

test('one missing look of two is enough', () => assert.equal(resets('***green***', ['bold']), 1));
test('a plain word leaves the caret alone', () => assert.equal(resets('green', ['italic']), 0));
test('a caret inside the word is left alone', () => assert.equal(resets('**green**', [], 2), 0));
test('a picked word is left alone', () => assert.equal(resets('**green**', [], 0, 5), 0));

for (const [style, command] of [
  ['font-weight: bold;', 'bold'],
  ['font-style: italic;', 'italic'],
  ['text-decoration: line-through;', 'strikeThrough']
] as const)
  test(`a link with ${style} counts as marked`, () => {
    const drawn = `<p><a href="https://x.example/a" style="${style}">green</a></p>`;
    assert.equal(resets('green', [], 0, 0, drawn), 1);
    assert.equal(resets('green', [command], 0, 0, drawn), 0);
  });

test('a caret beside a marked link after two breaks is put into the link', () => {
  const drawn = '<p><br><br><a href="https://x.example/a" style="font-weight: bold;">green</a></p>';
  assert.equal(resets('green', [], 0, 0, drawn, true), 1);
});

test('a caret beside a break is left alone', () => assert.equal(resets('green', [], 0, 0, '<p><br><a href="https://x.example/a"><b>green</b></a><br><br></p>', true), 0));

test('a break before the word makes the next one a step of its own', () => {
  assert.equal(resets('green', ['bold'], 0, 0, '<p>day<br><b>green</b></p>'), 1);
  assert.equal(resets('green', ['italic'], 0, 0, '<p>day<br>green</p>'), 0);
  assert.equal(resets('green', ['bold'], 0, 0, '<p>day<br></p><p><b>green</b></p>'), 0);
});

const LINK = 'https://x.example/a';

function linkBefore(drawn: string, word: string, offset = 0, end = offset, last = word): boolean {
  open('green');
  box().innerHTML = drawn;
  const root = box() as unknown as HTMLElement;
  const at = texts(root).find((node) => node.textContent === word)!;
  const to = texts(root).find((node) => node.textContent === last)!;
  window.getSelection()!.setBaseAndExtent(at, offset, to, end);
  return markedLink(root) !== null;
}

for (const [what, drawn, word, found, offset = 0] of [
  ['a bold link after a break', `<p>day <br><a href="${LINK}"><strong>green</strong></a></p>`, 'green', true],
  ['an italic link after two breaks', `<p>day<br><br><a href="${LINK}"><em>green</em></a></p>`, 'green', true],
  ['a struck link at a first break in a list', `<ul><li><br><a href="${LINK}"><s>green</s></a></li></ul>`, 'green', true],
  ['a link with one bold word first', `<p>day<br><a href="${LINK}"><strong>green</strong> tea</a></p>`, 'green', true],
  ['a bold link with no break before it', `<p>day <a href="${LINK}"><strong>green</strong></a></p>`, 'green', false],
  ['a bold link with words after the break', `<p>day<br>and <a href="${LINK}"><strong>green</strong></a></p>`, 'green', false],
  ['the middle of a bold link', `<p>day<br><a href="${LINK}"><strong>green</strong></a></p>`, 'green', false, 2],
  ['a second word of a link', `<p>day<br><a href="${LINK}">green<strong>tea</strong></a></p>`, 'tea', false],
  ['a plain link', `<p>day<br><a href="${LINK}">green</a></p>`, 'green', false],
  ['a link inside bold', `<p>day<br><strong><a href="${LINK}">green</a></strong></p>`, 'green', false],
  ['a bold word', '<p>day<br><strong>green</strong></p>', 'green', false]
] as const)
  test(`${what} ${found ? 'needs' : 'does not need'} its address taken off for enter`, () => assert.equal(linkBefore(drawn, word, offset), found));

for (const [what, drawn, found, end, last = 'green'] of [
  ['the first letters of a bold link after a break', `<p>day<br><a href="${LINK}"><strong>green</strong></a></p>`, true, 2],
  ['the first letters of an italic link after a break', `<p>day<br><a href="${LINK}"><em>green</em></a></p>`, true, 2],
  ['the plain first letters of a link with a bold word later', `<p>day<br><a href="${LINK}">green<strong>tea</strong></a></p>`, true, 2],
  ['the bold first word of a link', `<p>day<br><a href="${LINK}"><strong>green</strong>tea</a></p>`, false, 5],
  ['a whole bold link', `<p>day<br><a href="${LINK}"><strong>green</strong></a> tea</p>`, false, 5],
  ['a bold link and the word behind it', `<p>day<br><a href="${LINK}"><strong>green</strong></a>tea</p>`, false, 2, 'tea'],
  ['the first letters of a bold link with no break before it', `<p>day <a href="${LINK}"><strong>green</strong></a></p>`, false, 2],
  ['the first letters of a plain link', `<p>day<br><a href="${LINK}">green</a></p>`, false, 2],
  ['the first letters of a bold word', '<p>day<br><strong>green</strong></p>', false, 2]
] as const)
  test(`enter over ${what} ${found ? 'needs' : 'does not need'} the address taken off`, () => assert.equal(linkBefore(drawn, 'green', 0, end, last), found));

test('enter before a bold link runs without its address and gives it back before the save', () => {
  open(`day [**green**](${LINK}) now`);
  pick([0, 4]);
  press('insertLineBreak');
  const link = box().querySelector('a')!;
  window.getSelection()!.collapse(texts(link as unknown as Node)[0]!, 0);
  const { execCommand } = document;
  const seen: (string | null)[] = [];
  document.execCommand = (...how) => {
    seen.push(link.getAttribute('href'));
    return execCommand.apply(document, how);
  };
  try {
    press('insertParagraph');
  } finally {
    document.execCommand = execCommand;
  }
  assert.deepEqual(seen, [null]);
  assert.equal(box().heard.filter(({ type, capture }) => type === 'input' && capture).length, 0);
  assert.match(text(), /^day\n\n\[\*\*green\*\*\]\(https:\/\/x\.example\/a\) now$/);
});

test('backspace right after that enter keeps the address, also when the engine asks twice', () => {
  open(`day [**green**](${LINK}) now`);
  pick([0, 4]);
  press('insertLineBreak');
  window.getSelection()!.collapse(texts(box().querySelector('a')! as unknown as Node)[0]!, 0);
  const { execCommand } = document;
  document.execCommand = (...how) => {
    document.execCommand = execCommand;
    fire('beforeinput', { inputType: how[0], data: null, getTargetRanges: () => [window.getSelection()!.getRangeAt(0).cloneRange()] });
    return execCommand.apply(document, how);
  };
  try {
    press('insertParagraph');
  } finally {
    document.execCommand = execCommand;
  }
  press('deleteContentBackward');
  assert.equal(text(), `day\n[**green**](${LINK}) now`);
});

for (const chrome of [true, false])
  test(`enter over the first letter of a link with a bold word is ${chrome ? 'made by the editor in chrome' : 'left to safari'}`, (t) => {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator')!;
    t.after(() => Object.defineProperty(globalThis, 'navigator', own));
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: chrome ? 'Chrome' : 'Safari' } });
    open(`day\n[so **green**](${LINK}) now`);
    const [word] = texts(box().querySelector('a')! as unknown as Node);
    window.getSelection()!.setBaseAndExtent(word!, 0, word!, 1);
    assert.equal(press('insertParagraph'), !chrome);
    assert.equal(text(), `day\n\n[o **green**](${LINK}) now`);
  });
