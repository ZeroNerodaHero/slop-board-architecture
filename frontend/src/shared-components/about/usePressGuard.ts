import { type KeyboardEvent, type MouseEvent, type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { pressTime } from '@/infra/double-press';
import { type PressBy, PressGuard, type PressMeans } from '@/infra/press-guard';

const PRESS_KEYS = ['Enter', ' '];
const byPointer = (e: { pointerType: string }): PressBy => (e.pointerType === 'mouse' ? 'mouse' : 'touch');
const byClick = (e: MouseEvent): PressBy => (e.detail === 0 ? 'keys' : 'mouse');

export function usePressGuard() {
  const [guard] = useState(() => new PressGuard());
  const [held, setHeld] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const sync = useCallback(function again() {
    window.clearTimeout(timer.current);
    const wait = guard.waitMs(performance.now());
    setHeld(wait !== 0);
    if (wait) timer.current = window.setTimeout(again, Math.ceil(wait));
  }, [guard]);

  useEffect(() => {
    const letGo = (e: globalThis.PointerEvent) => {
      guard.end(byPointer(e), pressTime(e));
      sync();
    };
    const keyUp = (e: globalThis.KeyboardEvent) => {
      if (!PRESS_KEYS.includes(e.key) && e.key !== 'Meta') return;
      guard.end('keys', pressTime(e));
      sync();
    };
    const keyDown = (e: globalThis.KeyboardEvent) => {
      if (!e.repeat || !PRESS_KEYS.includes(e.key)) return;
      guard.repeat(pressTime(e));
      sync();
    };
    const away = (e: FocusEvent) => {
      guard.endAll(pressTime(e));
      sync();
    };
    window.addEventListener('pointerup', letGo, true);
    window.addEventListener('pointercancel', letGo, true);
    window.addEventListener('keyup', keyUp, true);
    window.addEventListener('keydown', keyDown, true);
    window.addEventListener('blur', away);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener('pointerup', letGo, true);
      window.removeEventListener('pointercancel', letGo, true);
      window.removeEventListener('keyup', keyUp, true);
      window.removeEventListener('keydown', keyDown, true);
      window.removeEventListener('blur', away);
    };
  }, [guard, sync]);

  const free = useCallback(() => {
    guard.free();
    sync();
  }, [guard, sync]);

  const countNext = useCallback(() => guard.countNext(), [guard]);

  return useMemo(
    () => ({
      held,
      setFailed: (failed: boolean) => {
        guard.setFailed(failed, performance.now());
        sync();
      },
      free,
      countNext,
      take: (e: MouseEvent, clicks: number): PressMeans => {
        const means = guard.take(byClick(e), pressTime(e), clicks);
        sync();
        return means;
      },
      on: {
        onPointerDown: (e: PointerEvent) => {
          guard.start(byPointer(e), pressTime(e));
          sync();
        },
        onPointerLeave: (e: PointerEvent) => {
          if (e.pointerType === 'mouse') guard.leave('mouse');
        },
        onKeyDown: (e: KeyboardEvent) => {
          if (!PRESS_KEYS.includes(e.key)) return;
          if (e.repeat) {
            if (guard.wary) e.preventDefault();
            return;
          }
          guard.start('keys', pressTime(e));
          sync();
        },
        onBlur: () => guard.leave('keys')
      }
    }),
    [countNext, free, guard, held, sync]
  );
}

export type PressHandlers = ReturnType<typeof usePressGuard>['on'];
