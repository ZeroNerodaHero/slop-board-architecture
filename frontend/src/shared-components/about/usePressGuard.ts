import { type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { type PressBy, PressGuard, type PressMeans } from '@/infra/press-guard';

const PRESS_KEYS = ['Enter', ' '];
const byPointer = (e: { pointerType: string }): PressBy => (e.pointerType === 'mouse' ? 'mouse' : 'touch');

function byClick(e: MouseEvent): PressBy {
  if (e.detail === 0) return 'keys';
  const { pointerType } = e.nativeEvent as globalThis.MouseEvent & { pointerType?: string };
  return pointerType ? byPointer({ pointerType }) : 'mouse';
}

export function usePressGuard(running: RefObject<number>) {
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
      guard.end(byPointer(e), performance.now());
      sync();
    };
    const keyUp = (e: globalThis.KeyboardEvent) => {
      if (!PRESS_KEYS.includes(e.key) && e.key !== 'Meta') return;
      guard.end('keys', performance.now());
      sync();
    };
    const keyDown = (e: globalThis.KeyboardEvent) => {
      if (!e.repeat || !PRESS_KEYS.includes(e.key)) return;
      guard.repeat(performance.now());
      sync();
    };
    const away = () => {
      guard.endAll(performance.now());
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

  return useMemo(
    () => ({
      held,
      setFailed: (failed: boolean) => {
        guard.setFailed(failed, performance.now());
        sync();
      },
      take: (e: MouseEvent): PressMeans => {
        const means = guard.take(byClick(e), running.current > 0, performance.now());
        sync();
        return means;
      },
      on: {
        onPointerDown: (e: PointerEvent) => {
          guard.start(byPointer(e), running.current > 0, performance.now());
          sync();
        },
        onPointerLeave: (e: PointerEvent) => {
          if (e.pointerType === 'mouse') guard.leave('mouse');
        },
        onKeyDown: (e: KeyboardEvent) => {
          if (!PRESS_KEYS.includes(e.key)) return;
          if (e.repeat) {
            e.preventDefault();
            return;
          }
          guard.start('keys', running.current > 0, performance.now());
          sync();
        },
        onBlur: () => guard.leave('keys')
      }
    }),
    [guard, held, running, sync]
  );
}

export type PressHandlers = ReturnType<typeof usePressGuard>['on'];
