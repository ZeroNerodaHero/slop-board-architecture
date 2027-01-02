import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { opLines } from '@/app/board/catalog';
import { boardColor } from '@/app/board/data';
import { knownCard, knownHue, type ThreadPlace } from '@/app/board/known-thread';
import type { PostPicture } from '@/app/board/lead';
import { Head, PictureRow, Words } from '@/app/home/bulletin-parts';
import { isCovered, uncoveredSrc } from '@/infra/covered-pictures';
import { whyPictureGone } from '@/infra/kept-pictures';
import { isRemoved } from '@/infra/removed-pictures';
import { thumbSrc } from '@/infra/thumb';
import { ClosedText } from '@/shared-components/ClosedText';
import { CARD_W, cardWidth, clearHeight, fitCard, heightUnder, leastHeight, pictureHeight, PICTURES_MOST, type Room, type Shown } from '@/shared-components/preview-size';
import { PreviewBox, PreviewCard, PreviewTitle } from '@/shared-components/PreviewCard';
import { PreviewPicture } from '@/shared-components/PreviewPicture';
import { previewBound } from '@/shared-components/text-bound';
import { TIP_EDGE, TIP_GAP, type TooltipAt } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

const SIDES = { below: ['bottom', 'right', 'left'], beside: ['right', 'top', 'bottom'], above: ['top', 'bottom', 'right'] } satisfies Record<string, TooltipAt[]>;
const LINES = 5;
const ACTION_H = 45;
const TILE = { width: 4, height: 3 };

type Lead = { small: HTMLImageElement | null; shape: { width: number; height: number } };

type Place = keyof typeof SIDES;

interface Preview {
  thread: ThreadPlace;
  no: number | null;
  hue?: number;
  replies?: number;
  title: string;
  text: string;
  most: number;
  quote?: string | null;
  pictures: PostPicture[];
}

function drawnPicture(tile: HTMLElement, src: string | undefined): HTMLImageElement | null {
  if (!src) return null;
  const small = thumbSrc(uncoveredSrc(src), 160);
  return [...tile.querySelectorAll('img')].find((img) => img.getAttribute('src') === small && img.complete && img.naturalWidth > 0) ?? null;
}

function leadOf(tile: HTMLElement, src: string | undefined): Lead | null {
  if (isRemoved(src)) return { small: null, shape: TILE };
  const cover = isCovered(src) ? tile.querySelector<HTMLImageElement>('[data-nsfw-cover] img') : null;
  if (cover) return { small: null, shape: cover.naturalWidth > 0 ? { width: cover.naturalWidth, height: cover.naturalHeight } : TILE };
  const small = drawnPicture(tile, src);
  return small && { small, shape: { width: small.naturalWidth, height: small.naturalHeight } };
}

function roomAt(tile: HTMLElement, place: Place, extra: number): Room {
  const { clientWidth, clientHeight } = document.documentElement;
  const { right = 0, top: start = 0, bottom = 0 } = tile.firstElementChild?.getBoundingClientRect() ?? {};
  if (place === 'beside') return { width: cardWidth(clientWidth - TIP_EDGE - TIP_GAP - right), maxHeight: clientHeight - 2 * TIP_EDGE };
  if (place === 'above') return { width: CARD_W, maxHeight: Math.max(start - TIP_GAP - TIP_EDGE, clientHeight - TIP_EDGE - TIP_GAP - bottom) };
  const top = tile.closest('[data-tip-clip]')?.getBoundingClientRect().top ?? 0;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const under = clientHeight - TIP_EDGE - bottom - TIP_GAP;
  return { width: CARD_W, maxHeight: extra > 0 && under >= leastHeight(rem, extra) ? under : heightUnder(top, clientHeight, TIP_EDGE, rem, extra) };
}

function clampLines(el: HTMLElement | null, lines: number) {
  if (!el) return;
  el.style.display = lines === 0 ? 'none' : '';
  el.style.webkitLineClamp = String(lines);
}

