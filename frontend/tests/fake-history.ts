type State = Record<string, unknown> | null;

export function tab(entries: State[], at = entries.length - 1) {
  const pops: (() => void)[] = [];
  const queue: number[] = [];
  const list = [...entries];
  const urls = list.map(() => 'http://site.test/');
  let index = at;
  const address = (url?: string | null) => new URL(url || urls[index]!, urls[index]).href;
  const history = {
    get state() {
      return list[index];
    },
    get length() {
      return list.length;
    },
    pushState(state: State, _?: string, url?: string | null) {
      const to = address(url);
      list.splice(index + 1);
      urls.splice(index + 1);
      list.push(state);
      urls.push(to);
      index++;
    },
    replaceState(state: State, _?: string, url?: string | null) {
      list[index] = state;
      urls[index] = address(url);
    },
    go: (by: number) => queue.push(by),
    back: () => queue.push(-1),
    forward: () => queue.push(1)
  };
  const window = {
    history,
    setTimeout,
    get location() {
      return new URL(urls[index]!);
    },
    addEventListener: (name: string, run: () => void) => void (name === 'popstate' && pops.push(run)),
    removeEventListener: () => undefined
  };
  const settle = async () => {
    await new Promise((done) => setTimeout(done, 1));
    while (queue.length > 0) {
      const to = index + (queue.shift() ?? 0);
      if (to < 0 || to >= list.length) continue;
      index = to;
      for (const run of pops) run();
      await new Promise((done) => setTimeout(done, 1));
    }
  };
  return { window, history, settle, where: () => index, list, path: () => window.location.pathname + window.location.search };
}
