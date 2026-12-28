import { NEVER_FIRST, plainLetter } from '@/infra/about-letters.ts';

import { mixes, turnReader } from './directions.ts';
import { lateSigns, mayTurn, SIGN_MS as LATE_MS, type Signs, signsIn } from './sign-font.ts';

const PARTS = /<(\/?)([a-z0-9]+)([^>]*)>|[^<]+/gi;
const SIGN = /&(?:lt|gt|quot|#39|amp);/g;
const SIGNS: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };
export const SIZES: Record<string, number> = { xs: 0.75, sm: 0.875, lg: 1.25, xl: 1.5, '2xl': 2 };
export const LINES: Record<string, number> = { p: 1, li: 2, h2: 1, h3: 1, blockquote: 1, br: 0.7, ul: 1, ol: 1 };

const GAP = /[\t\n\r\f \u00ad\u0f0b\u1361\u1680\u2000-\u2006\u2008-\u200b\u205f\u3000]/;
const MARK = /[\p{M}\p{EMod}]/u;
const JOINS = /[\u00a0\u2007\u200c\u2011\u202f\u2060\ufeff]|\u200d|[\u034f\u035c-\u0362\u1aeb\u1dcd\u1dfc]|[\ufe20\ufe22\ufe24\ufe26\ufe27\ufe29\ufe2b\ufe2d\ufe2e]|\u{1107f}|\u{16fe4}/u;
const JOINT = /[\u00a0\u2007\u200c\u2011\u202f]/;
const APART = /(?![\p{L}\p{M}\p{Z}\p{Cc}\u00ad\u200b\u200d])[^\0-\u00a0]/u;
const NO_JOINER = /[\ua800-\uabff\u{11000}-\u{11fff}\u{1e800}-\u{1efff}]/u;
const UNSHAPED = /[\u0530-\u058f\u10a0-\u10ff\u1200-\u16ff\u2c00-\u2dff\ua000-\ua7ff\u{10000}-\u{109ff}\u{10b00}-\u{10fff}\u{12000}-\u{16aff}\u{1b000}-\u{1e7ff}]/u;
const FONTLESS_SIGN = /[\u180e\u{e0000}-\u{e007f}]/u;
const SHAPES =
  /[\u02e5-\u02e9]|[\u0300-\u036f\u0591-\u05bd\u05bf-\u05cf\u0600-\u109f\u1100-\u11ff\u135d-\u135f\u1700-\u18af\u1900-\u194f\u1980-\u19df\u1a00-\u1cff]|[\u1dc0-\u1dff\u20d0-\u20ff\u302a-\u302f\ua67c\ua67d\ua6f0\ua6f1\ua800-\uabff\ud7b0-\ud7ff]|[\ufe00-\ufe0f\ufe20-\ufe2f]|[\u{10a00}-\u{10a5f}\u{11000}-\u{11fff}\u{1e800}-\u{1e95f}]|[\u{16b00}-\u{16b8f}]|[\u{e0100}-\u{e01ef}]/u;
const STACKED = /[\u1e00-\u1fff]/;
const MONGOLIAN_SPACE = '\u180e';
const MONGOLIAN = /[\u1800-\u18af]/;
const ROWED = /[\ua900-\ua95f\u{11180}-\u{111df}\u{11400}-\u{114df}\u{11800}-\u{119ff}\u{11a00}-\u{11a4f}]/u;
const TILE = /[\p{Ideographic}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Emoji_Presentation}\p{RI}]/u;
const FLAG = /\p{RI}/u;
const STAYS =
  /[\u1100-\u11ff\u23e9-\u23f3\u25fd\u25fe\u2600-\u27bf\u2b1b\u2b1c\u2b50\u2b55\u3164\ua960-\ua97c\ud7b0-\ud7fb\uffa0\u{18b00}-\u{18cff}\u{1aff0}-\u{1affe}\u{1f18e}\u{1f191}-\u{1f19a}\u{1f3b5}\u{1f3b6}\u{1f3bc}\u{1f4a0}\u{1f4a2}\u{1f4a4}\u{1f4af}\u{1f4b1}\u{1f4b2}\u{1f500}-\u{1f506}\u{1f517}-\u{1f524}\u{1f532}-\u{1f53d}]/u;
