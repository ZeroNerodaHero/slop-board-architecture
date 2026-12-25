export const QUIET_MS = 45_000;
export const ANSWER_MS = 180_000;
const SLEPT_MS = 5_000;

export interface UploadLimit {
  moved: (all: boolean) => void;
  end: () => void;
}

const running = new Set<() => void>();

export function uploadLimit(giveUp: () => void): UploadLimit {
  let wait = QUIET_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = () => {
    clearTimeout(timer);
    const due = Date.now() + wait;
    timer = setTimeout(() => {
      if (Date.now() - due > SLEPT_MS) start();
      else giveUp();
    }, wait);
  };
  running.add(start);
  start();
  return {
    moved: (all) => {
      if (all) wait = ANSWER_MS;
      for (const again of running) again();
    },
    end: () => {
      clearTimeout(timer);
      running.delete(start);
    }
  };
}
