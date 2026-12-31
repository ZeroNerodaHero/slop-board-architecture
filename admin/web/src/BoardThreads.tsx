import {
  type RemixiconComponentType,
  RiArchiveLine,
  RiArrowDownDoubleLine,
  RiArrowGoBackLine,
  RiArrowLeftSLine,
  RiDeleteBinLine,
  RiExternalLinkLine,
  RiForbidLine,
  RiLockLine,
  RiLockUnlockLine,
  RiPushpinLine,
  RiUnpinLine
} from '@remixicon/react';
import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { ApiError, type Board, type BoardThread, closeThread, flagThread, listBoards, listThreads, MAIN_SITE, restoreThread, type ThreadFlag } from './api';
import { ago, exact } from './audit-words';
import { bySlug, clip, FOCUS, hueColor, IconAction, useAsk, useFail, usePaged } from './board-kit';
import { categoriesOf, openRow } from './Boards';
import { BoardSheet, type Edits, sheetState, ThreadBan } from './BoardForms';
import { BoardPosts, ThreadPanel } from './BoardPosts';
import { cn } from './cn';
import { boardPath, leaveThread, linkClick, openThread } from './nav';
import { readSaved, save } from './saved';
import { Button, buttonClass, Chip, Cut, ExternalLink, LoadFailed, Tooltip } from './ui';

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

const WIDTH_KEY = 'admin.board-sheet.width';
const COLLAPSED_KEY = 'admin.board-sheet.collapsed';
const WIDTH_MIN = 320;
const WIDTH_MAX = 800;
const WIDTH_START = 400;
const THREADS_MIN = 480;
const STEP = 16;

const clampWidth = (w: number) => Math.round(Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, w)));

function savedWidth(): number {
  const w = Number(readSaved(WIDTH_KEY));
  return Number.isFinite(w) && w > 0 ? clampWidth(w) : WIDTH_START;
}

function useSheetLayout() {
  const [width, setWidth] = useState(savedWidth);
  const [collapsed, setCollapsed] = useState(() => readSaved(COLLAPSED_KEY) === '1');
  useEffect(() => save(WIDTH_KEY, String(width)), [width]);
  useEffect(() => save(COLLAPSED_KEY, collapsed ? '1' : '0'), [collapsed]);
  return { width, setWidth, collapsed, setCollapsed };
}

function SheetHandle({ width, posts, onWidth, room }: { width: number; posts: boolean; onWidth: (w: number) => void; room: () => number }) {
  const [drag, setDrag] = useState<{ x: number; w: number } | null>(null);
  const fit = (w: number) => Math.max(WIDTH_MIN, Math.min(clampWidth(w), room() - THREADS_MIN));
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ x: e.clientX, w: width });
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (drag) onWidth(fit(drag.w + drag.x - e.clientX));
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? STEP * 4 : STEP;
    const next =
      e.key === 'ArrowLeft' ? width + step : e.key === 'ArrowRight' ? width - step : e.key === 'Home' ? WIDTH_MIN : e.key === 'End' ? WIDTH_MAX : null;
    if (next === null) return;
    e.preventDefault();
    onWidth(fit(next));
  };
  return (
    <Tooltip content={drag ? null : 'drag to resize'}>
      <div
        id="sheet-resize"
        role="separator"
        tabIndex={0}
        aria-label={posts ? 'resize posts' : 'resize settings'}
        aria-orientation="vertical"
        aria-controls={posts ? 'thread-panel' : 'board-sheet'}
        aria-valuemin={WIDTH_MIN}
        aria-valuemax={WIDTH_MAX}
        aria-valuenow={width}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => setDrag(null)}
        onPointerCancel={() => setDrag(null)}
        onKeyDown={key}
        className={cn(
          'absolute -left-1 bottom-0 top-0 w-2 cursor-col-resize touch-none select-none hover:bg-primaryBlue/40 focus-visible:bg-primaryBlue focus-visible:outline-none',
          drag && 'bg-primaryBlue'
        )}
      />
    </Tooltip>
  );
}

