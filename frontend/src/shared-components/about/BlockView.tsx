import { RiExternalLinkLine, RiGroupLine, RiImageLine, RiMusic2Line, RiVideoLine } from '@remixicon/react';
import { type CSSProperties, Fragment, type ReactNode, type RefObject, createContext, useContext, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import {
  ACCENTS,
  type AboutBlock,
  type AboutPage,
  SUB_MAX,
  TITLE_MAX,
  WEEKDAYS,
  asFilled,
  blockStyle,
  dayShows,
  fileSrc,
  inkOn,
  isVideo,
  markdownToHtml,
  PAD_DEFAULT,
  padOf,
  type TextFit,
  textFit,
  todayIndex
} from '@/infra/about-blocks';
import { textSizeAtom } from '@/infra/atoms/settings-atoms';
import { onFontArrives } from '@/infra/font-arrivals';
import type { PictureSize, PictureSizes } from '@/infra/picture-size';
import { useBackdrop } from '@/infra/small-copy';
import { hostOf } from '@/infra/socials';
import { store } from '@/infra/store';
import type { Full } from '@/infra/title-edit';
import { buttonClassName } from '@/shared-components/Button';
import { ExternalLink } from '@/shared-components/ExternalLink';
import { Face } from '@/shared-components/Face';
import { PlainPicture } from '@/shared-components/PlainPicture';
import { Segmented } from '@/shared-components/Segmented';
import { SOCIAL_ICON } from '@/shared-components/Socials';
import { TapReason } from '@/shared-components/TapReason';
import { TIP_CARD, Tooltip, type TooltipAt } from '@/shared-components/Tooltip';
import { signPieces, useSigns } from '@/shared-components/direction-marks';
import { useLeftVideo } from '@/shared-components/useLeftVideo';
import { cn } from '@/utils/cn';
import { compactCount } from '@/utils/count';

import { cheapPieces } from './cheap-drawing.ts';
import { apart, drawsJoined, joins, pairsIn, useCutWords } from './cut-words.ts';
import { plainWeight, tooDear, weightOf } from './drawing-cost.ts';
import { FaceScale } from './face-scale';
import { FROM, HtmlView } from './HtmlView';
import { InlineText } from './InlineText';
import { markLines } from './link-lines';
import { atOnce, forgetSoon, onResize, settleInTurns, settleLater, settleSoon, type Steps } from './narrow-words.ts';
import { RichText } from './RichText';
import { useRoom } from './room';

export type PageMeta = Omit<AboutPage, 'blocks' | 'changed'>;

export interface Inline {
  id: string;
  on: boolean;
  editable: boolean;
  bar: boolean;
  onPatch: (part: Partial<AboutBlock>) => void;
  onFull?: (what: Full | null) => void;
}

const LONG_TITLE = 28;

const Sizes = createContext<PictureSizes | undefined>(undefined);
const useSize = (file: number): PictureSize | null => useContext(Sizes)?.[file] ?? null;

function layers(shade: string, src: string | null): string {
  return src ? `${shade}, url("${src}")` : shade;
}

const NEUTRAL = 'linear-gradient(90deg, #0d1530, #1b2a55 55%, #2d2140)';

export function accentBg(accent: string): string {
  if (!accent) return NEUTRAL;
  return `linear-gradient(90deg, color-mix(in srgb, ${accent} 45%, #0b0b10), ${accent})`;
}

export function blendBg(b: Pick<AboutBlock, 'accent' | 'from' | 'to'>): string {
  if (!b.from && !b.to) return accentBg(b.accent);
  const [a, z] = b.accent ? [`color-mix(in srgb, ${b.accent} 45%, #0b0b10)`, b.accent] : ['#0d1530', '#2d2140'];
  return `linear-gradient(90deg, ${b.from || a}, ${b.to || z})`;
}

const INKED = '[&_*:not([data-link],[data-link]_*)]:text-inherit';
const TINTED = '[&_[data-link]]:text-[var(--ab-tint)]';

function look(b: AboutBlock, boxed: boolean, paint: boolean): { style: CSSProperties; className: string } {
  return { style: blockStyle(b, boxed, paint) as CSSProperties, className: cn(b.ink && INKED, b.tint && TINTED) };
}

const FONT: Record<AboutBlock['font'], string> = { geist: 'font-sans', mono: 'font-mono', serif: 'font-serif', display: 'font-sans' };
const ALIGN: Record<AboutBlock['align'], string> = { left: 'text-left', center: 'text-center', right: 'text-right' };
const JUSTIFY: Record<AboutBlock['align'], string> = { left: 'justify-start', center: 'justify-center', right: 'justify-end' };
const CARD = 'rounded-card border border-primaryStroke bg-backgroundSecondary';
const BREAKS = '[overflow-wrap:anywhere]';
const TITLE = cn('text-sm font-bold text-textPrimary', BREAKS);
const HEADER =
  "flex min-h-14 flex-col overflow-hidden bg-cover bg-center px-3 pb-2.5 before:h-2.5 before:content-[''] [[data-fitting]_&]:shrink-0 [[data-fitting]_&]:overflow-visible [[data-fitting]_&]:before:h-0";
const HEADING_FACE = 'relative aspect-square h-auto w-[min(3.5rem,100%)] shrink-0 rounded-avatar text-xl';
const HEADING_ROW = 'data-[under]:my-auto data-[under]:flex-col data-[under]:gap-2';
const HEADING_UNDER: Record<AboutBlock['align'], string> = {
  left: 'data-[under]:items-start',
  center: 'data-[under]:items-center',
  right: 'data-[under]:items-end'
};
const HEADING_WORDS = cn('min-w-0', BREAKS, '[[data-under]_&]:w-full [[data-under]_&]:flex-none');
const HEADING_TITLE = '[[data-under]_&]:text-[length:clamp(0.875rem,100cqw,1.5rem)]';
const FACE_AND_GAP = 4.5;
const LEAST_ROW = 5.25;
const ART_LEAST = 10.25;
const BESIDE_ART = 'pr-[clamp(0.75rem,(100%_-_10.25rem)*10000_+_6rem,6rem)]';
const ART_ROOM = 'pointer-events-none absolute inset-0 [container-type:inline-size]';
const ART = 'absolute right-12 top-4 size-10 [@container(width<10.25rem)]:hidden';
const TIGHT = 'tight:flex-col tight:gap-0.5 tight:rounded-card tight:px-0 tight:py-1.5 tight:text-center tight:[font-variant-ligatures:none]';
const LINK_LINES = 'data-[lines]:rounded-card';
const WIDER = 'tight:-mx-1.5';
const ROOM = 'min-w-0 [container-type:inline-size]';
const NEVER_SMALLER = 99;
const sideRoom = (px: number) => ({ '--side': `${px}px` }) as CSSProperties;

function shortLink(href: string): string {
  try {
    const url = new URL(href);
    return `${url.host.replace(/^www\./, '')}${url.pathname === '/' ? '' : url.pathname}`;
  } catch {
    return href;
  }
}

function fmtClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function PlayGlyph({ size, playing = false, className }: { size: number; playing?: boolean; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width={size} height={size} fill="currentColor" className={className}>
      {playing ? (
        <>
          <rect x="6" y="5" width="4" height="14" />
          <rect x="14" y="5" width="4" height="14" />
        </>
      ) : (
        <polygon points="6,4 20,12 6,20" />
      )}
    </svg>
  );
}

function htmlOf(b: AboutBlock): string {
  return b.html ?? markdownToHtml(b.md);
}

function Missing({ icon, word }: { icon: ReactNode; word: string }) {
  return (
    <div className="flex h-full min-h-12 items-center justify-center gap-2 rounded-card border border-dashed border-secondaryStroke text-sm text-textTertiary">
      {icon}
      {word}
    </div>
  );
}

function Title({ b, children, className, words }: { b: AboutBlock; children: ReactNode; className?: string; words?: RefObject<HTMLHeadingElement | null> }) {
  return <h3 ref={words} className={cn(TITLE, b.font === 'display' && 'font-extrabold uppercase tracking-wide', className)}>{children}</h3>;
}

const whiteInked = (b: AboutBlock) => (b.fill === 'accent' || b.fill === 'image') && !b.ink;

const paintedGround = (b: AboutBlock) => b.fill === 'accent' || b.fill === 'image' || (b.fill === 'card' && b.paint !== '');

function titled(b: AboutBlock, ink?: Inline): boolean {
  return Boolean(b.title) || Boolean(ink?.editable);
}

function TitleText({ b, ink, word = 'title' }: { b: AboutBlock; ink?: Inline; word?: string }) {
  if (!ink) return b.title;
  return (
    <InlineText
      id={`${ink.id}-title`}
      value={b.title}
      max={TITLE_MAX}
      label={word}
      placeholder={word}
      editable={ink.editable}
      painted={paintedGround(b)}
      onChange={(title) => ink.onPatch({ title })}
    />
  );
}

function TitleRow({ b, ink, className }: { b: AboutBlock; ink?: Inline; className?: string }) {
  if (!titled(b, ink)) return null;
  return (
    <Title b={b} className={className}>
      <TitleText b={b} ink={ink} />
    </Title>
  );
}

function Shell({
  b,
  name,
  children,
  pad = true,
  fit,
  frame,
  guide = false,
  className
}: {
  b: AboutBlock;
  name: string;
  children: ReactNode;
  pad?: boolean;
  fit?: TextFit;
  frame?: RefObject<HTMLDivElement | null>;
  guide?: boolean;
  className?: string;
}) {
  const paint = look(b, b.fill !== 'none', b.fill === 'card');
  const room = sideRoom(b.fill === 'none' ? 4 : PAD_DEFAULT);
  const own = useRef<HTMLDivElement>(null);
  const ground = frame ?? own;
  const backdrop = useBackdrop(b.fill === 'image' ? fileSrc(name, b.bg) : null, ground, useSize(b.bg));
  const back: CSSProperties =
    b.fill === 'accent'
      ? { backgroundImage: blendBg(b) }
      : b.fill === 'image'
        ? { backgroundImage: layers('linear-gradient(rgb(0 0 0 / 0.55), rgb(0 0 0 / 0.55))', backdrop) }
        : {};
  const style = { ...room, ...back };
  return (
    <div
      ref={ground}
      style={{ ...style, ...fit?.style, ...paint.style }}
      className={cn(
        'relative flex h-full min-w-0 flex-col gap-2',
        FONT[b.font],
        ALIGN[b.align],
        b.fill === 'card' && CARD,
        (b.fill === 'accent' || b.fill === 'image') &&
          'overflow-hidden rounded-card border border-transparent bg-cover bg-center text-white [&_*]:text-inherit [[data-fitting]_&]:overflow-visible',
        pad && b.fill !== 'none' && !fit && 'p-3',
        fit?.className,
        paint.className,
        className
      )}
    >
      {guide && fit && (
        <>
          <span
            aria-hidden
            data-pad-band=""
            style={{ borderWidth: fit.band }}
            className="pointer-events-none absolute inset-0 rounded-[inherit] border-solid border-primaryBlue/[0.06]"
          />
          <span
            aria-hidden
            data-pad-guide=""
            style={{ inset: fit.inset }}
            className="pointer-events-none absolute border border-dashed border-primaryBlue/50 soft:rounded-sm bubble:rounded-sm"
          />
        </>
      )}
      {children}
    </div>
  );
}

function lettersOf(text: string): string[] {
  return 'Segmenter' in Intl ? Array.from(new Intl.Segmenter().segment(text), ({ segment }) => segment) : [...text];
}

let pen: CanvasRenderingContext2D | null | undefined;

function widestLetter(words: HTMLElement): number {
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return 0;
  const walk = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  let most = 0;
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const look = getComputedStyle(node.parentElement!);
    pen.font = `${look.fontStyle} ${look.fontWeight} ${look.fontSize} ${look.fontFamily}`;
    for (const letter of new Set(lettersOf(node.nodeValue ?? ''))) {
      if (letter.trim()) most = Math.max(most, pen.measureText(letter).width + (parseFloat(look.letterSpacing) || 0));
    }
  }
  return most;
}

