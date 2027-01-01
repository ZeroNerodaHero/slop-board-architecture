import { RiAddLine, RiCloseLine, RiImageLine } from '@remixicon/react';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';

import { galleryBoxes, TILES } from '@/app/home/gallery-boxes';
import { GALLERY, NewsGallery, PICTURE } from '@/app/home/news-gallery';

import { addNewsImage, ApiError, type NewsImage, newsImageUrl } from './api';
import { cn } from './cn';
import { DragHandle, movedTo, useReorder } from './Reorderable';

export const MOST_IMAGES = 10;
const MOST_BYTES = 10 * 1024 * 1024;
const AT_ONCE = 3;
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const SIZE = '[--gallery-tall:8rem] max-md:[--gallery-tall:10rem]';
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue';
const CORNER = 'absolute top-1 border-primaryStroke bg-background/85 text-textPrimary';

export interface Shot {
  key: string;
  id: string | null;
  src: string;
  width: number;
  height: number;
  share: number;
  error: string | null;
  file: File | null;
}

type Patch = Partial<Omit<Shot, 'key'>>;

const kept = (image: NewsImage): Shot => ({ ...image, key: image.id, src: newsImageUrl(image.id), share: 1, error: null, file: null });

const wordsOf = (err: unknown) => (err instanceof ApiError ? err.message : 'something went wrong');

const isPicture = (file: File) => file.type.startsWith('image/');

export const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

function sizeOf(src: string): Promise<{ width: number; height: number }> {
  return new Promise((done, fail) => {
    const img = new Image();
    img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => fail(new ApiError('not a picture', 400, null));
    img.src = src;
  });
}

export function useNewsImages(images: readonly NewsImage[], onRefused: () => void) {
  const [shots, setShots] = useState<Shot[]>(() => images.map(kept));
  const [full, setFull] = useState(false);
  const count = useRef(shots.length);
  const made = useRef(0);
  const going = useRef(new Map<string, AbortController>());
  const urls = useRef(new Map<string, string>());
  const lanes = useRef<Promise<void>[]>(Array.from({ length: AT_ONCE }, () => Promise.resolve()));
  const turn = useRef(0);

  useEffect(() => {
    const uploads = going.current;
    const pictures = urls.current;
    return () => {
      for (const one of uploads.values()) one.abort();
      for (const url of pictures.values()) URL.revokeObjectURL(url);
    };
  }, []);

  const patch = (key: string, change: Patch) => setShots((all) => all.map((one) => (one.key === key ? { ...one, ...change } : one)));

  const upload = (key: string, file: File, src: string) => {
    const stop = new AbortController();
    going.current.set(key, stop);
    const send = async () => {
      if (stop.signal.aborted) return;
      try {
        patch(key, await sizeOf(src));
        if (stop.signal.aborted) return;
        if (file.size > MOST_BYTES) throw new ApiError('picture too big. 10 mb at most', 413, null);
        const { id, width, height } = await addNewsImage(file, (share) => patch(key, { share }), stop.signal);
        patch(key, { id, width, height, share: 1, file: null });
      } catch (err) {
        if (stop.signal.aborted) return;
        if (err instanceof ApiError && err.status === 403) onRefused();
        patch(key, { error: wordsOf(err), share: 0 });
      } finally {
        if (going.current.get(key) === stop) going.current.delete(key);
      }
    };
    const lane = turn.current++ % AT_ONCE;
    lanes.current[lane] = (lanes.current[lane] ?? Promise.resolve()).then(send);
  };

  const add = (files: readonly File[]) => {
    const pictures = files.filter(isPicture);
    const fit = pictures.slice(0, Math.max(0, MOST_IMAGES - count.current));
    setFull(fit.length < pictures.length);
    if (fit.length === 0) return;
    count.current += fit.length;
    const fresh = fit.map((file): Shot & { file: File } => {
      const key = `new-${made.current++}`;
      const src = URL.createObjectURL(file);
      urls.current.set(key, src);
      return { key, id: null, src, width: 1, height: 1, share: 0, error: null, file };
    });
    setShots((all) => [...all, ...fresh]);
    for (const one of fresh) upload(one.key, one.file, one.src);
  };

  const remove = (key: string) => {
    going.current.get(key)?.abort();
    going.current.delete(key);
    const url = urls.current.get(key);
    if (url) URL.revokeObjectURL(url);
    urls.current.delete(key);
    count.current -= 1;
    setFull(false);
    setShots((all) => all.filter((one) => one.key !== key));
  };

  const retry = ({ key, file, src }: Shot) => {
    if (!file) return;
    patch(key, { error: null, share: 0 });
    upload(key, file, src);
  };

  const move = (key: string, to: number) =>
    setShots((all) => {
      const order = movedTo(
        all.map((one) => one.key),
        key,
        to
      );
      return order.flatMap((one) => all.find((shot) => shot.key === one) ?? []);
    });

  return {
    shots,
    full,
    add,
    remove,
    retry,
    move,
    ready: shots.every((one) => one.id !== null),
    ids: shots.flatMap((one) => one.id ?? [])
  };
}