function SheetBar({ unsaved, onOpen }: { unsaved: number; onOpen: () => void }) {
  return (
    <button
      id="sheet-expand"
      type="button"
      aria-expanded={false}
      aria-controls="board-sheet"
      onClick={onOpen}
      className="relative flex w-10 flex-1 flex-col items-center gap-2 border-l border-primaryStroke bg-backgroundSecondary/55 pt-3.5 text-sm font-semibold text-textSecondary hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue"
    >
      <RiArrowLeftSLine aria-hidden size={16} />
      <span className="[writing-mode:vertical-rl]">settings</span>
      <span aria-hidden className={cn('h-1.5 w-1.5', unsaved > 0 && 'bg-primaryBlue')} />
      {unsaved > 0 && <span className="sr-only">{unsaved} unsaved</span>}
    </button>
  );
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

const LOOK_PAGES = 20;

function useOpenThread(slug: string, thread: string | null, rows: BoardThread[] | null, more: boolean) {
  const [far, setFar] = useState<BoardThread | null>(null);
  const near = rows?.find((t) => t.slug === thread);
  const look = thread !== null && rows !== null && !near && more;
  useEffect(() => {
    if (!look) return;
    let on = true;
    const step = async (page: number): Promise<void> => {
      const got = await listThreads(slug, page);
      if (!on) return;
      const hit = got.rows.find((t) => t.slug === thread);
      if (hit) setFar(hit);
      else if (got.more && page < LOOK_PAGES) await step(page + 1);
    };
    step(1).catch(() => undefined);
    return () => {
      on = false;
    };
  }, [look, slug, thread]);
  return near ?? (far?.slug === thread ? far : null);
}

const TIGHT_BELOW = 720;

function useTight() {
  const [section, setSection] = useState<HTMLElement | null>(null);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    if (!section) return;
    const fit = () => setTight(section.clientWidth < TIGHT_BELOW);
    fit();
    const sizes = new ResizeObserver(fit);
    sizes.observe(section);
    return () => sizes.disconnect();
  }, [section]);
  return { tight, section: setSection };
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

function Actions({
  t,
  alone,
  tight,
  busy,
  onFlip,
  onDelete,
  onRestore,
  onBan
}: {
  t: BoardThread;
  alone: boolean;
  tight: boolean;
  busy: boolean;
  onFlip: (flag: ThreadFlag, on: boolean) => void;
  onDelete: () => void;
  onRestore: () => void;
  onBan: () => void;
}) {
  const same = { alone, className: alone ? undefined : 'flex-1' };
  const gone = t.archivedAt !== null;
  return (
    <span className={cn('flex', tight ? 'gap-0.5' : 'gap-1')}>
      <IconAction {...same} id={`thread-lock-${t.slug}`} word={t.locked ? 'unlock' : 'lock'} Icon={t.locked ? RiLockUnlockLine : RiLockLine} disabled={busy} onClick={() => onFlip('lock', !t.locked)} />
      <IconAction {...same} id={`thread-sticky-${t.slug}`} word={t.sticky ? 'unpin' : 'sticky'} Icon={t.sticky ? RiUnpinLine : RiPushpinLine} disabled={busy} onClick={() => onFlip('sticky', !t.sticky)} />
      <IconAction
        {...same}
        id={`thread-${gone ? 'restore' : 'delete'}-${t.slug}`}
        word={gone ? 'restore' : 'delete'}
        Icon={gone ? RiArrowGoBackLine : RiDeleteBinLine}
        danger={!gone}
        onClick={gone ? onRestore : onDelete}
      />
      <IconAction {...same} id={`thread-ban-${t.slug}`} word="ban" Icon={RiForbidLine} danger onClick={onBan} />
    </span>
  );
}

type Mark = { word: string; Icon: RemixiconComponentType; tone: 'plain' | 'blue' | 'red'; clear?: boolean };

function marksOf(t: BoardThread): Mark[] {
  const marks: Mark[] = [];
  if (t.sticky) marks.push({ word: 'sticky', Icon: RiPushpinLine, tone: 'blue', clear: true });
  if (t.locked) marks.push({ word: 'locked', Icon: RiLockLine, tone: 'red', clear: true });
  if (t.sunk) marks.push({ word: 'sunk', Icon: RiArrowDownDoubleLine, tone: 'plain' });
  if (t.archivedAt !== null) marks.push({ word: t.archiveReason ? ARCHIVED[t.archiveReason] : 'archived', Icon: t.archiveReason === 'admin' ? RiDeleteBinLine : RiArchiveLine, tone: 'red' });
  return marks;
}

