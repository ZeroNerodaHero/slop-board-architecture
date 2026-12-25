export interface ClockGap {
  least: number;
  most: number;
}

const DATE_STEP_MS = 1000;

let gap: ClockGap | null = null;

export function heardServerTime(asked: number, date: string | null): void {
  const at = Date.parse(date ?? '');
  gap = Number.isNaN(at) ? null : { least: asked - at - DATE_STEP_MS, most: Date.now() - at };
}

export function clockGap(): ClockGap | null {
  return gap;
}
