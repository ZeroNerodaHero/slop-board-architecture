type Go = (waited: boolean) => Promise<void>;

interface Press {
  go: Go;
  by: unknown;
}

const lines = new Map<string, Press[]>();

export async function inTurn(key: string, go: Go, each = false, { by }: { by?: unknown } = {}): Promise<void> {
  const waiting = lines.get(key);
  if (waiting) {
    const kept = each ? waiting : waiting.filter((press) => press.by !== by);
    waiting.splice(0, waiting.length, ...kept, { go, by });
    return;
  }
  const line: Press[] = [];
  lines.set(key, line);
  try {
    await go(false);
    for (let next = line.shift(); next; next = line.shift()) await next.go(true);
  } finally {
    lines.delete(key);
  }
}
