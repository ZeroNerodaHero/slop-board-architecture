export function onePerKey<A extends string[], T>(owner: () => unknown, work: (...args: A) => Promise<T>): (...args: A) => Promise<T> {
  const running = new Map<string, Promise<T>>();
  return (...args) => {
    const key = JSON.stringify([owner(), ...args]);
    const before = running.get(key);
    if (before) return before;
    const mine = work(...args).finally(() => running.delete(key));
    running.set(key, mine);
    return mine;
  };
}
