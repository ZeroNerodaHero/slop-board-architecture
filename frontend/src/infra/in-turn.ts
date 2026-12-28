type Go = (waited: boolean) => Promise<void>;

const lines = new Map<string, Go[]>();

export async function inTurn(key: string, go: Go, each = false): Promise<void> {
  const waiting = lines.get(key);
  if (waiting) {
    if (!each) waiting.length = 0;
    waiting.push(go);
    return;
  }
  const line: Go[] = [];
  lines.set(key, line);
  try {
    await go(false);
    for (let next = line.shift(); next; next = line.shift()) await next(true);
  } finally {
    lines.delete(key);
  }
}
