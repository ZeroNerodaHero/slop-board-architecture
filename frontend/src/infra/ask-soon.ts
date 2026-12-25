export const SOON_MS = 2_500;

export interface AskSoon {
  unsure: (who: string) => void;
  sure: (who: string) => void;
  stop: () => void;
}

export function askSoon(ask: () => void): AskSoon {
  const waiting = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    waiting.clear();
  };
  return {
    unsure: (who) => {
      waiting.add(who);
      clearTimeout(timer);
      timer = setTimeout(() => {
        stop();
        ask();
      }, SOON_MS);
    },
    sure: (who) => {
      if (waiting.delete(who) && waiting.size === 0) stop();
    },
    stop
  };
}
