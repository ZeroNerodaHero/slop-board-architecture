export const MD_MAX = 10_000;
export const LINK_MAX = 500;

export function httpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > LINK_MAX) return null;
  try {
    const url = new URL(trimmed);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.username || url.password) return null;
    return url.href.length <= LINK_MAX ? url.href : null;
  } catch {
    return null;
  }
}

export function sitePath(raw: string): string | null {
  const path = raw.trim();
  if (!path.startsWith('/') || path.length > LINK_MAX || path.includes('\\')) return null;
  try {
    const home = 'https://site.invalid';
    const url = new URL(path, home);
    const to = url.pathname + url.search + url.hash;
    return url.origin === home && !to.startsWith('//') && to.length <= LINK_MAX ? to : null;
  } catch {
    return null;
  }
}

function escapeText(c: string): string {
  if (c === '&') return '&amp;';
  if (c === '<') return '&lt;';
  if (c === '>') return '&gt;';
  if (c === '"') return '&quot;';
  return c;
}

export function escapeAll(s: string): string {
  let out = '';
  for (const c of s) out += escapeText(c);
  return out;
}

const PUNCT = '\\`*_{}[]()#+-.!~>|<&"\'';

const DEPTH_MAX = 32;
const PAIRS_MAX = 4;
const STAR = 42;
const SLASH = 92;
const TICK = 96;
const TICKS_MAX = 3;
const OPEN = 123;
const CLOSE = 125;
const PAREN = 40;
const PAREN_END = 41;
const BRACKET_END = 93;
const SPACE = 32;

type Spots = Int32Array;

function spots(s: string, step: (i: number, next: Spots) => number): Spots {
  const out = new Int32Array(s.length + 2).fill(-1);
  for (let i = s.length - 1; i >= 0; i -= 1) out[i] = step(i, out);
  return out;
}

function markSpots(s: string, mark: string): Spots {
  const first = mark.charCodeAt(0);
  const single = mark.length === 1;
  return spots(s, (i, next) => {
    const c = s.charCodeAt(i);
    if (c === SLASH) return next[i + 2]!;
    if (c !== first) return next[i + 1]!;
    const twice = s.charCodeAt(i + 1) === first;
    if (single) return twice ? next[i + 2]! : i;
    return twice ? i : next[i + 1]!;
  });
}

function braceSpots(s: string): Spots {
  return spots(s, (i, next) => {
    const c = s.charCodeAt(i);
    if (c === SLASH) return next[i + 2]!;
    if (c === CLOSE) return i;
    if (c !== OPEN) return next[i + 1]!;
    const inner = next[i + 1]!;
    return inner < 0 ? -1 : next[inner + 1]!;
  });
}

function starSpots(s: string, strong: boolean): Spots {
  const want = strong ? 2 : 1;
  return spots(s, (i, next) => {
    const c = s.charCodeAt(i);
    if (c === SLASH) return next[i + 2]!;
    if (c !== STAR) return next[i + 1]!;
    const n = starRun(s, i);
    if (n === 3) return (i << 2) | 2;
    if (n === want) return i << 2;
    const after = next[i + n]!;
    return after < 0 ? -1 : after ^ 1;
  });
}

interface Outer {
  scan: Scan;
  at: number;
}

interface Scan {
  s: string;
  links: boolean;
  site: boolean;
  depth: number;
  outer: Outer | null;
  spots: Map<string, Spots>;
  word: number;
  sign: number;
}

function spotAt(scan: Scan, i: number, key: string, make: (s: string) => Spots): number {
  let found = scan.spots.get(key);
  if (!found) scan.spots.set(key, (found = make(scan.s)));
  return found[i]!;
}

function findClose(scan: Scan, from: number, mark: string): number {
  return spotAt(scan, from, mark, (s) => markSpots(s, mark));
}

function innerHtml(scan: Scan, from: number, to: number, links = scan.links, at = from): string {
  return marked(newScan(scan.s.slice(from, to), links, scan.site, scan.depth + 1, { scan, at }));
}

