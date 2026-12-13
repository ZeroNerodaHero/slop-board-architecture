const KEY_STEP: Record<string, (value: number, max: number) => number> = {
  ArrowUp: (value) => value + 1,
  ArrowDown: (value) => value - 1,
  PageUp: (_, max) => max,
  PageDown: () => 1
};

export const clampStep = (n: number, max: number) => Math.min(max, Math.max(1, n));

export const canLess = (value: number) => value > 1;

export const canMore = (value: number, max: number) => value < max;

export function stepTo(key: string, value: number, max: number): number | null {
  const step = KEY_STEP[key];
  return step ? clampStep(step(value, max), max) : null;
}
