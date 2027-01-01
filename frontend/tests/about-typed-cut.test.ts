import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { box, drawn, html, open } from './fake-editor.ts';

const { placesIn, squeezed } = await import('../src/shared-components/about/tail-room.ts');
const { cutRules, linesChanged, noMemory } = await import('../src/shared-components/about/typed-cut-words.ts');

type Known = Parameters<typeof cutRules>[1];

const APART = '{font-variant-ligatures:none}';
const look = (known: Known = new Map(), memory = noMemory()) => cutRules(Object.assign(box(), { id: 'box' }) as unknown as HTMLElement, known, memory);
let measured: string[] = [];
const breaks = (...words: string[]) => {
  measured = [];
  drawn.linesOf = (word) => {
    measured.push(word);
    return words.includes(word) ? 2 : 1;
  };
};

afterEach(() => (drawn.linesOf = () => 1));

test('words that stay on one line get no rule', () => {
  open('an otter off the cliff');
  assert.equal(look(), '');
});

test('only the line with the broken word has its letters apart, and the box stays as it was', () => {
  open('an otter\n\notterpuff');
  const before = html();
  breaks('otterpuff');
  assert.equal(look(), `#box>:nth-child(2)${APART}`);
  assert.equal(html(), before);
});

test('lines after each other share one rule', () => {
  open('otterpuff\n\notterpuff\n\notterpuff\n\nmoss\n\notterpuff');
  breaks('otterpuff');
  assert.equal(look(), `#box>:nth-child(n+1):nth-child(-n+3),#box>:nth-child(5)${APART}`);
});

test('a broken bold word leaves the rest of its line joined', () => {
  open('an otter **otterpuff**');
  breaks('otterpuff');
  assert.equal(look(), `#box>:nth-child(1)>:nth-child(1)${APART}`);
});

test('a bold word in a line with a broken word stays joined', () => {
  open('otterpuff **otter**');
  breaks('otterpuff');
  assert.equal(look(), `#box>:nth-child(1) *{font-variant-ligatures:normal}#box>:nth-child(1)${APART}`);
});

test('a word the browser keeps in two texts is one word', () => {
  open('otterpuff');
  box().children[0]!.replaceChildren(document.createTextNode('ot') as never, document.createTextNode('terpuff') as never);
  breaks('otterpuff');
  assert.equal(look(), `#box>:nth-child(1)${APART}`);
});

test('a broken word without a joined pair gets no rule', () => {
  open('mossriver');
  breaks('mossriver');
  assert.equal(look(), '');
});

test('only a line that changed is measured again', () => {
  open('otterpuff\n\nan otter\n\nmoss');
  const known: Known = new Map();
  breaks('otterpuff', 'fluff');
  look(known);
  assert.deepEqual(measured, ['otterpuff', 'otter']);
  breaks('otterpuff', 'fluff');
  look(known);
  assert.deepEqual(measured, []);
  box().children[2]!.replaceChildren(document.createTextNode('fluff') as never);
  assert.equal(look(known), `#box>:nth-child(1),#box>:nth-child(3)${APART}`);
  assert.deepEqual(measured, ['fluff']);
});

test('lines that are alike are measured once, and written again they are not measured', () => {
  open('otterpuff\n\nan otter\n\notterpuff\n\n**otterpuff** moss');
  const memory = noMemory();
  breaks('otterpuff');
  const rules = look(new Map(), memory);
  assert.equal(rules, `#box>:nth-child(1),#box>:nth-child(3),#box>:nth-child(4)>:nth-child(1)${APART}`);
  assert.deepEqual(measured, ['otterpuff', 'otter', 'otterpuff']);
  open('an otter\n\notterpuff\n\nfluff\n\n**otterpuff** moss');
  breaks('otterpuff', 'fluff');
  assert.equal(look(new Map(), memory), `#box>:nth-child(n+2):nth-child(-n+3),#box>:nth-child(4)>:nth-child(1)${APART}`);
  assert.deepEqual(measured, ['fluff']);
});

test('a long line asks few places after one more letter', () => {
  const words = Array.from({ length: 1000 }, () => 'otterpuff');
  open(words.join(' '));
  const known: Known = new Map();
  breaks('otterpuff');
  look(known);
  box().children[0]!.replaceChildren(document.createTextNode(`${words.join(' ')}s`) as never);
  breaks('otterpuff');
  assert.equal(look(known), `#box>:nth-child(1)${APART}`);
  assert.ok(measured.length < 20, `${measured.length} places asked`);
});

