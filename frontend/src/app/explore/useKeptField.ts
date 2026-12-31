import { useRef, useState } from 'react';

import { type GroupRoom, refusedForSure, type SaveTurn } from '@/infra/api';
import { meAtom, sameAccount } from '@/infra/atoms/auth-atoms';
import { roomAtom } from '@/infra/atoms/room-atoms';
import type { Turn } from '@/infra/in-turn';
import { store } from '@/infra/store';
import { type Alike, changedOf, held, landed, left, missed, outdated, sending, shownOf, typedOn, untouched } from '@/infra/typed-value';
import { type Press, saveInTurn, type Tell } from '@/infra/unsaved';

type Edit<T> = T | ((now: T) => T);

export function useBox<T>(first: T): [T, { readonly current: T }, (next: Edit<T>) => void] {
  const [value, setValue] = useState(first);
  const box = useRef(value);
  const [put] = useState(() => (next: Edit<T>) => {
    box.current = typeof next === 'function' ? (next as (now: T) => T)(box.current) : next;
    setValue(box.current);
  });
  return [value, box, put];
}

export const turnKey = (server: string, what: string): string => JSON.stringify([store.get(meAtom), server, what]);

export function roomFollowed(server: string): GroupRoom | null {
  const now = store.get(roomAtom);
  return now?.name === server ? now : null;
}

export const roomNow = (room: GroupRoom): GroupRoom => roomFollowed(room.name) ?? room;

type Ends = (sent: Promise<void>, turn: Turn<unknown>) => Promise<void>;

export function useLastPress<T>(): [T | null, (value: T) => Ends, () => void] {
  const [last, setLast] = useState<{ value: T } | null>(null);
  const pressed = (value: T): Ends => {
    const press = { value };
    setLast(press);
    return (sent, { cut }) => sent.finally(() => !cut.aborted && setLast((now) => (now === press ? null : now)));
  };
  return [last && last.value, pressed, () => setLast(null)];
}

interface KeptField<T> {
  value: T;
  changed: boolean;
  type: (value: T) => void;
  hold: () => void;
  leave: () => void;
  reset: () => void;
  save: (whenDone?: () => void) => void;
}

export function useKeptField<T>({
  what,
  named = what,
  room,
  read,
  alike,
  tell,
  send,
  fits = () => true
}: {
  what: string;
  named?: string;
  room: GroupRoom;
  read: (room: GroupRoom) => T;
  alike: Alike<T>;
  tell: Tell;
  send: (value: T, turn: SaveTurn) => Promise<unknown>;
  fits?: (value: T) => boolean;
}): KeptField<T> {
  const stored = read(room);
  const [typed, box, put] = useBox(untouched(stored));
  const last = useRef<{ value: T; saved: boolean } | null>(null);
  const [lastPress, pressing, startsNew] = useLastPress<T>();

  function save(whenDone?: () => void) {
    const same = sameAccount();
    const asked = box.current;
    if (outdated(asked, stored, alike)) return put(untouched(stored));
    const live = () => read(roomNow(room));
    const pressed = shownOf(asked, live());
    const value = typeof pressed === 'string' ? pressed.trim() : JSON.stringify(pressed).toLowerCase();
    const part = { field: what, what: named, value, stored: () => alike(shownOf(asked, live()), live()) };
    const ends = pressing(pressed);
    const go = async (press: Press, waited: boolean, turn: Turn<T>) => {
      const { cut, leaving } = turn;
      if (!same()) return;
      const live = roomFollowed(room.name);
      const now = live ? read(live) : stored;
      const shown = shownOf(asked, now);
      const value = leaving && !fits(shown) ? ([...leaving.before].reverse().find(fits) ?? shown) : shown;
      const done = () => {
        if (box.current.now === null || alike(box.current.now, value)) whenDone?.();
      };
      const before = last.current;
      if (waited && !leaving && before && alike(value, before.value)) {
        if (!before.saved) return;
        press.owes([]);
        return done();
      }
      if (waited && !leaving && live && !asked.unsure && !box.current.unsure && alike(value, now)) {
        press.owes([]);
        return done();
      }
      if (waited && !fits(value)) return;
      leaving?.cut();
      put((is) => sending(is, value));
      press.owes([part]);
      last.current = { value, saved: false };
      try {
        await send(value, turn);
      } catch (err) {
        if (cut.aborted) return;
        put((is) => missed(is, refusedForSure(err), alike));
        return press.failed(err);
      }
      last.current = { value, saved: true };
      press.done(what);
      if (!same()) return;
      put((is) => landed(is, value, alike));
      done();
    };
    void saveInTurn(turnKey(room.name, what), tell, [part], 0, (press, waited, turn: Turn<T>) => ends(go(press, waited, turn), turn), () => shownOf(asked, live()));
  }

  return {
    value: shownOf(typed, stored),
    changed: changedOf(typed, stored, alike) || (lastPress !== null && !alike(shownOf(typed, stored), lastPress)),
    type: (value) => put((now) => typedOn(now, stored, value, alike)),
    hold: () => put(held),
    leave: () => put((now) => left(now, alike)),
    reset: () => {
      put(untouched(stored));
      startsNew();
    },
    save
  };
}
