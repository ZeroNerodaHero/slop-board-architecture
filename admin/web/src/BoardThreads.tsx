import { RiDeleteBinLine, RiExternalLinkLine, RiForbidLine, RiLockLine, RiLockUnlockLine, RiPushpinLine, RiUnpinLine } from '@remixicon/react';
import { useCallback, useEffect, useState } from 'react';

import { ApiError, type Board, type BoardThread, closeThread, flagThread, listBoards, listThreads, MAIN_SITE, restoreThread, type ThreadFlag } from './api';
import { ago, exact } from './audit-words';
import { bySlug, clip, FOCUS, hueColor, useAsk, useFail, usePaged } from './board-kit';
import { categoriesOf } from './Boards';
import { BoardSheet, type Edits, sheetState, ThreadBan } from './BoardForms';
import { cn } from './cn';
import { boardPath, linkClick } from './nav';
import { Button, buttonClass, Chip, ExternalLink, LoadFailed, Tooltip } from './ui';

const ARCHIVED: Record<NonNullable<BoardThread['archiveReason']>, string> = { cap: 'full', end: 'ended', admin: 'deleted' };

const PANES = ['threads', 'settings'] as const;

type Pane = (typeof PANES)[number];

function useWide() {
  const query = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const sync = () => setWide(m.matches);
    m.addEventListener('change', sync);
    return () => m.removeEventListener('change', sync);
  }, []);
  return wide;
}

function useBoard(slug: string, onRefused: () => void) {
  const [categories, setCategories] = useState<string[]>([]);
  const fetchPage = useCallback(
    () =>
      listBoards().then((r) => {
        const b = r.boards.find((x) => x.slug === slug);
        if (!b) throw new ApiError('no such board', 404, null);
        setCategories(categoriesOf(r.boards));
        return { rows: [b], page: 0, more: false };
      }),
    [slug]
  );
  const paged = usePaged('board-note', fetchPage, bySlug, onRefused);
  return { board: paged.rows?.[0] ?? null, categories, error: paged.error, busy: paged.busy, refresh: paged.refresh };
}

const short = (at: number | null) => ago(at).replace(' ago', '');

