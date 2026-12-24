const RTL = /[\u0590-\u08ff\u200f\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const MIXES = /[\u0590-\u08ff\u200e\u200f\u202a-\u202e\u2066-\u2069\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const SPACE = /[ \t\n\r]/;
const PLAIN = /\p{L}/u;
const TILE = /(?=\p{L})[\p{Ideographic}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const MARK = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const JOINED_LETTER = /[\u0cbf\u0cc6\u214f\u{110bd}\u{110cd}\u{11a07}\u{11a08}\u{11c3f}\u{13430}-\u{1343f}]/u;
const COMBINES = /[\p{Mn}\p{Me}\p{Cf}\p{Cc}\u060c]/u;
const RTL_NUMBER = /[\p{Nd}\u0600-\u0605\u066b\u066c\u06dd\u0890\u0891\u08e2\u{10e60}-\u{10e7e}]/u;
const NUMBER =
  /[0-9\u00b2\u00b3\u00b9\u2070\u2074-\u2079\u2080-\u2089\u2488-\u249b\uff10-\uff19\u{102e1}-\u{102fb}\u{1d7ce}-\u{1d7ff}\u{1f100}-\u{1f10a}\u{1fbf0}-\u{1fbf9}]/u;
const SIGN_LETTER =
  /[\p{L}\p{Mc}\p{Nl}\u2336-\u237a\u2395\u249c-\u24e9\u26ac\u2800-\u28ff\u{1f110}-\u{1f12e}\u{1f130}-\u{1f169}\u{1f170}-\u{1f1ac}\u{1f1e6}-\u{1f202}\u{1f210}-\u{1f23b}\u{1f240}-\u{1f248}\u{1f250}\u{1f251}]/u;
const SIGN = /[\u0000-\u0385\u2000-\u2bff\u2e00-\u303f\ufe00-\ufe6f\uff00-\uffff\u{1f000}-\u{1fbff}]/u;
const BLOCKS = 'p,div,li,ul,ol,h2,h3,blockquote';

export const RUN_MOST = 2_000;
export const RUN_TURNS = 16;
export const LINE_TURNS = 600;
export const LINE_MOST = 10_000;

type Side = '' | 'left' | 'right' | 'number' | 'mark';

function sideOf(c: string, last: Side): Side {
  if (MARK.test(c)) return 'mark';
  if (RTL.test(c)) return RTL_NUMBER.test(c) ? 'number' : COMBINES.test(c) ? '' : 'right';
  if (NUMBER.test(c)) return last === 'left' ? 'left' : 'number';
  if (JOINED_LETTER.test(c)) return 'left';
  if (COMBINES.test(c) || (SIGN.test(c) && !SIGN_LETTER.test(c))) return '';
  return 'left';
}

export function tangled(line: string): boolean {
  if (!MIXES.test(line)) return false;
  let last: Side = '';
  let before = '';
  let letters = 0;
  let turns = 0;
  let lineTurns = 0;
  let lineCost = 0;
  for (const c of line) {
    const space = SPACE.test(c);
    if (space || (TILE.test(c) && PLAIN.test(before)) || (TILE.test(before) && PLAIN.test(c))) {
      lineTurns += turns;
      lineCost += turns * letters;
      last = '';
      letters = 0;
      turns = 0;
    }
    before = c;
    if (space) continue;
    letters += 1;
    const side = sideOf(c, last);
    if (side !== '') {
      if (last !== '' && (side !== last || side === 'mark')) turns += 1;
      last = side;
    }
    const cost = turns * letters;
    if (turns > RUN_TURNS || cost > RUN_MOST || lineTurns + turns > LINE_TURNS || lineCost + cost > LINE_MOST) return true;
  }
  return false;
}

export function untangle(root: Element): void {
  if (!MIXES.test(root.textContent ?? '')) return;
  const found = new Set<Element>();
  const line = { block: root, text: '' };
  const end = (next: Element) => {
    if (tangled(line.text)) found.add(line.block);
    line.block = next;
    line.text = '';
  };
  const walk = (el: Element, block: Element) => {
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) line.text += node.textContent ?? '';
      else if (node instanceof Element) {
        if (node.matches(BLOCKS)) {
          end(node);
          walk(node, node);
          end(block);
        } else if (node.tagName === 'BR') end(block);
        else walk(node, block);
      }
    }
  };
  walk(root, root);
  end(root);
  for (const block of found) {
    block.setAttribute('data-typed', '');
    const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let text = texts.nextNode(); text; text = texts.nextNode()) text.nodeValue = (text.nodeValue ?? '').replace(MARKS, '');
  }
}
