import { type RemixiconComponentType, RiArrowRightLine, RiDeleteBinLine, RiFilePdf2Line, RiFileTextLine, RiImageLine, RiPlayFill, RiVideoLine, RiVolumeUpLine } from '@remixicon/react';
import { type ReactNode, useState } from 'react';

import { NsfwCover } from '@/shared-components/NsfwCover';
import { RemovedTile } from '@/shared-components/RemovedTile';

import { boardImageUrl, boardThumbUrl, type BoardUpload, coveredLabel, listUploads, takeDownUpload } from './api';
import { size } from './audit-words';
import { byId, IconAction, More, useAsk, usePaged, When } from './board-kit';
import { linkClick, postPath } from './nav';
import { Chip, Cut, LoadFailed } from './ui';

const ICONS: Record<BoardUpload['kind'], RemixiconComponentType> = {
  image: RiImageLine,
  video: RiVideoLine,
  audio: RiVolumeUpLine,
  pdf: RiFilePdf2Line,
  text: RiFileTextLine
};

const GRID = 'grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))]';

const CARD = 'flex min-w-0 flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary text-sm';

const PREVIEW = 'relative aspect-square w-full overflow-hidden bg-backgroundTertiary';

const LINE = 'flex h-9 items-center justify-between gap-2 px-2.5';

const TOUCH = 'hidden h-6 truncate px-2.5 pt-2 font-code text-xs leading-4 text-textSecondary max-md:block [@media(hover:none)]:block';

const ACTION = 'bg-backgroundSecondary hover:bg-backgroundTertiary max-md:h-9 max-md:w-9 [@media(hover:none)]:h-9 [@media(hover:none)]:w-9';

const placeOf = (u: BoardUpload) => (u.board !== null && u.thread !== null && u.post !== null ? { name: `/${u.board}/ >>${u.post}`, path: postPath(u.board, u.thread, u.post) } : null);

const nameOf = (u: BoardUpload) => {
  const place = placeOf(u);
  return place ? `${u.kind} in ${place.name}` : `unposted ${u.kind}`;
};

function Kind({ u }: { u: BoardUpload }) {
  const Icon = ICONS[u.kind];
  return (
    <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-3 text-textSecondary">
      <Icon aria-hidden size={32} />
      <span className="font-semibold">{u.kind}</span>
      {u.name && (
        <span className="max-w-full text-xs">
          <Cut text={u.name} />
        </span>
      )}
    </span>
  );
}

function Picture({ u, id }: { u: BoardUpload; id: string }) {
  const [tries, setTries] = useState(0);
  const src = (u.cover ? [boardImageUrl(id)] : [boardThumbUrl(id), boardImageUrl(id)])[tries];
  if (!src) return <Kind u={u} />;
  return (
    <>
      <img key={src} src={src} alt="" loading="lazy" decoding="async" onError={() => setTries((n) => n + 1)} className="absolute inset-0 h-full w-full object-cover" />
      {u.kind === 'video' && (
        <span
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-control border border-white/30 bg-black/70 text-white"
        >
          <RiPlayFill size={24} />
        </span>
      )}
    </>
  );
}

function Card({ u, removed, onTakeDown }: { u: BoardUpload; removed: boolean; onTakeDown: () => void }) {
  const place = placeOf(u);
  const picture = u.kind === 'image' ? u.id : u.kind === 'video' ? u.poster : null;
  const [covered, setCovered] = useState(true);
  const cover = covered && !removed && place && u.cover;
  const face = removed ? (
    <RemovedTile word="taken down" red className="absolute inset-0" />
  ) : place && picture ? (
    <Picture u={u} id={picture} />
  ) : (
    <Kind u={u} />
  );
  return (
    <li id={`upload-${u.id}`} aria-label={nameOf(u)} className={CARD}>
      <div className={PREVIEW}>
        {cover ? (
          <button type="button" aria-label={coveredLabel(u.kind === 'video')} onClick={() => setCovered(false)} className="absolute inset-0 cursor-pointer outline-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue">
            <NsfwCover cover={cover} />
          </button>
        ) : place ? (
          <a href={place.path} tabIndex={-1} aria-hidden onClick={linkClick(place.path)} className="absolute inset-0">
            {face}
          </a>
        ) : (
          face
        )}
        {!place && (
          <span className="absolute left-2 top-2 flex rounded-control bg-backgroundSecondary">
            <Chip>unposted</Chip>
          </span>
        )}
        <span className="absolute right-2 top-2 flex gap-1.5">
          {place && <IconAction id={`upload-go-${u.id}`} word={`go to ${place.name}`} Icon={RiArrowRightLine} alone href={place.path} className={ACTION} />}
          {!removed && <IconAction id={`upload-take-down-${u.id}`} word="take down" Icon={RiDeleteBinLine} alone danger onClick={onTakeDown} className={ACTION} />}
        </span>
      </div>
      <span className={TOUCH}>{place?.name}</span>
      <div className={LINE}>
        <When at={u.createdAt} />
        <span className="whitespace-nowrap tabular-nums text-textSecondary">{size(u.bytes)}</span>
      </div>
    </li>
  );
}

function Cards({ children, ...props }: { id?: string; 'aria-hidden'?: boolean; children: ReactNode }) {
  return (
    <ul {...props} className={GRID}>
      {children}
    </ul>
  );
}

const WAITING = Array.from({ length: 24 }, (_, i) => i);

function Waiting() {
  return (
    <div id="uploads-loading" role="status" aria-label="loading">
      <Cards aria-hidden>
        {WAITING.map((i) => (
          <li key={i} className={CARD}>
            <div className={PREVIEW} />
            <span className={TOUCH} />
            <div className={LINE} />
          </li>
        ))}
      </Cards>
    </div>
  );
}

export function UploadsView({ onRefused }: { onRefused: () => void }) {
  const uploads = usePaged('uploads-note', listUploads, byId, onRefused, true);
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set());
  const { ask, dialog } = useAsk(onRefused, 'upload-ask', () => undefined);
  const takeDown = (u: BoardUpload) =>
    ask({
      heading: `take down ${nameOf(u)}?`,
      yes: 'take down',
      danger: true,
      run: () => takeDownUpload(u.id).then(() => setTaken((all) => new Set([...all, u.id])))
    });
  const { rows } = uploads;
  return (
    <>
      {uploads.error && !rows ? (
        <LoadFailed id="uploads-error" error={uploads.error} busy={uploads.busy} onRetry={uploads.refresh} />
      ) : !rows ? (
        <Waiting />
      ) : rows.length ? (
        <Cards id="uploads">
          {rows.map((u) => (
            <Card key={u.id} u={u} removed={u.removed || taken.has(u.id)} onTakeDown={() => takeDown(u)} />
          ))}
        </Cards>
      ) : (
        <p className="py-10 text-center text-sm text-textTertiary">no uploads</p>
      )}
      <More id="uploads-more" more={uploads.more} busy={uploads.busy} onMore={uploads.next} />
      {dialog}
      {uploads.notice}
    </>
  );
}
