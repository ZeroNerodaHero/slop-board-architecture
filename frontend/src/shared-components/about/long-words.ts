export const RUN_MAX = 2_048;
const PIECE = 20;

const RUNS = new RegExp(
  `([^ \\t\\n\\p{Ideographic}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}]{${RUN_MAX + 1},})`,
  'u'
);

const MARKS = '(?:[\\p{M}\\p{EMod}\\u{e0020}-\\u{e007f}]|\\u200d[^]?)*';
const LINKS = '[\\u094d\\u09cd\\u0a4d\\u0acd\\u0b4d\\u0bcd\\u0c4d\\u0ccd\\u0d4d\\u0dca\\u1a60\\u1b44\\ua9c0]';
const CONJUNCT = `(?:(?<=${LINKS})\\p{L}${MARKS}){0,6}`;
const LAM_ALEF = `(?:(?<=\\u0644\\p{M}*)[\\u0622\\u0623\\u0625\\u0627\\u0671-\\u0673\\u0675]${MARKS})?`;
const PIECES = new RegExp(`(?:(?:\\p{RI}{2}|[^])${MARKS}${CONJUNCT}${LAM_ALEF}){1,${PIECE}}`, 'gu');

const BLINK = typeof navigator !== 'undefined' && 'userAgentData' in navigator;

export const CUT = '[&_[data-cut]]:[font-variant-ligatures:none]';

export const hasLongRun = (text: string) => text.length > RUN_MAX && RUNS.test(text);

export function textRuns(text: string, slow = BLINK): (string | string[])[] {
  if (!slow || text.length <= RUN_MAX) return [text];
  return text
    .split(RUNS)
    .map((run, i): string | string[] => (i % 2 === 1 ? [...(run.match(PIECES) ?? [])] : run))
    .filter((run) => run !== '');
}

export function splitLongWords(root: HTMLElement): void {
  if (!BLINK) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let node = walk.nextNode(); node; node = walk.nextNode()) texts.push(node as Text);
  for (const text of texts) {
    const runs = textRuns(text.data);
    if (runs.every((run) => typeof run === 'string')) continue;
    text.replaceWith(
      ...runs.map((run) => {
        if (typeof run === 'string') return run;
        const cut = document.createElement('span');
        cut.dataset.cut = '';
        cut.append(...run);
        return cut;
      })
    );
  }
}