function fitParts(el: HTMLElement, room: number, height: number, count: number) {
  const part = (name: string) => el.querySelector<HTMLElement>(`[data-part="${name}"]`);
  const [pictures, quote, words] = [part('pictures'), part('quote'), part('words')];
  const show = (shown: Shown) => {
    clampLines(words, shown.words);
    clampLines(quote, shown.quote);
  };
  if (pictures) pictures.style.height = '0px';
  el.style.maxHeight = 'none';
  const fit = fitCard(room, { height, clear: clearHeight(count, height) }, (shown) => {
    show(shown);
    return el.getBoundingClientRect().height;
  });
  show(fit);
  if (pictures) pictures.style.height = `${fit.height}px`;
  el.style.maxHeight = `${room}px`;
}

function PreviewBody({ thread, no, hue, replies, title, text, most, quote, pictures, lead, tile, place, action, dim }: Preview & { lead: Lead | null; tile: HTMLElement; place: Place; action?: ReactNode; dim: boolean }) {
  const [room] = useState(() => roomAt(tile, place, action ? ACTION_H : 0));
  const [facts] = useState(() => {
    const card = knownCard(thread);
    const ink = hue ?? knownHue(thread.board);
    return { opNum: no, board: thread.board, color: ink === undefined ? undefined : boardColor(ink), replies: card?.replies ?? replies, views: card?.views };
  });
  const [shown, setShown] = useState(() => (lead ? pictures.filter(({ src }, at) => at === 0 || ((isRemoved(src) || !whyPictureGone(src)) && pictures.findIndex((one) => one.src === src) === at)).slice(0, PICTURES_MOST) : []));
  const [count] = useState(shown.length);
  const there = shown.filter(({ src }) => pictures.some((one) => one.src === src));
  const bare = there.length === 0;
  const card = useRef<HTMLSpanElement>(null);
  const [height] = useState(() => (lead ? pictureHeight(shown.length, lead.shape, room.width - 18) : 0));
  const bound = useMemo(() => previewBound(text), [text]);
  const lines = opLines(bound.text, most).slice(0, LINES + 1);
  useLayoutEffect(() => {
    if (card.current) fitParts(card.current, room.maxHeight, bare ? 0 : height, count);
  }, [room, height, count, bare, title, quote, text]);
  return (
    <PreviewBox ref={card} room={room} menu={!!action}>
      <Head item={facts} />
      {title && <PreviewTitle>{title}</PreviewTitle>}
      {!bare && (
        <span data-part="pictures" className={cn('block shrink-0 overflow-hidden motion-safe:transition-opacity motion-safe:duration-150', dim && 'opacity-30')} style={{ height }}>
          <PictureRow count={there.length} className="h-full">
            {there.map((picture) => (
              <PreviewPicture
                key={picture.src}
                {...picture}
                small={picture === shown[0] && lead ? lead.small : null}
                mark={there.length > 2 ? 'sm' : 'md'}
                onLost={(src) => setShown((was) => was.filter((one) => one.src !== src))}
              />
            ))}
          </PictureRow>
        </span>
      )}
      {quote && (
        <span data-part="quote" className="line-clamp-2 shrink-0 break-words text-textTertiary">
          <ClosedText text={`> ${quote}`} />
        </span>
      )}
      {lines.length > 0 && (
        <span data-part="words" className="line-clamp-5 shrink-0 whitespace-pre-wrap break-words text-textSecondary">
          <Words lines={lines} breaks={bound.className} signs={bound.signs} />
        </span>
      )}
      {action && (
        <span data-part="action" className="-mx-2 -mb-2 mt-1 block shrink-0 border-t border-primaryStroke p-1 font-sans">
          {action}
        </span>
      )}
    </PreviewBox>
  );
}

export function ThreadPreviewCard({ place, off = false, action, dim = false, open, onHide, children, ...post }: Preview & { place: Place; off?: boolean; action?: ReactNode; dim?: boolean; open?: boolean; onHide?: () => void; children: ReactNode }) {
  const content = (tile: HTMLElement) => {
    const lead = leadOf(tile, post.pictures[0]?.src);
    if (!action && !lead && !post.title && !post.quote && opLines(post.text, post.most).length === 0) return null;
    return <PreviewBody {...post} lead={lead} tile={tile} place={place} action={action} dim={dim} />;
  };
  return (
    <PreviewCard content={!off && content} sides={SIDES[place]} reach={action ? 'thread preview' : undefined} open={open} onHide={onHide}>
      {children}
    </PreviewCard>
  );
}
