import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { pressTime } from '@/infra/double-press';
import { isTypingKey } from '@/infra/notice-focus';
import { pressBefore, pressUnderWay } from '@/infra/press-before';
import { PressRow, SAME_PRESS_MS } from '@/infra/press-row';
import { sinceBack } from '@/infra/sheet-back';

export type LeaveBy = 'press' | 'back';

export function useUnreadSheet(id: string, watching: boolean, up: boolean): (by: LeaveBy) => boolean {
  const [row] = useState(() => new PressRow(pressBefore()));
  const early = useRef(false);

  useLayoutEffect(() => {
    if (!up) return;
    row.show(performance.now());
    early.current = pressUnderWay();
    return () => {
      row.hide();
      early.current = false;
    };
  }, [row, up]);

  useLayoutEffect(() => {
    if (!watching) return;
    const onPointer = (e: PointerEvent) => {
      early.current = row.tap(pressTime(e), e.clientX, e.clientY, e.target instanceof Element && [id, `${id}-room`].includes(e.target.id));
    };
    const keepFocus = (e: MouseEvent) => {
      if (early.current) e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      if (row.key(pressTime(e), e.key, e.repeat) && !isTypingKey(e, id)) e.preventDefault();
    };
    const ended = () => {
      early.current = false;
    };
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('mousedown', keepFocus, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointercancel', ended, true);
    window.addEventListener('click', ended);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('mousedown', keepFocus, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointercancel', ended, true);
      window.removeEventListener('click', ended);
    };
  }, [row, id, watching]);

  return useCallback((by: LeaveBy) => (by === 'back' ? sinceBack() < SAME_PRESS_MS : early.current), []);
}