function placeWords(row: HTMLElement | null, art: boolean) {
  const words = row?.lastElementChild;
  if (!row || !(words instanceof HTMLElement)) return;
  const wide = parseFloat(getComputedStyle(row).width);
  if (!wide) return;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const bare = art && parseFloat(getComputedStyle(row.parentElement!).width) < ART_LEAST * rem;
  row.toggleAttribute('data-under', bare || wide <= LEAST_ROW * rem || widestLetter(words) > wide - FACE_AND_GAP * rem + 0.05);
}

function HeadingRow({ align, art, children }: { align: AboutBlock['align']; art: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => placeWords(ref.current, art));
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    const again = () => placeWords(row, art);
    const sized = new ResizeObserver(again);
    for (const el of [row, ...row.children]) sized.observe(el);
    const stop = onFontArrives(again);
    return () => {
      sized.disconnect();
      stop();
    };
  }, [art]);
  return (
    <div ref={ref} className={cn('flex w-full items-center gap-4', JUSTIFY[align], HEADING_ROW, HEADING_UNDER[align])}>
      {children}
    </div>
  );
}

function Heading({ b, name, meta, ink }: { b: AboutBlock; name: string; meta: PageMeta; ink?: Inline }) {
  const banner = b.fill === 'accent' || b.fill === 'image';
  const art = banner && !b.accent && !b.from && !b.to && b.fill === 'accent' && !(ink && [...b.title].length > LONG_TITLE);
  const big = cn('text-2xl leading-tight text-textPrimary', b.font === 'display' || b.font === 'geist' ? 'font-extrabold tracking-tight' : 'font-bold', HEADING_TITLE);
  const body = (
    <div className={cn('flex min-h-20 [container-type:inline-size]', banner && 'px-3 py-5', art && BESIDE_ART)}>
      <HeadingRow align={b.align} art={art}>
        <Face name={name} version={meta.avatar} className={HEADING_FACE} />
        {ink ? (
          <div className={cn('flex-1', HEADING_WORDS, ALIGN[b.align])}>
            <h2 className={big}>
              <InlineText
                id={`${ink.id}-title`}
                value={b.title}
                max={TITLE_MAX}
                label="heading"
                placeholder="heading"
                editable={ink.editable}
                painted={paintedGround(b)}
                next={`${ink.id}-sub`}
                onChange={(title) => ink.onPatch({ title })}
              />
            </h2>
            <p className="text-sm text-textSecondary">
              <InlineText
                id={`${ink.id}-sub`}
                value={b.sub}
                max={SUB_MAX}
                label="tagline"
                placeholder="tagline"
                editable={ink.editable}
                painted={paintedGround(b)}
                onChange={(sub) => ink.onPatch({ sub })}
              />
            </p>
          </div>
        ) : (
          <div className={cn(HEADING_WORDS, ALIGN[b.align])}>
            <h2 className={big}>{signPieces(b.title || name)}</h2>
            {b.sub && <p className="text-sm text-textSecondary">{signPieces(b.sub)}</p>}
          </div>
        )}
      </HeadingRow>
    </div>
  );
  return (
    <Shell b={b} name={name} pad={!banner}>
      {art && (
        <div aria-hidden className={ART_ROOM}>
          <svg viewBox="0 0 40 40" className={ART}>
            <circle cx="20" cy="20" r="20" fill="#f3e3a3" />
          </svg>
        </div>
      )}
      {b.href && !ink ? (
        <ExternalLink href={b.href} from={FROM} className="block">
          {body}
        </ExternalLink>
      ) : (
        body
      )}
    </Shell>
  );
}

function Picture({ b, name, edit, still }: { b: AboutBlock; name: string; edit: boolean; still: boolean }) {
  const size = useSize(b.file);
  if (b.file === 0) return edit ? <Missing icon={<RiImageLine size={16} aria-hidden />} word="picture or video" /> : null;
  if (isVideo(b))
    return (
      <Shell b={b} name={name}>
        <Player src={fileSrc(name, b.file)} className="h-full min-h-0" fit="object-cover" still={still} />
      </Shell>
    );
  const img = (
    <PlainPicture
      src={fileSrc(name, b.file)}
      keepsShape
      box="own"
      hint={size}
      alt={b.title}
      loading={still ? 'lazy' : undefined}
      draggable={false}
      className="block h-full min-h-0 w-full rounded-card border border-primaryStroke bg-black object-cover"
    />
  );
  return (
    <Shell b={b} name={name}>
      {b.href ? (
        <ExternalLink
          href={b.href}
          from={FROM}
          aria-label={b.title || shortLink(b.href)}
          className={cn(
            'block h-full rounded-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue',
            !edit && SHADE_HOST
          )}
        >
          {img}
          {!edit && <HoverShade />}
        </ExternalLink>
      ) : (
        img
      )}
    </Shell>
  );
}

const CHIP_INKS = '[&&]:text-[rgb(var(--day-ink))] [&&]:hover:text-[rgb(var(--picture-ink))]';

function Chips({ b, name, meta }: { b: AboutBlock; name: string; meta: PageMeta }) {
  if (meta.socials.links.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0 max-md:gap-[18px]">
      {meta.socials.links.map((link, i) => {
        const Icon = SOCIAL_ICON[link.kind];
        const word = link.label || link.kind;
        const host = hostOf(link.url);
        return (
          <li key={`${link.url}-${i}`}>
            <Tooltip content={`${word} · ${host}`}>
              <ExternalLink
                href={link.url}
                from={`${name} put this link here, not this site.`}
                aria-label={`${word}, ${host}`}
                className={cn(
                  "relative flex size-7 items-center justify-center rounded-control border border-primaryStroke bg-background text-textSecondary transition-colors hover:border-primaryBlue hover:text-textPrimary max-md:after:absolute max-md:after:-inset-[9px] max-md:after:content-['']",
                  whiteInked(b) && CHIP_INKS
                )}
              >
                <Icon size={14} aria-hidden />
              </ExternalLink>
            </Tooltip>
          </li>
        );
      })}
    </ul>
  );
}

function SocialsBlock({ b, name, meta, edit, ink }: { b: AboutBlock; name: string; meta: PageMeta; edit: boolean; ink?: Inline }) {
  if (meta.socials.links.length === 0) return edit ? <Missing icon={<RiGroupLine size={16} aria-hidden />} word="socials" /> : null;
  return (
    <Shell b={b} name={name}>
      <TitleRow b={b} ink={ink} />
      <div className={cn('flex', JUSTIFY[b.align])}>
        <Chips b={b} name={name} meta={meta} />
      </div>
    </Shell>
  );
}

function Player({ src, className, fit, still = false }: { src: string; className: string; fit?: string; still?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useLeftVideo(ref);
  const [on, setOn] = useState(false);
  const [length, setLength] = useState(0);
  if (still)
    return (
      <div className={cn('flex w-full items-center justify-center overflow-hidden rounded-card border border-primaryStroke bg-black text-white', className)}>
        <PlayGlyph size={40} className="[&&&]:text-white" />
      </div>
    );
  return (
    <div className={cn('relative w-full overflow-hidden rounded-card border border-primaryStroke bg-black', className)}>
      <video
        ref={ref}
        src={src}
        preload="metadata"
        playsInline
        controls={on}
        onLoadedMetadata={(e) => setLength(e.currentTarget.duration)}
        onEnded={() => setOn(false)}
        className={cn('h-full w-full', fit)}
      />
      {!on && (
        <button
          type="button"
          aria-label="play the clip"
          onClick={() => {
            setOn(true);
            ref.current?.play().catch(() => setOn(false));
          }}
          className="absolute inset-0 flex items-center justify-center text-white"
        >
          <PlayGlyph size={40} className="[&&&]:text-white" />
          {length > 0 && <span className="absolute bottom-2 right-2 rounded-control bg-black/70 px-1.5 text-xs tabular-nums [&&&]:text-white">{fmtClock(length)}</span>}
        </button>
      )}
    </div>
  );
}

function Rich({ b, ink, className }: { b: AboutBlock; ink: Inline; className?: string }) {
  return (
    <RichText
      id={`${ink.id}-md`}
      md={b.md}
      label="text"
      placeholder="text"
      editable={ink.editable}
      bar={ink.bar}
      onChange={(md) => ink.onPatch({ md })}
      onFull={ink.onFull}
      className={className}
      kit="marks"
    />
  );
}

const SHADE_HOST = 'group/shade relative cursor-pointer';

function HoverShade() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[rgb(0_0_0/var(--hover-shade))] opacity-0 transition-opacity duration-[120ms] group-focus-visible/shade:opacity-100 [@media(hover:hover)]:group-hover/shade:opacity-100"
    />
  );
}

const LINKED =
  'block h-full rounded-card transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue [&>div]:transition-colors';
const LINKED_CARD = 'hover:[&>div]:border-primaryBlue focus-visible:[&>div]:border-primaryBlue';

