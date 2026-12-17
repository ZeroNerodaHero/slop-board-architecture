const COMPACT = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export function compactCount(n: number): string {
  return COMPACT.format(n).toLowerCase();
}
