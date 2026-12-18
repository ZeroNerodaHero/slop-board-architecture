import { RiArrowLeftSLine, RiArrowRightSLine, RiCloseLine } from '@remixicon/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { cn } from './cn';
import { Tooltip } from './ui';

export type LightboxState = { images: { src: string; alt: string }[]; at: number };

const EDGE = 3;
const SPAN = 100 - 2 * EDGE;
const PRESS = 'active:scale-[0.97] motion-reduce:active:scale-100';
const CHIP =
  'flex h-8 items-center rounded-control border border-white/10 bg-black/70 text-sm font-semibold text-white backdrop-blur-sm transition-colors duration-150';
const CHIP_BUTTON = cn(CHIP, 'hover:border-primaryBlue hover:bg-black/90 hover:text-primaryBlue');
const TOP_BUTTON = cn(CHIP_BUTTON, 'h-10 w-10 justify-center max-md:h-11 max-md:w-11', PRESS);

export function Lightbox({ state, onClose }: { state: LightboxState; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedBeside = useRef(false);
  const [at, setAt] = useState(state.at);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const many = state.images.length > 1;
  const image = state.images[at];
  const ratio = image ? ratios[image.src] : undefined;

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    for (const item of state.images) {
      const probe = new Image();
      probe.onload = () => {
        if (probe.naturalWidth && probe.naturalHeight) {
          setRatios((all) => ({ ...all, [item.src]: probe.naturalWidth / probe.naturalHeight }));
        }
      };
      probe.src = item.src;
    }
  }, [state.images]);

  const step = (by: number) => setAt((cur) => (cur + by + state.images.length) % state.images.length);
  const close = () => dialogRef.current?.close();
  const beside = (target: EventTarget) => target instanceof Element && !target.closest('button, a, img');

  return (
    <dialog
      ref={dialogRef}
      id="blog-image-view"
      tabIndex={-1}
      aria-label={many ? 'picture ' + (at + 1) + ' of ' + state.images.length : 'picture'}
      onClose={onClose}
      onPointerDown={(e) => {
        pressedBeside.current = beside(e.target);
      }}
      onClick={(e) => {
        if (pressedBeside.current && beside(e.target)) close();
      }}
      onKeyDown={(e) => {
        if (!many || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? -1 : 1);
      }}
      className="fixed inset-0 m-0 hidden h-auto max-h-none w-auto max-w-none flex-col overflow-hidden border-0 bg-background/85 p-0 outline-none backdrop:bg-transparent open:flex [container-type:size]"
    >
      <div className="flex-1" />
      {image && (
        <img
          key={image.src}
          src={image.src}
          alt={image.alt}
          draggable={false}
          onLoad={(e) => {
            const el = e.currentTarget;
            if (el.naturalWidth && el.naturalHeight) {
              setRatios((all) => ({ ...all, [image.src]: el.naturalWidth / el.naturalHeight }));
            }
          }}
          style={ratio === undefined ? undefined : { width: 'min(' + SPAN + 'cqw, calc(' + SPAN + 'cqh * ' + ratio + '))' }}
          className={cn('shrink-0 self-center', ratio === undefined && 'invisible')}
        />
      )}
      <div className="flex-1" />
      <button
        type="button"
        id="blog-image-close"
        aria-label="close"
        className={cn(TOP_BUTTON, 'absolute right-3 top-3')}
        onClick={close}
      >
        <RiCloseLine aria-hidden size={24} />
      </button>
      {many && (
        <>
          <span
            id="blog-image-count"
            aria-hidden
            className={cn(CHIP, 'pointer-events-none absolute right-16 top-3 h-10 items-center px-3 text-sm font-semibold tabular-nums max-md:right-[3.75rem] max-md:h-11')}
          >
            {at + 1} / {state.images.length}
          </span>
          <Tooltip content="previous">
            <button
              type="button"
              id="blog-image-prev"
              aria-label="previous"
              className={cn(CHIP_BUTTON, 'absolute left-3 top-1/2 h-12 w-12 -translate-y-1/2 justify-center', PRESS)}
              onClick={() => step(-1)}
            >
              <RiArrowLeftSLine aria-hidden size={32} />
            </button>
          </Tooltip>
          <Tooltip content="next">
            <button
              type="button"
              id="blog-image-next"
              aria-label="next"
              className={cn(CHIP_BUTTON, 'absolute right-3 top-1/2 h-12 w-12 -translate-y-1/2 justify-center', PRESS)}
              onClick={() => step(1)}
            >
              <RiArrowRightSLine aria-hidden size={32} />
            </button>
          </Tooltip>
        </>
      )}
    </dialog>
  );
}
