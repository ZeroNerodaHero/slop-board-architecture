import { Component } from 'react';

import { QUIET } from '@/infra/focus-trap';
import { pressBefore } from '@/infra/press-before';

export type FocusRow = { key: string; ids: string[] };
type Props = { lists: FocusRow[][]; open: string | null; hold?: boolean };
type Place = { key: string; part: number; el: Element | null; lists: FocusRow[][] };

const TITLE = 'group-manage-title';

export function focusNowhere(): boolean {
  const el = document.activeElement;
  return !el || el === document.body || el.localName === 'dialog';
}

export function idsNear({ key, part, lists }: Pick<Place, 'key' | 'part' | 'lists'>, now: FocusRow[][]): string[] {
  const rows = lists.find((list) => list.some((row) => row.key === key)) ?? [];
  const at = rows.findIndex((row) => row.key === key);
  const left = new Map(now.flat().map((row) => [row.key, row.ids]));
  return [...rows.slice(at), ...rows.slice(0, Math.max(at, 0)).reverse()].flatMap((row) => {
    const ids = left.get(row.key) ?? [];
    return [...ids.slice(part, part + 1), ...ids.filter((_, i) => i !== part)];
  });
}

function placeNow({ lists, open }: Props): Place | null {
  const el = document.activeElement;
  for (const { key, ids } of lists.flat()) {
    const part = el?.id ? ids.indexOf(el.id) : -1;
    if (part >= 0) return { key, part, el, lists };
  }
  return open === null ? null : { key: open, part: 0, el: null, lists };
}

export class KeepRowFocus extends Component<Props> {
  private owed: Place | null = null;

  getSnapshotBeforeUpdate(before: Props): Place | null {
    return placeNow(before);
  }

  componentDidUpdate(_before: unknown, _state: unknown, place: Place | null) {
    const { lists, open, hold = false } = this.props;
    if (place && (place.el ? !place.el.isConnected : open === null)) this.owed = place;
    if (hold || !this.owed) return;
    const { owed } = this;
    this.owed = null;
    if (owed.key === open || !focusNowhere()) return;
    const how = pressBefore()?.key === undefined ? QUIET : { preventScroll: true };
    for (const id of [...idsNear(owed, lists), TITLE]) {
      const el = document.getElementById(id);
      el?.focus(how);
      if (el && document.activeElement === el) return;
    }
  }

  render() {
    return null;
  }
}
