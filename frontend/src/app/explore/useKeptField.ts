import { useLayoutEffect, useRef, useState } from 'react';

import { type GroupRoom, leftUnwritten, refusedForSure, type SaveTurn } from '@/infra/api';
import { meAtom, sameAccount } from '@/infra/atoms/auth-atoms';
import { reloadRoom, roomAtom } from '@/infra/atoms/room-atoms';
import { lastHeld, type Turn } from '@/infra/in-turn';
import { type RoomField, seenOf } from '@/infra/room-changes';
import { store } from '@/infra/store';
import { type Alike, changedOf, held, landed, left, missed, outdated, sending, shownOf, type Typed, typedOn, untouched } from '@/infra/typed-value';
import { type Press, saveInTurn, savesOut, type Tell } from '@/infra/unsaved';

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

type Ends = (sent: Promise<void>, turn: Pick<Turn<unknown>, 'cut'>) => Promise<void>;

export function useLastPress<T>(): [T | null, (value: T) => Ends] {
  const [last, setLast] = useState<{ value: T } | null>(null);
  const pressed = (value: T): Ends => {
    const press = { value };
    setLast(press);
    return (sent, { cut }) => sent.finally(() => !cut.aborted && setLast((now) => (now === press ? null : now)));
  };
  return [last && last.value, pressed];
}

export async function readAgain(room: GroupRoom): Promise<GroupRoom> {
  if (roomFollowed(room.name)) await reloadRoom();
  return roomNow(room);
}

interface Sent<T> {
  current: { value: T; saved: boolean } | null;
}

interface Form<T> {
  typed: { readonly current: Typed<T> };
  sent: Sent<T>;
  heir: ((next: Edit<Typed<T>>) => void) | null;
}

const forms = new Map<string, Form<unknown>>();

function pressedLast<T>(key: string, form: Form<T>) {
  forms.set(key, form as Form<unknown>);
  void savesOut(key)?.then(() => forms.get(key) === form && forms.delete(key));
}

interface KeptField<T> {
  value: T;
  changed: boolean;
  type: (value: T) => void;
  hold: () => void;
  leave: () => void;
  reset: () => void;
  save: (whenDone?: () => void) => void;
  untouched: boolean;
  following: boolean;
  follow: (whenStored: () => void) => boolean;
}

export function useKeptField<T>({
  what,
  field,
  named = what,
  room,
  read,
  alike,
  tell,
  send,
  fits = () => true,
  takesOver = false
}: {
  what: string;
  field: RoomField;
  named?: string;
  room: GroupRoom;
  read: (room: GroupRoom) => T;
  alike: Alike<T>;
  tell: Tell;
  send: (value: T, turn: SaveTurn) => Promise<unknown>;
  fits?: (value: T) => boolean;
  takesOver?: boolean;
}): KeptField<T> {
  const stored = read(room);
  const [typed, box, put] = useBox(untouched(stored));
  const form = useRef<Form<T>>({ typed: box, sent: { current: null }, heir: null });
  const [lastPress, pressing] = useLastPress<T>();
  const [touched, touchedNow, touch] = useBox(false);
  const [followed, followedNow, setFollowed] = useBox<object | null>(null);
  const [onItsWay, onItsWayNow, setOnItsWay] = useBox<{ value: T } | null>(null);

  function showsOnItsWay() {
    const key = turnKey(room.name, what);
    const out = savesOut(key);
    const value = lastHeld<T>(key);
    const mine = out && value !== undefined ? { value } : null;
    setOnItsWay(mine);
    void out?.then((end) => {
      if (!mine || onItsWayNow.current !== mine) return;
      setOnItsWay(null);
      if (end !== 'not stored') return;
      touch(true);
      put((now) => typedOn(now, read(roomNow(room)), mine.value, alike));
    });
  }

  function edit(next: Edit<Typed<T>>) {
    put(next);
    form.current.heir?.(next);
  }

  function takeOver() {
    const key = turnKey(room.name, what);
    const before = forms.get(key) as Form<T> | undefined;
    const ended = savesOut(key);
    const value = lastHeld<T>(key);
    if (!before || before === form.current || !ended || value === undefined) return;
    before.heir = edit;
    form.current.sent = before.sent;
    pressedLast(key, form.current);
    put({ ...before.typed.current, now: value, held: false });
    void pressing(value)(ended.then(() => undefined), { cut: new AbortController().signal });
    void ended.then((end) => {
      if (touchedNow.current) return;
      if (end === 'not stored') return touch(true);
      put((now) => ({ ...untouched(read(roomNow(room))), held: now.held }));
    });
  }

  useLayoutEffect(() => {
    if (takesOver) takeOver();
  }, []);

  function follow(whenStored: () => void): boolean {
    const out = touchedNow.current ? null : savesOut(turnKey(room.name, what));
    if (!out) return false;
    const mine = {};
    setFollowed(mine);
    void out.then((end) => {
      if (followedNow.current !== mine) return;
      setFollowed(null);
      if (end === 'stored') whenStored();
    });
    return true;
  }

  function save(whenDone?: () => void) {
    const same = sameAccount();
    if (!touchedNow.current) return whenDone?.();
    if (outdated(box.current, stored, alike)) return put(untouched(stored));
    const asked = { ...box.current, now: shownOf(box.current, stored) };
    const live = () => read(roomNow(room));
    const last = form.current.sent;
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
      const older = leaving && !fits(shown) ? leaving.before.findLastIndex(fits) : -1;
      const value = leaving?.before[older] ?? shown;
      const pressed = leaving?.pressed[older] ?? turn.pressed;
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
      edit((is) => sending(is, value));
      press.owes([part]);
      last.current = { value, saved: false };
      try {
        await send(value, { ...turn, pressed });
      } catch (err) {
        if (cut.aborted) return;
        const left = leftUnwritten(err);
        edit((is) => (left && is.now !== null && alike(is.now, value) ? untouched(read(roomNow(room))) : missed(is, refusedForSure(err), alike)));
        if (left) void readAgain(room);
        return press.failed(err);
      }
      last.current = { value, saved: true };
      press.done(what);
      if (!same()) return;
      edit((is) => landed(is, value, alike));
      done();
    };
    void saveInTurn(turnKey(room.name, what), tell, [part], 0, (press, waited, turn: Turn<T>) => ends(go(press, waited, turn), turn), { holds: () => shownOf(asked, live()), seen: () => seenOf(roomNow(room), field) });
    if (takesOver) pressedLast(turnKey(room.name, what), form.current);
  }

  return {
    value: onItsWay ? onItsWay.value : shownOf(typed, stored),
    changed: touched && (changedOf(typed, stored, alike) || (lastPress !== null && !alike(shownOf(typed, stored), lastPress))),
    type: (value) => {
      touch(true);
      setFollowed(null);
      setOnItsWay(null);
      put((now) => typedOn(now, stored, value, alike));
    },
    hold: () => put(held),
    leave: () => put((now) => left(now, alike)),
    reset: () => {
      put(untouched(stored));
      touch(false);
      setFollowed(null);
      showsOnItsWay();
    },
    save,
    untouched: !touched,
    following: followed !== null,
    follow
  };
}
