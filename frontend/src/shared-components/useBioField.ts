import { useAtomValue } from 'jotai';
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

import { bioInOneLine, holdMyBio, lookAtMyBio, profileBioWaitsAtom, takeNewerBio } from '@/infra/atoms/profile-atoms';

const PRESS_ENDS = ['pointerup', 'pointercancel', 'contextmenu', 'dragend'];

export function putInOneLine(el: HTMLTextAreaElement) {
  const { words, caret } = bioInOneLine(el.value, el.selectionEnd);
  if (words === el.value) return;
  el.value = words;
  el.setSelectionRange(caret, caret);
}

export function useBioField(field: RefObject<HTMLTextAreaElement | null>) {
  const pressed = useRef(false);
  const waits = useAtomValue(profileBioWaitsAtom);

  useLayoutEffect(() => {
    if (waits && document.activeElement === field.current) field.current?.blur();
  }, [waits]);

  useEffect(() => {
    const released = () => {
      pressed.current = false;
      takeNewerBio();
    };
    document.addEventListener('selectionchange', takeNewerBio);
    for (const end of PRESS_ENDS) document.addEventListener(end, released, true);
    return () => {
      document.removeEventListener('selectionchange', takeNewerBio);
      for (const end of PRESS_ENDS) document.removeEventListener(end, released, true);
    };
  }, []);

  const isPicked = () => field.current !== null && (pressed.current || field.current.selectionStart !== field.current.selectionEnd);

  return {
    waits,
    hold: () => {
      holdMyBio(isPicked);
      lookAtMyBio();
    },
    press: () => {
      pressed.current = true;
    }
  };
}
