import { type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useMemo, useRef } from 'react';

import { QUIET } from '@/infra/focus-trap';
import { typedIn } from '@/infra/keyboard';
import { shouldIgnore } from '@/infra/save-shortcut';

export interface RetryFocus {
  hand: {
    onPointerDown: (e: ReactPointerEvent) => void;
    onKeyDown: (e: ReactKeyboardEvent) => void;
  };
  pressed: () => void;
  returned: (button: HTMLElement | null) => void;
}

function restOn(list: HTMLElement | null) {
  if (!list || document.activeElement === list) return;
  list.tabIndex = -1;
  list.style.outline = 'none';
  list.addEventListener(
    'blur',
    () => {
      list.removeAttribute('tabindex');
      list.style.outline = '';
    },
    { once: true }
  );
  list.focus(QUIET);
}

export function useRetryFocus(field: RefObject<HTMLElement | null>, list: RefObject<HTMLElement | null>, touch: boolean): RetryFocus {
  const by = useRef<string | null>(null);
  const left = useRef<Element | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  return useMemo(() => {
    const watch = () => {
      stop.current?.();
      const moved = () => {
        left.current = null;
        stop.current = null;
        document.removeEventListener('keydown', typed, true);
        document.removeEventListener('pointerdown', moved, true);
      };
      const typed = (e: KeyboardEvent) => {
        if (!e.repeat) return moved();
        e.preventDefault();
        e.stopPropagation();
      };
      document.addEventListener('keydown', typed, true);
      document.addEventListener('pointerdown', moved, true);
      stop.current = moved;
    };
    return {
      hand: {
        onPointerDown: (e) => {
          by.current = e.pointerType;
        },
        onKeyDown: (e) => {
          if (shouldIgnore(e.nativeEvent)) return;
          if (e.key === 'Enter' || e.key === ' ') by.current = 'keys';
        }
      },
      pressed: () => {
        const how = by.current ?? (touch ? 'touch' : 'mouse');
        by.current = null;
        if (how !== 'keys' && how !== 'mouse') {
          if (!typedIn(document.activeElement)) restOn(list.current);
          return;
        }
        field.current?.focus();
        if (document.activeElement !== field.current) restOn(list.current);
        if (how !== 'keys') return;
        watch();
        left.current = document.activeElement;
      },
      returned: (button) => {
        if (!button || !left.current || document.activeElement !== left.current) return;
        left.current = null;
        button.focus({ preventScroll: true });
      }
    };
  }, [field, list, touch]);
}
