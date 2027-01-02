import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { PostPicture } from '@/app/board/lead';
import { type LeadMark, PlayMark } from '@/app/board/lead-thumb';
import { drawStill } from '@/app/board/still-image';
import { PictureFrame } from '@/app/home/bulletin-parts';
import { whyGone } from '@/infra/chat-video';
import { accountAtom } from '@/infra/atoms/auth-atoms';
import { useCovered } from '@/infra/covered-pictures';
import { keepSharp, sharpOf } from '@/infra/kept-pictures';
import { useRemoved } from '@/infra/removed-pictures';
import { store } from '@/infra/store';
import { thumbSrc } from '@/infra/thumb';
import { NsfwCover } from '@/shared-components/NsfwCover';
import { hasSharper } from '@/shared-components/preview-size';
import { RemovedTile } from '@/shared-components/RemovedTile';

const SHARP_AFTER_MS = 150;

interface Props extends PostPicture {
  small: HTMLImageElement | null;
  mark: LeadMark;
  onLost: (src: string) => void;
}

export function PreviewPicture(props: Props) {
  const removed = useRemoved(props.src);
  const { cover, src } = useCovered(props.src);
  if (!removed && src !== null) return <DrawnPicture key={src} {...props} src={src} />;
  return <PictureFrame>{removed || cover === null ? <RemovedTile /> : <NsfwCover cover={cover} />}</PictureFrame>;
}

function DrawnPicture({ src, video, small, mark, onLost }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [first] = useState(small);
  const [drawn, setDrawn] = useState(() => !!first || !!sharpOf(src));
  const lost = useRef(onLost);
  useEffect(() => {
    lost.current = onLost;
  }, [onLost]);

  useLayoutEffect(() => {
    const now = sharpOf(src) ?? first;
    if (now && canvas.current) drawStill(now, canvas.current);
  }, [src, first]);

  useEffect(() => {
    if (sharpOf(src) || (first && !hasSharper({ width: first.naturalWidth, height: first.naturalHeight }))) return;
    let left = false;
    const timer = setTimeout(() => {
      const img = new Image();
      img.decoding = 'async';
      img.src = thumbSrc(src, 320);
      const viewer = store.get(accountAtom);
      img.decode().then(
        () => {
          if (viewer === store.get(accountAtom)) keepSharp(src, img);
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
