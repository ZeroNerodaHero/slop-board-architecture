import { type Unsaved, withMore } from '@/infra/unsaved';

export interface Refusal {
  error: string;
  unsaved: Unsaved | null;
}

type Kind = keyof Refusal;

export interface Told {
  line: Refusal;
  up: readonly Kind[];
  heard: boolean;
}

interface Edges {
  top: number;
  bottom: number;
}

const NONE: Refusal = { error: '', unsaved: null };
const ROUNDING = 1;

export const NOTHING_TOLD: Told = { line: NONE, up: [], heard: false };

export const readable = (words: Edges, pane: Edges): boolean => words.top >= pane.top - ROUNDING && words.bottom <= pane.bottom + ROUNDING;

export function lineInSight(line: HTMLElement | null): boolean {
  const pane = line?.parentElement?.getBoundingClientRect();
  if (!line || !pane) return false;
  const style = getComputedStyle(line);
  const [padding = 0, height = 0, letters = 0] = [style.paddingTop, style.lineHeight, style.fontSize].map((size) => parseFloat(size) || 0);
  const top = line.getBoundingClientRect().top + padding + (height - letters) / 2;
  return readable({ top, bottom: top + letters }, pane);
}

const told = (now: Told, line: Refusal, kind: Kind, inSight: boolean): Told => ({
  line,
  up: inSight && now.up.length === 0 ? [] : [...now.up.filter((one) => one !== kind), kind],
  heard: false
});

export const withError = (now: Told, error: string, inSight: boolean): Told => told(now, { ...now.line, error }, 'error', inSight);

export const withUnsaved = (now: Told, next: Unsaved, inSight: boolean): Told =>
  told(now, { ...now.line, unsaved: withMore(now.line.unsaved, next) }, 'unsaved', inSight);

export const noticeClosed = (now: Told, kind: Kind, phone: boolean): Told => ({
  line: phone ? { ...now.line, [kind]: NONE[kind] } : now.line,
  up: now.up.filter((one) => one !== kind),
  heard: !phone || now.heard
});

export function noticeOf({ line, up, heard }: Told, phone: boolean): Refusal {
  if (phone && !heard && up.length === 0) return line;
  return { error: up.includes('error') ? line.error : '', unsaved: up.includes('unsaved') ? line.unsaved : null };
}

export const lineSpeaks = ({ up, heard }: Told): boolean => up.length === 0 && !heard;