const WORD = /[\p{L}\p{N}]/u;
const isWord = (c: string | undefined) => c !== undefined && WORD.test(c);

const MARKS: readonly [string, string][] = [
  ['__', 'u'],
  ['~~', 's'],
  ['_', 'em']
];

function starRun(s: string, i: number): number {
  let n = 0;
  while (n < 3 && s.charCodeAt(i + n) === STAR) n += 1;
  return n;
}

function starClose(scan: Scan, from: number, strong: boolean): [number, boolean] | null {
  const found = spotAt(scan, from, strong ? '**' : '*', (s) => starSpots(s, strong));
  if (found < 0) return null;
  const i = found >> 2;
  const other = (found & 1) !== 0;
  if (!(found & 2)) return [i, !other];
  return [other ? i + (strong ? 1 : 2) : i, true];
}

function padded(inner: string): boolean {
  return !inner || /^\s/u.test(inner) || inner.trimEnd().length < inner.length;
}

interface StarSpan {
  strong: boolean;
  end: number;
  even: boolean;
}

function starSpan(scan: Scan, i: number, strong: boolean): StarSpan | null {
  const start = i + (strong ? 2 : 1);
  const hit = starClose(scan, start, strong);
  if (!hit || padded(scan.s.slice(start, hit[0]))) return null;
  return { strong, end: hit[0], even: hit[1] };
}

function stars(scan: Scan, i: number): [string, number] | null {
  const n = starRun(scan.s, i);
  let pick: StarSpan | null = null;
  for (const strong of n === 3 ? [true, false] : [n === 2]) {
    const hit = starSpan(scan, i, strong);
    if (hit?.even) {
      pick = hit;
      break;
    }
    pick ??= hit;
  }
  if (!pick) return null;
  const [tag, len] = pick.strong ? ['strong', 2] : ['em', 1];
  return [`<${tag}>${innerHtml(scan, i + len, pick.end)}</${tag}>`, pick.end + len];
}

function emphasis(scan: Scan, i: number): [string, number] | null {
  const { s } = scan;
  if (s[i] === '*') return stars(scan, i);
  for (const [mark, tag] of MARKS) {
    if (!s.startsWith(mark, i)) continue;
    const start = i + mark.length;
    if (mark === '_' && isWord(s[i - 1])) return null;
    const end = findClose(scan, start, mark);
    if (end < 0 || padded(s.slice(start, end))) return null;
    const after = end + mark.length;
    if (mark === '_' && isWord(s[after])) return null;
    return [`<${tag}>${innerHtml(scan, start, end)}</${tag}>`, after];
  }
  return null;
}