export type NewsImages = ReturnType<typeof useNewsImages>;

const hasFiles = (data: DataTransfer | null) => Boolean(data?.types.includes('Files'));

function useDroppedFiles(add: (files: File[]) => void): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(add);
  useEffect(() => {
    latest.current = add;
  });
  useEffect(() => {
    const off = new AbortController();
    const on = <K extends keyof WindowEventMap>(kind: K, run: (e: WindowEventMap[K]) => void) => window.addEventListener(kind, run, { signal: off.signal });
    on('dragover', (e) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      setOver(true);
    });
    on('dragleave', (e) => {
      if (!e.relatedTarget) setOver(false);
    });
    on('drop', (e) => {
      setOver(false);
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      latest.current([...(e.dataTransfer?.files ?? [])]);
    });
    on('paste', (e) => {
      const data = e.clipboardData;
      const files = [...(data?.files ?? [])].filter(isPicture);
      if (files.length === 0 || data?.types.includes('text/plain')) return;
      e.preventDefault();
      latest.current(files);
    });
    return () => off.abort();
  }, []);
  return over;
}

function Progress({ share, name }: { share: number; name: string }) {
  return (
    <span
      role="progressbar"
      aria-label={`uploading ${name}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      className="absolute inset-x-2 bottom-2 block h-1.5 overflow-hidden rounded-control border border-primaryStroke bg-background"
    >
      <span className="block h-full origin-left bg-primaryBlue transition-transform duration-150 motion-reduce:transition-none" style={{ transform: `scaleX(${share})` }} />
    </span>
  );
}

export function NewsImageTiles({ images }: { images: NewsImages }) {
  const { shots, add, remove, retry, move } = images;
  const box = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const over = useDroppedFiles(add);
  const nameOf = (key: string) => `image ${shots.findIndex((one) => one.key === key) + 1}`;
  const reorder = useReorder({ keys: shots.map((one) => one.key), name: nameOf, onMove: move, wraps: true });
  const order = reorder.order.flatMap((key) => shots.find((one) => one.key === key) ?? []);
  const boxes = galleryBoxes(order, TILES);

  const takeOff = (key: string, at: number) => {
    remove(key);
    requestAnimationFrame(() => {
      const next = box.current?.querySelectorAll<HTMLElement>('[data-remove-image]');
      (next?.[Math.min(at, next.length - 1)] ?? box.current?.querySelector<HTMLElement>('#news-images-add'))?.focus();
    });
  };

  return (
    <section ref={box} aria-labelledby="news-images-title" className="relative flex flex-col gap-1 text-left">
      <h3 id="news-images-title" className="text-xs font-semibold text-textTertiary">
        images
      </h3>
      <div id="news-images" {...reorder.list} className={cn(GALLERY, SIZE)}>
        {order.map((one, i) => {
          const name = nameOf(one.key);
          return (
            <div
              key={one.key}
              {...reorder.item(one.key)}
              data-state={one.error ? 'failed' : one.id ? 'kept' : 'going'}
              style={boxes[i] as CSSProperties}
              className={cn(PICTURE, one.error && 'after:border-decrease', reorder.held === one.key && 'after:border-primaryBlue')}
            >
              <img src={one.src} alt={name} draggable={false} className={cn('absolute inset-0 h-full w-full object-contain', one.error ? 'opacity-20' : !one.id && 'opacity-60')} />
              {one.error ? (
                <span className="absolute inset-x-1 bottom-1 top-9 flex flex-col items-center justify-end gap-1 text-center max-md:top-12">
                  <span role="alert" className="line-clamp-3 text-xs leading-4 text-decrease">
                    {one.error}
                  </span>
                  {one.file && (
                    <button
                      type="button"
                      aria-label={`try ${name} again`}
                      onClick={() => retry(one)}
                      className={cn('h-7 shrink-0 rounded-control border border-primaryStroke bg-background px-2 text-xs font-semibold text-textPrimary hover:border-secondaryStroke max-md:h-11', FOCUS)}
                    >
                      try again
                    </button>
                  )}
                </span>
              ) : (
                !one.id && <Progress share={one.share} name={name} />
              )}
              {shots.length > 1 && <DragHandle {...reorder.handle(one.key)} className={cn(CORNER, 'left-1 h-7 w-7')} />}
              <button
                type="button"
                data-remove-image=""
                aria-label={`remove ${name}`}
                onClick={() => takeOff(one.key, i)}
                className={cn(CORNER, 'right-1 inline-flex h-7 w-7 items-center justify-center rounded-control border hover:border-decrease hover:text-decrease max-md:h-11 max-md:w-11', FOCUS)}
              >
                <RiCloseLine aria-hidden size={16} />
              </button>
            </div>
          );
        })}
        {shots.length < MOST_IMAGES && (
          <button
            id="news-images-add"
            type="button"
            aria-label="add images"
            onClick={() => input.current?.click()}
            className={cn(
              'flex items-center justify-center rounded-card border border-dashed border-secondaryStroke text-textSecondary hover:border-primaryBlue hover:text-primaryBlue',
              shots.length ? 'h-[var(--gallery-tall)] w-[var(--gallery-tall)] max-md:h-20 max-md:w-full' : 'h-20 w-full',
              over && 'border-primaryBlue text-primaryBlue',
              FOCUS
            )}
          >
            <RiAddLine aria-hidden size={24} />
          </button>
        )}
      </div>
      <input
        ref={input}
        id="news-images-file"
        type="file"
        hidden
        multiple
        accept={TYPES.join(',')}
        onChange={(e) => {
          add([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      {reorder.status}
    </section>
  );
}

export function NewsImagesPreview({ shots, under }: { shots: readonly Shot[]; under: boolean }) {
  const pictures = useMemo(() => shots.filter((one) => !one.error).map(({ key, src, width, height }) => ({ id: key, src, width, height })), [shots]);
  return (
    <NewsGallery pictures={pictures} className={under ? 'mt-3' : 'mt-1'}>
      {(picture) => <img src={picture.src} alt="" draggable={false} className="absolute inset-0 h-full w-full object-contain" />}
    </NewsGallery>
  );
}

export function NewsImageCount({ images = [] }: { images?: readonly NewsImage[] }) {
  if (images.length === 0) return null;
  return (
    <span role="img" aria-label={images.length === 1 ? '1 image' : `${images.length} images`} className="inline-flex shrink-0 items-center gap-0.5 text-xs text-textTertiary">
      <RiImageLine aria-hidden size={14} />
      {images.length}
    </span>
  );
}
