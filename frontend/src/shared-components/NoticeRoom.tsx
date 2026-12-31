import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';

import { comesBeside, type Late } from '@/infra/late-notice';
import { canStandBeside, noticeHost, standBeside, takesFront } from '@/infra/notice-focus';

export interface Move {
  go: () => void;
  made: boolean;
}

export function useNoticePlace(late?: Late, always = false) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState({ host: null as Element | null, beside: always, moved: false });
  useLayoutEffect(() => {
    const beside = always || (late !== undefined && comesBeside(anchor.current, late));
    setPlace({ host: beside ? noticeHost() : (anchor.current?.ownerDocument.body ?? null), beside, moved: false });
  }, [always]);
  const { host, beside, moved } = place;
  const move: Move = { go: () => setPlace({ host: noticeHost(), beside: true, moved: true }), made: moved };
  return { anchor, host, beside, move };
}

export type Told = 'came' | number | null;

export const toldAgain = (told: Told): Told => (typeof told === 'number' ? told + 1 : 1);

interface Beside {
  move: Move;
  focus: (dialog: HTMLDialogElement) => void;
  opens?: (dialog: HTMLDialogElement) => void;
  close: () => void;
}

export function useBeside({ move, focus, opens, close }: Beside) {
  const room = useRef<HTMLDivElement | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const [told, setTold] = useState<Told>(null);
  const closeNow = useRef(close);
  useLayoutEffect(() => {
    closeNow.current = close;
  });

  const leave = (): boolean => {
    const stood = stop.current !== null;
    stop.current?.();
    stop.current = null;
    return stood;
  };
  const show = (dialog: HTMLDialogElement) => {
    const at = room.current;
    const front = (turnedTo?: HTMLElement | null) => {
      if (at) takesFront(dialog);
      dialog.showModal();
      focus(dialog);
      turnedTo?.focus(opens && { preventScroll: true });
      opens?.(dialog);
    };
    if (!canStandBeside(at)) return front();
    dialog.setAttribute('open', '');
    if (!move.made) setTold('came');
    stop.current = standBeside(at, {
      close: () => closeNow.current(),
      again: () => setTold(toldAgain),
      front: () => {
        if (at.parentElement !== noticeHost()) return move.go();
        leave();
        const turnedTo = dialog.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
        dialog.removeAttribute('open');
        setTold(null);
        front(turnedTo);
      }
    });
    opens?.(dialog);
  };
  return { room, told, show, leave };
}

export function Again({ id, told, children }: { id: string; told: Told; children: ReactNode }) {
  return (
    <p id={id} role="status" className="sr-only">
      {typeof told === 'number' && <span key={told}>{children}</span>}
    </p>
  );
}

interface NoticeRoomProps {
  id: string;
  room: RefObject<HTMLDivElement | null>;
  told: Told;
  said: ReactNode;
  onDown: () => void;
  onPress: () => void;
  children: ReactNode;
}

export function NoticeRoom({ id, room, told, said, onDown, onPress, children }: NoticeRoomProps) {
  return (
    <div
      ref={room}
      id={`${id}-room`}
      data-notice-room=""
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onDown();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onPress();
      }}
    >
      {children}
      <p id={`${id}-said`} role="alert" className="sr-only">
        {told === 'came' && said}
      </p>
      <Again id={`${id}-again`} told={told}>
        {said}
      </Again>
    </div>
  );
}
