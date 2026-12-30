import { LINK_MAX } from './markdown.ts';

const UNSEEN = /[\p{Cc}\p{DI}]/gu;
const START = /^[\s\p{Cc}\p{DI}]*[a-zA-Z][a-zA-Z0-9+.\p{Cc}\p{DI}-]*:(?:[\p{Cc}\p{DI}]*[\\/])*/u;
const SITE_AND_PORT = /\.(?!https?:)[^.:]*:[\\/]?$/i;
const SECOND_START = /^https?:[\\/]*[^\\/?#]+[\\/]+https?:?[\\/]/i;
const SITE = /^https?:[\\/]*([^\\/?#]*)([\\/?#]*)/i;
const START_ALONE = /^[^\p{L}\p{N}]*https?[^\p{L}\p{N}]*(?::\d*)?$/u;
const START_BEHIND = /[^\p{L}\p{N}]https?[^\p{L}\p{N}]*$/u;
const SIGN_FOR_COLON = /^https?[^\p{L}\p{N}\p{M}\p{So}:@%._-]/u;
const SIGN_BEHIND_COLON = /^https?:[;,.]/i;
const START_AT_END = /https?:$/;
const ONLY_SIGNS = /^[^\p{L}\p{N}\p{So}[]+$/u;

export type StartFault = 'begin' | 'twice';
export type Started = { address: string; own: boolean };

export function started(raw: string): Started {
  const typed = raw.trim();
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
  if (START_ALONE.test(name) && (after || name.includes(':'))) return again;
  if (START_AT_END.test(name) && after) return again;
  if (START_BEHIND.test(name) && twoSlashes) return again;
  if (SIGN_FOR_COLON.test(name)) return again;
  if (SIGN_BEHIND_COLON.test(address)) return 'begin';
  if (ONLY_SIGNS.test(name) && after) return 'begin';
  if (!name || !twoSlashes || /[.[]/.test(name)) return null;
  if (name.endsWith(':')) return again;
  return own ? null : 'begin';
}
