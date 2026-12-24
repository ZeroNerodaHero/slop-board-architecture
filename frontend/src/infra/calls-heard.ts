const ORDER = { ringing: 0, accepted: 1, declined: 2, missed: 2, ended: 2 } as const;
const KEPT = 32;

export type CallStep = keyof typeof ORDER;
export type CallOver = Exclude<CallStep, 'ringing' | 'accepted'>;

export const isCallStep = (what: unknown): what is CallStep => typeof what === 'string' && Object.hasOwn(ORDER, what);
export const isCallOver = (what: CallStep): what is CallOver => ORDER[what] === ORDER.ended;

export class HeardCalls<T> {
  private readonly calls = new Map<string, { what: CallStep; kept: T }>();

  hear(id: string, what: CallStep, kept: T): boolean {
    const known = this.calls.get(id)?.what;
    if (known && (isCallOver(known) || ORDER[what] < ORDER[known])) return false;
    this.calls.delete(id);
    this.calls.set(id, { what, kept });
    if (this.calls.size > KEPT) this.calls.delete(this.calls.keys().next().value!);
    return true;
  }

  of(id: string): { what: CallStep; kept: T } | undefined {
    return this.calls.get(id);
  }

  all(): T[] {
    return [...this.calls.values()].map((call) => call.kept);
  }

  clear() {
    this.calls.clear();
  }
}
