import { RiFileLine, RiFileTextLine, RiMicLine } from '@remixicon/react';
import { type CSSProperties, type FocusEvent, type ReactNode, useState } from 'react';

import { type RowEntry, rowOf } from '@/app/board/attach-order';
import { type TileWidth, twoRowWidth } from '@/app/board/attach-rows';
import { fileMeta, FileView } from '@/app/board/FileCard';
import { LeadThumb } from '@/app/board/lead-thumb';
import { ShotFace } from '@/app/board/picked-shot';
import type { Shot } from '@/app/board/picked-video';
import type { Post, PostFile } from '@/contracts/model';
import { isCovered, uncover, useCoveredPictures } from '@/infra/covered-pictures';
import { isRemoved } from '@/infra/removed-pictures';
import { pictureSrc } from '@/infra/chat-video';
import { pictureKey, videoKey } from '@/infra/media-gallery';
import { tabHeld } from '@/infra/tab-key';
import { AudioPlayer } from '@/shared-components/ChatAudioPlayer';
import { MediaBox } from '@/shared-components/MediaBox';
import { NsfwMark } from '@/shared-components/NsfwCover';
import { useOpenMedia } from '@/shared-components/media-context';
import { cn } from '@/utils/cn';

const TILE = 'relative flex h-[var(--row-h)] shrink-0 overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary';
const PRESS = 'cursor-pointer text-left hover:border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none';
const CHIP = 'w-40 flex-col justify-between gap-1 p-2.5 max-md:w-32 max-md:p-2';
const DESK = { tall: 150, chip: { px: 0, rem: 10 }, voice: { px: 2, rem: 15 } };
const PHONE = { tall: 112, chip: { px: 0, rem: 8 }, voice: { px: 2, rem: 13 } };
const CHIP_ICON = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-background text-textSecondary';

export function ratioOf(aspect: number | undefined): number {
  if (!aspect || !Number.isFinite(aspect)) return 1;
  return Math.min(2.4, Math.max(0.5, aspect));
}

function widthIn(entry: RowEntry, size: typeof DESK): TileWidth {
  if (entry.kind === 'voice') return size.voice;
  if (entry.kind === 'file' && entry.file.kind !== 'video') return size.chip;
  return { px: size.tall * (entry.kind === 'image' ? ratioOf(entry.image.aspect) : videoRatio(entry.file)), rem: 0 };
}

function twoRows(row: readonly RowEntry[]): CSSProperties {
  const least = (size: typeof DESK) => twoRowWidth(row.map((entry) => widthIn(entry, size)));
  return { '--two-rows': least(DESK), '--two-rows-phone': least(PHONE) } as CSSProperties;
}

function videoRatio(file: PostFile): number {
  return ratioOf(file.w && file.h ? file.w / file.h : 16 / 9);
}

