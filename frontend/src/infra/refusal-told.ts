import { atom } from 'jotai';

import { onAccountLeft } from '@/infra/atoms/auth-atoms';
import { store } from '@/infra/store';
import { type Unsaved, withMore } from '@/infra/unsaved';

export interface Refusal {
  error: string;
  unsaved: Unsaved | null;
}

type Kind = keyof Refusal;

export interface Told {
  line: Refusal;
  where: Record<Kind, 'line' | 'notice' | 'closed'>;
  quiet: boolean;
}

interface Edges {
  top: number;
  bottom: number;
}

const NONE: Refusal = { error: '', unsaved: null };
const ROUNDING = 1;

export const NOTHING_TOLD: Told = { line: NONE, where: { error: 'line', unsaved: 'line' }, quiet: false };

export const readable = (words: Edges, pane: Edges): boolean => words.top >= pane.top - ROUNDING && words.bottom <= pane.bottom + ROUNDING;

export function lineInSight(line: HTMLElement | null): boolean {
  const pane = line?.parentElement?.getBoundingClientRect();
  if (!line || !pane) return false;
  const style = getComputedStyle(line);
  const [padding = 0, height = 0, letters = 0] = [style.paddingTop, style.lineHeight, style.fontSize].map((size) => parseFloat(size) || 0);
  const top = line.getBoundingClientRect().top + padding + (height - letters) / 2;
  return readable({ top, bottom: top + letters }, pane);
}

function told(now: Told, line: Refusal, kind: Kind, inSight: boolean): Told {
  const noticed = !inSight || Object.values(now.where).includes('notice');
  return { line, where: { ...now.where, [kind]: noticed ? 'notice' : 'line' }, quiet: noticed };
}

export const withError = (now: Told, error: string, inSight: boolean): Told => told(now, { ...now.line, error }, 'error', inSight);

export const withUnsaved = (now: Told, next: Unsaved, inSight: boolean): Told =>
  told(now, { ...now.line, unsaved: withMore(now.line.unsaved, next) }, 'unsaved', inSight);

export const noticeClosed = (now: Told, kind: Kind, phone: boolean): Told => ({
  ...now,
  line: phone ? { ...now.line, [kind]: NONE[kind] } : now.line,
  where: { ...now.where, [kind]: 'closed' }
});

export function noticeOf({ line, where }: Told, phone: boolean): Refusal {
  const up = (kind: Kind) => where[kind] === 'notice' || (phone && where[kind] === 'line');
  return { error: up('error') ? line.error : '', unsaved: up('unsaved') ? line.unsaved : null };
}

export interface LeftRefusal {
  group: string;
  title: string | null;
  unsaved: Unsaved;
}

export const leftRefusalsAtom = atom<readonly LeftRefusal[]>([]);

const titles = new Map<string, string>();
let pageUp: string | null = null;

const titleOf = (group: string): string => titles.get(group) ?? group;

export const nameGroup = (group: string, title: string): void => void titles.set(group, title);

export function groupPageUp(group: string): () => void {
  pageUp = group;
  return () => {
    if (pageUp === group) pageUp = null;
    store.set(
      leftRefusalsAtom,
      store.get(leftRefusalsAtom).map((one) => (one.group === group && one.title === null ? { ...one, title: titleOf(group) } : one))
    );
  };
}

export function tellAfterLeaving(group: string, unsaved: Unsaved): void {
  const now = store.get(leftRefusalsAtom);
  const was = now.find((one) => one.group === group);
  store.set(
    leftRefusalsAtom,
    was
      ? now.map((one) => (one === was ? { ...was, unsaved: withMore(was.unsaved, unsaved) } : one))
      : [...now, { group, title: pageUp === group ? null : titleOf(group), unsaved }]
  );
}

export const closeLeft = (group: string): void =>
  store.set(
    leftRefusalsAtom,
    store.get(leftRefusalsAtom).filter((one) => one.group !== group)
  );

onAccountLeft(() => store.set(leftRefusalsAtom, []));