function States({ t, tight = false }: { t: BoardThread; tight?: boolean }) {
  return marksOf(t).map(({ word, Icon, tone, clear }) =>
    tight || clear ? (
      <Tooltip key={word} content={word}>
        <span role="img" aria-label={word} tabIndex={0} className={cn('inline-flex shrink-0', FOCUS)}>
          <Chip tone={tone} className={tight ? 'h-[1.125rem] w-[1.125rem] justify-center px-0' : 'px-1.5'}>
            <Icon aria-hidden size={11} />
          </Chip>
        </span>
      </Tooltip>
    ) : (
      <Chip key={word} tone={tone} className="shrink-0 px-1.5">
        {word}
      </Chip>
    )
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
const TD = 'h-[2.375rem] overflow-hidden whitespace-nowrap border-b border-r border-primaryStroke px-2 last:border-r-0';
const TIGHT = 'px-1.5';
const FIRST = 'border-l-2 border-l-transparent';
const NUM = 'text-right font-code text-xs tabular-nums';

export function BoardThreads({ slug, thread, onRefused }: { slug: string; thread: string | null; onRefused: () => void }) {
  const wide = useWide();
  const board = useBoard(slug, onRefused);
  const fetchPage = useCallback((page: number) => listThreads(slug, page), [slug]);
  const threads = usePaged('threads-note', fetchPage, bySlug, onRefused);
  const [pending, setPending] = useState<string | null>(null);
  const [banning, setBanning] = useState<BoardThread | null>(null);
  const [filter, setFilter] = useState('');
  const [pane, setPane] = useState<Pane>('threads');
  const [edits, setEdits] = useState<Edits>({});
  const sheet = useSheetLayout();
  const grid = useRef<HTMLDivElement>(null);
  const [version, setVersion] = useState(0);
  const { tight, section } = useTight();
  const beside = wide && thread !== null;
  const open = useOpenThread(slug, beside ? thread : null, threads.rows, threads.more);
  const collapsed = sheet.collapsed && !beside;
  const { setCollapsed } = sheet;
  const { fail, notice } = useFail(onRefused, 'thread-fail');
  const refreshThreads = () => {
    threads.refresh();
    setVersion((n) => n + 1);
  };
  const refreshAll = () => {
    refreshThreads();
    board.refresh();
  };
  const { ask, dialog } = useAsk(onRefused, 'thread-ask', refreshAll);

  useEffect(() => {
    if (beside) setCollapsed(false);
  }, [beside, setCollapsed]);

  useLayoutEffect(() => {
    if (!wide) return;
    window.history.scrollRestoration = 'manual';
    return () => {
      window.history.scrollRestoration = 'auto';
    };
  }, [wide]);

  const windows = (
    <>
      {banning && (
        <ThreadBan
          slug={slug}
          thread={banning}
          onClose={() => setBanning(null)}
          onDone={() => {
            setBanning(null);
            refreshThreads();
          }}
          onRefused={onRefused}
        />
      )}
      {dialog}
      {notice}
      {threads.notice}
    </>
  );

  if (thread !== null && !wide) {
    return (
      <>
        <BoardPosts key={thread} slug={slug} thread={thread} version={version} onRefused={onRefused} />
        {windows}
      </>
    );
  }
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
      .then(refreshThreads, fail)
      .finally(() => setPending(null));
  };
  const actions = (t: BoardThread) => (
    <Actions
      t={t}
      alone={wide}
      tight={wide && tight}
      busy={pending === t.slug}
      onFlip={(flag, on) => flip(t, flag, on)}
      onDelete={() => ask({ heading: `delete thread ${t.slug}?`, text: clip(t.subject || t.slug), yes: 'delete', danger: true, run: () => closeThread(slug, t.slug) })}
      onRestore={() => ask({ heading: `restore thread ${t.slug}?`, text: clip(t.subject || t.slug), yes: 'restore', run: () => restoreThread(slug, t.slug) })}
      onBan={() => setBanning(t)}
    />
  );
  const show = (t: BoardThread) => () => openThread(slug, t.slug, wide);
  const subject = (t: BoardThread, className?: string) => (
    <Tooltip content={t.subject || t.slug}>
      <a
        id={`thread-open-${t.slug}`}
        href={boardPath(slug, t.slug)}
        aria-current={t.slug === thread || undefined}
        onClick={linkClick(boardPath(slug, t.slug), show(t))}
        className={cn('block font-semibold hover:text-primaryBlue', FOCUS, className)}
      >
        <span className="pointer-events-none block truncate">{t.subject || t.slug}</span>
      </a>
    </Tooltip>
  );
  const close = () => {
    const at = document.activeElement;
    if (at?.closest('#thread-panel') && at.matches(':focus-visible')) document.getElementById(`thread-open-${thread}`)?.focus({ preventScroll: true });
    leaveThread(slug);
  };
  const td = cn(TD, tight && TIGHT);
  const th = cn(TH, tight && TIGHT);

  const body =
    threads.error && !threads.rows ? (
      <LoadFailed id="threads-error" error={threads.error} busy={threads.busy} onRetry={threads.refresh} />
    ) : !threads.rows ? (
      <p className="py-10 text-center text-sm text-textSecondary">loading</p>
    ) : wide ? (
      <div className="min-h-0 flex-1 overflow-auto border border-primaryStroke bg-background">
        <table id="threads" className="w-full table-fixed border-separate border-spacing-0 text-sm">
          <colgroup>
            {!tight && <col className="w-14" />}
            <col />
            <col className={tight ? 'w-[5.75rem]' : 'w-[11.75rem]'} />
            <col className={tight ? 'w-[3.125rem]' : 'w-14'} />
            {!tight && <col className="w-11" />}
            <col className={tight ? 'w-11' : 'w-12'} />
            <col className={tight ? 'w-[8.25rem]' : 'w-[8.8125rem]'} />
          </colgroup>
          <thead>
            <tr>
              {!tight && <th className={cn(th, FIRST)}>no.</th>}
              <th className={cn(th, tight && FIRST)}>subject</th>
              <th className={th}>state</th>
              <th className={cn(th, 'text-right')}>replies</th>
              {!tight && <th className={cn(th, 'text-right')}>imgs</th>}
              <th className={cn(th, 'text-right')}>bump</th>
              <th className={th}>actions</th>
            </tr>
          </thead>
          <tbody>
            {shown.length ? (
              shown.map((t) => (
                <tr
                  key={t.slug}
                  data-open={t.slug === thread || undefined}
                  onClick={openRow(boardPath(slug, t.slug), show(t))}
                  className={cn('cursor-pointer', t.slug === thread ? '[&>td:first-child]:border-l-primaryBlue [&>td]:bg-primaryBlue/10' : '[&:hover>td]:bg-backgroundSecondary')}
                >
                  {!tight && (
                    <td className={cn(td, FIRST, 'font-code text-xs text-textTertiary')}>
                      <Cut text={t.slug} />
                    </td>
                  )}
                  <td className={cn(td, tight && FIRST)}>{subject(t)}</td>
                  <td className={td}>
                    <span className={cn('flex', tight ? 'gap-0.5' : 'gap-1')}>
                      <States t={t} tight={tight} />
                    </span>
                  </td>
                  <td className={cn(td, NUM)}>{t.replies}</td>
                  {!tight && <td className={cn(td, NUM)}>{t.images}</td>}
                  <td className={cn(td, NUM, 'text-textSecondary')}>
                    <Tooltip content={exact(t.bumpedAt)}>
                      <span tabIndex={0} className={cn('block', FOCUS)}>
                        <span className="pointer-events-none block truncate">{short(t.bumpedAt)}</span>
                      </span>
                    </Tooltip>
                  </td>
                  <td className={cn(td, 'overflow-visible')}>{actions(t)}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={tight ? 5 : 7}>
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
              <States t={t} />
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
      <div
        ref={grid}
        className="grid"
        style={wide ? { gridTemplateColumns: collapsed ? 'minmax(0,1fr) auto' : `minmax(0,1fr) max(${WIDTH_MIN}px, min(${sheet.width}px, calc(100% - ${THREADS_MIN}px)))` } : undefined}
      >
        <section ref={section} id="threads-page" aria-label="threads" className={cn('flex min-w-0 flex-col px-5 pt-3.5 max-lg:px-3.5', tight && 'lg:px-3', pane !== 'threads' && 'max-lg:hidden')}>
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
        <div className="relative flex min-w-0 flex-col max-lg:contents">
          {beside && (
            <ThreadPanel
              slug={slug}
              thread={thread}
              subject={open?.subject || thread}
              states={open && <States t={open} tight />}
              version={version}
              onClose={close}
              onRefused={onRefused}
            />
          )}
          {wide && !collapsed && <SheetHandle width={sheet.width} posts={beside} onWidth={sheet.setWidth} room={() => grid.current?.clientWidth ?? WIDTH_MAX + THREADS_MIN} />}
          {wide && collapsed && <SheetBar unsaved={unsaved} onOpen={() => sheet.setCollapsed(false)} />}
          <BoardSheet
            board={b}
            categories={board.categories}
            edits={edits}
            onEdit={setEdits}
            hidden={pane !== 'settings'}
            covered={beside}
            collapsed={wide && collapsed}
            onCollapse={() => sheet.setCollapsed(true)}
            onSaved={board.refresh}
            onRefused={onRefused}
          />
        </div>
      </div>
      {windows}
    </div>
  );
}
