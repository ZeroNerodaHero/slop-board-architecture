import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { PostPicture } from '@/app/board/lead';
import { type LeadMark, PlayMark } from '@/app/board/lead-thumb';
import { drawStill } from '@/app/board/still-image';
import { PictureFrame } from '@/app/home/bulletin-parts';
import { whyGone } from '@/infra/chat-video';
import { thumbSrc } from '@/infra/thumb';
import { hasSharper } from '@/shared-components/preview-size';

const SHARP_AFTER_MS = 150;
const SHARP_KEPT = 12;
const sharp = new Map<string, HTMLImageElement>();

function keepSharp(src: string, img: HTMLImageElement) {
  sharp.delete(src);
  sharp.set(src, img);
  const [oldest] = sharp.keys();
  if (sharp.size > SHARP_KEPT && oldest !== undefined) sharp.delete(oldest);
}

interface Props extends PostPicture {
  small: HTMLImageElement | null;
  mark: LeadMark;
  onLost: (src: string) => void;
}

export function PreviewPicture({ src, video, small, mark, onLost }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [first] = useState(small);
  const [drawn, setDrawn] = useState(!!first || sharp.has(src));
  const lost = useRef(onLost);
  useEffect(() => {
    lost.current = onLost;
  }, [onLost]);

  useLayoutEffect(() => {
    const now = sharp.get(src) ?? first;
    if (now && canvas.current) drawStill(now, canvas.current);
  }, [src, first]);

  useEffect(() => {
    if (sharp.has(src) || (first && !hasSharper({ width: first.naturalWidth, height: first.naturalHeight }))) return;
    let left = false;
    const timer = setTimeout(() => {
      const img = new Image();
      img.decoding = 'async';
      img.src = thumbSrc(src, 320);
      img.decode().then(
        () => {
          keepSharp(src, img);
          if (left || !canvas.current) return;
          drawStill(img, canvas.current);
          setDrawn(true);
        },
        () => {
          if (left || first) return;
          lost.current(src);
          void whyGone(src);
        }
      );
    }, SHARP_AFTER_MS);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [src, first]);

  return (
    <PictureFrame>
      <canvas ref={canvas} data-picture={src} aria-hidden className="block h-full w-full object-cover" />
      {video && drawn && <PlayMark mark={mark} />}
    </PictureFrame>
  );
}
