const COMPACT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export function compactCount(n: number): string {
  return COMPACT.format(n).toLowerCase();
}

export function counted(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function shortCount(n: number): string {
  const step = (base: number, unit: string) => {
    const whole = Math.floor(n / base);
    return whole < 10 ? `${Math.floor(n / (base / 10)) / 10}${unit}` : `${whole}${unit}`;
  };
  if (n < 1000) return String(n);
  if (n < 1e6) return step(1000, 'k');
  if (n < 1e9) return step(1e6, 'm');
  return step(1e9, 'b');
}
