import { useEffect } from 'react';

import { QUIET } from '@/infra/focus-trap';

export function useFocusBack(opener: string | null) {
  useEffect(() => {
    if (!opener) return;
    let keyed = false;
    const heard = (e: Event) => {
      keyed = e.type === 'keydown';
    };
    document.addEventListener('keydown', heard, true);
    document.addEventListener('pointerdown', heard, true);
    return () => {
      document.removeEventListener('keydown', heard, true);
      document.removeEventListener('pointerdown', heard, true);
      const to = document.getElementById(opener);
      const at = document.activeElement;
      if (!to || (at && at !== document.body && !at.contains(to))) return;
      if (at === to && !keyed) to.blur();
      to.focus(keyed ? { preventScroll: true } : QUIET);
    };
  }, [opener]);
}
