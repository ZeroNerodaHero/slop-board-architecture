type State = Record<string, unknown> | null;

export function tab(entries: State[], at = entries.length - 1) {
  const pops: { run: () => void; once: boolean }[] = [];
  const queue: number[] = [];
  const list = [...entries];
  const urls = list.map(() => 'http://site.test/');
  const touched = list.map(() => true);
  let touch = true;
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
      touched.splice(index + 1);
      touched.push(touch);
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
    setTimeout: (run: () => void, ms?: number) => setTimeout(run, ms),
    clearTimeout: (id?: ReturnType<typeof setTimeout>) => clearTimeout(id),
    get location() {
      return new URL(urls[index]!);
    },
    addEventListener: (name: string, run: () => void, options?: { once?: boolean }) => void (name === 'popstate' && pops.push({ run, once: options?.once === true })),
    removeEventListener: (name: string, run: () => void) => {
      const at = pops.findIndex((one) => one.run === run);
      if (name === 'popstate' && at >= 0) pops.splice(at, 1);
    }
  };
  const settle = async () => {
    await new Promise((done) => setTimeout(done, 1));
    while (queue.length > 0) {
      const to = index + (queue.shift() ?? 0);
      if (to < 0 || to >= list.length) continue;
      index = to;
      const told = pops.slice();
      for (const one of told) {
        if (!pops.includes(one)) continue;
        if (one.once) pops.splice(pops.indexOf(one), 1);
        one.run();
      }
      await new Promise((done) => setTimeout(done, 1));
    }
  };
  const pressBack = () => {
    let to = index;
    while (to > 0 && !touched[to]) to -= 1;
    queue.push(to - 1 - index);
  };
  const untouched = () => void (touch = false);
  return { window, history, settle, pressBack, untouched, unload: () => void pops.splice(0), where: () => index, list, path: () => window.location.pathname + window.location.search };
}
