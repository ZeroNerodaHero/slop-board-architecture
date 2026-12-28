import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';

import { comesBeside, type Late } from '@/infra/late-notice';
import { canStandBeside, noticeHost, standBeside, takesFront } from '@/infra/notice-focus';

export function useNoticePlace(late?: Late, always = false) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<{ host: Element | null; beside: boolean }>({ host: null, beside: always });
  useLayoutEffect(() => {
    const beside = always || (late !== undefined && comesBeside(anchor.current, late));
    setPlace({ host: beside ? noticeHost() : (anchor.current?.ownerDocument.body ?? null), beside });
  }, [always]);
  return { anchor, ...place, move: () => setPlace({ host: noticeHost(), beside: true }) };
}

interface Beside {
  move: () => void;
  focus: (dialog: HTMLDialogElement) => void;
  close: () => void;
}

export function useBeside({ move, focus, close }: Beside) {
  const room = useRef<HTMLDivElement | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const [unfocused, setUnfocused] = useState(false);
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
    const front = () => {
      if (at) takesFront(dialog);
      dialog.showModal();
      focus(dialog);
    };
    if (!canStandBeside(at)) return front();
    dialog.setAttribute('open', '');
    setUnfocused(true);
    stop.current = standBeside(at, {
      close: () => closeNow.current(),
      front: () => {
        if (at.parentElement !== noticeHost()) return move();
        leave();
        const turnedTo = dialog.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
        dialog.removeAttribute('open');
        setUnfocused(false);
        front();
        turnedTo?.focus();
      }
    });
  };
  return { room, unfocused, show, leave };
}

interface NoticeRoomProps {
  id: string;
  room: RefObject<HTMLDivElement | null>;
  said: ReactNode;
  onDown: () => void;
  onPress: () => void;
  children: ReactNode;
}

export function NoticeRoom({ id, room, said, onDown, onPress, children }: NoticeRoomProps) {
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
        {said}
      </p>
    </div>
  );
}
