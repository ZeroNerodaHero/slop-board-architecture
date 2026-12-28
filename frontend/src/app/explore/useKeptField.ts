import { useRef, useState } from 'react';

import { type GroupRoom, refusedForSure } from '@/infra/api';
import { meAtom, sameAccount } from '@/infra/atoms/auth-atoms';
import { roomAtom } from '@/infra/atoms/room-atoms';
import { inTurn } from '@/infra/in-turn';
import { store } from '@/infra/store';
import { type Alike, changedOf, held, landed, left, missed, outdated, sending, shownOf, typedOn, untouched } from '@/infra/typed-value';
import type { Run } from '@/shared-components/late-error';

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

export function roomNow(room: GroupRoom): GroupRoom {
  const now = store.get(roomAtom);
  return now?.name === room.name ? now : room;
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
  room,
  read,
  alike,
  run,
  send,
  fits = () => true
}: {
  what: string;
  room: GroupRoom;
  read: (room: GroupRoom) => T;
  alike: Alike<T>;
  run: Run;
  send: (value: T) => Promise<unknown>;
  fits?: (value: T) => boolean;
}): KeptField<T> {
  const stored = read(room);
  const [typed, box, put] = useBox(untouched(stored));
  const last = useRef<{ value: T; saved: boolean } | null>(null);

  function save(whenDone?: () => void) {
    const same = sameAccount();
    const asked = box.current;
    if (outdated(asked, stored, alike)) return put(untouched(stored));
    void inTurn(turnKey(room.name, what), async (waited) => {
      if (!same()) return;
      const now = read(roomNow(room));
      const typedNow = box.current.now === null ? asked : box.current;
      const value = shownOf(typedNow, now);
      const done = () => {
        if (box.current.now === null || alike(box.current.now, value)) whenDone?.();
      };
      const before = last.current;
      if (waited && before && alike(value, before.value)) return before.saved ? done() : undefined;
      if (waited && !typedNow.unsure && alike(value, now)) return done();
      if (waited && !fits(value)) return;
      put((is) => sending(is, value));
      await run(async () => {
        last.current = { value, saved: false };
        try {
          await send(value);
        } catch (err) {
          put((is) => missed(is, refusedForSure(err), alike));
          throw err;
        }
        last.current = { value, saved: true };
        if (!same()) return;
        put((is) => landed(is, value, alike));
        done();
      });
    });
  }

  return {
    value: shownOf(typed, stored),
    changed: changedOf(typed, stored, alike),
    type: (value) => put((now) => typedOn(now, stored, value, alike)),
    hold: () => put(held),
    leave: () => put((now) => left(now, alike)),
    reset: () => put(untouched(stored)),
    save
  };
}