function Counts({ board, rows, more }: { board: Board; rows: BoardThread[] | null; more: boolean }) {
  const list = rows ?? [];
  const plus = more ? '+' : '';
  const last = list.reduce((m, t) => Math.max(m, t.bumpedAt), 0);
  const cells = [
    ['threads', String(board.threads)],
    ['posts', `${list.reduce((n, t) => n + t.replies + 1, 0)}${plus}`],
    ['images', `${list.reduce((n, t) => n + t.images, 0)}${plus}`],
    ['last bump', last ? ago(last) : '—']
  ];
  return (
    <dl id="board-counts" className="flex shrink-0 border border-primaryStroke lg:ml-auto">
      {cells.map(([k, v]) => (
        <div key={k} className="flex min-w-0 flex-col border-l border-primaryStroke px-3.5 py-1 first:border-l-0 max-lg:flex-1 max-lg:px-2 lg:min-w-[5.75rem]">
          <dt className="text-xs text-textTertiary">{k}</dt>
          <dd className="truncate font-code text-sm tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function BoardHead({ board, rows, more }: { board: Board; rows: BoardThread[] | null; more: boolean }) {
  return (
    <header className="flex items-end gap-6 border-b border-primaryStroke px-5 pb-3 pt-3.5 max-lg:flex-col max-lg:items-stretch max-lg:gap-2.5 max-lg:px-3.5">
      <div className="min-w-0">
        <nav aria-label="breadcrumb" className="mb-1 text-xs text-textTertiary">
          <a href="/boards" onClick={linkClick('/boards')} className={cn('text-textSecondary hover:text-primaryBlue', FOCUS)}>
            boards
          </a>{' '}
          / {board.slug}
        </nav>
        <div className="flex min-w-0 items-center gap-2.5 border-l-2 border-primaryBlue pl-2.5">
          <h1 className="font-code text-[1.375rem] font-semibold leading-tight">/{board.slug}/</h1>
          <span aria-hidden className="h-3.5 w-3.5 shrink-0 border border-textPrimary/15" style={{ backgroundColor: hueColor(board.hue) }} />
          <span className="truncate text-sm text-textSecondary">{board.title}</span>
          <Chip>{board.category || 'other'}</Chip>
          <ExternalLink id="board-on-site" href={`${MAIN_SITE}/board/${encodeURIComponent(board.slug)}`} className={buttonClass('secondary', 'sm', 'ml-1.5 h-7 px-2 text-xs max-lg:hidden')}>
            <RiExternalLinkLine aria-hidden size={13} />
            view on site
          </ExternalLink>
        </div>
      </div>
      <Counts board={board} rows={rows} more={more} />
    </header>
  );
}

const ACT = 'h-7 gap-1 px-2 text-xs max-lg:h-11 max-lg:flex-1';

function Actions({ t, busy, onFlip, onDelete, onRestore, onBan }: { t: BoardThread; busy: boolean; onFlip: (flag: ThreadFlag, on: boolean) => void; onDelete: () => void; onRestore: () => void; onBan: () => void }) {
  return (
    <span className="flex gap-1">
      <Button id={`thread-lock-${t.slug}`} className={cn(ACT, 'lg:w-[4.25rem]')} disabled={busy} onClick={() => onFlip('lock', !t.locked)}>
        {t.locked ? <RiLockUnlockLine aria-hidden size={13} /> : <RiLockLine aria-hidden size={13} />}
        {t.locked ? 'unlock' : 'lock'}
      </Button>
      <Button id={`thread-sticky-${t.slug}`} className={cn(ACT, 'lg:w-[4.5rem]')} disabled={busy} onClick={() => onFlip('sticky', !t.sticky)}>
        {t.sticky ? <RiUnpinLine aria-hidden size={13} /> : <RiPushpinLine aria-hidden size={13} />}
        {t.sticky ? 'unpin' : 'sticky'}
      </Button>
      {t.archivedAt === null ? (
        <Button id={`thread-delete-${t.slug}`} variant="outline-danger" className={cn(ACT, 'lg:w-[4.5rem]')} onClick={onDelete}>
          <RiDeleteBinLine aria-hidden size={13} />
          delete
        </Button>
      ) : (
        <Button id={`thread-restore-${t.slug}`} className={cn(ACT, 'lg:w-[4.5rem]')} onClick={onRestore}>
          restore
        </Button>
      )}
      <Button id={`thread-ban-${t.slug}`} variant="outline-danger" className={cn(ACT, 'lg:w-[3.5rem]')} onClick={onBan}>
        <RiForbidLine aria-hidden size={13} />
        ban
      </Button>
    </span>
  );
}

function States({ t, icons = false }: { t: BoardThread; icons?: boolean }) {
  return (
    <>
      {t.sticky && (
        <Chip tone="blue">
          <span className="inline-flex items-center gap-1" aria-label="sticky">
            <RiPushpinLine aria-hidden size={11} />
            {!icons && 'sticky'}
          </span>
        </Chip>
      )}
      {t.locked && (
        <Chip tone="red">
          <span className="inline-flex items-center gap-1" aria-label="locked">
            <RiLockLine aria-hidden size={11} />
            {!icons && 'locked'}
          </span>
        </Chip>
      )}
      {t.sunk && <Chip>sunk</Chip>}
      {t.archivedAt !== null && <Chip tone="red">{t.archiveReason ? ARCHIVED[t.archiveReason] : 'archived'}</Chip>}
    </>
  );
}

function Empty({ slug, filtered }: { slug: string; filtered: boolean }) {
  return (
    <span className="flex flex-col items-center gap-1 py-16 text-sm text-textTertiary">
      <span className="text-base text-textSecondary">no threads</span>
      {filtered ? 'nothing matches' : `/${slug}/ is empty`}
    </span>
  );
}

const TH = 'sticky top-0 h-7 border-b border-r border-primaryStroke bg-backgroundSecondary px-2 text-left text-xs font-normal text-textTertiary last:border-r-0';
const TD = 'h-[2.375rem] truncate whitespace-nowrap border-b border-r border-primaryStroke px-2 last:border-r-0';
const NUM = 'text-right font-code text-xs tabular-nums';

export function BoardThreads({ slug, onRefused }: { slug: string; onRefused: () => void }) {
  const wide = useWide();
  const board = useBoard(slug, onRefused);
  const fetchPage = useCallback((page: number) => listThreads(slug, page), [slug]);
  const threads = usePaged('threads-note', fetchPage, bySlug, onRefused);
  const [pending, setPending] = useState<string | null>(null);
  const [banning, setBanning] = useState<BoardThread | null>(null);
  const [filter, setFilter] = useState('');
  const [pane, setPane] = useState<Pane>('threads');
  const [edits, setEdits] = useState<Edits>({});
  const { fail, notice } = useFail(onRefused, 'thread-fail');
  const refreshAll = () => {
    threads.refresh();
    board.refresh();
  };
  const { ask, dialog } = useAsk(onRefused, 'thread-ask', refreshAll);

  if (!board.board) {
    return board.error ? <LoadFailed id="board-error" error={board.error} busy={board.busy} onRetry={board.refresh} /> : <p className="py-10 text-center text-sm text-textSecondary">loading</p>;
  }
  const b = board.board;
  const unsaved = sheetState(b, edits).dirty.size;
  const all = threads.rows ?? [];
  const needle = filter.trim().toLowerCase();
  const shown = all.filter((t) => (t.subject || t.slug).toLowerCase().includes(needle)).sort((x, y) => Number(y.sticky) - Number(x.sticky));

  const flip = (t: BoardThread, flag: ThreadFlag, on: boolean) => {
    setPending(t.slug);
    flagThread(slug, t.slug, flag, on)
      .then(threads.refresh, fail)
      .finally(() => setPending(null));
  };
  const actions = (t: BoardThread) => (
    <Actions
      t={t}
      busy={pending === t.slug}
      onFlip={(flag, on) => flip(t, flag, on)}
      onDelete={() => ask({ heading: `delete thread ${t.slug}?`, text: clip(t.subject || t.slug), yes: 'delete', danger: true, run: () => closeThread(slug, t.slug) })}
      onRestore={() => ask({ heading: `restore thread ${t.slug}?`, text: clip(t.subject || t.slug), yes: 'restore', run: () => restoreThread(slug, t.slug) })}
      onBan={() => setBanning(t)}
    />
  );
  const subject = (t: BoardThread, className: string) => (
    <Tooltip content={t.subject || t.slug}>
      <a href={boardPath(slug, t.slug)} onClick={linkClick(boardPath(slug, t.slug))} className={cn('truncate font-semibold hover:text-primaryBlue', FOCUS, className)}>
        {t.subject || t.slug}
      </a>
    </Tooltip>
  );

  const body =
    threads.error && !threads.rows ? (
      <LoadFailed id="threads-error" error={threads.error} busy={threads.busy} onRetry={threads.refresh} />
    ) : !threads.rows ? (
      <p className="py-10 text-center text-sm text-textSecondary">loading</p>
    ) : wide ? (
      <div className="min-h-0 flex-1 overflow-auto border border-primaryStroke bg-background">
        <table id="threads" className="w-full table-fixed border-separate border-spacing-0 text-sm">
          <colgroup>
            <col className="w-14" />
            <col />
            <col className="w-[5.75rem]" />
            <col className="w-14" />
            <col className="w-11" />
            <col className="w-12" />
            <col className="w-[18.75rem]" />
          </colgroup>
          <thead>
            <tr>
              <th className={TH}>no.</th>
              <th className={TH}>subject</th>
              <th className={TH}>state</th>
              <th className={cn(TH, 'text-right')}>replies</th>
              <th className={cn(TH, 'text-right')}>imgs</th>
              <th className={cn(TH, 'text-right')}>bump</th>
              <th className={TH}>actions</th>
            </tr>
          </thead>
          <tbody>
            {shown.length ? (
              shown.map((t) => (
                <tr key={t.slug} className="hover:[&>td]:bg-backgroundSecondary">
                  <td className={cn(TD, 'font-code text-xs text-textTertiary')}>{t.slug}</td>
                  <td className={TD}>{subject(t, 'block')}</td>
                  <td className={TD}>
                    <span className="flex gap-1">
                      <States t={t} />
                    </span>
                  </td>
                  <td className={cn(TD, NUM)}>{t.replies}</td>
                  <td className={cn(TD, NUM)}>{t.images}</td>
                  <td className={cn(TD, NUM, 'text-textSecondary')}>
                    <Tooltip content={exact(t.bumpedAt)}>
                      <span tabIndex={0} className={FOCUS}>
                        {short(t.bumpedAt)}
                      </span>
                    </Tooltip>
                  </td>
                  <td className={cn(TD, 'overflow-visible')}>{actions(t)}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={7}>
                  <Empty slug={slug} filtered={all.length > 0} />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    ) : shown.length ? (
      <ul id="threads" className="flex flex-col">
        {shown.map((t) => (
          <li key={t.slug} className="flex flex-col border-b border-primaryStroke py-2">
            <span className="flex min-w-0 items-center gap-1.5">
              <States t={t} icons />
              {subject(t, 'min-w-0 flex-1')}
            </span>
            <span className="mb-2 mt-0.5 font-code text-xs text-textTertiary">
              {t.slug} · {t.replies} rep · {t.images} img · {short(t.bumpedAt)}
            </span>
            {actions(t)}
          </li>
        ))}
      </ul>
    ) : (
      <Empty slug={slug} filtered={all.length > 0} />
    );

  return (
    <div id="board-page" className="flex min-w-0 flex-col border border-primaryStroke bg-background">
      <BoardHead board={b} rows={threads.rows} more={threads.more} />
      <div role="tablist" aria-label="board" className="flex border-b border-primaryStroke lg:hidden">
        {PANES.map((p) => (
          <button
            key={p}
            id={`board-tab-${p}`}
            type="button"
            role="tab"
            aria-selected={pane === p}
            onClick={() => setPane(p)}
            className={cn(
              'flex h-11 flex-1 items-center justify-center gap-1.5 border-b-2 text-sm focus-visible:bg-backgroundTertiary focus-visible:outline-none',
              pane === p ? 'border-primaryBlue text-textPrimary' : 'border-transparent text-textSecondary'
            )}
          >
            {p}
            {p === 'threads' ? <span className="font-code text-textTertiary">{b.threads}</span> : <span aria-label={unsaved ? 'unsaved' : undefined} className={cn('h-1.5 w-1.5', unsaved > 0 && 'bg-primaryBlue')} />}
          </button>
        ))}
      </div>
      <div className="grid lg:grid-cols-[minmax(0,1fr)_25rem]">
        <section id="threads-page" aria-label="threads" className={cn('flex min-w-0 flex-col px-5 pt-3.5 max-lg:px-3.5', pane !== 'threads' && 'max-lg:hidden')}>
          <div className="mb-2 flex min-h-[1.875rem] items-center gap-2.5">
            <h2 className="border-l-2 border-primaryBlue pl-2 text-sm font-semibold max-lg:hidden">threads</h2>
            <label htmlFor="threads-filter" className="sr-only">
              filter subjects
            </label>
            <input
              id="threads-filter"
              placeholder="filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="ml-auto h-8 w-56 border border-primaryStroke bg-background px-2 text-sm text-textPrimary placeholder:text-textTertiary max-lg:ml-0 max-lg:h-11 max-lg:w-full max-md:text-base"
            />
          </div>
          {body}
          <footer className="flex h-12 items-center gap-2 text-xs text-textTertiary">
            <span id="threads-shown" className="mr-auto tabular-nums">
              {shown.length} of {b.threads}
            </span>
            <Button id="threads-more" disabled={!threads.more || threads.busy} onClick={threads.next}>
              load more
            </Button>
          </footer>
        </section>
        <BoardSheet board={b} categories={board.categories} edits={edits} onEdit={setEdits} hidden={pane !== 'settings'} onSaved={board.refresh} onRefused={onRefused} />
      </div>
      {banning && <ThreadBan slug={slug} thread={banning} onClose={() => setBanning(null)} onDone={() => setBanning(null)} onRefused={onRefused} />}
      {dialog}
      {notice}
      {threads.notice}
    </div>
  );
}
