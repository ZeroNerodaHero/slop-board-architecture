import { listStart } from '../../infra/markdown.ts';

export function numberRules(box: HTMLElement): string {
  const starts = new Map<string, Set<number>>();
  for (const list of box.querySelectorAll('ol[start]')) {
    const start = list.getAttribute('start') ?? '';
    const from = listStart(start);
    if (from === 1) continue;
    const digits = `${from + list.children.length - 1}`.length;
    starts.set(start, (starts.get(start) ?? new Set()).add(digits));
  }
  const id = `#${CSS.escape(box.id)}`;
  let rules = '';
  for (const [start, sizes] of starts) {
    const least = Math.min(...sizes);
    for (const digits of [...sizes].sort()) {
      if (digits === 1) continue;
      const longer = digits > least ? `:has(>:nth-child(${10 ** (digits - 1) - listStart(start) + 1}))` : '';
      rules += `${id} ol[start="${start}"]${longer}>li::marker{font-size:min(1em,calc((20px + var(--side,12px))/(${digits}*0.6 + var(--dot,0.46))))}`;
    }
  }
  return rules;
}
