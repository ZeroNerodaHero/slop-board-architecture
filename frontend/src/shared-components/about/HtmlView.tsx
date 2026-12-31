import { type CSSProperties, type ReactNode, useMemo, useRef } from 'react';

import { httpUrl, listStart, sitePath, textSize } from '@/infra/markdown';
import { ExternalLink } from '@/shared-components/ExternalLink';
import { SiteLink } from '@/shared-components/SiteLink';
import { cn } from '@/utils/cn';

import { drawCheaply } from './cheap-drawing.ts';
import { apart, joinsIn, useCutWords } from './cut-words.ts';
import { drawnSigns, tooDear, weightOf } from './drawing-cost.ts';
import { useRoom } from './room';
import { PARTS, signFace, wrapSigns } from './sign-font.ts';
import { boxWords, deepSizes, wayOf } from './size-boxes.ts';

export const FROM = 'posted on this profile.';

export const SIZED =
  '[&_[data-size="xs"]]:text-[length:0.75em] [&_[data-size="sm"]]:text-[length:0.875em] [&_[data-size="lg"]]:text-[length:min(1.25em,8rem)] [&_[data-size="xl"]]:text-[length:min(1.5em,8rem)] [&_[data-size="2xl"]]:text-[length:min(2em,8rem)] [&:not([contenteditable])_[data-size]_[data-size]_[data-size]_[data-size]]:contents';

const BIG_WORDS = '[&_[data-size="lg"]]:leading-relaxed [&_[data-size="xl"]]:leading-relaxed [&_[data-size="2xl"]]:leading-relaxed';

const TAGS: Record<string, string> = {
  p: '',
  h2: `text-base font-bold text-textPrimary ${BIG_WORDS}`,
  h3: `text-sm font-bold text-textPrimary ${BIG_WORDS}`,
  ul: 'list-disc pl-5',
  ol: 'list-decimal pl-5',
  li: '',
  blockquote: 'border-l-2 border-primaryStroke pl-3 text-textSecondary',
  strong: 'font-bold text-textPrimary',
  b: 'font-bold text-textPrimary',
  em: 'italic',
  i: 'italic',
  u: 'underline underline-offset-2',
  s: 'line-through',
  code: 'rounded-control bg-backgroundTertiary px-1 py-0.5 font-code text-[0.875em] text-textPrimary'
};

const NUMBER_FITS = 'marker:text-[length:min(1em,calc((20px+var(--side,12px))/(var(--digits)*0.6+var(--dot,0.46))))] [.font-mono_&]:[--dot:1.3] [.font-serif_&]:[--dot:0.58]';

const LINK = 'text-primaryBlue underline-offset-2 hover:underline';

interface Look {
  plain: boolean;
  site: boolean;
  from: string;
}

function render(node: Node, key: string, look: Look): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (!(node instanceof Element)) return null;
  const tag = node.tagName.toLowerCase();
  const kids = Array.from(node.childNodes, (child, i) => render(child, `${key}.${i}`, look));
  if (tag === 'br') return <br key={key} />;
  if (tag === 'wbr') return <wbr key={key} />;
  const { lineHeight = '' } = (node as HTMLElement).style ?? {};
  const style = lineHeight ? { lineHeight } : undefined;
  if (tag === 'a') {
    const raw = node.getAttribute('href') ?? '';
    const path = look.site ? sitePath(raw) : null;
    const href = path ?? httpUrl(raw);
    if (!href) return <span key={key}>{kids}</span>;
    if (look.plain)
      return (
        <span data-link key={key} className="text-primaryBlue" style={style}>
          {kids}
        </span>
      );
    if (path)
      return (
        <SiteLink data-link key={key} href={path} className={LINK} style={style}>
          {kids}
        </SiteLink>
      );
    return (
      <ExternalLink data-link key={key} href={href} from={look.from} className={LINK} style={style}>
        {kids}
      </ExternalLink>
    );
  }
  const size = tag === 'span' ? textSize(node.getAttribute('data-size')) : null;
  if (size)
    return (
      <span key={key} data-size={size} style={style}>
        {kids}
      </span>
    );
  const signs = tag === 'span' ? node.getAttribute('data-signs') : null;
  if (signs === 'wide' || signs === 'mark')
    return (
      <span key={key} className={PARTS[signs]}>
        {kids}
      </span>
    );
  const from = tag === 'ol' ? listStart(node.getAttribute('start')) : 1;
  if (from !== 1) {
    const next = from + node.children.length;
    const shape = look.site
      ? { 'data-wide': next > 100 || undefined, className: TAGS.ol, style: { '--from': from - 1 } as CSSProperties }
      : { className: cn(TAGS.ol, next > 10 && NUMBER_FITS), style: { ...style, '--digits': `${next - 1}`.length } as CSSProperties };
    return (
      <ol key={key} start={from} {...shape}>
        {kids}
      </ol>
    );
  }
  const cls = TAGS[tag];
  if (cls === undefined) return <span key={key}>{kids}</span>;
  const Tag = tag as 'p';
  return (
    <Tag key={key} className={cls || undefined} style={style}>
      {kids}
    </Tag>
  );
}

export function HtmlView({ html, className, plain = false, site = false, from = FROM }: { html: string; className?: string } & Partial<Look>) {
  const room = useRoom();
  const dear = useMemo(() => tooDear(weightOf(html), room), [html, room]);
  const cheap = dear ? room : null;
  const face = useMemo(() => drawnSigns(weightOf(html)), [html]);
  const nodes = useMemo(() => {
    if (!html) return [];
    const doc = new DOMParser().parseFromString(html, 'text/html');
    if (cheap) drawCheaply(doc.body, weightOf(html), cheap);
    if (deepSizes(html)) boxWords(doc.body, wayOf(html));
    if (face === 'parts') wrapSigns(doc.body);
    return Array.from(doc.body.childNodes, (child, i) => render(child, String(i), { plain, site, from }));
  }, [html, plain, site, from, cheap, face]);
  const root = useRef<HTMLDivElement>(null);
  const cut = useCutWords(root, nodes, !site && joinsIn(html));
  return (
    <div ref={root} className={cn('about-md flex flex-col gap-1.5 text-sm leading-relaxed text-textSecondary [overflow-wrap:anywhere]', SIZED, signFace(face), className)}>
      {apart(nodes, cut)}
    </div>
  );
}
