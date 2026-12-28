import { pressTime } from '@/infra/double-press';
import type { Made } from '@/infra/press-row';

let last: Made | null = null;
let down = false;

const note = (e: Event, made: Partial<Made>) => {
  last = { x: 0, y: 0, ...made, at: pressTime(e), before: true };
};
const lifted = () => {
  down = false;
};

if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    (e) => {
      down = true;
      note(e, { x: e.clientX, y: e.clientY });
    },
    { capture: true }
  );
  window.addEventListener('keydown', (e) => note(e, { key: e.key }), { capture: true });
  window.addEventListener('pointerup', lifted, { capture: true });
  window.addEventListener('pointercancel', lifted, { capture: true });
}

export const pressBefore = (): Made | null => last && { ...last };
export const pressUnderWay = (): boolean => down;