function TextBlock({ b, name, edit, ink }: { b: AboutBlock; name: string; edit: boolean; ink?: Inline }) {
  const html = htmlOf(b);
  const frame = useRef<HTMLDivElement>(null);
  const whole = useWholeWords(frame, html, `${b.font} ${b.fill} ${ink ? b.md : html}`, b.fill === 'none' ? 0 : padOf(b.pad), !ink?.editable);
  if (!html && !edit) return null;
  const linked = Boolean(b.href) && !ink && !edit;
  const fit = b.fill !== 'none' ? textFit(b) : undefined;
  const shell = (
    <Shell b={b} name={name} fit={fit} frame={frame} guide={Boolean(ink?.editable)}>
      {ink ? (
        <Rich b={b} ink={ink} className={whole} />
      ) : html ? (
        <HtmlView html={html} plain={linked} className={cn('[&_h3]:text-sm', whole)} />
      ) : (
        <p className="text-sm text-textTertiary">write something</p>
      )}
    </Shell>
  );
  if (!linked) return shell;
  return (
    <ExternalLink
      id={`about-text-link-${b.id}`}
      data-text-link=""
      href={b.href}
      from={FROM}
      className={cn(LINKED, b.fill === 'card' && !b.edge ? LINKED_CARD : 'hover:opacity-80')}
    >
      {shell}
    </ExternalLink>
  );
}

function tintedButton(b: AboutBlock, solid: boolean): CSSProperties | undefined {
  if (!b.tint) return undefined;
  return solid ? { backgroundColor: b.tint, borderColor: b.tint, color: inkOn(b.tint) } : { borderColor: b.tint, color: b.tint };
}

function LinkWords({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => markLines(el);
    mark();
    const sized = new ResizeObserver(mark);
    sized.observe(el);
    return () => sized.disconnect();
  }, []);
  return (
    <span ref={ref} data-link-words="" className={className}>
      {children}
    </span>
  );
}

function LinkOut({ b }: { b: AboutBlock }) {
  if (!b.href) return null;
  return (
    <div className={ROOM}>
      <div className={cn('flex', JUSTIFY[b.align], b.fill !== 'none' && WIDER)}>
        <ExternalLink data-link href={b.href} from={FROM} className={buttonClassName('secondary', cn(LINK_LINES, 'gap-1.5 px-3 py-1 text-xs', BREAKS, TIGHT), 'sm')}>
          <RiExternalLinkLine size={12} aria-hidden className="shrink-0" />
          <LinkWords>{shortLink(b.href)}</LinkWords>
        </ExternalLink>
      </div>
    </div>
  );
}

