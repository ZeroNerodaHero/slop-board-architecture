import { RiFileDamageLine } from '@remixicon/react';
import { type CSSProperties, type ImgHTMLAttributes, type ReactNode, type RefObject, useRef, useState } from 'react';

import { sameAccount } from '@/infra/atoms/auth-atoms';
import { useCovered } from '@/infra/covered-pictures';
import { usePictureBack } from '@/infra/lost-pictures';
import { keepLoaded, wasLoaded } from '@/infra/media-cache';
import { type BoxShape, boxStyle, type PictureSize } from '@/infra/picture-size';
import { useRemoved } from '@/infra/removed-pictures';
import { useBox, useSmallCopy } from '@/infra/small-copy';
import type { Shape } from '@/infra/thumb';
import { useMediaPending } from '@/shared-components/media-context';
import { NsfwCover } from '@/shared-components/NsfwCover';
import { RemovedTile } from '@/shared-components/RemovedTile';
import { cn } from '@/utils/cn';

type Phase = 'loading' | 'ok' | 'bad';
type Seen = { src: string | null; phase: Phase; instant: boolean; same: () => boolean };

function seenOf(src: string | null): Seen {
  const loaded = src !== null && wasLoaded(src);
  return { src, phase: loaded ? 'ok' : 'loading', instant: loaded, same: sameAccount() };
}

export const SKELETON = 'bg-backgroundTertiary';

export function MediaBox({
  src: whole,
  size,
  max,
  fallback,
  wide,
  box,
  shape,
  alt = '',
  fit = 'cover',
  className,
  imgClassName,
  style,
  lazy = true,
  draggable,
  iconSize = 24,
  imgRef,
  imgProps,
  onLoad,
  onError,
  children
}: BoxShape & {
  src: string | null;
  box?: PictureSize | 'own';
  shape?: Shape;
  alt?: string;
  fit?: 'cover' | 'contain';
  className?: string;
  imgClassName?: string;
  style?: CSSProperties;
  lazy?: boolean;
  draggable?: boolean;
  iconSize?: number | string;
  imgRef?: RefObject<HTMLImageElement | null>;
  imgProps?: Pick<ImgHTMLAttributes<HTMLImageElement>, 'onPointerUp'> & { 'data-emote'?: string };
  onLoad?: (img: HTMLImageElement) => void;
  onError?: () => void;
  children?: ReactNode;
}) {
  const pending = useMediaPending();
  const removed = useRemoved(whole);
  const { cover, src } = useCovered(whole);
  const frame = useRef<HTMLSpanElement>(null);
  const measured = useBox(frame, box === 'own');
  const copy = useSmallCopy(pending || removed ? null : src, box === 'own' ? measured : box, shape, true);
  const shown = copy.src;
  const [state, setState] = useState<Seen>(() => seenOf(shown));
  const seen = state.src === shown ? state : seenOf(shown);
  if (seen !== state) setState(seen);
  const { phase, instant } = seen;
  usePictureBack(phase === 'bad' ? shown : null, () => setState({ ...seen, phase: 'ok', instant: true }), onError);
  return (
    <span
      ref={frame}
      data-media-box={removed ? 'removed' : cover !== null ? 'covered' : shown ? phase : 'pending'}
      className={cn('relative block overflow-hidden', phase !== 'ok' && cover === null && SKELETON, className)}
      style={{ ...boxStyle({ size, max, fallback, wide }), ...style }}
    >
      {removed && <RemovedTile className="absolute inset-0" />}
      {cover !== null && !removed && (
        <span className="absolute inset-0">
          <NsfwCover cover={cover} />
        </span>
      )}
      {phase === 'loading' && !removed && cover === null && <span aria-hidden className={cn('absolute inset-0 rounded-[inherit] motion-safe:animate-pulse', SKELETON)} />}
      {phase === 'bad' ? (
        <span data-media-broken="" className="absolute inset-0 flex items-center justify-center text-textTertiary">
          <RiFileDamageLine aria-hidden size={iconSize} />
          {alt && <span className="sr-only">{alt}</span>}
        </span>
      ) : (
        shown && (
          <img
            {...imgProps}
            ref={imgRef}
            src={shown}
            alt={alt}
            draggable={draggable}
            loading={instant || !lazy ? 'eager' : 'lazy'}
            decoding={instant ? 'sync' : 'async'}
            onLoad={(e) => {
              if (seen.same()) keepLoaded(shown);
              if (phase !== 'ok') setState({ ...seen, phase: 'ok', instant: false });
              onLoad?.(e.currentTarget);
            }}
            onError={() => {
              if (copy.lost()) return;
              setState({ ...seen, phase: 'bad', instant: false });
              onError?.();
            }}
            className={cn(
              'absolute inset-0 h-full w-full',
              fit === 'contain' ? 'object-contain' : 'object-cover',
              phase === 'ok' ? 'opacity-100' : 'opacity-0',
              !instant && 'transition-opacity duration-150 motion-reduce:transition-none',
              imgClassName
            )}
          />
        )
      )}
      {children}
    </span>
  );
}
