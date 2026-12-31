import { LINK_MAX } from './markdown.ts';

const PAIRS: ReadonlySet<string> = new Set([
  '""', "''", '``', '()', '[]', '{}', '<>', '\u201c\u201d', '\u2018\u2019', '\u201e\u201c', '\u201e\u201d', '\u201a\u2018', '\u201a\u2019', '\u201d\u201d', '\u2019\u2019', '\u00ab\u00bb', '\u00bb\u00ab', '\u2039\u203a', '\u203a\u2039', '\u300c\u300d', '\u300e\u300f', '\u3010\u3011', '\u300a\u300b', '\u3008\u3009', '\uff08\uff09', '\uff3b\uff3d', '\uff1c\uff1e', '\uff02\uff02'
]);
const CLOSERS: ReadonlySet<string> = new Set([...PAIRS].map((pair) => pair.slice(-1)));
export const CLOSERS_MOST = 3;
const PAIR_ROOM = 20;
const UNSEEN_AROUND = /^[\s\p{Cc}\p{DI}]+|[\s\p{Cc}\p{DI}]+$/gu;
const UNSEEN = /[\p{Cc}\p{DI}]/gu;
const START = /^[\s\p{Cc}\p{DI}]*[a-zA-Z][a-zA-Z0-9+.\p{Cc}\p{DI}-]*:(?:[\p{Cc}\p{DI}]*[\\/])*/u;
const SITE_AND_PORT = /\.(?!https?:)[^.:]*:[\\/]?$/i;
const SECOND_START = /^https?:[\\/]*[^\\/?#]+[\\/]+https?:?[\\/]/i;
const SITE = /^https?:[\\/]*([^\\/?#]*)([\\/?#]*)/i;
const START_ALONE = /^[^\p{L}\p{N}]*https?[^\p{L}\p{N}]*(?::\d*)?$/u;
const ONLY_START = /^[\\/]*(?::?@)?https?$/i;
const PLAIN_NAME = /^:?@?[a-z0-9._-]+$/;
const START_BEHIND = /[^\p{L}\p{N}]https?[^\p{L}\p{N}]*$/u;
const SIGN_FOR_COLON = /^https?[^\p{L}\p{N}\p{M}\p{So}:@%._-]/u;
const SIGN_BEHIND_COLON = /^https?:[;,.]/i;
const START_AT_END = /https?:$/;
const ONLY_SIGNS = /^[^\p{L}\p{N}\p{So}[]+$/u;

export type StartFault = 'begin' | 'twice';
export type Started = { address: string; own: boolean };

export function insidePair(raw: string): string | null {
  if (raw.length > LINK_MAX + PAIR_ROOM) return null;
  const whole = raw.replace(UNSEEN_AROUND, '');
  const open = whole.slice(0, 1);
  const close = whole.slice(-1);
  if (!PAIRS.has(open + close) || whole.length < 3) return null;
  const inner = whole.slice(1, -1);
  let depth = 0;
  for (const sign of inner) {
    if (sign === close) depth -= 1;
    else if (sign === open) depth += 1;
    if (depth < 0) return null;
  }
  return depth === 0 ? inner : null;
}

export function beforeClosers(raw: string): string[] {
  if (raw.length > LINK_MAX + PAIR_ROOM) return [];
  let left = raw.replace(UNSEEN_AROUND, '');
  const out: string[] = [];
  while (CLOSERS.has(left.slice(-1))) {
    left = left.slice(0, -1);
    out.unshift(left);
  }
  return out.length > CLOSERS_MOST ? [] : out;
}

export function isBareSite(address: string): boolean {
  return /^https?:[\\/]*(?!https?$)[^\\/?#]+$/i.test(address);
}

export function started(raw: string): Started {
  const typed = raw.trim();
  if (ONLY_START.test(typed.normalize('NFKC').replace(UNSEEN, '').trim())) return { address: 'https:', own: true };
  const found = START.exec(typed)?.[0] ?? '';
  const start = found.replace(UNSEEN, '').trim();
  if (!start || SITE_AND_PORT.test(start)) return { address: typed && `https://${typed}`, own: false };
  return { address: start + typed.slice(found.length), own: /^https?:/i.test(start) };
}

export function startFault({ address, own }: Started): StartFault | null {
  if (address.length > LINK_MAX) return null;
  const [, site = '', after = ''] = SITE.exec(address) ?? [];
  const name = site.normalize('NFKC').replace(UNSEEN, '').replaceAll('\u3002', '.').toLowerCase();
  const again = own || SECOND_START.test(address) ? 'twice' : 'begin';
  const twoSlashes = /^[\\/]{2}/.test(after);
  const alone = own && PLAIN_NAME.test(name) && /^[\\/]?$/.test(after) && address.endsWith(site + after);
  if (START_ALONE.test(name) && (name.includes(':') || (alone ? ONLY_START.test(name) : after))) return again;
  if (START_AT_END.test(name) && after) return again;
  if (START_BEHIND.test(name) && twoSlashes) return again;
  if (SIGN_FOR_COLON.test(name)) return again;
  if (SIGN_BEHIND_COLON.test(address)) return 'begin';
  if (ONLY_SIGNS.test(name) && after && !alone) return 'begin';
  if (!name || !twoSlashes || /[.[]/.test(name)) return null;
  if (name.endsWith(':')) return again;
  return own ? null : 'begin';
}