function Panel({ b, name, edit }: { b: AboutBlock; name: string; edit: boolean }) {
  const header = b.fill === 'accent' || b.fill === 'image' || b.file > 0;
  const top = useRef<HTMLDivElement>(null);
  const picture = b.file > 0 ? b.file : b.fill === 'image' ? b.bg : 0;
  const backdrop = useBackdrop(picture > 0 ? fileSrc(name, picture) : null, top, useSize(picture));
  const headStyle: CSSProperties =
    b.file > 0
      ? { backgroundImage: layers('linear-gradient(transparent 40%, rgb(0 0 0 / 0.6))', backdrop) }
      : { backgroundImage: b.fill !== 'image' ? blendBg(b) : backdrop ? `url("${backdrop}")` : undefined };
  const paint = look(b, b.fill !== 'none', b.fill !== 'none');
  const label = b.label ?? '';
  const html = htmlOf(b);
  const frame = useRef<HTMLDivElement>(null);
  const whole = useWholeWords(frame, html, `${b.font} ${b.fill} ${html}`, b.fill === 'none' ? 0 : PAD_DEFAULT);
  const head = useRef<HTMLHeadingElement>(null);
  useWholeTitle(frame, head, `${b.font} ${b.fill} ${header} ${b.title}`);
  return (
    <div
      ref={frame}
      style={{ ...sideRoom(b.fill === 'none' ? 0 : PAD_DEFAULT), ...paint.style }}
      className={cn(
        'flex h-full min-w-0 flex-col overflow-hidden [[data-fitting]_&]:overflow-visible',
        FONT[b.font],
        ALIGN[b.align],
        b.fill !== 'none' && CARD,
        paint.className
      )}
    >
      {header ? (
        <div ref={top} style={headStyle} className={cn(HEADER, b.file > 0 && 'min-h-28')}>
          <h3 ref={head} className={cn('mt-auto w-full shrink-0 text-lg font-extrabold uppercase leading-tight tracking-wide text-white', BREAKS, ALIGN[b.align])}>{signPieces(b.title)}</h3>
        </div>
      ) : (
        b.title && (
          <Title b={b} words={head} className={cn(b.fill !== 'none' && 'px-3 pt-3')}>
            {signPieces(b.title)}
          </Title>
        )
      )}
      <div className={cn('flex flex-1 flex-col gap-2', b.fill === 'none' ? 'pt-2' : 'p-3')}>
        <HtmlView html={html} className={whole} />
        {!edit && <LinkOut b={b} />}
        {label && (
          <div className={ROOM}>
            <div className={cn('flex', JUSTIFY[b.align], b.fill !== 'none' && WIDER)}>
              {b.link && !edit ? (
                <ExternalLink
                  data-link
                  href={b.link}
                  from={FROM}
                  style={tintedButton(b, false)}
                  className={buttonClassName('outline', cn(LINK_LINES, 'gap-1.5 px-3 py-1 text-xs', BREAKS, TIGHT), 'sm')}
                >
                  <RiExternalLinkLine size={12} aria-hidden className="shrink-0" />
                  <LinkWords>{label}</LinkWords>
                </ExternalLink>
              ) : (
                <span
                  data-link
                  style={tintedButton(b, false)}
                  className={buttonClassName('outline', cn(LINK_LINES, 'gap-1.5 px-3 py-1 text-xs opacity-60', BREAKS, TIGHT), 'sm')}
                >
                  <LinkWords>{label}</LinkWords>
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function InnerRing() {
  return (
    <span
      aria-hidden
      data-inner-ring=""
      className="pointer-events-none absolute inset-0 rounded-[inherit] group-focus-visible/shade:outline group-focus-visible/shade:outline-2 group-focus-visible/shade:-outline-offset-2 group-focus-visible/shade:outline-primaryBlue"
    />
  );
}

function Tile({ src, size, shade, children }: { src: string | null; size: PictureSize | null; shade: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const backdrop = useBackdrop(src, ref, size);
  return (
    <div
      ref={ref}
      style={{ backgroundImage: layers(shade, backdrop) }}
      className="flex h-[84px] items-end overflow-hidden rounded-card bg-cover bg-center px-[min(0.5rem,50%)] py-1.5"
    >
      {children}
    </div>
  );
}

function Gallery({ b, name, edit }: { b: AboutBlock; name: string; edit: boolean }) {
  const items = b.items ?? [];
  const sizes = useContext(Sizes);
  if (items.length === 0) return null;
  return (
    <Shell b={b} name={name}>
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2 p-0">
        {items.map((item, i) => {
          const tile = (
            <Tile
              src={item.file > 0 ? fileSrc(name, item.file) : null}
              size={sizes?.[item.file] ?? null}
              shade={item.file > 0 ? 'linear-gradient(transparent 50%, rgb(0 0 0 / 0.65))' : accentBg(ACCENTS[(i % (ACCENTS.length - 1)) + 1] ?? '')}
            >
              {item.label && <span className="truncate text-xs font-semibold text-white">{signPieces(item.label)}</span>}
            </Tile>
          );
          return (
            <li key={`${item.file}-${i}`} className="min-w-0">
              {item.href && !edit ? (
                <ExternalLink
                  href={item.href}
                  from={FROM}
                  aria-label={item.label || shortLink(item.href)}
                  className={cn(
                    'block rounded-card',
                    b.fill === 'none'
                      ? 'focus-visible:[outline-style:none]'
                      : 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue',
                    SHADE_HOST
                  )}
                >
                  {tile}
                  <HoverShade />
                  {b.fill === 'none' && <InnerRing />}
                </ExternalLink>
              ) : (
                tile
              )}
            </li>
          );
        })}
      </ul>
    </Shell>
  );
}

const LINK_ROWS = 'grid min-h-0 flex-1 auto-rows-[minmax(min-content,min(34px,100%))] grid-cols-1 content-start gap-2';
const LINK_BUTTON = cn(LINK_LINES, 'min-h-[26px] w-full gap-1.5 py-0 text-xs');
const LINK_WORDS = cn('min-w-0 max-w-full text-center', BREAKS);

function Buttons({ b, name, edit }: { b: AboutBlock; name: string; edit: boolean }) {
  const items = (b.items ?? []).filter((i) => i.label || i.href);
  if (items.length === 0) return null;
  const words = cn(LINK_WORDS, '[[data-lines]_&]:my-1 tight:[[data-lines]_&]:my-0');
  return (
    <Shell b={b} name={name} className="[[data-fitting]_&]:h-auto [[data-fitting]_&]:min-h-full">
      <div className={cn(ROOM, 'flex min-h-0 flex-1 flex-col')}>
        <div className={cn(LINK_ROWS, b.fill !== 'none' && WIDER)}>
          {items.map((item, i) => {
            const cls = buttonClassName(
              i === 0 ? 'primary' : 'secondary',
              cn(LINK_BUTTON, TIGHT, i > 0 && whiteInked(b) && !b.tint && '[&&]:text-[rgb(var(--picture-ink))]'),
              'sm'
            );
            const tinted = b.tint ? (i === 0 ? tintedButton(b, true) : { borderColor: b.tint }) : undefined;
            return item.href && !edit ? (
              <ExternalLink data-link key={`${item.label}-${i}`} href={item.href} from={FROM} style={tinted} className={cls}>
                <RiExternalLinkLine size={12} aria-hidden className="shrink-0" />
                <LinkWords className={words}>{signPieces(item.label || shortLink(item.href))}</LinkWords>
              </ExternalLink>
            ) : (
              <span data-link key={`${item.label}-${i}`} style={tinted} className={cls}>
                <LinkWords className={words}>{signPieces(item.label || shortLink(item.href))}</LinkWords>
              </span>
            );
          })}
        </div>
      </div>
    </Shell>
  );
}

const DAY_OPTIONS = WEEKDAYS.map((d) => ({ value: d, label: d, letter: d.slice(0, 1) }));
const DAY_NAMES = WEEKDAYS.join('\n');
const DAY_LETTERS = DAY_OPTIONS.map(({ letter }) => letter).join('\n');
const DAY_WIDEST = 'pointer-events-none invisible absolute left-0 top-0 whitespace-pre border-l border-transparent text-xs font-semibold leading-[0]';
const DAY_ROW = cn(
  'w-full min-w-0 shrink-0 [&>*]:flex-1',
  '[[data-letters]_&]:h-auto [[data-lines]_&]:rounded-card [[data-letters]_&]:min-w-min [[data-letters]_&]:grid-flow-row [[data-letters]_&]:auto-rows-[calc(1.75rem-2px)] [[data-letters]_&]:grid-cols-[repeat(var(--letters),minmax(min-content,1fr))]',
  '[[data-tight]_&>button]:px-px [[data-letters]_&>button]:transition-[color] [[data-letters]_&>span]:hidden [[data-letters]_&>[aria-checked=true]]:bg-backgroundTertiary [[data-letters]_&>[aria-checked=true]:not(:focus-visible)]:border-secondaryStroke'
);
const DAY_INKS =
  '[&>button]:text-[rgb(var(--day-ink))] [&>button:hover:enabled]:text-[rgb(var(--picture-ink))] [&>[aria-checked=true]]:text-[rgb(var(--picture-ink))]';

function DayRow({ children }: { children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const room = useRef<HTMLSpanElement>(null);
  const names = useRef<HTMLSpanElement>(null);
  const bare = useRef<HTMLSpanElement>(null);
  const letters = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = row.current;
    const all = [room.current, names.current, bare.current, letters.current].filter((one) => one !== null);
    if (!el || all.length < 4) return;
    const fit = () => {
      const [wide = 0, name = 0, tight = 0, letter = 0] = all.map((one) => one.getBoundingClientRect().width);
      if (!letter) return;
      const days = WEEKDAYS.length;
      const lacks = (width: number) => wide / days < width - 0.05;
      const short = lacks(name) && lacks(tight);
      const lines = Math.ceil(days / Math.min(days, Math.max(1, Math.floor(wide / letter + 0.01))));
      el.toggleAttribute('data-tight', lacks(name));
      el.toggleAttribute('data-letters', short);
      el.toggleAttribute('data-lines', short && lines > 1);
      el.style.setProperty('--letters', String(Math.ceil(days / lines)));
    };
    fit();
    const sized = new ResizeObserver(fit);
    for (const one of all) sized.observe(one);
    return () => sized.disconnect();
  }, []);
  return (
    <div ref={row} className="relative flex shrink-0 justify-center">
      <span ref={room} aria-hidden className="pointer-events-none invisible absolute inset-x-px top-0 h-0" />
      <span ref={names} aria-hidden className={cn(DAY_WIDEST, 'pl-2.5')}>
        {DAY_NAMES}
      </span>
      <span ref={bare} aria-hidden className={cn(DAY_WIDEST, 'border-r px-px')}>
        {DAY_NAMES}
      </span>
      <span ref={letters} aria-hidden className={cn(DAY_WIDEST, 'border-r px-px')}>
        {DAY_LETTERS}
      </span>
      {children}
    </div>
  );
}

function DayText({ text }: { text: string }) {
  const room = useRoom();
  const pieces = useMemo(() => (tooDear(plainWeight(text), room) ? cheapPieces(text, room) : [text]), [text, room]);
  const signs = useSigns(text);
  return (
    <p className="whitespace-pre-line">
      {pieces.map((piece, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          {signPieces(piece, signs)}
        </Fragment>
      ))}
    </p>
  );
}

const FLUSH_LISTS =
  '[&_:is(ul,ol):is([data-flush],[data-flush]_*)]:list-inside [&_:is(ul,ol):is([data-flush],[data-flush]_*)]:pl-0 [&_[data-flush]_li::marker]:whitespace-nowrap';

const FLUSH_WORDS = cn(FLUSH_LISTS, '[&_blockquote:is([data-flush],[data-flush]_*)]:pl-[var(--gap,0.5rem)]');

const FLUSH_IN_QUOTE = cn(FLUSH_LISTS, '[&_blockquote:is([data-flush],[data-flush]_*)]:pl-[clamp(0px,calc(100%+var(--spill,0px)-2px-var(--widest)),0.5rem)]');

const DAY_NUMBERS = '[&_ol[data-mark]>li::marker]:!text-[length:var(--mark)]';

const WHOLE_WORDS = cn(FLUSH_WORDS, DAY_NUMBERS);

const LEAST_MARK = 0.75;

function* fittingMarks(panel: HTMLElement, rows: { list: HTMLOListElement; line: Element; size: number; room: number }[], gap = ' '): Steps<number[]> {
  if (rows.length === 0) return [];
  const probes = rows.map(({ list, line, size }) => {
    const probe = document.createElement('span');
    probe.textContent = `${list.start + list.children.length - 1}.${list.closest('[data-flush]') ? '' : gap}`;
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font-variant-numeric:tabular-nums';
    const { fontFamily, fontWeight, fontStyle, letterSpacing } = getComputedStyle(line);
    Object.assign(probe.style, { fontFamily, fontWeight, fontStyle, letterSpacing, fontSize: `${size}px` });
    return probe;
  });
  yield 'write';
  panel.append(...probes);
  for (let round = 0; round < 4; round++) {
    yield 'read';
    const wide = probes.map((probe) => probe.getBoundingClientRect().width);
    yield 'write';
    if (wide.every((px, i) => px <= rows[i]!.room + 0.05)) break;
    probes.forEach((probe, i) => {
      if (wide[i]! > rows[i]!.room + 0.05) probe.style.fontSize = `${(parseFloat(probe.style.fontSize) * rows[i]!.room) / wide[i]!}px`;
    });
  }
  for (const probe of probes) probe.remove();
  return probes.map((probe) => parseFloat(probe.style.fontSize));
}

function* shrinkMarks(panel: HTMLElement, all = false): Steps {
  const rows = [...panel.querySelectorAll<HTMLOListElement>('.about-md ol')].flatMap((list) => (list.lastElementChild ? [{ list, line: list.lastElementChild }] : []));
  if (rows.length === 0) return;
  yield 'write';
  for (const { list } of rows) list.removeAttribute('data-mark');
  yield 'read';
  const setMark = (list: HTMLElement, size: number) => {
    list.style.setProperty('--mark', `${size}px`);
    list.toggleAttribute('data-mark', true);
  };
  const sized = rows.map((row) => ({ ...row, words: parseFloat(getComputedStyle(row.line).fontSize), size: parseFloat(getComputedStyle(row.line, '::marker').fontSize) }));
  const left = panel.getBoundingClientRect().left;
  const indented = sized.filter(({ list }) => !list.closest('[data-flush]')).map((row) => ({ ...row, room: row.line.getBoundingClientRect().left - left }));
  const tight = new Set<HTMLElement>();
  (yield* fittingMarks(panel, indented)).forEach((size, i) => {
    const { list, words, size: drawn } = indented[i]!;
    if (list.closest('[data-flush]')) return;
    if (size < words * LEAST_MARK) {
      list.toggleAttribute('data-flush', true);
      tight.add(list);
    } else if (size < drawn) setMark(list, size);
  });
  yield 'write';
  const full = sized.filter(({ list, words, size }) => tight.has(list) || (list.closest('[data-flush]') && size < words * LEAST_MARK));
  for (const { list, words } of full) setMark(list, words);
  yield 'read';
  const lined = full.map((row) => ({ ...row, size: row.words })).concat(all ? sized.filter((row) => !full.includes(row) && row.list.closest('[data-flush]')) : []);
  const inside = lined.map((row) => ({ ...row, room: row.line.getBoundingClientRect().width }));
  (yield* fittingMarks(panel, inside)).forEach((size, i) => {
    if (size < inside[i]!.size) setMark(inside[i]!.list, size);
  });
}

const LARGE = '[data-size],h2,h3';

function* widthAs(one: HTMLElement, width: string): Steps<number> {
  one.style.width = width;
  yield 'read';
  const px = parseFloat(getComputedStyle(one).width);
  yield 'write';
  one.style.width = '';
  return px;
}

const SLANT = 0.25;
const SCAN = 96;
const SEEN = 64;
const SCANS = 24;
const scanned = new Map<string, number>();

function scannedInk(letter: string, font: string, px: number): number {
  const key = `${letter} ${font}`;
  const known = scanned.get(key);
  if (known !== undefined) return known;
  const canvas = document.createElement('canvas');
  canvas.width = SCAN * 3;
  canvas.height = SCAN * 2;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  if (!pen) return 0;
  pen.font = font;
  pen.scale(SCAN / px, SCAN / px);
  pen.fillText(letter, px, px * 1.5);
  const { data, width, height } = pen.getImageData(0, 0, canvas.width, canvas.height);
  let right = width;
  const empty = (x: number) => {
    for (let y = 0; y < height; y++) if (data[(y * width + x) * 4 + 3]! > SEEN) return false;
    return true;
  };
  while (right > 0 && empty(right - 1)) right--;
  const ink = (Math.max(0, right - SCAN) * px) / SCAN;
  scanned.set(key, ink);
  return ink;
}

type Ink = (room: number) => number;

let inkPen: CanvasRenderingContext2D | null = null;

function inkOf(texts: Text[], size: number): Ink {
  const pen = (inkPen ??= document.createElement('canvas').getContext('2d'));
  if (!pen) return () => 0;
  const guessed: { ink: number; scan: () => number }[] = [];
  for (const text of texts) {
    const { fontStyle, fontWeight, fontSize, fontFamily, textTransform } = getComputedStyle(text.parentElement!);
    for (const letter of new Set(textTransform === 'uppercase' ? text.data.toUpperCase() : text.data)) {
      if (!letter.trim()) continue;
      const font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
      pen.font = font;
      const { actualBoundingBoxRight: right, actualBoundingBoxAscent: tall } = pen.measureText(letter);
      const slant = fontStyle === 'normal' ? 0 : SLANT * Math.max(0, tall);
      guessed.push({ ink: right + slant, scan: () => scannedInk(letter, font, parseFloat(fontSize)) });
    }
  }
  guessed.sort((a, b) => b.ink - a.ink);
  const widest = (guessed[0]?.ink ?? 0) / size;
  let real: number | undefined;
  return (room) => {
    if (widest <= room) return widest;
    if (real === undefined) {
      real = 0;
      for (const { ink, scan } of guessed.slice(0, SCANS)) {
        if (ink <= real) break;
        real = Math.max(real, scan());
      }
    }
    return real / size;
  };
}

function* shrinkLetters(view: HTMLElement, large: HTMLElement[], room: number, own: Map<HTMLElement, number>, facts: Facts): Steps<Map<HTMLElement, string>> {
  const fitted = new Map<HTMLElement, string>();
  const widthsAs = function* (width: string): Steps<number[]> {
    for (const one of large) one.style.width = width;
    yield 'read';
    const widths = large.map((one) => parseFloat(getComputedStyle(one).width));
    yield 'write';
    return widths;
  };
  const how = flushes(view);
  for (let round = 0; round < 4; round++) {
    view.style.width = `${room}px`;
    for (const one of large) one.style.display = 'inline-block';
    for (const one of large) one.style.width = '100%';
    yield 'read';
    const sizes = round === 0 ? large.map((one) => own.get(one)!) : large.map(sizeOf);
    const rooms = large.map((one) => parseFloat(getComputedStyle(one).width));
    yield 'write';
    const least = (round === 0 && facts.letters.get(how)) || (yield* widthsAs('min-content'));
    if (round === 0) facts.letters.set(how, least);
    view.style.width = '';
    for (const one of large) one.style.display = one.style.width = '';
    const wide = new Set(large.filter((_, i) => least[i]! > rooms[i]! + 0.05));
    if (wide.size === 0) break;
    const holders = new Set([...wide].map((one) => one.parentElement?.closest('h2,h3')));
    large.forEach((one, i) => {
      const outer = one.parentElement?.closest<HTMLElement>('[data-size]');
      if (!wide.has(one) || holders.has(one) || (outer && wide.has(outer))) return;
      fitted.set(one, `${(sizes[i]! * Math.max(1, rooms[i]!)) / least[i]!}px`);
      one.style.fontSize = fitted.get(one)!;
    });
  }
  return fitted;
}

const MOST_GROUPS = 24;

const INSET = ':scope > :is(ul, ol, blockquote)';
const MARKED = `ul,ol,blockquote,${LARGE}`;
const COPY = 'position:absolute;inset-inline:0;padding-inline:inherit;display:flex;flex-direction:column;height:0;overflow:hidden;visibility:hidden;overflow-anchor:none';

const lackAt = ({ ink }: Part, size: number, room: number) => ink(Math.max(1, room) / size) * size - room;

function lacks(parts: Part[], ownOf: (one: HTMLElement) => number): boolean {
  const drawn = parts.map((part) => ({ part, size: sizeOf(part.one), full: ownOf(part.one) }));
  const largest = new Map<number, number>();
  for (const { size, full } of drawn) largest.set(full, Math.max(largest.get(full) ?? 0, size));
  const steps = [...largest];
  return drawn.some(({ part, size, full }) => lackAt(part, size, roomOf(part.line)) > SLIVER || steps.some(([own, most]) => own < full && most > size + EXACT));
}

function* fitCited(view: HTMLElement, own: Map<HTMLElement, number>, room: number, letters: Map<HTMLElement, string>): Steps {
  yield 'read';
  const rem = sizeOf(document.documentElement);
  if (room <= 0 || room > ROOMY * rem) return;
  const words = sizeOf(view);
  const ownOf = (one: HTMLElement) => own.get(one) ?? words;
  const tight = [...view.querySelectorAll<HTMLElement>('blockquote')]
    .map((quote) => ({ quote, parts: partsOf(quote) }))
    .filter(({ parts }) => lacks(parts, ownOf));
  if (tight.length === 0) return;
  yield 'write';
  for (const { quote, parts } of tight) {
    quote.toggleAttribute('data-flush', true);
    quote.style.minWidth = `${room}px`;
    for (const { one } of parts) if (letters.delete(one)) one.style.fontSize = '';
  }
  yield 'read';
  const gaps = tight.map(({ parts }) => rem / 2 - Math.max(0, ...parts.map((part) => lackAt(part, Math.min(words, ownOf(part.one)), roomOf(part.line)))));
  yield 'write';
  tight.forEach(({ quote }, i) => quote.style.setProperty('--gap', `${Math.max(rem / 4, gaps[i]!)}px`));
  yield 'read';
  const fitted = tight.map(({ quote, parts }) => ({ parts, sizes: sizesThatFit(quote, parts, 0, EXACT) }));
  const shrunk = fitted.filter(({ parts, sizes }) => parts.some(({ one }) => sizes.get(one)! < ownOf(one) - 0.01));
  yield 'write';
  for (const { sizes } of shrunk) {
    for (const [one, px] of sizes) {
      one.style.fontSize = `${px}px`;
      letters.set(one, one.style.fontSize);
    }
  }
}

function* fitPlain(view: HTMLElement, own: Map<HTMLElement, number>, letters: Map<HTMLElement, string>): Steps {
  yield 'read';
  const words = sizeOf(view);
  const parts = partsOf(view).filter(({ line }) => !line.closest<HTMLElement>('blockquote')?.style.minWidth);
  if (!lacks(parts, (one) => own.get(one) ?? words)) return;
  yield 'write';
  for (const { one } of parts) if (letters.delete(one)) one.style.fontSize = '';
  yield 'read';
  const sizes = sizesThatFit(view, parts, 0, EXACT);
  yield 'write';
  for (const [one, px] of sizes) {
    one.style.fontSize = `${px}px`;
    letters.set(one, one.style.fontSize);
  }
}

const flushes = (view: HTMLElement) => [...view.querySelectorAll(INSET)].map((one) => Number(one.hasAttribute('data-flush'))).join('');

function* narrowest(view: HTMLElement, facts: Facts): Steps<number> {
  const how = flushes(view);
  const known = facts.narrowest.get(how) ?? (yield* widthAs(view, 'min-content'));
  facts.narrowest.set(how, known);
  return known;
}

type Facts = { reach?: () => number; least?: number[]; narrowest: Map<string, number>; letters: Map<string, number[]> };

const noFacts = (): Facts => ({ narrowest: new Map(), letters: new Map() });

function* markDay(el: HTMLElement, view: HTMLElement, wide?: number, facts = noFacts()): Steps<Map<HTMLElement, string>> {
  const plain = wide !== undefined;
  const inset = [...view.querySelectorAll<HTMLElement>(INSET)];
  const large = [...view.querySelectorAll<HTMLElement>(LARGE)];
  for (const one of large) one.style.fontSize = '';
  for (const one of view.querySelectorAll<HTMLElement>('blockquote')) {
    one.style.fontSize = one.style.minWidth = '';
    one.style.removeProperty('--gap');
  }
  yield 'read';
  const own = new Map(large.map((one) => [one, sizeOf(one)]));
  yield 'write';
  const room = wide ?? (yield* widthAs(el, '100vw'));
  for (const one of view.querySelectorAll('[data-flush]')) one.removeAttribute('data-flush');
  const known: number[] = facts.least ?? [];
  const each = Math.ceil(inset.length / MOST_GROUPS);
  for (let at = known.length; at < inset.length; at += each) {
    const group = inset.slice(at, at + each);
    for (const one of group) one.style.width = 'min-content';
    yield 'read';
    known.push(...group.map((one) => parseFloat(getComputedStyle(one).width)));
    yield 'write';
    for (const one of group) one.style.width = '';
  }
  facts.least = known;
  inset.forEach((one, i) => one.toggleAttribute('data-flush', known[i]! > room + 0.05));
  const letters = large.length > 0 && (yield* narrowest(view, facts)) > room + 0.05 ? yield* shrinkLetters(view, large, room, own, facts) : new Map<HTMLElement, string>();
  yield* fitCited(view, own, room, letters);
  if (plain) yield* fitPlain(view, own, letters);
  yield* shrinkMarks(el, plain);
  return letters;
}

function takeMarks(from: HTMLElement, to: HTMLElement, letters: Map<HTMLElement, string>) {
  const marked = from.querySelectorAll<HTMLElement>(MARKED);
  to.querySelectorAll<HTMLElement>(MARKED).forEach((one, i) => {
    const { style, dataset } = marked[i]!;
    for (const mark of ['data-flush', 'data-mark']) if (one.hasAttribute(mark) !== marked[i]!.hasAttribute(mark)) one.toggleAttribute(mark);
    one.style.fontSize = letters.get(marked[i]!) ?? '';
    one.style.minWidth = style.minWidth;
    const gap = style.getPropertyValue('--gap');
    if (one.style.getPropertyValue('--gap') !== gap) one.style.setProperty('--gap', gap);
    const size = dataset.mark === undefined ? '' : style.getPropertyValue('--mark');
    if (one.style.getPropertyValue('--mark') !== size) one.style.setProperty('--mark', size);
  });
}

function useFlush(panel: RefObject<HTMLDivElement | null>, html: string) {
  useLayoutEffect(() => {
    const el = panel.current;
    const block = el?.parentElement;
    const view = el?.querySelector<HTMLElement>('.about-md');
    if (!el || !block || !view) return;
    const inset = [...view.querySelectorAll<HTMLElement>(INSET)];
    if (inset.length === 0 && !view.querySelector(LARGE)) return;
    const fit = () => {
      const room = document.createElement('div');
      room.style.cssText = COPY;
      const copy = el.cloneNode(true) as HTMLElement;
      room.append(copy);
      block.append(room);
      const letters = atOnce(markDay(copy, copy.querySelector<HTMLElement>('.about-md')!));
      room.remove();
      takeMarks(copy, el, letters);
    };
    fit();
    const sized = new ResizeObserver(fit);
    for (const one of [block, view, ...inset]) sized.observe(one);
    const unsized = store.sub(textSizeAtom, fit);
    const stop = onFontArrives(() => {
      if (!view.querySelector('blockquote') || view.clientWidth > ROOMY * sizeOf(document.documentElement)) return;
      scanned.clear();
      fit();
    });
    return () => {
      sized.disconnect();
      unsized();
      stop();
    };
  }, [panel, html]);
}

const INDENT = 1.25;
const PLAIN = 5;
const RARE = /[\u{fb50}-\u{fdff}\u{10000}-\u{1efff}]/u;
const NEARLY_NARROW = 260;
const UNTOLD = 320;
const NARROW_PX = 14;
const NARROW_REM = 3.7;

const LONG = 400;
const PIECES = 200;
const EACH_ALONE = /^[\t-~\u{a0}-\u{ac}\u{ae}-\u{2ff}\u{370}-\u{482}\u{48a}-\u{52f}\u{2010}-\u{2027}\u{2030}-\u{205e}\u{3000}-\u{3029}\u{3041}-\u{3096}\u{309b}-\u{30ff}\u{4e00}-\u{9fff}\u{ac00}-\u{d7a3}\u{ff01}-\u{ff60}]*$/u;

const RESTING = ['display', 'content-visibility', 'contain-intrinsic-height'];
const VIEW_STYLES = ['width', 'margin-left', 'font-size'];
const APART = 'position:absolute;height:0;overflow:hidden;visibility:hidden;contain:strict;overflow-anchor:none';

function dropMarks(view: HTMLElement) {
  for (const name of VIEW_STYLES) view.style.removeProperty(name);
  for (const one of view.querySelectorAll<HTMLElement>(MARKED)) {
    one.removeAttribute('data-flush');
    one.removeAttribute('data-mark');
    for (const name of ['font-size', 'min-width', '--gap', '--mark']) one.style.removeProperty(name);
  }
}

const lettersOnce = (text: string) => (EACH_ALONE.test(text) ? [...new Set(text)].join('') : text);

const isGap = (node: Node | null) => node instanceof HTMLBRElement || node?.nodeName === 'WBR';

function thinCopy<T extends Node>(from: T): T {
  if (from instanceof Text) return document.createTextNode(lettersOnce(from.data)) as Node as T;
  const copy = from.cloneNode(false) as T;
  const kept = new Map<string, Node>();
  for (const child of from.childNodes) {
    if (isGap(child) && isGap(copy.lastChild)) continue;
    const thin = thinCopy(child);
    if (isGap(thin) || (thin instanceof Element && (thin.matches(MARKED) || thin.querySelector(MARKED)))) {
      copy.appendChild(thin);
      continue;
    }
    const inner = thin instanceof Text ? thin : thin.childNodes.length === 1 && thin.firstChild instanceof Text ? thin.firstChild : null;
    const alone = inner !== null && inner.data !== '' && EACH_ALONE.test(inner.data);
    const shape = thin instanceof Element ? new XMLSerializer().serializeToString(alone ? thin.cloneNode(false) : thin) : alone ? '' : inner?.data;
    const kind = `${alone} ${shape}`;
    const same = kept.get(kind);
    if (!same) kept.set(kind, copy.appendChild(thin));
    else {
      if (alone) same.textContent = lettersOnce(same.textContent + inner.data);
      if (copy instanceof HTMLOListElement) copy.appendChild(child.cloneNode(false));
    }
  }
  return copy;
}

function* reachOf(view: HTMLElement, scale: number): Steps<() => number> {
  yield 'read';
  const from = view.getBoundingClientRect().left;
  const parts = partsOf(view).map(({ one, line, ink }) => {
    const { paddingLeft, borderLeftWidth } = getComputedStyle(line);
    return { ink, size: sizeOf(one), at: (line.getBoundingClientRect().left - from) / scale + parseFloat(paddingLeft) + parseFloat(borderLeftWidth) };
  });
  let most: number | undefined;
  return () => (most ??= Math.max(0, ...parts.map(({ ink, size, at }) => at + ink(0) * size - SLIVER)));
}

function* numbersFit(view: HTMLElement, left: number, scale: number): Steps<boolean> {
  yield 'read';
  const from = view.getBoundingClientRect().left;
  const rows = [...view.querySelectorAll<HTMLOListElement>('ol')].flatMap((list) => {
    const line = list.lastElementChild;
    return line ? [{ list, line, size: parseFloat(getComputedStyle(line, '::marker').fontSize), room: line.getBoundingClientRect().left - from + (left + SLIVER) * scale }] : [];
  });
  return (yield* fittingMarks(view.parentElement!, rows, '')).every((size, i) => size >= rows[i]!.size - 0.01);
}

function* fitWords(frame: HTMLElement, view: HTMLElement, facts: Facts): Steps {
  const body = view.parentElement!;
  const { width, borderLeftWidth, borderRightWidth, paddingLeft } = getComputedStyle(frame);
  const inner = parseFloat(width) - parseFloat(borderLeftWidth) - parseFloat(borderRightWidth);
  const left = parseFloat(paddingLeft) + (body === frame ? 0 : parseFloat(getComputedStyle(body).paddingLeft));
  const scale = frame.getBoundingClientRect().width / parseFloat(width) || 1;
  const numbers = inner <= NARROW_PX + NARROW_REM * sizeOf(document.documentElement) && view.querySelector('ol') !== null;
  const room = Math.max(0, roomOf(body));
  const untouched = view.style.width === '';
  const long = view.textContent.length > LONG;
  if (!(inner > 0)) return;
  if (untouched && !long) facts.reach ??= yield* reachOf(view, scale);
  if (!numbers && facts.reach && facts.reach() <= inner - left) {
    yield 'write';
    if (!untouched) dropMarks(view);
    return;
  }
  yield 'write';
  const cover = document.createElement('div');
  cover.style.cssText = `${APART};width:${inner}px`;
  const holder = document.createElement('div');
  holder.style.width = `${room}px`;
  const copy = thinCopy(view);
  dropMarks(copy);
  for (const name of RESTING) copy.style.removeProperty(name);
  holder.append(copy);
  cover.append(holder);
  body.append(cover);
  facts.reach ??= yield* reachOf(copy, scale);
  const fits = facts.reach() <= inner - left && (!numbers || (yield* numbersFit(copy, left, scale)));
  yield 'write';
  if (fits) {
    cover.remove();
    dropMarks(view);
    return;
  }
  holder.style.width = holder.style.maxWidth = `${inner}px`;
  const letters = yield* markDay(holder, copy, inner, facts);
  yield 'write';
  const wide = letters.size > 0 || copy.querySelector('[data-flush]') ? inner : Math.min(inner, Math.max(room, yield* narrowest(copy, facts)));
  const at = Math.min(inner - wide, Math.max(0, left - (wide - room) / 2));
  cover.remove();
  takeMarks(copy, view, letters);
  view.style.fontSize = letters.get(copy) ?? '';
  view.style.width = `${wide}px`;
  view.style.marginLeft = `${at - left}px`;
}

function useNear(): boolean {
  const { wide, share } = useRoom();
  return wide < NEARLY_NARROW || (wide === UNTOLD && share === 1);
}

function useWholeWords(frame: RefObject<HTMLDivElement | null>, html: string, words: string, side: number, on = true): string | undefined {
  const room = useRoom();
  const drawn = useRef(false);
  const cheap = useMemo(() => (tooDear(weightOf(html), room) ? room : null), [html, room]);
  const near = useNear() && on;
  useLayoutEffect(() => {
    const el = frame.current;
    const view = el?.querySelector<HTMLElement>('.about-md');
    const cell = el?.closest<HTMLElement>('[data-kind]') ?? el?.parentElement;
    if (!near || !el || !view || !cell) return;
    const most = (view.querySelector(LARGE) || RARE.test(view.textContent) ? ROOMY : PLAIN) + (view.querySelector(INSET) ? INDENT : 0);
    let seen = '';
    let small = false;
    let over = false;
    let facts = noFacts();
    const long = view.textContent.length > LONG;
    const weight = long ? 1 + Math.floor(view.querySelectorAll(MARKED).length / PIECES) : 1;
    const rest = (tall: number) => {
      view.style.setProperty('content-visibility', 'hidden');
      view.style.setProperty('contain-intrinsic-height', `${tall}px`);
    };
    const wake = () => {
      for (const name of RESTING) view.style.removeProperty(name);
    };
    const measure = function* (width: number): Steps {
      const was = small;
      small = width - 2 * side <= most * sizeOf(document.documentElement);
      if (small) yield* fitWords(el, view, facts);
      else if (was) {
        yield 'write';
        dropMarks(view);
      }
    };
    const steps = function* (): Steps {
      if (over) return;
      try {
        const { width } = getComputedStyle(cell);
        const rem = `${sizeOf(document.documentElement)}`;
        const now = `${width} ${rem}`;
        if (seen === now) return;
        if (!seen.endsWith(` ${rem}`)) facts = noFacts();
        if (long && drawn.current) {
          const tall = view.offsetHeight;
          yield 'write';
          rest(tall);
          yield 'read';
        }
        seen = now;
        drawn.current = true;
        yield* measure(parseFloat(width));
      } finally {
        if (long) wake();
      }
    };
    const fit = () => (long ? settleInTurns(steps, weight) : settleLater(steps()));
    if (long && !drawn.current) view.style.display = 'none';
    fit();
    const stops = [cell, view].map((one) => onResize(one, () => settleSoon(steps, weight)));
    stops.push(
      store.sub(textSizeAtom, fit),
      onFontArrives(() => {
        if (!small) return;
        scanned.clear();
        seen = '';
        fit();
      })
    );
    return () => {
      over = true;
      forgetSoon(steps);
      for (const end of stops) end();
      if (long) wake();
      if (small) dropMarks(view);
    };
  }, [frame, words, side, near, cheap]);
  return near ? WHOLE_WORDS : undefined;
}

const SIDES = ['padding-left', 'padding-right'];

function useWholeTitle(frame: RefObject<HTMLDivElement | null>, head: RefObject<HTMLHeadingElement | null>, title: string) {
  const near = useNear();
  useLayoutEffect(() => {
    const el = frame.current;
    const words = head.current;
    if (!near || !el || !words || !words.textContent?.trim()) return;
    const box = words.parentElement === el ? words : words.parentElement!;
    let seen = '';
    let over = false;
    let known: { size: number; pad: number; ink: Ink; pair: number } | null = null;
    const drop = () => {
      for (const name of ['font-size', 'font-variant-ligatures']) words.style.removeProperty(name);
      for (const name of SIDES) box.style.removeProperty(name);
    };
    const steps = function* (): Steps {
      if (over) return;
      const inner = roomOf(el);
      const rem = sizeOf(document.documentElement);
      const now = `${inner} ${rem}`;
      if (seen === now || !(inner > 0)) return;
      seen = now;
      if (!known) {
        yield 'write';
        drop();
        yield 'read';
        const size = sizeOf(words);
        known = { size: size / rem, pad: parseFloat(getComputedStyle(box).paddingLeft) / rem, ink: inkOf(textsIn(words), size), pair: widestJoined(words) / size };
      }
      const [size, pad] = [known.size * rem, known.pad * rem];
      const wide = Math.min(known.ink(Infinity), known.ink((inner - pad) / size)) * size;
      const whole = wide <= inner - pad + NEAR;
      const joined = known.pair > 0 && known.pair * size > inner - 2 * pad;
      yield 'write';
      drop();
      if (joined) words.style.setProperty('font-variant-ligatures', 'none');
      if (whole) return;
      const side = `${Math.max(0, (inner - wide) / 2)}px`;
      for (const name of SIDES) box.style.setProperty(name, side);
      if (wide > inner) words.style.setProperty('font-size', `${(size * inner) / wide}px`);
    };
    const fit = () => settleLater(steps());
    fit();
    const stops = [
      onResize(el, () => settleSoon(steps)),
      store.sub(textSizeAtom, fit),
      onFontArrives(() => {
        scanned.clear();
        seen = '';
        known = null;
        fit();
      })
    ];
    return () => {
      over = true;
      forgetSoon(steps);
      for (const stop of stops) stop();
      drop();
    };
  }, [frame, head, title, near]);
}

function Schedule({ b, name, edit }: { b: AboutBlock; name: string; edit: boolean }) {
  const [day, setDay] = useState(todayIndex);
  const id = `about-days-${useId().replace(/:/g, '')}`;
  const shows = dayShows(b, day);
  const panel = useRef<HTMLDivElement>(null);
  const html = shows === 'md' ? htmlOf(b) : '';
  useFlush(panel, html);
  return (
    <Shell b={b} name={name} className="[[data-fitting]_&]:h-auto [[data-fitting]_&]:min-h-full">
      <DayRow>
        <Segmented
          id={id}
          label="day"
          options={DAY_OPTIONS}
          value={WEEKDAYS[day] ?? 'mo'}
          onChange={(d) => setDay(Math.max(0, WEEKDAYS.indexOf(d)))}
          disabled={edit}
          className={cn(DAY_ROW, whiteInked(b) && DAY_INKS)}
        />
      </DayRow>
      <div
        ref={panel}
        id={`${id}-panel`}
        aria-live="polite"
        className={cn(
          'relative min-h-0 flex-1 overflow-hidden text-sm text-textSecondary [overflow-wrap:anywhere] [[data-fitting]_&]:flex-none',
          shows !== 'none' && (b.fill === 'none' ? 'max-w-full' : 'w-min min-w-full max-w-[calc(100%+1.5rem)] self-center')
        )}
      >
        {shows === 'day' ? (
          <DayText text={b.days?.[day] ?? ''} />
        ) : shows === 'md' ? (
          <HtmlView html={html} className={WHOLE_WORDS} />
        ) : (
          <p className="truncate text-textTertiary">nothing set</p>
        )}
      </div>
    </Shell>
  );
}

function Clip({ b, name, edit, still }: { b: AboutBlock; name: string; edit: boolean; still: boolean }) {
  if (b.file === 0) return edit ? <Missing icon={<RiVideoLine size={16} aria-hidden />} word="clip" /> : null;
  return (
    <Shell b={b} name={name}>
      <TitleRow b={b} />
      <Player src={fileSrc(name, b.file)} className="aspect-video" still={still} />
    </Shell>
  );
}

const SOUND_BROKEN = 'cannot play this sound';
const SOUND_WHYS = [SOUND_BROKEN, 'cannot play'];
const UNDER_PLAY: TooltipAt[] = ['bottom', 'top'];
const SOUND_WHY = cn(
  'pointer-events-none invisible absolute right-0 top-1/2 hidden origin-right data-[fits]:visible data-[fits]:left-8 data-[fits]:right-auto data-[fits]:origin-left -translate-y-1/2 scale-[min(var(--why-zoom,1),2.22)] whitespace-nowrap font-sans max-md:block [@media(hover:none)_and_(pointer:coarse)]:block',
  TIP_CARD,
  'py-0 !text-textPrimary'
);

const SOUND_TIME = "-mx-px flex h-[1lh] max-w-[calc(100%-1.5rem+2px)] shrink-0 flex-wrap content-start overflow-hidden px-px text-xs tabular-nums before:h-[1lh] before:content-['']";

function SoundWhy({ bar, onTight }: { bar: RefObject<HTMLDivElement | null>; onTight: (tight: boolean) => void }) {
  const labels = useRef<(HTMLSpanElement | null)[]>([]);
  const scale = useContext(FaceScale);
  useLayoutEffect(() => {
    const line = bar.current;
    const all = labels.current.filter((el) => el !== null);
    if (!line) return;
    const fit = () => {
      const room = line.getBoundingClientRect().width;
      const fits = all.find((el) => el.getBoundingClientRect().width <= room);
      for (const el of all) el.toggleAttribute('data-fits', el === fits);
      return !fits;
    };
    fit();
    const sized = new ResizeObserver(() => {
      const tight = fit();
      flushSync(() => onTight(tight));
    });
    for (const el of [line, ...all]) sized.observe(el);
    return () => sized.disconnect();
  }, [bar, scale, onTight]);
  return SOUND_WHYS.map((words, i) => (
    <span
      key={words}
      ref={(el) => {
        labels.current[i] = el;
      }}
      aria-hidden
      data-sound-why=""
      className={SOUND_WHY}
    >
      {words}
    </span>
  ));
}

function Sound({ b, name, edit, still }: { b: AboutBlock; name: string; edit: boolean; still: boolean }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [broken, setBroken] = useState(false);
  const [tight, setTight] = useState(false);
  if (b.file === 0) return edit ? <Missing icon={<RiMusic2Line size={16} aria-hidden />} word="sound" /> : null;
  const seekTo = (fraction: number) => {
    const el = audio.current;
    if (!el || !length) return;
    el.currentTime = Math.min(length, Math.max(0, fraction * length));
  };
  const play = (
    <button
      type="button"
      aria-label={broken ? SOUND_BROKEN : playing ? 'pause' : 'play'}
      disabled={broken || still}
      onClick={(e) => {
        e.stopPropagation();
        const el = audio.current;
        if (!el) return;
        if (el.paused) el.play().catch(() => setPlaying(false));
        else el.pause();
      }}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-background text-primaryBlue hover:border-primaryBlue disabled:opacity-40",
        whiteInked(b) && '[&&]:text-[rgb(var(--play-ink))]'
      )}
    >
      <PlayGlyph size={10} playing={playing} />
    </button>
  );
  return (
    <Shell b={b} name={name}>
      <TitleRow b={b} />
      {!still && (
        <audio
          ref={audio}
          src={fileSrc(name, b.file)}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setLength(e.currentTarget.duration)}
          onError={() => setBroken(true)}
        />
      )}
      <div className="flex items-center justify-center max-md:relative [@media(hover:none)_and_(pointer:coarse)]:relative">
        {broken && tight ? (
          <TapReason why={SOUND_BROKEN} tapAt={UNDER_PLAY} named>
            {play}
          </TapReason>
        ) : (
          <Tooltip content={broken ? SOUND_BROKEN : playing ? 'pause' : 'play'}>{play}</Tooltip>
        )}
        <i aria-hidden className="w-2 min-w-0" />
        <div
          ref={bar}
          role="slider"
          aria-label="position in the sound"
          aria-valuemin={0}
          aria-valuemax={Math.floor(length)}
          aria-valuenow={Math.floor(time)}
          tabIndex={0}
          onKeyDown={(e) => {
            const by = e.key === 'ArrowRight' ? 5 : e.key === 'ArrowLeft' ? -5 : 0;
            if (!by || !length) return;
            e.preventDefault();
            seekTo((time + by) / length);
          }}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            seekTo((e.clientX - r.left) / r.width);
          }}
          className="h-5 flex-1 cursor-pointer overflow-hidden rounded-control bg-backgroundTertiary focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-primaryBlue"
        >
          <div className="h-full bg-primaryBlue/40" style={{ width: `${length ? (time / length) * 100 : 0}%` }} />
        </div>
        <i aria-hidden className="w-2 min-w-0" />
        <span className={SOUND_TIME}>
          <span data-sound-time="" className="text-textTertiary">
            {fmtClock(length ? length - time : 0)}
          </span>
        </span>
        {broken && <SoundWhy bar={bar} onTight={setTight} />}
      </div>
    </Shell>
  );
}

const LABEL_EMS: Record<AboutBlock['font'], number> = { geist: 4.65, mono: 5.6, serif: 4.88, display: 4.65 };

function joinedWord(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en', { month: 'short', year: 'numeric' }).toLowerCase();
}

function Stats({ b, name, meta }: { b: AboutBlock; name: string; meta: PageMeta }) {
  const figures: [string, string][] = [[compactCount(meta.followers ?? 0), 'followers']];
  const joined = joinedWord(meta.joined);
  if (joined) figures.push([joined, 'joined']);
  const fit = { '--fit': `calc((${b.fill === 'none' ? '100cqw' : '88cqw - 2px'}) / ${LABEL_EMS[b.font]})` } as CSSProperties;
  return (
    <div className="h-full min-w-0 min-[560px]:[container-type:inline-size]">
      <Shell b={b} name={name} className={b.fill === 'none' ? undefined : 'min-[560px]:max-[1273px]:px-[min(12px,max(6cqw,17cqw_-_7.5px))] min-[1274px]:[@container(max-width:99.9px)]:px-[min(12px,max(6cqw,17cqw_-_7.5px))]'}>
        <dl className={cn('flex min-h-0 flex-1 flex-wrap items-center gap-x-6 gap-y-2', JUSTIFY[b.align])}>
          {figures.map(([value, word]) => (
            <div key={word} className="flex min-w-0 flex-col">
              <dt style={fit} className="order-2 whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider text-textTertiary min-[560px]:max-[1273px]:whitespace-normal min-[560px]:max-[1273px]:text-[11px] min-[560px]:max-[1273px]:[overflow-wrap:anywhere] min-[560px]:max-[1273px]:[@container(max-width:92px)]:normal-case min-[560px]:max-[1273px]:[@container(max-width:92px)]:tracking-normal min-[1274px]:[@container(max-width:99.9px)]:whitespace-normal min-[1274px]:[@container(max-width:99.9px)]:text-[length:min(11px,max(var(--fit),(9px_-_var(--fit))*999))] min-[1274px]:[@container(max-width:99.9px)]:leading-tight min-[1274px]:[@container(max-width:99.9px)]:[overflow-wrap:anywhere] min-[1274px]:[@container(max-width:99.9px)]:normal-case min-[1274px]:[@container(max-width:99.9px)]:tracking-normal">
                {word}
              </dt>
              <dd className="order-1 whitespace-nowrap text-xl font-extrabold tabular-nums text-textPrimary min-[560px]:max-[1273px]:whitespace-normal min-[560px]:max-[1273px]:text-[length:max(11px,min(1.25rem,15.5cqw))] min-[560px]:max-[1273px]:[overflow-wrap:anywhere] min-[1274px]:[@container(max-width:99.9px)]:whitespace-normal min-[1274px]:[@container(max-width:99.9px)]:text-[length:max(11px,min(1.25rem,15.5cqw))] min-[1274px]:[@container(max-width:99.9px)]:leading-tight min-[1274px]:[@container(max-width:99.9px)]:[overflow-wrap:anywhere]">
                {value}
              </dd>
            </div>
          ))}
        </dl>
        {b.socials && meta.socials.links.length > 0 && (
          <div className={cn('flex', JUSTIFY[b.align])}>
            <Chips b={b} name={name} meta={meta} />
          </div>
        )}
      </Shell>
    </div>
  );
}

function QuoteName({ text, className }: { text: string; className: string }) {
  const root = useRef<HTMLElement>(null);
  const signs = useSigns(text);
  const cut = useCutWords(root, text, joins(text));
  return (
    <figcaption ref={root} className={cn('pl-3 text-xs text-textTertiary', className, BREAKS)}>
      — {apart(signPieces(text, signs), cut)}
    </figcaption>
  );
}

function widestJoined(words: HTMLElement): number {
  const pen = (inkPen ??= document.createElement('canvas').getContext('2d'));
  if (!pen) return 0;
  const { fontStyle, fontWeight, fontSize, fontFamily, textTransform } = getComputedStyle(words);
  if (textTransform === 'uppercase') return 0;
  pen.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
  const pairs = pairsIn(words.textContent ?? '');
  const joined = drawsJoined(words, pairs);
  return Math.max(0, ...pairs.map((pair, i) => (joined[i] ? pen.measureText(pair).width : 0)));
}

const NEAR = 0.5;
const EXACT = 0.05;
const SLIVER = 0.45;
const ROOMY = 10;
const ROOMY_INSET = 40;

const LINES = 'p,li,blockquote,h2,h3,td,th,div,figcaption';

interface Part {
  one: HTMLElement;
  line: HTMLElement;
  ink: Ink;
}

const sizeOf = (one: HTMLElement) => parseFloat(getComputedStyle(one).fontSize);

const roomOf = (line: HTMLElement) => {
  const { width, paddingLeft, paddingRight, borderLeftWidth, borderRightWidth } = getComputedStyle(line);
  return [paddingLeft, paddingRight, borderLeftWidth, borderRightWidth].reduce((room, side) => room - parseFloat(side), parseFloat(width));
};

const topOf = (line: HTMLElement, view: HTMLElement) => {
  let top = line;
  while (top !== view && top.parentElement && top.parentElement !== view) top = top.parentElement;
  return top;
};

function textsIn(root: HTMLElement): Text[] {
  const texts: Text[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text = walk.nextNode() as Text | null; text; text = walk.nextNode() as Text | null) if (text.data.trim()) texts.push(text);
  return texts;
}

function partsOf(view: HTMLElement): Part[] {
  const lines = new Map<HTMLElement, Map<HTMLElement, Text[]>>();
  for (const text of textsIn(view)) {
    const holder = text.parentElement!;
    const line = holder.closest<HTMLElement>(LINES) ?? view;
    const nearest = holder.closest<HTMLElement>(LARGE);
    const one = nearest && view.contains(nearest) ? nearest : view;
    let inLine = lines.get(line);
    if (!inLine) lines.set(line, (inLine = new Map<HTMLElement, Text[]>()));
    const known = inLine.get(one);
    if (known) known.push(text);
    else inLine.set(one, [text]);
  }
  return [...lines].flatMap(([line, inLine]) => [...inLine].map(([one, texts]) => ({ one, line, ink: inkOf(texts, sizeOf(one)) })));
}

function mostOf({ one, line, ink }: Part, view: HTMLElement, spare: number, near = NEAR): number {
  const size = sizeOf(one);
  const room = Math.max(1, roomOf(line) + spare);
  const wide = ink(room / size);
  return wide * size > room + (one === view ? near : EXACT) ? room / wide : size;
}

function sizesThatFit(view: HTMLElement, parts: Part[], spare: number, near = NEAR): Map<HTMLElement, number> {
  const fitting = new Map<HTMLElement, number>();
  for (const part of parts) fitting.set(part.one, Math.min(fitting.get(part.one) ?? Infinity, mostOf(part, view, spare, near)));
  const shrinks = (fitting.get(view) ?? sizeOf(view)) / sizeOf(view);
  const steps = new Map<number, HTMLElement[]>();
  for (const one of fitting.keys()) {
    const step = Math.round(sizeOf(one) * 100);
    const same = steps.get(step);
    if (same) same.push(one);
    else steps.set(step, [one]);
  }
  let cap = Infinity;
  for (const [, same] of [...steps].sort(([a], [b]) => b - a)) {
    const most = same.map((one) => Math.min(cap, sizeOf(one) * shrinks, fitting.get(one)!));
    same.forEach((one, i) => fitting.set(one, most[i]!));
    cap = Math.min(...most);
  }
  return fitting;
}

function useQuoteLetters(quote: RefObject<HTMLQuoteElement | null>, html: string, sub: string, spill: number) {
  useLayoutEffect(() => {
    const el = quote.current;
    const view = el?.querySelector<HTMLElement>('.about-md');
    if (!el || !view) return;
    const name = el.nextElementSibling as HTMLElement | null;
    const inset = [...view.querySelectorAll<HTMLElement>(':scope > :is(ul, ol, blockquote)')];
    const large = [...view.querySelectorAll<HTMLElement>(LARGE)];
    let parts: Part[] | null = null;
    let nameInk: Ink = () => 0;
    const whole = () => {
      for (const one of [view, ...large, ...(name ? [name] : [])]) one.style.fontSize = '';
      for (const one of view.querySelectorAll('[data-flush],[data-mark]')) {
        one.removeAttribute('data-flush');
        one.removeAttribute('data-mark');
      }
    };
    const measured = () => {
      nameInk = name ? inkOf(textsIn(name), sizeOf(name)) : () => 0;
      return partsOf(view);
    };
    const fitName = (spare: number, above: number) => {
      if (!name) return;
      const size = sizeOf(name);
      const room = roomOf(name) + spare;
      const ink = nameInk(room / size);
      const least = Math.min(above, ink * size > room + NEAR ? room / ink : size);
      if (room > 0 && least < size) name.style.fontSize = `${least}px`;
    };
    const fit = () => {
      whole();
      const rem = sizeOf(document.documentElement);
      const spare = spill * rem;
      const room = roomOf(view) + spare;
      if (room <= 0 || room > (inset.length > 0 ? ROOMY_INSET : ROOMY) * rem) return;
      parts ??= measured();
      const all = parts;
      const tight = new Set(all.filter((part) => mostOf(part, view, spare) < sizeOf(part.one)).map(({ line }) => topOf(line, view)));
      const flush = inset.filter((one) => tight.has(one));
      for (const one of flush) one.toggleAttribute('data-flush', true);
      const sizes = sizesThatFit(view, all, spare);
      const shrunk = [...sizes].some(([one, px]) => px < sizeOf(one) - 0.01);
      if (shrunk) for (const [one, px] of sizes) one.style.fontSize = `${px}px`;
      if (flush.length > 0) atOnce(shrinkMarks(el));
      fitName(spare, shrunk ? Math.max(...sizes.values()) : Infinity);
    };
    fit();
    const sized = new ResizeObserver(fit);
    for (const one of [view, ...(name ? [name] : [])]) sized.observe(one);
    const stop = onFontArrives(() => {
      scanned.clear();
      parts = null;
      fit();
    });
    return () => {
      sized.disconnect();
      stop();
    };
  }, [quote, html, sub, spill]);
}

function Quote({ b, name }: { b: AboutBlock; name: string }) {
  const html = htmlOf(b);
  const quote = useRef<HTMLQuoteElement>(null);
  useQuoteLetters(quote, html, b.sub, b.fill === 'none' ? 0 : 0.75);
  if (!html) return null;
  const bare = b.fill === 'none';
  return (
    <Shell b={b} name={name}>
      <div className={ROOM}>
        <figure className={cn('flex flex-col gap-1.5', b.font === 'serif' ? '[--widest:1.2rem]' : '[--widest:1.1rem]', !bare && '[--spill:0.75rem] tight:ml-[max(-0.25rem,min(0px,calc((100%+0.75rem-2px-var(--widest))*99)))]')}>
          <blockquote ref={quote} className={cn('border-l-2 border-primaryBlue pl-3', bare ? 'tight:pl-[clamp(0.25rem,calc(100%-2px-var(--widest)),0.5rem)]' : 'tight:-ml-2 tight:pl-[clamp(0.25rem,calc(100%+1.25rem-2px-var(--widest)),0.5rem)]')} style={sideRoom(NEVER_SMALLER)}>
            <HtmlView html={html} className={cn('text-base italic text-textPrimary', FLUSH_IN_QUOTE, DAY_NUMBERS)} />
          </blockquote>
          {b.sub && <QuoteName text={b.sub} className={bare ? 'tight:pl-2' : 'tight:pl-0'} />}
        </figure>
      </div>
    </Shell>
  );
}

function Divider({ b }: { b: AboutBlock }) {
  const line = b.edge ? { backgroundColor: b.edge } : undefined;
  return (
    <div className="flex items-center gap-3 py-1">
      <span role="separator" style={line} className="h-px flex-1 bg-primaryStroke" />
      {b.title && (
        <span style={b.ink ? { color: b.ink } : undefined} className={cn('text-[11px] font-semibold uppercase tracking-wider text-textTertiary', BREAKS)}>
          {signPieces(b.title)}
        </span>
      )}
      <span aria-hidden style={line} className="h-px flex-1 bg-primaryStroke" />
    </div>
  );
}

interface BlockViewProps {
  b: AboutBlock;
  name: string;
  meta: PageMeta;
  edit?: boolean;
  ink?: Inline;
  still?: boolean;
}

export function BlockView(props: BlockViewProps) {
  return (
    <Sizes value={props.meta.sizes}>
      <BlockOfKind {...props} />
    </Sizes>
  );
}

function BlockOfKind({
  b: stored,
  name,
  meta,
  edit = false,
  ink,
  still = false
}: BlockViewProps) {
  const b = asFilled(stored);
  switch (b.kind) {
    case 'heading':
      return <Heading b={b} name={name} meta={meta} ink={ink} />;
    case 'text':
      return <TextBlock b={b} name={name} edit={edit} ink={ink} />;
    case 'image':
      return <Picture b={b} name={name} edit={edit} still={still} />;
    case 'socials':
      return <SocialsBlock b={b} name={name} meta={meta} edit={edit} ink={ink} />;
    case 'panel':
      return <Panel b={b} name={name} edit={edit} />;
    case 'gallery':
      return <Gallery b={b} name={name} edit={edit} />;
    case 'buttons':
      return <Buttons b={b} name={name} edit={edit} />;
    case 'schedule':
      return <Schedule b={b} name={name} edit={edit} />;
    case 'clip':
      return <Clip b={b} name={name} edit={edit} still={still} />;
    case 'sound':
      return <Sound b={b} name={name} edit={edit} still={still} />;
    case 'stats':
      return <Stats b={b} name={name} meta={meta} />;
    case 'quote':
      return <Quote b={b} name={name} />;
    case 'divider':
      return <Divider b={b} />;
  }
}
