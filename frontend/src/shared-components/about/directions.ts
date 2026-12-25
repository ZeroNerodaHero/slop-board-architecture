const RTL = /[\u0590-\u08ff\u200f\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const MIXES = /[\u0590-\u08ff\u200e\u200f\u202a-\u202e\u2066-\u2069\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const SPACE = /[ \t\n\r]/;
const PLAIN = /(?![\u0080-\u00ff])\p{L}/u;
const TILE = /(?=\p{L})(?![\u{18b00}-\u{18cff}\u{1aff0}-\u{1afff}])[\p{Ideographic}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const MARK = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const JOINED_LETTER = /[\u0cbf\u0cc6\u214f\u{110bd}\u{110cd}\u{11a07}\u{11a08}\u{11c3f}\u{13430}-\u{1343f}]/u;
const NEUTRAL = /[\p{Mn}\p{Me}\p{Cf}\p{Cc}\u0606-\u060a\u060c\u060e\u060f\u066a\u06de\u06e9\ufd3e\ufd3f]/u;
const RTL_NUMBER = /[\u0660-\u0669\u{10d30}-\u{10d39}\u0600-\u0605\u066b\u066c\u06dd\u0890\u0891\u08e2\u{10e60}-\u{10e7e}]/u;
const DIGIT =
  /[0-9\u06f0-\u06f9\u00b2\u00b3\u00b9\u2070\u2074-\u2079\u2080-\u2089\u2488-\u249b\uff10-\uff19\u{102e1}-\u{102fb}\u{1d7ce}-\u{1d7ff}\u{1f100}-\u{1f10a}\u{1fbf0}-\u{1fbf9}]/u;
const SIGN_LETTER =
  /[\p{L}\p{Mc}\p{Nl}\u2336-\u237a\u2395\u249c-\u24e9\u26ac\u2800-\u28ff\u{1f110}-\u{1f12e}\u{1f130}-\u{1f169}\u{1f170}-\u{1f1ac}\u{1f1e6}-\u{1f202}\u{1f210}-\u{1f23b}\u{1f240}-\u{1f248}\u{1f250}\u{1f251}]/u;
const SIGN = /[ -\u02ff\u0370-\u0385\u2000-\u2bff\u2e00-\u303f\ufe10-\ufe6f\uff00-\uffff\u{1f000}-\u{1fbff}]/u;
const BLOCKS = 'p,div,li,ul,ol,h2,h3,blockquote';

const ARABIC = /(?=\p{L}|\u061c)[\u0600-\u07bf\u0860-\u08ff\ufb50-\ufdff\ufe70-\ufefc]/u;
const JOINT = /^[,./:\u00a0\u060c\u202f\u2044]$/;
const PLUS = /^[+-]$/;

export const RUN_MOST = 10_000_000;
export const LINE_MOST = 10_000_000;
export const TEXT_TURNS = 3_000;

type Side = '' | 'left' | 'right' | 'digit' | 'number' | 'mark';

function sideOf(c: string, last: Side): Side {
  if (MARK.test(c)) return 'mark';
  if (DIGIT.test(c)) return last === 'left' ? 'left' : 'digit';
  if (RTL.test(c)) return RTL_NUMBER.test(c) ? 'number' : NEUTRAL.test(c) ? '' : 'right';
  if (JOINED_LETTER.test(c)) return 'left';
  if (NEUTRAL.test(c) || (SIGN.test(c) && !SIGN_LETTER.test(c))) return '';
  return 'left';
}

export function withoutMarks(text: string): string {
  return text.replace(MARKS, '');
}

export function switchesOf(line: string): { load: number; turns: number } {
  if (!MIXES.test(line)) return { load: 0, turns: 0 };
  let arabic = false;
  let last: Side = '';
  let before = '';
  let between = '';
  let letters = 0;
  let turns = 0;
  let lineTurns = 0;
  let lineLetters = 0;
  let load = 0;
  const end = () => {
    lineTurns += turns;
    lineLetters += turns * letters;
    load += (turns * letters ** 2) / RUN_MOST;
    last = '';
    between = '';
    letters = 0;
    turns = 0;
  };
  for (const c of line) {
    const space = SPACE.test(c);
    if (space || (TILE.test(c) && PLAIN.test(before)) || (TILE.test(before) && PLAIN.test(c))) end();
    before = c;
    if (space) continue;
    letters += 1;
    const plain = sideOf(c, last);
    const side = plain === 'digit' && arabic ? 'number' : plain;
    if (side === '') {
      if (between.length < 2) between += c;
      continue;
    }
    if (last !== '' && (side !== last || side === 'mark')) turns += 1;
    else if ((side === 'digit' || side === 'number') && between !== '' && !JOINT.test(between) && !(side === 'digit' && PLUS.test(between))) turns += 2;
    if (side === 'left' || side === 'right' || side === 'mark') arabic = ARABIC.test(c);
    last = side;
    between = '';
  }
  end();
  return { load: load + (lineTurns * lineLetters) / LINE_MOST + lineTurns / TEXT_TURNS, turns: lineTurns };
}

export const loadOf = (line: string): number => switchesOf(line).load;

export function tangled(loads: readonly number[]): number[] {
  const order = loads.map((_, i) => i).sort((a, b) => loads[a]! - loads[b]!);
  let sum = 0;
  const first = order.findIndex((i) => (sum += loads[i]!) > 1);
  return first < 0 ? [] : order.slice(first);
}

export function untangle(root: Element): void {
  if (!MIXES.test(root.textContent ?? '')) return;
  const loads = new Map<Element, number>();
  let owner = root;
  let line = '';
  const end = (next: Element) => {
    const load = loadOf(line);
    if (load) loads.set(owner, load + (loads.get(owner) ?? 0));
    owner = next;
    line = '';
  };
  const walk = (el: Element, block: Element) => {
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) line += node.textContent ?? '';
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
  const blocks = [...loads.keys()];
  for (const i of tangled([...loads.values()])) {
    const block = blocks[i]!;
    block.setAttribute('data-typed', '');
    const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let text = texts.nextNode(); text; text = texts.nextNode()) text.nodeValue = withoutMarks(text.nodeValue ?? '');
  }
}
