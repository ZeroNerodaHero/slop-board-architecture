const KEY_STEP: Record<string, (value: number, max: number, min: number, step: number) => number> = {
  ArrowUp: (value, _, __, step) => value + step,
  ArrowDown: (value, _, __, step) => value - step,
  PageUp: (_, max) => max,
  PageDown: (_, __, min) => min
};

export const clampStep = (n: number, max: number, min = 1) => Math.min(max, Math.max(min, n));

export const canLess = (value: number, min = 1) => value > min;

export const canMore = (value: number, max: number) => value < max;

export function stepTo(key: string, value: number, max: number, min = 1, step = 1): number | null {
  const move = KEY_STEP[key];
  return move ? clampStep(move(value, max, min, step), max, min) : null;
}
