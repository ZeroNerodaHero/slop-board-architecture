import { useCallback, useState } from 'react';

import { type BoardThread, closeThread, flagThread, listThreads, restoreThread, type ThreadFlag } from './api';
import { bySlug, FOCUS, List, More, plural, ROW, useAsk, useFail, usePaged, When } from './board-kit';
import { clip } from './BoardForms';
import { cn } from './cn';
import { boardPath, linkClick } from './nav';
import { Button, Chip } from './ui';

const FLAGS: { flag: ThreadFlag; key: 'sticky' | 'locked' | 'sunk'; on: string; off: string; width: string }[] = [
  { flag: 'sticky', key: 'sticky', on: 'unstick', off: 'stick', width: 'w-24' },
  { flag: 'lock', key: 'locked', on: 'unlock', off: 'lock', width: 'w-20' },
  { flag: 'sink', key: 'sunk', on: 'raise', off: 'sink', width: 'w-20' }
];

const ARCHIVED: Record<NonNullable<BoardThread['archiveReason']>, string> = { cap: 'full', end: 'ended', admin: 'closed' };

export function BoardThreads({ slug, onRefused }: { slug: string; onRefused: () => void }) {
  const fetchPage = useCallback((page: number) => listThreads(slug, page), [slug]);
  const threads = usePaged('threads-note', fetchPage, bySlug, onRefused);
  const [pending, setPending] = useState<string | null>(null);
  const { fail, notice } = useFail(onRefused, 'thread-fail');
  const { ask, dialog } = useAsk(onRefused, 'thread-ask', threads.refresh);

  const flip = (t: BoardThread, flag: ThreadFlag, on: boolean) => {
    setPending(t.slug);
    flagThread(slug, t.slug, flag, on)
      .then(threads.refresh, fail)
      .finally(() => setPending(null));
  };

  return (
    <div id="threads-page" className="flex min-w-0 flex-col gap-4">
      <h2 className="font-code text-base font-semibold">/{slug}/</h2>
      <List id="threads" rows={threads.rows} error={threads.error} busy={threads.busy} onRetry={threads.refresh} empty="no threads">
        {threads.rows?.map((t) => (
          <li key={t.slug} className={ROW}>
            <span className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
              <a href={boardPath(slug, t.slug)} onClick={linkClick(boardPath(slug, t.slug))} className={cn('truncate font-semibold hover:text-primaryBlue', FOCUS)}>
                {t.subject || t.slug}
              </a>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-textSecondary">
                <span className="tabular-nums">{plural(t.replies, 'reply', 'replies')}</span>
                <span className="tabular-nums">{plural(t.images, 'image')}</span>
                <When at={t.bumpedAt} />
              </span>
            </span>
            <span className="flex h-6 shrink-0 items-center gap-1 whitespace-nowrap max-md:basis-full md:w-80">
              {t.sticky && <Chip tone="blue">sticky</Chip>}
              {t.locked && <Chip tone="blue">locked</Chip>}
              {t.sunk && <Chip tone="blue">sunk</Chip>}
              {t.archivedAt !== null && <Chip tone="red">{t.archiveReason ? ARCHIVED[t.archiveReason] : 'archived'}</Chip>}
            </span>
            <span className="ml-auto flex flex-wrap gap-2">
              {FLAGS.map((f) => (
                <Button key={f.flag} id={`thread-${f.flag}-${t.slug}`} className={f.width} disabled={pending === t.slug} onClick={() => flip(t, f.flag, !t[f.key])}>
                  {t[f.key] ? f.on : f.off}
                </Button>
              ))}
              {t.archivedAt === null ? (
                <Button
                  id={`thread-close-${t.slug}`}
                  variant="outline-danger"
                  className="w-24"
                  onClick={() => ask({ heading: `close ${clip(t.subject || t.slug)}?`, yes: 'close', danger: true, run: () => closeThread(slug, t.slug) })}
                >
                  close
                </Button>
              ) : (
                <Button id={`thread-restore-${t.slug}`} className="w-24" onClick={() => ask({ heading: `restore ${clip(t.subject || t.slug)}?`, yes: 'restore', run: () => restoreThread(slug, t.slug) })}>
                  restore
                </Button>
              )}
            </span>
          </li>
        ))}
      </List>
      <More id="threads-more" more={threads.more} busy={threads.busy} onMore={threads.next} />
      {dialog}
      {notice}
      {threads.notice}
    </div>
  );
}