const QUOTE = /["'\p{Pi}\p{Pf}\u275b-\u2760\u{1f676}-\u{1f678}]/u;
const HOLDS =
  /["'\p{Pi}\p{Pf}\u275b-\u2760\u{1f676}-\u{1f678}\p{Sc}\p{Cf}+\\%\u00b0\u00b1\u00b4\u02c8\u02cc\u02df\u0f01-\u0f12\u0fd0-\u0fda\u17db\u1806\u1ffd\u2030-\u2037\u2103\u2109\u2116\u2212\u2213\u2e00-\u2e0b\u2e18\u3028\u3030-\u303d\ufe69\uff05]/u;
const CLOSES =
  /[\u05be\u060d\u3021-\u3029\u3038-\u303a\u3041\u3043\u3045\u3047\u3049\u3063\u3083\u3085\u3087\u308e\u3095\u3096\u30a1\u30a3\u30a5\u30a7\u30a9\u30c3\u30e3\u30e5\u30e7\u30ee\u30f5\u30f6\u31f0-\u31ff\uff67-\uff6f\u{16ff2}\u{16ff3}\u{1b132}\u{1b150}-\u{1b152}\u{1b155}\u{1b164}-\u{1b167}\u2060\ufeff\p{Pe}\p{Pf}!?,.:;/\u2014\u203c\u2047-\u2049\u30fb\u303b\u309b-\u309e\u30fd\u30fe\uff0e\uff1a\uff1b\uff61\uff64\uff65\ufe50-\ufe57\ufe10-\ufe16]/u;
const OPENS = /[\p{Ps}\p{Pi}]/u;
const COMMON = /[\u3005\u30fc\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const SCRIPTS = ['Latin', 'Cyrillic', 'Greek', 'Ethiopic', 'Tibetan', 'Myanmar', 'Georgian', 'Mongolian', 'Cherokee', 'Canadian_Aboriginal', 'Yi'].map(
  (name) => new RegExp(`\\p{Script=${name}}`, 'u')
);
const WORDED = /[\p{Script=Thai}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const LAO = /(?![\u0e86\u0e89\u0e8c\u0e8e-\u0e93\u0e98\u0ea0\u0ea8\u0ea9\u0eac])\p{Script=Lao}/u;
const BARE = /(?!\p{M})\p{Script=Myanmar}/u;
const JOINED = /[\u0600-\u07bf\u0860-\u08ff\ufb50-\ufdff\ufe70-\ufefc]/;
const SIMPLE = /[\u00a1-\u02af\u0370-\u052f\u05be\u05d0-\u05ea\u2000-\u206f\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const NEAR_HYPHEN = /[147Tfvwxy]/;
const LATIN = /[a-z]/i;
const UNSEEN = /[\u00ad\u200b]/;
const ANYWHERE = /[\u0300-\u036f\ufe00-\ufe0f]/;
const VARIES = /[\ufe00-\ufe0f]/;
const DRESSED = /[0-9#*\p{Extended_Pictographic}]/u;
const FONTLESS = /[\u08d3-\u08ff\u0afa-\u0aff\u0b55\u0c04\u0c3c\u0d00\u0d01\ua8ff]/;
const DOT = '\u0f0b';
const BURMESE_STOP = /[\u104a\u104b]/;
const MONGOLIAN_FORM = /[\u180b-\u180d\u180f]/;
const SPACED = /[\u1361\u1680\u2000-\u2006\u2008-\u200a\u205f\u3000]/;
const WIDE_SPACE = /[\u2000-\u2006\u2008-\u200a\u205f]/;
export const KEYCAP = /^[0-9#*]\ufe0f?\u20e3$/;
const DOUBLE = '\u0620';
const GIANT = /[\ufdfa\ufdfb\ufdfd\u{12000}-\u{1254f}\u{13000}-\u{1342f}\u{13440}-\u{1345f}]/u;

export const DESIGN_WIDTH = 800;
export const FONT = 15.5;
const TALLEST = 8.5;
const ROW = 23;
const NARROW = 0.27;
export const JOINED_WIDER = 2.2;
const JOINED_WIDEST = 3;
const GRID_GAP = 8;
const WIDE = 12;

const PART_MS = 0.009;
const PARTS_FREE_MS = 18;
export const INLINE = 2;
export const TURN_MS = 0.006;
const TURN_NS = 5;
const BEFORE_NS = 50;
const BEFORE_LINE = 0.36;
const SPACED_TURN_MS = 0.022;
const DIRECTION_MS = 0.05;
const BARE_NS = 300;
const BURMESE_NS = 200;
const BOX_NS = 80;
const DEEP_MS = 0.0012;
const ODD_MS = 0.02;
export const SLIM = 64;
const SWAP_MS = 0.004;
const SIGN_MS = 0.003;
const SIGN_NS = 0.22;
const STRANGER_NS = 16_000;
const STRANGER_WIDE = 1.5;
const JOINT_NS = 5_000;
const JOINT_LEAST = 3;
const MONGOLIAN_NS = 26;
const ROWED_NS = 20;
const ACCENT_LEAST = 3;
const CHANGE_NS = 2_800;
const GLUE_LEAST = 8;
const LACK_NS = 4_500;
const CHANGE_SHARE = 0.25;
const CHEAP_LETTERS = 36;
const LONG_WORD = 40;
const LETTERS_LEAST = 20;
const LOST_NS = 250;
const ROW_NS = 350;
const STRANGER_MS = 0.06;
const FONTLESS_TIMES = 4;
const STACK_NS = 90;
const STACK_LEAST = 6;
const DOT_NS = 290;
const HOP_NS = 140_000;
const HOP_WIDE = 960;
const KERN_NS = 130;
const APART_NS = 30;

export const BLOCK_MOST = 250;
export const ROW_MOST = 500;
export const RARE_MOST = 400;
export const REACH_MOST = 200;
export const CHANGES_MOST = 300;
const WHOLE_SHARE = 0.25;
export const PAGE_MOST = 700;

type Kind = 'plain' | 'worded' | 'lao' | 'other' | 'joined';
const KINDS: readonly Kind[] = ['plain', 'worded', 'lao', 'other', 'joined'];
const LINE_NS: Record<Kind, number> = { plain: 2_000, worded: 5_000, lao: 5_000, other: 10_000, joined: 14_000 };
const LETTER_NS: Record<Kind, number> = { plain: 110, worded: 20, lao: 20, other: 300, joined: 450 };

interface Letter {
  ems: number;
  kind: Kind;
  face: number;
  home: number;
  varies: boolean;
  picture: boolean;
  dressed: boolean;
  fontless: boolean;
  apart: boolean;
  unknown: boolean;
  shaped: boolean;
  shapes: boolean;
  lost: boolean;
  font: number;
  lacksJoiner: boolean;
  rowed: number;
  bare: boolean;
  gap: boolean;
  space: boolean;
  mark: boolean;
  joins: boolean;
  tile: boolean;
  flag: boolean;
  opens: boolean;
  closes: boolean;
  quote: boolean;
  holds: boolean;
  wide: boolean;
  hyphen: boolean;
  stop: boolean;
  word: boolean;
  rare: number;
}
interface Chain {
  letters: number;
  ems: number;
}
interface Run {
  nth: number;
  letters: number;
  ems: number;
  boxes: number;
  bare: number;
  burmese: number;
  turns: number;
  from: number;
  reach: number;
  strangers: number;
  accents: number;
  broad: number;
  joints: number;
  parted: number;
  changes: number;
  formed: number;
  glue: number;
  lost: number;
  twins: number;
  shapes: boolean;
  rowed: number;
  stacked: number;
  hops: number;
  signs: number;
  kind: Kind;
}
export interface Weight {
  runs: Run[];
  chains: Chain[];
  rows: { ems: number; size: number; deep: number; apart: number }[];
  odd: number;
  swaps: number;
  parts: number;
  directions: number;
  reach: number;
  signs: number;
  dots: number;
  strangers: number;
  late: number;
  face: Signs;
  words: string;
  rare: ReadonlySet<string>;
}

const DIRECTION_MARK = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;
const LATIN_FACE = 3;
const LETTER = /\p{L}/u;
const HANGUL_FACE = 9_999;
const HANGUL = /\p{Script=Hangul}/u;
const FACED = /\p{L}|(?=[\p{N}\p{P}\p{S}])(?![\u2000-\u2bff\u3000-\u303f\ufe10-\uffef\u{1f000}-\u{1fbff}])[\u0590-\u{1ffff}]/u;
function faceOf(c: string): number {
  if (c < '\u00a1' || WIDE_SPACE.test(c)) return LATIN_FACE;
  if (!FACED.test(c)) return 0;
  const code = c.codePointAt(0) ?? 0;
  if (HANGUL.test(c)) return HANGUL_FACE;
  if (COMMON.test(c)) return 1;
  if (JOINED.test(c)) return 2;
  const script = SCRIPTS.findIndex((letters) => letters.test(c));
  return 3 + (script < 0 ? SCRIPTS.length + (code >> 7) : script);
}

const LOST = /[\p{Co}\p{Cn}\u0345\u061c\u200e\u200f\u2060-\u206f\ufeff\ufff9-\ufffb\u{1d173}-\u{1d17a}]/u;
const LACKING = -3;
const VIETNAMESE = /[\u0102\u0103\u0110\u0111\u0128\u0129\u0168\u0169\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9\u20ab]/;
const EXTENDED = /[\u0100-\u02ba\u02bd-\u02c5\u02c7-\u02d9\u02db\u02dd-\u02ff\u1d00-\u1dbf\u1e00-\u1eff\u2c60-\u2c7f\ua720-\ua7ff]/;
const LACKED = /[\u2071\u207f\u2090-\u209c\ua7d0-\ua7ff\uab30-\uab6f\ufb00-\ufb06\uff21-\uff5a]/;
const TONES = -4;
const TONE = /[\u302a-\u302f]/;
function fontOf(c: string): number {
  if (TONE.test(c)) return TONES;
  if (LACKED.test(c)) return LACKING;
  if (VIETNAMESE.test(c)) return -1;
  if (EXTENDED.test(c)) return -2;
  return faceOf(c) || -5 - ((c.codePointAt(0) ?? 0) >> 7);
}

const BURMESE = 0x20;
function homeOf(c: string): number {
  const code = c.codePointAt(0) ?? 0;
  if (ANYWHERE.test(c)) return 0;
  if (WORDED.test(c) && code < 0x10a0 && code >= 0x1000) return BURMESE;
  if (code >= 0xf00 && code < 0x1000) return 0x1e;
  return code >> 7;
}

export function strange(c: string, letter: Letter, base: Letter): boolean {
  if (letter.unknown) return !base.picture && (base.rowed !== MONGOLIAN_NS || c !== MONGOLIAN_SPACE);
  if (!letter.mark) return false;
  if (letter.fontless) return true;
  if (base.tile || base.picture) return false;
  if (letter.varies) return !(c === '\ufe0f' && base.dressed);
  if (letter.home === 0) return base.face !== LATIN_FACE || base.font === LACKING;
  return letter.home !== base.home;
}
const CYRILLIC: readonly number[] = [0x8, 0x9, 0xa];
const CYRILLIC_MARKS: readonly number[] = [0x5b, 0x14c, 0x14d];
export function isAccent(letter: Letter, base: Letter): boolean {
  if (!letter.mark || letter.varies || letter.fontless || base.kind !== 'plain') return false;
  return letter.home === 0 || ((CYRILLIC.includes(letter.home) || CYRILLIC_MARKS.includes(letter.home)) && CYRILLIC.includes(base.home));
}
const family = (home: number): number => (home === 0xd ? 0xc : home);
export const looseMark = (c: string, letter: Letter, home: number, before: string, marks: readonly string[]): boolean =>
  letter.home > 0 && ((letter.mark && family(letter.home) !== family(home) && !KEYCAP.test(before + c)) || marks.length >= STACK_LEAST || marks.includes(c));
export const withMark = (marks: readonly string[], c: string): readonly string[] => (marks.length < STACK_LEAST ? [...marks, c] : marks);

const GAP_FACES: Record<string, number> = { '\u3000': faceOf('字'), '\u0f0b': faceOf('ཀ'), '\u1361': faceOf('አ'), '\u1680': -1 };

export function setsApart(gap: string, before: string | undefined): boolean {
  const own = GAP_FACES[gap];
  if (own === undefined || before === undefined) return false;
  const face = faceOf(before);
  return face !== own && face !== HANGUL_FACE && (face > 0 || !/[\u3000-\uffef]/.test(before));
}

export const CHAIN_LEAST = 40;

const leans = (one: string, other: string): boolean =>
  UNSEEN.test(one)
    ? /[0-9a-z]/i.test(other)
    : one === '-'
      ? NEAR_HYPHEN.test(other)
      : other === '-' || UNSEEN.test(other)
        ? leans(other, one)
        : (one === '1' && other === '1') || (LATIN.test(one) && LATIN.test(other));

export function chainReader(): { read: (c: string, letter: Letter) => Chain | undefined; end: () => Chain | undefined; letters: () => number } {
  let chain: Chain = { letters: 0, ems: 0 };
  let last = '';
  let links = 0;
  const end = () => {
    const done = links > 0 && chain.letters >= CHAIN_LEAST ? chain : undefined;
    links = 0;
    chain = { letters: 0, ems: 0 };
    last = '';
    return done;
  };
  return {
    end,
    letters: () => (links > 0 ? chain.letters : 0),
    read: (c, letter) => {
      const done = last !== '' && !leans(last, c) ? end() : undefined;
      chain.letters += 1;
      chain.ems += letter.ems;
      if (c === '-' || UNSEEN.test(c)) links += 1;
      last = c;
      return done;
    }
  };
}

const known = new Map<string, Letter>();
export function letterOf(c: string): Letter {
  const seen = known.get(c);
  if (seen) return seen;
  const mark = MARK.test(c);
  const joins = JOINS.test(c);
  const kind: Kind = c < '\u00a1' ? 'plain' : JOINED.test(c) ? 'joined' : LAO.test(c) ? 'lao' : WORDED.test(c) ? 'worded' : SIMPLE.test(c) ? 'plain' : 'other';
  const letter: Letter = {
    ems: GIANT.test(c) && !/\p{Cn}/u.test(c) ? WIDE : kind === 'joined' && !mark ? NARROW : plainLetter(MONGOLIAN_FORM.test(c) ? '\u182e' : c, 'geist'),
    kind,
    face: faceOf(c),
    home: homeOf(c),
    varies: VARIES.test(c),
    picture: c > '\u25ff' && DRESSED.test(c),
    dressed: DRESSED.test(c),
    fontless: FONTLESS.test(c),
    apart: JOINT.test(c) || APART.test(c),
    unknown: FONTLESS_SIGN.test(c),
    shaped: kind !== 'plain' && LETTER.test(c) && !UNSHAPED.test(c),
    shapes: SHAPES.test(c),
    lost: LOST.test(c),
    font: fontOf(c),
    lacksJoiner: NO_JOINER.test(c),
    rowed: MONGOLIAN.test(c) ? MONGOLIAN_NS : ROWED.test(c) ? ROWED_NS : 0,
    bare: BARE.test(c),
    gap: GAP.test(c),
    space: /[ \t\n\r\f]/.test(c),
    mark,
    joins,
    tile: !mark && !joins && TILE.test(c) && !STAYS.test(c),
    flag: FLAG.test(c),
    opens: OPENS.test(c),
    closes: CLOSES.test(c) || NEVER_FIRST.test(c),
    quote: QUOTE.test(c),
    holds: HOLDS.test(c),
    wide: c > '\u2fff',
    hyphen: c === '-',
    stop: BURMESE_STOP.test(c),
    word: /[0-9a-z]/i.test(c),
    rare: rareMs(c)
  };
  known.set(c, letter);
  return letter;
}

function rareMs(c: string): number {
  const code = c.codePointAt(0) ?? 0;
  if (code < 0x100) return 0;
  if (code < 0x10000 && COMMON.test(c)) return 0.03;
  return code < 0x530 ? 0.12 : 0.3;
}

export function lineBreaks(): (next: Letter) => boolean {
  let last: Letter | undefined;
  let word = false;
  let marked = false;
  let glued = false;
  let gap = false;
  let space = false;
  let half = false;
  return (next) => {
    if (next.gap) {
      gap = true;
      space = next.space;
      return false;
    }
    const before = last;
    const spaced = gap;
    if (next.mark && !spaced) {
      marked = true;
      glued ||= next.joins;
      return false;
    }
    const bare = !marked;
    marked = next.mark;
    const held = glued;
    glued = false;
    const paired = half && next.flag && !spaced;
    half = next.flag && held;
    const hyphened = word;
    word = before?.word === true && bare && !spaced;
    last = next;
    gap = false;
    if (!before || before.opens || next.closes || paired) return false;
    if (next.hyphen && !(spaced && space)) return false;
    if (spaced) return !(before.quote && next.opens);
    if (held || before.holds || next.holds || before.joins || next.joins) return false;
    if (before.hyphen && next.word) return hyphened && bare;
    return next.tile || before.tile || before.stop || (before.wide && before.closes && next.wide && next.opens);
  };
}

const emptyRun = (nth = 0): Run => ({ nth, letters: 0, ems: 0, boxes: 0, bare: 0, burmese: 0, turns: 0, from: 0, reach: 0, strangers: 0, accents: 0, broad: 0, joints: 0, parted: 0, changes: 0, formed: 0, glue: 0, lost: 0, twins: 0, shapes: false, rowed: 0, stacked: 0, hops: 0, signs: 0, kind: 'plain' });
const matters = (run: Run) => run.letters > (run.kind === 'plain' ? 8 : 1) || run.boxes > 2;

export function weigh(html: string): Weight {
  const runs: Run[] = [];
  const chains: Chain[] = [];
  const chain = chainReader();
  const link = (done: Chain | undefined) => {
    if (done) chains.push(done);
  };
  const rows: Weight['rows'] = [];
  const sizes: number[] = [];
  let odd = 0;
  let swaps = 0;
  let signs = 0;
  let dots = 0;
  let strangers = 0;
  const texts: string[] = [];
  let stack: readonly string[] = [];
  let base = letterOf(' ');
  let before = '';
  let spaced = false;
  let apart = 0;
  let inkBefore: string | undefined;
  let face = 0;
  let font = 0;
  let open = 0;
  let deep = 0;
  let parts = 0;
  let directions = 0;
  let reach = 0;
  let size = 1;
  let tallest = 0;
  let ems = 0;
  let run = emptyRun();
  let last: Letter | undefined;
  let breaks = lineBreaks();
  let inked = false;
  const reader = mixes(html) ? turnReader() : undefined;
  const rare = new Set<string>();
  const endRun = () => {
    if (matters(run)) runs.push(run);
    if (run.letters > 0) run = emptyRun(run.nth + 1);
    font = 0;
    reader?.end();
  };
  const endLine = () => {
    endRun();
    reader?.line();
    link(chain.end());
    run.boxes = 0;
    last = undefined;
    breaks = lineBreaks();
    inkBefore = undefined;
    if (!inked) return;
    rows.push({ ems, size: tallest, deep, apart });
    apart = 0;
    inked = false;
    ems = 0;
    tallest = 0;
    deep = 0;
  };
  for (const [part, close, name, marks] of html.matchAll(PARTS)) {
    if (name !== undefined) {
      const tag = name.toLowerCase();
      const own = LINES[tag];
      if (own !== undefined) {
        endLine();
        if (!close) parts += own;
      } else if (close) {
        open -= 1;
        if (tag === 'span') size = sizes.pop() ?? 1;
      } else {
        open += 1;
        parts += INLINE;
        run.boxes += 1;
        if (tag !== 'span') continue;
        sizes.push(size);
        size = Math.min(TALLEST, size * (SIZES[/data-size="(\w+)"/.exec(marks ?? '')?.[1] ?? ''] ?? 1));
      }
      continue;
    }
    const text = part.includes('&') ? part.replace(SIGN, (sign) => SIGNS[sign] ?? sign) : part;
    texts.push(inked ? '\0' : '\n', text.replaceAll('\n', ' '));
    inked ||= text !== '';
    tallest = Math.max(tallest, size);
    deep = Math.max(deep, open);
    let nth = 0;
    for (const c of text) {
      nth += c.length;
      const letter = letterOf(c);
      ems += letter.ems * size;
      let hop = false;
      if (letter.face > 0 && letter.face !== face) {
        if (face > 0) swaps += 1;
        hop = face > 0 && (c < '\u00a1' || LETTER.test(c));
        face = letter.face;
      }
      if (letter.rare > 0) rare.add(c);
      const sign = c > '\u2fff' && (letter.opens || letter.closes);
      if (sign) signs += 1;
      if (c === DOT && before === DOT) dots += 1;
      if (setsApart(c, inkBefore)) apart += 1;
      link(chain.read(c, letter));
      if (breaks(letter)) endRun();
      if (sign) run.signs += 1;
      if (letter.gap) {
        last = undefined;
        before = c;
        spaced = SPACED.test(c);
        continue;
      }
      if (hop && run.letters > 0) run.hops += 1;
      if (!letter.mark) inkBefore = c;
      if (run.letters === 0) run.from = nth - c.length;
      run.letters += c === DOUBLE ? 2 : 1;
      if (base.shaped && ((letter.apart && letter.home !== base.home) || (c === '\u200d' && base.lacksJoiner))) {
        run.joints += letter.ems === WIDE ? 2 : 1;
        run.parted += size;
      }
      if (letter.mark || letter.unknown) {
        if (letter.mark) {
          if (looseMark(c, letter, base.home, before, stack)) run.stacked += 1;
          stack = withMark(stack, c);
        }
        if (strange(c, letter, base) && !KEYCAP.test(before + c)) {
          const times = letter.fontless ? FONTLESS_TIMES : 1;
          run.strangers += times;
          const accent = isAccent(letter, base);
          if (accent) run.accents += 1;
          if (!accent && (letter.home > 0 || letter.varies)) strangers += times;
          if (!accent && letter.home > 0) run.broad += STRANGER_WIDE * size;
          else if (letter.home === 0 && base.kind === 'joined') run.broad += size;
        }
      } else {
        stack = [];
        base = letter;
        if (font !== 0 && !letter.picture && letter.font !== font) run.changes += 1;
        font = letter.picture ? 0 : letter.font;
      }
      before = letter.mark && before.length < 4 ? before + c : c;
      if (reader) {
        const dear = reader.dear();
        const turns = reader.read(c);
        run.turns += turns;
        const far = ((reader.dear() - dear) * BEFORE_NS) / 1e6;
        run.reach += far * run.from;
        reach += far * nth + (spaced ? turns * SPACED_TURN_MS : 0);
        directions += turns * TURN_MS + (DIRECTION_MARK.test(c) ? DIRECTION_MS : 0);
      }
      if (letter.kind !== 'plain') odd += 1;
      run.ems += letter.ems * size;
      run.rowed = Math.max(run.rowed, letter.rowed);
      if (letter.bare && last?.bare) run.bare += 1;
      run.shapes ||= letter.shapes;
      if ((letter.shapes && letter.shaped) || STACKED.test(c)) run.formed += 1;
      if (letter.joins) run.glue += 1;
      if (letter.lost) run.lost += 1;
      if (c.length > 1) run.twins += 1;
      if (letter.mark && letter.font !== base.font && (base.tile || (letter.font === TONES && base.home === letter.home) || (base.picture && !letter.varies))) run.changes += 2;
      if (letter.home === BURMESE) run.burmese += 1;
      if (KINDS.indexOf(letter.kind) > KINDS.indexOf(run.kind)) run.kind = letter.kind;
      last = letter;
    }
  }
  endLine();
  const words = texts.join('');
  const look = signsIn(words, false);
  return { runs, chains, rows, odd, swaps, parts, directions, reach, signs, dots, strangers, late: lateSigns(words), face: look, words: mayTurn(words, look) ? words : '', rare };
}

const spreadOf = ({ ems, broad, joints, parted }: Run): number => ems + broad + (joints > JOINT_LEAST ? parted : 0);

function changesNs(run: Run, wide: number): number {
  const { letters, ems, turns, changes, lost, twins, shapes } = run;
  const row = (letters + twins) / Math.max(1, Math.min(letters, (ems * FONT) / wide), turns);
  if (!shapes || row <= LETTERS_LEAST || (spreadOf(run) * FONT) / wide <= 1) return 0;
  return CHANGE_NS * changes * Math.max(CHANGE_SHARE * row, row - CHEAP_LETTERS) + LACK_NS * lost * row;
}

function runMs(run: Run, wide: number): number {
  const { letters, ems, boxes, bare, burmese, turns, strangers, accents, joints, formed, glue, lost, rowed, stacked, hops, signs, kind } = run;
  const paid = changesNs(run, wide);
  const least = Math.min(letters, (ems * FONT) / wide);
  const lines = least <= 1 && kind === 'joined' && letters > LONG_WORD ? least * JOINED_WIDEST : least;
  const drawn = kind === 'joined' ? Math.min(letters, lines * JOINED_WIDER) : lines;
  const loose = stacked > STACK_LEAST ? 3 * stacked : 0;
  const marks = STACK_NS * Math.min(letters, loose) * letters + (kind === 'other' && lines <= 1 ? letters ** 2 * 5 : 0);
  const broadly = letters > LETTERS_LEAST * lines;
  const glued = joints > JOINT_LEAST;
  const foreign = (spreadOf(run) * FONT) / wide > 1 ? ((STRANGER_NS * (accents > ACCENT_LEAST ? strangers : strangers - accents) + (glued ? JOINT_NS * joints : 0)) * letters) / Math.max(1, least) : 0;
  if (lines <= 1) return (marks + foreign + paid) / 1e6;
  const fits = letters / lines;
  const blink = LINE_NS[kind] * drawn + (LETTER_NS[kind] + Math.max(BARE_NS * bare, BURMESE_NS * burmese) / letters) * letters * drawn;
  const hopped = kind === 'plain' ? 0 : HOP_NS * hops * (wide / HOP_WIDE) ** 4;
  const rows = kind === 'joined' || kind === 'lao' ? 2 * letters * fits ** 2 : kind === 'other' || glue > GLUE_LEAST ? (broadly && formed > LONG_WORD ? ROW_NS : 100) * letters * fits : 0;
  const webkit = rowed * letters * fits ** 2 + Math.max(rows + hopped, paid);
  return (Math.max(blink, webkit + (TURN_NS * turns + LOST_NS * Math.min(lost, turns)) * letters * lines + foreign) + marks + SIGN_NS * signs ** 2 * lines + BOX_NS * boxes * lines) / 1e6;
}

export const accentedRuns = ({ runs }: Weight): ReadonlySet<number> => new Set(runs.filter(({ accents }) => accents > ACCENT_LEAST).map(({ nth }) => nth));

const linesOf = ({ letters, ems }: Run, wide: number): number => Math.min(letters, (ems * FONT) / wide);

function reachMs({ runs, reach }: Weight, wide: number): number {
  const room = Math.max(8, wide);
  return runs.reduce((ms, run) => {
    const lines = run.reach > 0 ? linesOf(run, room) : 0;
    return lines > 1 ? ms + run.reach * BEFORE_LINE * lines : ms;
  }, reach);
}

const changesMs = ({ runs }: Weight, wide: number): number => runs.reduce((ns, run) => ns + changesNs(run, Math.max(8, wide)), 0) / 1e6;

const mostOf = ({ share }: Room): number => Math.min(BLOCK_MOST, ROW_MOST * share);

export function onlyReaches(weight: Weight, room: Room): boolean {
  const own = ownMs(weight, room.wide);
  const most = mostOf(room);
  const reach = reachMs(weight, room.wide);
  return reach > REACH_MOST ? room.calm || own <= most : own <= most && own + reach > most;
}

export function heavyRuns(weight: Weight, room: Room): ReadonlySet<number> {
  if (onlyReaches(weight, room)) return new Set();
  const { runs } = weight;
  const { wide } = room;
  let left = mostOf(room) * WHOLE_SHARE;
  const costs = runs.map((run) => ({ nth: run.nth, ms: runMs(run, Math.max(8, wide)) })).toSorted((a, b) => a.ms - b.ms);
  return new Set(costs.filter(({ ms }) => (left -= ms) < 0).map(({ nth }) => nth));
}

export const swapMs = (wide: number): number => SWAP_MS * (1 + 80 / (wide + 8));

function ownMs({ runs, chains, rows, odd, swaps, parts, directions, signs, dots, strangers }: Weight, wide: number): number {
  const room = Math.max(8, wide);
  const words = runs.reduce((ms, run) => ms + runMs(run, room), 0);
  const boxes = rows.reduce((ms, { ems, deep, apart }) => ms + ((ems * FONT) / room) * (deep * DEEP_MS + (apart * APART_NS) / 1e6), 0);
  const kerned = chains.reduce((ms, { letters, ems }) => ms + (KERN_NS * letters * ems * FONT) / room / 1e6, 0);
  const marks = parts * PART_MS;
  const row = (dots * DOT_NS * room) / FONT / 1e6;
  return words + kerned + boxes + row + signs * SIGN_MS + strangers * STRANGER_MS + Math.max(directions, swaps * swapMs(room)) + (marks > PARTS_FREE_MS ? marks : 0) + (room < SLIM ? odd * ODD_MS : 0);
}

export const costOf = (weight: Weight, wide: number): number => ownMs(weight, wide) + reachMs(weight, wide);

export const waitOf = (weight: Weight, wide: number): number => costOf(weight, wide) + weight.late * LATE_MS;

export function tallOf(weight: Weight, wide: number): number {
  const room = Math.max(8, wide);
  return Math.round(weight.rows.reduce((px, { ems, size }) => px + Math.max(1, Math.ceil((ems * 14) / room)) * ROW * size + 3, 0));
}

export const drawnSigns = ({ face, words }: Weight): Signs => (words ? signsIn(words) : face);

const weights = new Map<string, Weight>();
export function weightOf(html: string): Weight {
  let weight = weights.get(html);
  if (weight) return weight;
  weight = weigh(html);
  if (weights.size >= 200) weights.clear();
  weights.set(html, weight);
  return weight;
}
export const dropWeights = (): void => weights.clear();

export interface Limits {
  parts: number;
  pieces: number;
  rare: number;
  calm: boolean;
}
export interface Room extends Limits {
  wide: number;
  share: number;
}
export const NO_LIMITS: Limits = { parts: Infinity, pieces: Infinity, rare: Infinity, calm: false };

export const CHEAP_MOST = 1_000;
export const PARTS_MOST = 92_500;

export function roomOf(width: number, share: number, pad: number, limits: Limits = NO_LIMITS): Room {
  const gap = share < 1 ? GRID_GAP * (1 - share) : 0;
  return { wide: Math.max(8, Math.floor((width * share - gap - 2 * pad - 2) / 8) * 8), share, ...limits };
}

export function rareOf(weights: readonly Weight[]): number {
  let ms = 0;
  for (const c of new Set(weights.flatMap(({ rare }) => [...rare]))) ms += letterOf(c).rare;
  return ms;
}

export function shareOut(counts: readonly number[], most: number): number {
  let left = most;
  const order = counts.toSorted((a, b) => a - b);
  for (const [i, count] of order.entries()) {
    const each = left / (order.length - i);
    if (count > each) return each;
    left -= count;
  }
  return Infinity;
}

export function limitsOf(weights: readonly Weight[]): Limits {
  const parts = shareOut(
    weights.map((weight) => weight.parts),
    PARTS_MOST
  );
  const rare =
    rareOf(weights) > RARE_MOST
      ? shareOut(
          weights.map((weight) => rareOf([weight])),
          RARE_MOST
        )
      : Infinity;
  return { parts, pieces: PARTS_MOST / Math.max(1, weights.length), rare, calm: false };
}

const SAFE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
export const plainWeight = (text: string): Weight => weightOf(text.replace(/[&<>]/g, (c) => SAFE[c] ?? c).replaceAll('\n', '<br>'));

export function heaviestOf(weights: readonly Weight[]): Weight | undefined {
  return [...weights].sort((a, b) => costOf(b, SLIM) - costOf(a, SLIM))[0];
}

export function tooMuch(costs: readonly number[]): number[] {
  const order = costs.map((_, i) => i).sort((a, b) => costs[a]! - costs[b]!);
  let sum = 0;
  const first = order.findIndex((i) => (sum += costs[i]!) > PAGE_MOST);
  return first < 0 ? [] : order.slice(first);
}

export const calm = (costs: readonly number[]): boolean => costs.reduce((sum, cost) => sum + cost, 0) <= PAGE_MOST;

export function tooDear(weight: Weight, room: Room): boolean {
  return weight.parts > room.parts || rareOf([weight]) > room.rare || reachMs(weight, room.wide) > REACH_MOST || changesMs(weight, room.wide) > CHANGES_MOST || (!room.calm && costOf(weight, room.wide) > mostOf(room));
}