export const TEXT_SIZES = ['xs', 'sm', 'lg', 'xl', '2xl'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const SIZE_LEVELS = ['xs', 'sm', '', 'lg', 'xl', '2xl'] as const;
export const SIZE_BASE = SIZE_LEVELS.indexOf('');
export const SPANS_MAX = 200;

export const SIZE_WORDS = ['xs', 'sm', 'md', 'lg', 'xl', '2xl'] as const;

export function textSize(raw: string | null | undefined): TextSize | null {
  return TEXT_SIZES.find((s) => s === raw) ?? null;
}

export function sizeLevel(size: TextSize | null): number {
  return size ? SIZE_LEVELS.indexOf(size) : SIZE_BASE;
}

export function levelSize(level: number): TextSize | null {
  return textSize(SIZE_LEVELS[Math.min(SIZE_LEVELS.length - 1, Math.max(0, Math.round(level)))]);
}

export function sameSize(sizes: readonly (TextSize | null)[]): TextSize | null {
  const first = sizes[0] ?? null;
  return sizes.every((s) => s === first) ? first : null;
}

function sizeHead(s: string): TextSize | null {
  return TEXT_SIZES.find((size) => s.startsWith(`${size}|`)) ?? null;
}

function sized(scan: Scan, i: number): [string, number] | null {
  const { s } = scan;
  const size = sizeHead(s.slice(i + 1, i + 5));
  if (!size) return null;
  const start = i + size.length + 2;
  const end = spotAt(scan, start, '}', braceSpots);
  if (end < 0 || !s.slice(start, end).trim()) return null;
  return [`<span data-size="${size}">${innerHtml(scan, start, end, scan.links, i)}</span>`, end + 1];
}

function parenSpots(s: string): Spots {
  return spots(s, (i, next) => (s.charCodeAt(i) === PAREN_END ? i : next[i + 1]!));
}

function pairSpots(s: string): Spots {
  return spots(s, (i, next) => {
    const c = s.charCodeAt(i);
    if (c === PAREN_END) return i;
    if (c <= SPACE) return -1;
    if (c !== PAREN) return next[i + 1]!;
    const inner = next[i + 1]!;
    return inner < 0 ? -1 : next[inner + 1]!;
  });
}

function openedSpots(scan: Scan, opens: string, before: number): Spots {
  const { s } = scan;
  const typed = TYPED_OPENS.includes(opens);
  const closes = [...PARTNERS.keys()].filter((c) => PARTNERS.get(c)?.includes(opens)).join('');
  const least = closes === QUOTE_PAIRS[opens] ? -Infinity : 0;
  const [first, second] = [closes.charCodeAt(0), closes.charCodeAt(1)];
  const open = opens.charCodeAt(0);
  const beside = (i: number) => typed || !/\s/u.test(s[i] ?? ' ');
  const out = new Int32Array(s.length + 1).fill(before);
  let close = -1;
  let outside = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    const now = out[i]!;
    if (c === PAREN && i > close && s.charCodeAt(i - 1) === BRACKET_END) {
      close = targetEnd(scan, i + 1);
      outside = now;
    }
    if (i === close) out[i + 1] = outside;
    else if (c === open && beside(i + 1)) out[i + 1] = now + 1;
    else if ((c === first || c === second) && beside(i - 1)) out[i + 1] = Math.max(least, now - 1);
    else out[i + 1] = now;
  }
  return out;
}

function openedAt(scan: Scan, i: number, opens: string): number {
  return spotAt(scan, i, opens, () => openedSpots(scan, opens, scan.outer ? openedAt(scan.outer.scan, scan.outer.at, opens) : 0));
}

const TYPED_PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
const QUOTE_PAIRS: Record<string, string> = {
  '”': '“„',
  '“': '„',
  '’': '‘‚',
  '‘': '‚',
  '»': '«',
  '«': '»',
  '›': '‹',
  '‹': '›',
  '」': '「',
  '』': '『',
  '】': '【',
  '》': '《',
  '〉': '〈',
  '）': '（',
  '］': '［',
  '｝': '｛'
};
const TYPED_OPENS = '([{';
const QUOTE_OPENS = Object.values(QUOTE_PAIRS).join('');
const ENDS = '…。、，．！？：；';
const PARTNERS = new Map([...[...TYPED_OPENS, ...QUOTE_OPENS, ...ENDS].map((c): [string, string] => [c, '']), ...Object.entries({ ...TYPED_PAIRS, ...QUOTE_PAIRS })]);
const PLAIN = Array.from({ length: 128 }, (_, code) => !PARTNERS.has(String.fromCharCode(code)));
const SIGN = new RegExp(`[${[...PARTNERS.keys()].map((c) => `\\${c}`).join('')}]`);

function signAt(scan: Scan, i: number): number {
  if (i > scan.sign) {
    const next = scan.s.slice(i).search(SIGN);
    scan.sign = next < 0 ? scan.s.length : i + next;
  }
  return scan.sign;
}

