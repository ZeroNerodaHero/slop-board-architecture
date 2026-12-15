import { RiCloseLine } from '@remixicon/react';
import { useLayoutEffect, useRef, useState } from 'react';

import type { PostImage } from '@/contracts/model';
import type { PictureSize } from '@/infra/picture-size';
import { PRESS } from '@/shared-components/Button';
import { MediaBox } from '@/shared-components/MediaBox';
import { CHIP_BUTTON } from '@/shared-components/VideoControls';
import { cn } from '@/utils/cn';

export const POST_THUMB: PictureSize = [200, 168];

export function PostThumb({ image, onOpen }: { image: PostImage; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-label="expand image"
      onClick={onOpen}
      className="group/pic relative block w-fit max-w-[46%] shrink-0 overflow-hidden rounded-card border border-primaryStroke focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
    >
      <MediaBox src={image.src} alt={image.alt} size={[image.w, image.h]} max={POST_THUMB} className="max-w-full rounded-[inherit] max-md:max-w-[7.5rem]" />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-black/25 opacity-0 transition-opacity duration-150 group-hover/pic:opacity-100 group-focus-visible/pic:opacity-100"
      />
    </button>
  );
}

export function ImageLight({ image, onClose }: { image: PostImage; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    el.showModal();
    el.focus();
    return () => {
      if (el.open) el.close();
    };
  }, []);
  const ratio = image.w / image.h;
  return (
    <dialog
      ref={dialog}
      id="board-image"
      tabIndex={-1}
      aria-label="image"
      onClose={onClose}
      className="fixed inset-0 m-0 hidden h-auto w-auto max-h-none max-w-none flex-col overflow-hidden border-0 bg-neutral-700/85 p-3 outline-none open:flex backdrop:bg-transparent"
    >
      <div className="flex shrink-0 justify-end">
        <button
          type="button"
          aria-label="close"
          onClick={() => dialog.current?.close()}
          className={cn(CHIP_BUTTON, PRESS, 'h-10 w-10 justify-center focus-visible:border-primaryBlue focus-visible:outline-none max-md:h-11 max-md:w-11')}
        >
          <RiCloseLine aria-hidden size={24} />
        </button>
      </div>
      <div
        className="flex min-h-0 flex-1 items-center justify-center"
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        <img
          src={image.src}
          alt={image.alt}
          width={image.w}
          height={image.h}
          draggable={false}
          style={{ aspectRatio: `${image.w} / ${image.h}`, width: `min(92vw, calc(80dvh * ${ratio}))` }}
          className="max-h-[80dvh] max-w-full rounded-card object-contain"
        />
      </div>
    </dialog>
  );
}

export function PostImageButton({ image }: { image: PostImage }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PostThumb image={image} onOpen={() => setOpen(true)} />
      {open && <ImageLight image={image} onClose={() => setOpen(false)} />}
    </>
  );
}
