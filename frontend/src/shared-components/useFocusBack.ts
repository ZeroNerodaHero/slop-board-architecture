import { useEffect } from 'react';

import { QUIET } from '@/infra/focus-trap';
import { shouldIgnore } from '@/infra/save-shortcut';

export function useFocusBack(opener: string | (() => string) | null, ring = true) {
  useEffect(() => {
    if (!opener) return;
    let keyed = false;
    const typed = (e: KeyboardEvent) => {
      if (!shouldIgnore(e) && (e.key === 'Escape' || e.key === 'Tab')) keyed = true;
    };
    const touched = () => {
      keyed = false;
    };
    document.addEventListener('keydown', typed, true);
    document.addEventListener('pointerdown', touched, true);
    return () => {
      document.removeEventListener('keydown', typed, true);
      document.removeEventListener('pointerdown', touched, true);
      const to = document.getElementById(typeof opener === 'string' ? opener : opener());
      const at = document.activeElement;
      if (!to || (at && at !== document.body && !at.contains(to))) return;
      if (at === to && !(keyed && ring)) to.blur();
      to.focus(keyed && ring ? { preventScroll: true } : QUIET);
    };
  }, [opener, ring]);
}
