const CLOSERS = /(?:<\/[a-z0-9]+>)*$/;
const OPENERS = /^(?:<(?!br\b)[a-z][^>]*>)*/;
const TAG = /<(\/?)([a-z][a-z0-9]*)[^>]*>/g;

function openAt(html: string): string[] {
  const open: string[] = [];
  for (const [all, end, name] of html.matchAll(TAG)) {
    if (end) open.pop();
    else if (name !== 'br') open.push(all);
  }
  return open;
}

const TWINS: Record<string, string> = { b: 'strong', i: 'em', strike: 's', del: 's' };

function oneName(html: string): string {
  return html.replace(/<(\/?)(b|i|strike|del)(?=[ >])/g, (_, end: string, name: string) => `<${end}${TWINS[name]}`);
}

const kindOf = (opener: string) => opener.replace(/ style="[^"]*"/, '');

const isEmpty = (html: string) => !html.replace(/<(?!br\b)[^>]*>|<br>(?=(?:<\/[a-z0-9]+>)*$)|\u200b/g, '');

export function joinedLine(before: string, after: string): string {
  const head = oneName(before);
  const tail = oneName(after);
  if (isEmpty(head)) return tail;
  if (isEmpty(tail)) return head;
  const first = head.replace(/<br>(?=(?:<\/[a-z0-9]+>)*$)/, '');
  const words = first.replace(CLOSERS, '');
  const open = openAt(words);
  const next = OPENERS.exec(tail)?.[0].match(/<[^>]*>/g) ?? [];
  let same = 0;
  while (same < open.length && same < next.length && kindOf(open[same] ?? '') === kindOf(next[same] ?? '')) same += 1;
  const closed = first.slice(words.length).match(/<[^>]*>/g) ?? [];
  return words + closed.slice(0, closed.length - same).join('') + tail.slice(next.slice(0, same).join('').length);
}

export type Split = { first: string; second: string; whole: string; after: number };

export function keepSplit(splits: Split[], made: Split) {
  const known = splits.findIndex((s) => s.first === made.first && s.second === made.second && s.whole === made.whole && s.after === made.after);
  if (known >= 0) splits.splice(known, 1);
  splits.push(made);
}

const unspaced = (run: string) => run.replace(/(<[^>]*>)|[ \n]/g, '$1');

function lastRun(html: string): number {
  let at = html.length;
  while (at > 0) {
    const end = html[at - 1];
    const open = end === '>' ? html.lastIndexOf('<', at - 1) : -1;
    if (end !== ' ' && end !== '\n' && open < 0) break;
    at = open < 0 ? at - 1 : open;
  }
  return at;
}

export function drawnLine(html: string): string {
  const line = html.replace(/^(?:<[^>]*>|[ \n])+/, unspaced);
  const at = lastRun(line);
  return line.slice(0, at) + unspaced(line.slice(at));
}

const textOf = (html: string) => html.replace(/<[^>]*>/g, '');

const hasWords = (text: string) => /\S/.test(text.replace(/&nbsp;|\u200b/g, ''));

function sizedWords(html: string): boolean {
  let at = 0;
  for (const { 0: tag, index } of html.matchAll(TAG)) {
    if (hasWords(html.slice(at, index)) && openAt(html.slice(0, at)).some((el) => el.includes('data-size'))) return true;
    at = index + tag.length;
  }
  return false;
}

const EMPTY = /<([a-z][a-z0-9]*)(?=[ >])[^>]*><\/\1>/g;

function typedAfter(before: string, typed: string, after: string): string {
  const words = before.replace(CLOSERS, '');
  const ends = before.slice(words.length);
  const open = openAt(words);
  const link = open.find((el) => el.startsWith('<a '));
  const text = typed.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/ $/, '&nbsp;');
  if (!link || (OPENERS.exec(after)?.[0] ?? '').includes(link)) return words + text + ends;
  const marks = open.filter((el) => el !== link);
  return words + ends + marks.join('') + text + ends.replace('</a>', '');
}

const EMPTY_START = /^(?:<[^>]*>)*<\//;

const openEnd = (html: string) => openAt(oneName(html).replace(CLOSERS, '')).map(kindOf);

const openStart = (html: string) => (OPENERS.exec(oneName(html))?.[0].match(/<[^>]*>/g) ?? []).map(kindOf);

export function pickedLine(before: string, after: string, typed: string, soft = false): string | null {
  if (!soft && sizedWords(after)) return composedLine(before, after, typed);
  if (!typed || before.replace(CLOSERS, '').endsWith('>')) return null;
  const next = openStart(after);
  const shared = openEnd(before).filter((el) => next.includes(el));
  if (shared.some((el) => el.startsWith('<a '))) return typed.endsWith(' ') || EMPTY_START.test(after) ? null : composedLine(before, after, typed);
  return soft && shared.length ? typedAfter(before, typed, after) + after : null;
}

export function composedLine(before: string, after: string, typed: string): string {
  let head = typed ? typedAfter(before, typed, after) : before;
  for (let last = ''; last !== head;) {
    last = head;
    head = head.replace(EMPTY, '');
  }
  return joinedLine(head, /(?:^|[ \n])$/.test(textOf(head.replaceAll('<br>', '\n'))) ? after.replace(/^((?:<[^>]*>)*) /, '$1&nbsp;') : after);
}

export function seenHtml(html: string): string {
  if (!/ style=|<span>/.test(html)) return html;
  const open: boolean[] = [];
  return html
    .replace(/ style="([^"]*)"/g, (_, css: string) => {
      const kept = css.replace(/(^|;)\s*font-size:[^;]*/g, '').replace(/^[;\s]+|[;\s]+$/g, '');
      return kept ? ` style="${kept};"` : '';
    })
    .replace(/<span\b[^>]*>|<\/span>/g, (tag) => {
      if (tag !== '</span>') open.push(tag === '<span>');
      return tag === '<span>' || (tag === '</span>' && open.pop()) ? '' : tag;
    });
}

export const rowsOf = (html: string) =>
  textOf(html.replace(/<br\b[^>]*>|<\/(?:p|div|li|h[1-6]|blockquote)>/g, '\n'))
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');

export const dropsSpace = ({ first, second, whole }: Split) => rowsOf(whole) === `${rowsOf(first)} ${rowsOf(second)}`;

export const sameWords = (split: Split, first: string, second: string) => rowsOf(split.first) === rowsOf(first) && rowsOf(split.second).trimStart() === rowsOf(second).trimStart();

export type Composed = { first: string; words: string };

export function isHalfComposed(done: string, now: string, composed: readonly Composed[]): boolean {
  if (!composed.length) return false;
  const [whole, left] = [rowsOf(done), rowsOf(now)];
  let same = 0;
  while (same < whole.length && whole[same] === left[same]) same += 1;
  return composed.some(({ first, words }) => {
    if (left.length - whole.length !== first.length - words.length) return false;
    for (let at = same; at >= Math.max(0, same - words.length); at -= 1)
      if (whole.startsWith(words, at) && left.startsWith(first, at) && whole.slice(at + words.length) === left.slice(at + first.length)) return true;
    return false;
  });
}