function showWhole({ target, currentTarget }: FocusEvent<HTMLElement>) {
  if (tabHeld() && currentTarget.contains(target)) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export function AttachRow({ id, size = 'post', children }: { id?: string; size?: 'post' | 'preview'; children: ReactNode }) {
  return (
    <div
      id={id}
      role="group"
      aria-label="attachments"
      data-attach-row=""
      onFocus={showWhole}
      className={cn(
        'flex max-w-full shrink-0 gap-1.5 overflow-x-auto overflow-y-hidden [scrollbar-width:thin]',
        size === 'post' ? '[--row-h:150px] max-md:[--row-h:112px]' : '[--row-h:104px]'
      )}
    >
      {children}
    </div>
  );
}

function Tile({
  kind,
  ratio,
  label,
  onOpen,
  className,
  children
}: {
  kind: string;
  ratio?: number;
  label?: string;
  onOpen?: () => void;
  className?: string;
  children: ReactNode;
}) {
  const style: CSSProperties | undefined = ratio ? { aspectRatio: `${ratio}` } : undefined;
  if (!onOpen)
    return (
      <div data-row-tile={kind} style={style} className={cn(TILE, className)}>
        {children}
      </div>
    );
  return (
    <button type="button" data-row-tile={kind} aria-label={label} style={style} onClick={onOpen} className={cn(TILE, PRESS, className)}>
      {children}
    </button>
  );
}

export function PreviewPicture({ src, nsfw = false }: { src: string; nsfw?: boolean }) {
  return (
    <Tile kind="image">
      <img src={src} alt="" className="h-full w-auto min-w-12 max-w-[260px] object-cover" />
      {nsfw && <NsfwMark />}
    </Tile>
  );
}

export function PreviewVideo({ shot, nsfw = false, onPlay }: { shot: Shot; nsfw?: boolean; onPlay: () => void }) {
  return (
    <Tile kind="video" label="play video" onOpen={shot.play ? onPlay : undefined} className={shot.play ? undefined : 'min-w-[104px] justify-center'}>
      <ShotFace shot={shot} mark="md" className="h-full w-auto min-w-12 max-w-[260px]" />
      {nsfw && <NsfwMark />}
    </Tile>
  );
}

export function ChipTile({ kind, name, meta, label, onOpen }: { kind: string; name: string; meta: string; label?: string; onOpen?: () => void }) {
  return (
    <Tile kind={kind} label={label} onOpen={onOpen} className={CHIP}>
      <span aria-hidden className={CHIP_ICON}>
        {kind === 'voice' ? <RiMicLine size={16} /> : kind === 'text' ? <RiFileTextLine size={16} /> : <RiFileLine size={16} />}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="line-clamp-2 break-all text-xs leading-[14px] text-textPrimary">{name}</span>
        <span className="truncate font-code text-[11px] leading-3 text-textTertiary">{meta}</span>
      </span>
    </Tile>
  );
}

function FileTile({ file }: { file: PostFile }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ChipTile kind={file.kind} name={file.name} meta={fileMeta(file)} label={`open ${file.kind === 'pdf' ? 'pdf' : 'text file'}`} onOpen={() => setOpen(true)} />
      {open && <FileView file={file} onClose={() => setOpen(false)} />}
    </>
  );
}

const opens = (entry: RowEntry) => entry.kind === 'image' || (entry.kind === 'file' && entry.file.kind === 'video' && !!entry.file.videoId);

export function viewable(post: Pick<Post, 'images' | 'file' | 'fileAt' | 'audio'>): number {
  return rowOf(post).filter(opens).length;
}

export function PostAttachments({ post }: { post: Post }) {
  const open = useOpenMedia();
  useCoveredPictures();
  const row = rowOf(post);
  if (row.length === 0) return null;
  const total = viewable(post);
  const place = (i: number) => (total > 1 ? ` ${row.slice(0, i + 1).filter(opens).length} of ${total}` : '');
  return (
    <AttachRow id={`p${post.id}-media`}>
      <div style={twoRows(row)} className="flex min-w-[var(--two-rows)] flex-1 flex-wrap gap-1.5 max-md:min-w-[var(--two-rows-phone)]">
        {row.map((entry, i) => {
          if (entry.kind === 'image') {
            const ratio = ratioOf(entry.image.aspect);
            const covered = isCovered(entry.image.src);
            return (
              <Tile
                key={entry.image.id}
                kind="image"
                ratio={ratio}
                label={covered ? 'show nsfw picture' : `open image${place(i)}`}
                onOpen={() => (covered ? uncover(entry.image.src) : open?.(pictureKey(entry.image.id)))}
              >
                <MediaBox src={pictureSrc(entry.image.id)} box={[DESK.tall * ratio, DESK.tall]} shape={entry.image.aspect} fit="cover" className="h-full w-full" />
              </Tile>
            );
          }
          if (entry.kind === 'voice') {
            return (
              <Tile key="voice" kind="voice" className="items-center px-2">
                <AudioPlayer
                  src={entry.audio.src}
                  durationMs={entry.audio.durationMs}
                  peaks={entry.audio.peaks}
                  label="voice message"
                  className="mt-0 w-56 max-md:w-48"
                />
              </Tile>
            );
          }
          const file = entry.file;
          if (file.kind !== 'video') return <FileTile key="file" file={file} />;
          const videoId = file.videoId;
          const covered = isCovered(file.poster);
          return (
            <Tile
              key="file"
              kind="video"
              ratio={videoRatio(file)}
              label={covered ? 'show nsfw video' : videoId ? `open video${place(i)}` : undefined}
              onOpen={covered ? () => uncover(file.poster) : videoId ? () => open?.(videoKey(videoId)) : undefined}
            >
              <LeadThumb src={file.poster ?? (isRemoved(file.src) ? file.src : null)} video mark="md" />
            </Tile>
          );
        })}
      </div>
    </AttachRow>
  );
}
