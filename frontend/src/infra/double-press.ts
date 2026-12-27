import { DOUBLE_MS } from './press-guard.ts';

export function pressTime(e: Event): number {
  const now = performance.now();
  return e.timeStamp > 0 && e.timeStamp <= now ? e.timeStamp : now;
}

export class DoublePress {
  private last = new Map<string, number>();

  again(what: string, at: number): boolean {
    for (const [other, was] of this.last) if (at - was >= DOUBLE_MS) this.last.delete(other);
    const again = this.last.has(what);
    this.last.set(what, at);
    return again;
  }
}

const friends = new DoublePress();

export const friendPressedTwice = (name: string, e: Event) => friends.again(name, pressTime(e));