function addressStop(scan: Scan, i: number): number {
  const { s } = scan;
  const word = wordAt(scan, i);
  if (scan.site) return word;
  const last = Math.min(word, i + LINK_MAX + 1);
  const open: { sign: string; stop: number }[] = [];
  let stop = word;
  let idle = true;
  let shut = '';
  for (let at = signAt(scan, i); at < last && stop === word && open.length < PAIRS_MAX; at += 1) {
    if (PLAIN[s.charCodeAt(at)]) continue;
    const c = s[at] ?? '';
    const partners = PARTNERS.get(c);
    if (partners === undefined) continue;
    let from = partners ? open.length - 1 : -1;
    while (from >= 0 && !partners.includes(open[from]!.sign)) from -= 1;
    const skipped: boolean = idle;
    idle = false;
    if (from >= 0 && !(c in QUOTE_PAIRS && open[from]!.stop === at - 1)) {
      open.length = from;
      continue;
    }
    const either = QUOTE_OPENS.includes(c);
    const typed = c in TYPED_PAIRS;
    const asked = shut.includes(partners) ? '' : partners;
    shut += asked;
    if (asked && [...asked].some((opens) => openedAt(scan, i, opens) > 0)) stop = at;
    else if (typed) {
      if (skipped) scan.sign = at + 1;
      idle = skipped;
    } else if (TYPED_OPENS.includes(c)) open.push({ sign: c, stop: word });
    else if (either) open.push({ sign: c, stop: at });
    else if (!open.length) stop = at;
    else open[open.length - 1]!.stop = Math.min(open[open.length - 1]!.stop, at);
  }
  stop = open.reduce((least, sign) => Math.min(least, sign.stop), stop);
  if (stop < word && (s[stop] ?? '') in TYPED_PAIRS) while (s[stop - 1] === '\\') stop -= 1;
  return stop;
}

function addressEnd(scan: Scan, from: number): number {
  const first = spotAt(scan, from, ')', parenSpots);
  let end = first;
  for (let i = scan.s.indexOf('(', from); i >= 0 && i < first; i = scan.s.indexOf('(', i + 1)) {
    end = spotAt(scan, end + 1, '()', pairSpots);
    if (end < 0) return first;
  }
  return end;
}

function addressSpots(s: string): Spots {
  let close = s.length;
  let space = s.length;
  let colon = s.length;
  let semi = s.length;
  let sign = s.length;
  return spots(s, (i, next) => {
    const c = s[i] ?? '';
    if (c === ')') close = i;
    else if (c === ' ') space = i;
    else if (c === ':') colon = i;
    else if (c === ';') semi = i;
    else if (c === '&') sign = semi;
    if (' \t\n\r\f'.includes(c)) return next[i + 1]!;
    if (c === '/') return i;
    if (c === ')' || (c >= '0' && c <= '9')) return -1;
    const end = Math.min(close, space);
    return (colon > i && colon + 1 < end) || sign < end ? i : -1;
  });
}

function targetEnd(scan: Scan, from: number): number {
  return scan.site || spotAt(scan, from, 'address', addressSpots) >= 0 ? addressEnd(scan, from) : -1;
}

export interface Bracket {
  close: number;
  end: number;
  href: string | null;
}

function addressBehind(scan: Scan, close: number): Bracket | null {
  const { s } = scan;
  if (close < 0 || s[close + 1] !== '(') return null;
  const end = targetEnd(scan, close + 2);
  if (end < 0) return null;
  const target = s.slice(close + 2, end).trim();
  return { close, end, href: scan.links ? (httpUrl(target) ?? (scan.site ? sitePath(target) : null)) : null };
}

const bracketAt = (scan: Scan, i: number) => addressBehind(scan, findClose(scan, i + 1, ']'));

function bracketLink(scan: Scan, i: number): [string, number] | null {
  const found = bracketAt(scan, i);
  if (!found) return null;
  const { close, end, href } = found;
  const label = innerHtml(scan, i + 1, close, false);
  if (!href) return [label, end + 1];
  return [`<a href="${escapeAll(href)}">${label || escapeAll(href)}</a>`, end + 1];
}

