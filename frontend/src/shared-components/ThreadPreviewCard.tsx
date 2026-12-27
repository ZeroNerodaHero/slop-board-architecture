import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { opLines } from '@/app/board/catalog';
import { boardColor } from '@/app/board/data';
import { knownCard, knownHue, type ThreadPlace } from '@/app/board/known-thread';
import type { PostPicture } from '@/app/board/lead';
import { Head, PictureRow, POST_BOX, POST_TITLE, POST_TITLE_SMALL, Words } from '@/app/home/bulletin-parts';
import { whyPictureGone } from '@/infra/kept-pictures';
import { thumbSrc } from '@/infra/thumb';
import { ClosedText } from '@/shared-components/ClosedText';
import { signPieces } from '@/shared-components/direction-marks';
import { CARD_W, cardWidth, clearHeight, fitCard, heightUnder, leastHeight, pictureHeight, PICTURES_MOST, type Shown } from '@/shared-components/preview-size';
import { PreviewPicture } from '@/shared-components/PreviewPicture';
import { previewBound } from '@/shared-components/text-bound';
import { Tooltip, TIP_EDGE, TIP_GAP, type TooltipAt } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

const SIDES = { below: ['bottom', 'right', 'left'], beside: ['right', 'top', 'bottom'] } satisfies Record<string, TooltipAt[]>;
const LINES = 5;
const ACTION_H = 45;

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
  const small = thumbSrc(src, 160);
  return [...tile.querySelectorAll('img')].find((img) => img.getAttribute('src') === small && img.complete && img.naturalWidth > 0) ?? null;
}

function roomAt(tile: HTMLElement, place: Place, extra: number): { width: number; maxHeight: number } {
  const { clientWidth, clientHeight } = document.documentElement;
  const { right = 0, bottom = 0 } = tile.firstElementChild?.getBoundingClientRect() ?? {};
  if (place === 'beside') return { width: cardWidth(clientWidth - TIP_EDGE - TIP_GAP - right), maxHeight: clientHeight - 2 * TIP_EDGE };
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

function PreviewBody({ thread, no, hue, replies, title, text, most, quote, pictures, lead, tile, place, action, dim }: Preview & { lead: HTMLImageElement | null; tile: HTMLElement; place: Place; action?: ReactNode; dim: boolean }) {
  const [room] = useState(() => roomAt(tile, place, action ? ACTION_H : 0));
  const [facts] = useState(() => {
    const card = knownCard(thread);
    const ink = hue ?? knownHue(thread.board);
    return { opNum: no, board: thread.board, color: ink === undefined ? undefined : boardColor(ink), replies: card?.replies ?? replies, views: card?.views };
  });
  const [shown, setShown] = useState(() => (lead ? pictures.filter(({ src }, at) => at === 0 || (!whyPictureGone(src) && pictures.findIndex((one) => one.src === src) === at)).slice(0, PICTURES_MOST) : []));
  const [count] = useState(shown.length);
  const there = shown.filter(({ src }) => pictures.some((one) => one.src === src));
  const bare = there.length === 0;
  const card = useRef<HTMLSpanElement>(null);
  const [height] = useState(() => (lead ? pictureHeight(shown.length, { width: lead.naturalWidth, height: lead.naturalHeight }, room.width - 18) : 0));
  const bound = useMemo(() => previewBound(text), [text]);
  const lines = opLines(bound.text, most).slice(0, LINES + 1);
  useLayoutEffect(() => {
    if (card.current) fitParts(card.current, room.maxHeight, bare ? 0 : height, count);
  }, [room, height, count, bare, title, quote, text]);
  return (
    <span ref={card} data-preview="" data-line-menu={action ? '' : undefined} className={cn(POST_BOX, 'text-xs font-normal')} style={room}>
      <Head item={facts} />
      {title && (
        <span data-part="title" className={cn(POST_TITLE, POST_TITLE_SMALL)}>
          {signPieces(title)}
        </span>
      )}
      {!bare && (
        <span data-part="pictures" className={cn('block shrink-0 overflow-hidden motion-safe:transition-opacity motion-safe:duration-150', dim && 'opacity-30')} style={{ height }}>
          <PictureRow count={there.length} className="h-full">
            {there.map((picture) => (
              <PreviewPicture
                key={picture.src}
                {...picture}
                small={picture === shown[0] ? lead : null}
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
    </span>
  );
}

export function ThreadPreviewCard({ place, off = false, action, dim = false, open, onHide, children, ...post }: Preview & { place: Place; off?: boolean; action?: ReactNode; dim?: boolean; open?: boolean; onHide?: () => void; children: ReactNode }) {
  const content = (tile: HTMLElement) => {
    const lead = drawnPicture(tile, post.pictures[0]?.src);
    if (!action && !lead && !post.title && !post.quote && opLines(post.text, post.most).length === 0) return null;
    return <PreviewBody {...post} lead={lead} tile={tile} place={place} action={action} dim={dim} />;
  };
  return (
    <Tooltip content={!off && content} sides={SIDES[place]} alone reach={action ? 'thread preview' : undefined} open={open} onHide={onHide} className="whitespace-normal border-0 p-0">
      {children}
    </Tooltip>
  );
}
