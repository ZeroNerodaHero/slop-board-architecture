import { type MouseEvent, type ReactNode, useRef, useState } from 'react';

import { archiveBoard, type Board, listBoards, restoreBoard, setBoardOrder } from './api';
import { Bar, bySlug, FOCUS, List, plural, ROW, useAsk, useFail, usePaged } from './board-kit';
import { BoardForm } from './BoardForms';
import { BansView, NewsView, UploadsView } from './BoardViews';
import { cn } from './cn';
import { boardPath, go, linkClick } from './nav';
import { DragHandle, movedTo, useReorder } from './Reorderable';
import { Button, Chip, Segmented } from './ui';

const VIEWS = ['boards', 'news', 'bans', 'uploads'] as const;

type View = (typeof VIEWS)[number];

export function openRow(path: string) {
  return (e: MouseEvent<HTMLElement>) => {
    if (e.defaultPrevented || e.button !== 0 || !(e.target instanceof Element) || e.target.closest('a, button, input, label, [role="dialog"]')) return;
    if (window.getSelection()?.toString()) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey) window.open(path, '_blank', 'noopener');
    else go(path);
  };
}

export function categoriesOf(boards: readonly Board[]): string[] {
  return [...new Set(boards.map((b) => b.category).filter(Boolean))];
}

const allBoards = () => listBoards().then((r) => ({ rows: r.boards, page: 0, more: false }));

export function Boards({ onRefused }: { onRefused: () => void }) {
  const [view, setView] = useState<View>('boards');
  const tabs = <Segmented id="boards-view" label="view" value={view} options={VIEWS} onPick={setView} />;
  return (
    <div id="boards-page" className="flex min-w-0 flex-col gap-4">
      {view === 'boards' && <BoardList tabs={tabs} onRefused={onRefused} />}
      {view === 'news' && <NewsView tabs={tabs} onRefused={onRefused} />}
      {view === 'bans' && <BansView tabs={tabs} onRefused={onRefused} />}
      {view === 'uploads' && <UploadsView tabs={tabs} onRefused={onRefused} />}
    </div>
  );
}

function BoardList({ tabs, onRefused }: { tabs: ReactNode; onRefused: () => void }) {
  const boards = usePaged('boards-note', allBoards, bySlug, onRefused);
  const [editing, setEditing] = useState<Board | 'new' | null>(null);
  const { fail, notice } = useFail(onRefused, 'boards-fail');
  const { ask, dialog } = useAsk(onRefused, 'board-ask', boards.refresh);
  const saving = useRef<{ busy: boolean; queued: string[] | null }>({ busy: false, queued: null });
  const rows = boards.rows ?? [];
  const keys = rows.map(bySlug);

  const save = (order: string[]) => {
    const s = saving.current;
    if (s.busy) {
      s.queued = order;
      return;
    }
    s.busy = true;
    setBoardOrder(order)
      .catch((err: unknown) => {
        s.queued = null;
        fail(err);
        boards.refresh();
      })
      .finally(() => {
        s.busy = false;
        const next = s.queued;
        s.queued = null;
        if (next) save(next);
      });
  };

  const reorder = useReorder({
    keys,
    name: (slug) => `/${slug}/`,
    onMove: (slug, to) => {
      const next = movedTo(keys, slug, to);
      boards.setRows(next.flatMap((s) => rows.filter((b) => b.slug === s)));
      save(next);
    }
  });
  const boardOf = new Map(rows.map((b) => [b.slug, b]));

  return (
    <>
      <Bar tabs={tabs}>
        <Button id="board-new" variant="outline" onClick={() => setEditing('new')}>
          new board
        </Button>
      </Bar>
      <div className="relative">
        <List id="boards" rows={boards.rows} error={boards.error} busy={boards.busy} onRetry={boards.refresh} empty="no boards" list={reorder.list}>
          {reorder.order.map((slug) => {
            const b = boardOf.get(slug);
            if (!b) return null;
            return (
              <li key={slug} {...reorder.item(slug)} onClick={openRow(boardPath(slug))} className={cn(ROW, 'cursor-pointer hover:bg-backgroundSecondary')}>
                <DragHandle id={`board-drag-${slug}`} {...reorder.handle(slug)} />
                <a href={boardPath(slug)} onClick={linkClick(boardPath(slug))} className={cn('flex min-w-0 items-baseline gap-2 font-semibold hover:text-primaryBlue', FOCUS)}>
                  <code className="font-code text-textSecondary">/{slug}/</code>
                  <span className="truncate">{b.title}</span>
                </a>
                <span className="whitespace-nowrap tabular-nums text-textSecondary">{plural(b.threads, 'thread')}</span>
                <span className="flex h-6 min-w-0 shrink-0 items-center gap-1 overflow-hidden whitespace-nowrap max-md:basis-full md:w-64">
                  <span className="min-w-0 truncate">
                    <Chip>{b.category || 'other'}</Chip>
                  </span>
                  {b.archivedAt !== null && <Chip tone="red">archived</Chip>}
                  {b.strictSfw && <Chip tone="green">sfw</Chip>}
                  {b.siteModsOnly && <Chip tone="blue">mods only</Chip>}
                </span>
                <span className="ml-auto flex gap-2">
                  <Button id={`board-edit-${slug}`} onClick={() => setEditing(b)}>
                    edit
                  </Button>
                  {b.archivedAt === null ? (
                    <Button
                      id={`board-archive-${slug}`}
                      variant="outline-danger"
                      className="w-20"
                      onClick={() => ask({ heading: `archive /${slug}/?`, yes: 'archive', danger: true, run: () => archiveBoard(slug) })}
                    >
                      archive
                    </Button>
                  ) : (
                    <Button id={`board-restore-${slug}`} className="w-20" onClick={() => ask({ heading: `restore /${slug}/?`, yes: 'restore', run: () => restoreBoard(slug) })}>
                      restore
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
        </List>
        {reorder.status}
      </div>
      {editing && (
        <BoardForm
          board={editing === 'new' ? null : editing}
          categories={categoriesOf(rows)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            boards.refresh();
          }}
          onRefused={onRefused}
        />
      )}
      {dialog}
      {notice}
      {boards.notice}
    </>
  );
}