function wordEnds(s: string): Spots {
  const out = new Int32Array(s.length + 1);
  for (let i = 0; i < s.length; i += 1) out[i + 1] = ".,;:!?)'*_~".includes(s[i] ?? '') ? out[i]! : i + 1;
  return out;
}

function wordAt(scan: Scan, i: number): number {
  if (i >= scan.word) {
    const stop = scan.s.slice(i).search(scan.site ? /[\s<>"]/u : /[\s<>"]|\]\(/u);
    scan.word = stop < 0 ? scan.s.length : i + stop;
  }
  return scan.word;
}

function bareEnd(scan: Scan, i: number): number {
  const { s } = scan;
  const stop = addressStop(scan, i);
  let end = Math.max(i, spotAt(scan, stop, 'end', wordEnds));
  if (end - i > LINK_MAX) return end;
  let open = 0;
  for (let at = i; at < end; at += 1) {
    const c = s.charCodeAt(at);
    if (c === PAREN) open += 1;
    else if (c === PAREN_END && open > 0) open -= 1;
  }
  for (let at = end; open > 0 && at < stop; at += 1) {
    if (s.charCodeAt(at) !== PAREN_END) continue;
    open -= 1;
    end = at + 1;
  }
  return end;
}

function bareLink(scan: Scan, i: number): [string, number] | null {
  const { s } = scan;
  if (!s.startsWith('https://', i) && !s.startsWith('http://', i)) return null;
  if (isWord(s[i - 1])) return null;
  const end = bareEnd(scan, i);
  if (s.indexOf('//', i) + 2 >= end) return null;
  const words = s.slice(i, end);
  const href = httpUrl(words);
  if (!href) return null;
  return [`<a href="${escapeAll(href)}">${escapeAll(words)}</a>`, end];
}

function tickRun(s: string, i: number): number {
  let n = 0;
  while (s.charCodeAt(i + n) === TICK) n += 1;
  return n;
}

function tickSpots(s: string, want: number): Spots {
  return spots(s, (i, next) => {
    if (s.charCodeAt(i) !== TICK || s.charCodeAt(i - 1) === TICK) return next[i + 1]!;
    const n = tickRun(s, i);
    return n === want ? i : next[i + n]!;
  });
}

function code(scan: Scan, i: number): [string, number] {
  const { s } = scan;
  const n = tickRun(s, i);
  const start = i + n;
  const end = n <= TICKS_MAX ? spotAt(scan, start, '`'.repeat(n), () => tickSpots(s, n)) : -1;
  if (end < 0) return [s.slice(i, start), start];
  const words = s.slice(start, end);
  const inner = /^ .*[^ ].* $/.test(words) ? words.slice(1, -1) : words;
  return [`<code>${escapeAll(inner)}</code>`, end + n];
}

function markAt(scan: Scan, i: number, c: string): [string, number] | null {
  if (c === 'h') return scan.links ? bareLink(scan, i) : null;
  if (c === '`') return scan.site ? code(scan, i) : null;
  if (scan.depth >= DEPTH_MAX) return null;
  if (c === '[') return bracketLink(scan, i);
  if (c === '{') return sized(scan, i);
  return c === '*' || c === '_' || c === '~' ? emphasis(scan, i) : null;
}

const newScan = (s: string, links: boolean, site: boolean, depth: number, outer: Outer | null = null): Scan => ({ s, links, site, depth, outer, spots: new Map(), word: 0, sign: -1 });

export function markFinder(s: string, depth = 0): (i: number) => [string, number] | null {
  const scan = newScan(s, true, false, depth);
  return (i) => markAt(scan, i, s[i] ?? '');
}

