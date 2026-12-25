import { type AboutBlock, markdownToHtml } from '@/infra/about-blocks';

import { loadOf, tangled } from './directions';
import { hasLongRun } from './long-words';

const SIZES_MOST = 3;
const PARTS = /<(\/?)([a-z0-9]+)([^>]*)>|[^<]+/gi;
const ENDS_LINE = /^(?:p|br|li|ul|ol|h2|h3|blockquote)$/i;
const SIGNS: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };

export function neverWritten(html: string): boolean {
  const spans: boolean[] = [];
  const loads: number[] = [];
  let sizes = 0;
  let line = '';
  for (const [part, close, tag, marks] of html.matchAll(PARTS)) {
    if (tag === undefined) {
      const text = part.replace(/&(?:lt|gt|quot|#39|amp);/g, (sign) => SIGNS[sign] ?? sign);
      if (hasLongRun(text)) return true;
      line += text;
    } else if (ENDS_LINE.test(tag)) {
      loads.push(loadOf(line));
      line = '';
    } else if (/^span$/i.test(tag)) {
      if (close) sizes -= Number(spans.pop() ?? false);
      else {
        spans.push(/data-size=/i.test(marks ?? ''));
        sizes += Number(spans.at(-1));
        if (sizes > SIZES_MOST) return true;
      }
    }
  }
  loads.push(loadOf(line));
  return tangled(loads).length > 0;
}

export function waits(b: AboutBlock): boolean {
  return neverWritten(b.html ?? markdownToHtml(b.md));
}

export function guessedHeight(letters: number, wide: number): number {
  return Math.round((letters * 160) / Math.max(40, wide - 26));
}