test('the places of the words are found in one pass over the texts', () => {
  let read = 0;
  const texts = Array.from({ length: 400 }, () => ({
    get length() {
      read += 1;
      return 4;
    }
  })) as unknown as Text[];
  const place = placesIn(texts);
  for (let word = 0; word < 400; word++) {
    const [first, from] = place(word * 4 + 1);
    const [last, to] = place(word * 4 + 4);
    assert.deepEqual([texts.indexOf(first), from, texts.indexOf(last), to], [word, 1, word, 4]);
  }
  assert.ok(read < 400 * 10, `${read} looks at 400 texts`);
  for (let word = 399; word >= 0; word--) {
    const [first, from] = place(word * 4 + 1);
    assert.deepEqual([texts.indexOf(first), from], [word, 1]);
  }
  assert.ok(read < 400 * 20, `${read} looks at 400 texts going back`);
});

test('a line that is too wide gets narrower spaces, and narrower letters only where the spaces cannot give enough', () => {
  assert.equal(squeezed('puff fine', 0.04, 14, 3.5), '');
  assert.equal(squeezed('puff fine', 0.8, 14, 3.5), 'word-spacing:-0.8px');
  assert.equal(squeezed('puff fine', 0.95, 14, 3.5), 'word-spacing:-0.8px;letter-spacing:-0.05px');
  assert.equal(squeezed('puff fine', 1.48, 14, 3.5), 'word-spacing:-0.75px;letter-spacing:-0.1px');
  assert.equal(squeezed('puff of it', 1.48, 14, 3.5), 'word-spacing:-0.75px');
  assert.equal(squeezed('puff of', 2.8, 14, 3.5), 'word-spacing:-0.5px;letter-spacing:-0.35px');
  assert.equal(squeezed('terpuff', 0.9, 14, 0), '');
  assert.equal(squeezed('terpuff', 1.4, 14, 0), 'letter-spacing:-0.2px');
});

test('a space keeps three quarters of its own width, with what the letters give counted in', () => {
  assert.equal(squeezed('puff fine', 1.48, 14, 2.8), 'word-spacing:-0.6px;letter-spacing:-0.1px');
  for (const space of [2.8, 3.5, 8.4])
    for (let over = 0.1; over < 12; over += 0.1) {
      const rule = squeezed('puff of it', over, 14, space);
      const less = [...rule.matchAll(/-spacing:-([\d.]+)px/g)].reduce((sum, [, px]) => sum + Number(px), 0);
      assert.ok(less <= space / 4 + 0.001, `${rule} from a space of ${space}`);
      assert.ok(Number(/letter-spacing:-([\d.]+)/.exec(rule)?.[1] ?? 0) <= 14 * 0.05 + 0.001, rule);
    }
  assert.equal(squeezed('puff of', 6, 14, 3.5), '');
});

test('a wide space that could give more leaves it to the letters while they can', () => {
  assert.equal(squeezed('puff fine', 1.8, 14, 8.65), 'word-spacing:-1.8px');
  assert.equal(squeezed('puff fine', 2, 14, 8.65), 'letter-spacing:-0.25px');
  assert.equal(squeezed('puff fine', 2.5, 14, 8.65), 'word-spacing:-2.1px;letter-spacing:-0.05px');
  assert.equal(squeezed('f it', 4, 14, 8.65), 'word-spacing:-1.5px;letter-spacing:-0.65px');
});

test('letters are never pushed over each other', () => {
  assert.equal(squeezed('Welm', 14, 14, 0), '');
  assert.equal(squeezed('W elm', 32, 14, 3.5), '');
  assert.equal(squeezed('elm', 2.4, 14, 0), '');
  assert.equal(squeezed('elm', 1.2, 14, 0), 'letter-spacing:-0.4px');
});

test('a size or a gap written onto a line, its words or its quote asks for that line again, and the same value does not', () => {
  const line = (style: string | null, inside: object[] = []) => {
    const el = { getAttribute: () => style, closest: () => null as object | null, querySelectorAll: () => inside };
    return el;
  };
  const write = (target: object, oldValue: string | null, attributeName = 'style') => ({ type: 'attributes', target, oldValue, attributeName }) as unknown as MutationRecord;
  const changed = (...records: MutationRecord[]) => [...linesChanged(records, edge as unknown as Element)] as unknown[];
  const edge = { contains: () => true };
  const heading = line('font-size: 20px');
  heading.closest = () => heading;
  const words = line('font-size: 20px');
  words.closest = () => heading;
  const quote = line('--gap: 4px', [heading]);
  assert.deepEqual(changed(write(heading, null)), [heading]);
  assert.deepEqual(changed(write(words, 'font-size: 28px')), [heading]);
  assert.deepEqual(changed(write(quote, '--gap: 8px')), [edge, heading]);
  assert.deepEqual(changed(write(words, 'font-size: 20px')), []);
  assert.deepEqual(changed(write(words, 'font-size: 20px'), write(words, '')), []);
  assert.deepEqual(changed(write(line(''), null)), []);
  assert.deepEqual(changed(write(edge, 'width: 20px')), []);
});