export function addressFinder(s: string) {
  const scan = newScan(s, true, false, 0);
  return {
    bracket: (i: number) => bracketAt(scan, i),
    behind: (close: number) => addressBehind(scan, close),
    addressStop: (i: number) => addressStop(scan, i),
    bareEnd: (i: number) => bareLink(scan, i)?.[1] ?? i,
    pairedClose: (i: number) => {
      const close = findClose(scan, i + 1, ']');
      return close >= 0 && s[close + 1] === '(' && spotAt(scan, close + 2, ')', parenSpots) >= 0 ? close : -1;
    }
  };
}

export function inline(s: string, links = true, depth = 0, site = false): string {
  return marked(newScan(s, links, site, depth));
}

function marked(scan: Scan): string {
  const { s } = scan;
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i] ?? '';
    if (c === '\\' && i + 1 < s.length && PUNCT.includes(s[i + 1] ?? '')) {
      out += escapeText(s[i + 1] ?? '');
      i += 2;
      continue;
    }
    const hit = markAt(scan, i, c);
    if (hit) {
      out += hit[0];
      i = hit[1];
      continue;
    }
    out += escapeText(c);
    i += 1;
  }
  return out;
}

type Open = { kind: 'p' | 'blockquote' | 'ul' | 'ol'; lines: string[]; from: number } | null;

function closeOpen(open: Open): string {
  if (!open) return '';
  if (open.kind === 'p') return `<p>${open.lines.join('<br>')}</p>`;
  if (open.kind === 'blockquote') return `<blockquote>${open.lines.join('<br>')}</blockquote>`;
  const start = open.from === 1 ? '' : ` start="${open.from}"`;
  return `<${open.kind}${start}>${open.lines.map((l) => `<li>${l}</li>`).join('')}</${open.kind}>`;
}

const line = (words: string, site: boolean) => inline(words, true, 0, site);

function pageHead(marks: string, words: string, site: boolean): string {
  const tag = marks.length <= 2 ? 'h2' : 'h3';
  return `<${tag}>${line(words, site)}</${tag}>`;
}

function boldHead(marks: string, words: string): string {
  const inner = inline(words);
  const plain = !inner.includes('<') && inline(`**${words}**`) === `<strong>${inner}</strong>`;
  return `<p><strong${plain ? '' : ` data-head="${marks.length}"`}>${inner}</strong></p>`;
}

export function boldHeadsHtml(md: string): string {
  return markdownToHtml(md, boldHead);
}

export function siteMarkdownToHtml(md: string): string {
  return markdownToHtml(md, pageHead, true);
}

export function markdownToHtml(md: string, headHtml = pageHead, site = false): string {
  if (!md.trim()) return '';
  let out = '';
  let open: Open = null;
  const push = (kind: 'p' | 'blockquote' | 'ul' | 'ol', html: string, from = 1) => {
    const cur: Open = open;
    if (cur && cur.kind === kind) {
      cur.lines.push(html);
      return;
    }
    out += closeOpen(cur);
    open = { kind, lines: [html], from };
  };
  for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
    const words = raw.trim();
    if (!words) {
      out += closeOpen(open);
      open = null;
      continue;
    }
    const head = /^(#{1,6}) +(.*)$/.exec(words);
    if (head && head[2]?.trim()) {
      out += closeOpen(open);
      open = null;
      out += headHtml(head[1] ?? '', head[2].trim(), site);
      continue;
    }
    const quote = /^> ?(.*)$/.exec(words);
    if (quote && quote[1]?.trim()) {
      push('blockquote', line(quote[1].trim(), site));
      continue;
    }
    const bullet = /^[-*+] (.*)$/.exec(words);
    if (bullet && bullet[1]?.trim()) {
      push('ul', line(bullet[1].trim(), site));
      continue;
    }
    const numbered = /^(\d{1,3})[.)] (.*)$/.exec(words);
    if (numbered && numbered[2]?.trim()) {
      push('ol', line(numbered[2].trim(), site), site ? Number(numbered[1]) : 1);
      continue;
    }
    push('p', line(words, site));
  }
  return out + closeOpen(open);
}
