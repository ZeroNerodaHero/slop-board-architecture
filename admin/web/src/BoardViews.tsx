import { type ReactNode, useState } from 'react';

import { type BoardBan, type BoardUpload, deleteNews, liftBan, listBans, listNews, listUploads, type NewsItem, takeDownUpload } from './api';
import { exact } from './audit-words';
import { Bar, byId, clip, FOCUS, List, More, ROW, Thumb, useAsk, usePaged, When } from './board-kit';
import { BanForm, NewsForm } from './BoardForms';
import { cn } from './cn';
import { boardPath, linkClick } from './nav';
import { Button, Chip, Tooltip } from './ui';

const banned = (b: BoardBan) => b.user ?? (b.netHashPrefix ? `network ${b.netHashPrefix}` : `poster ${b.posterHashPrefix}`);

export function BansView({ tabs, onRefused }: { tabs: ReactNode; onRefused: () => void }) {
  const bans = usePaged('bans-note', listBans, byId, onRefused);
  const [adding, setAdding] = useState(false);
  const { ask, dialog } = useAsk(onRefused, 'ban-ask', bans.refresh);
  return (
    <>
      <Bar tabs={tabs}>
        <Button id="ban-new" variant="outline" onClick={() => setAdding(true)}>
          add ban
        </Button>
      </Bar>
      <List id="bans" rows={bans.rows} error={bans.error} busy={bans.busy} onRetry={bans.refresh} empty="nobody is banned">
        {bans.rows?.map((b) => (
          <li key={b.id} className={ROW}>
            {b.user ? <span className="font-semibold [overflow-wrap:anywhere]">{b.user}</span> : <code className="font-code text-textSecondary">{banned(b)}</code>}
            {b.reason && (
              <Tooltip content={b.reason}>
                <span tabIndex={0} className="min-w-0 max-w-full truncate">
                  <span className="text-textSecondary">reason: </span>
                  {b.reason}
                </span>
              </Tooltip>
            )}
            <When at={b.createdAt} />
            <span className="text-textSecondary">{b.expiresAt === null ? 'never ends' : `ends ${exact(b.expiresAt)}`}</span>
            <Button id={`ban-lift-${b.id}`} className="ml-auto" onClick={() => ask({ heading: `lift ban on ${banned(b)}?`, yes: 'lift', run: () => liftBan(b.id) })}>
              lift
            </Button>
          </li>
        ))}
      </List>
      <More id="bans-more" more={bans.more} busy={bans.busy} onMore={bans.next} />
      {adding && (
        <BanForm
          postId={null}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            bans.refresh();
          }}
          onRefused={onRefused}
        />
      )}
      {dialog}
      {bans.notice}
    </>
  );
}

export function NewsView({ tabs, onRefused }: { tabs: ReactNode; onRefused: () => void }) {
  const news = usePaged('news-note', listNews, byId, onRefused);
  const [editing, setEditing] = useState<NewsItem | 'new' | null>(null);
  const { ask, dialog } = useAsk(onRefused, 'news-ask', news.refresh);
  return (
    <>
      <Bar tabs={tabs}>
        <Button id="news-new" variant="outline" onClick={() => setEditing('new')}>
          add news
        </Button>
      </Bar>
      <List id="news" rows={news.rows} error={news.error} busy={news.busy} onRetry={news.refresh} empty="no news">
        {news.rows?.map((n) => (
          <li key={n.id} className={ROW}>
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-semibold">{n.title}</span>
              <code className="truncate font-code text-xs text-textTertiary">{n.slug}</code>
            </span>
            <span className="flex h-6 shrink-0 items-center whitespace-nowrap max-md:basis-full md:w-24">{n.publishedAt === null ? <Chip>draft</Chip> : <Chip tone="green">published</Chip>}</span>
            <When at={n.publishedAt ?? n.createdAt} />
            <span className="text-textSecondary">{n.actor}</span>
            <span className="ml-auto flex gap-2">
              <Button id={`news-edit-${n.id}`} onClick={() => setEditing(n)}>
                edit
              </Button>
              <Button id={`news-delete-${n.id}`} variant="outline-danger" onClick={() => ask({ heading: `delete ${clip(n.title || n.slug)}?`, yes: 'delete', danger: true, run: () => deleteNews(n.id) })}>
                delete
              </Button>
            </span>
          </li>
        ))}
      </List>
      <More id="news-more" more={news.more} busy={news.busy} onMore={news.next} />
      {editing && (
        <NewsForm
          item={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            news.refresh();
          }}
          onRefused={onRefused}
        />
      )}
      {dialog}
      {news.notice}
    </>
  );
}

const uploadName = (u: BoardUpload) => (u.board !== null && u.post !== null ? `${u.kind} in /${u.board}/ >>${u.post}` : `unposted ${u.kind}`);

export function UploadsView({ tabs, onRefused }: { tabs: ReactNode; onRefused: () => void }) {
  const uploads = usePaged('uploads-note', listUploads, byId, onRefused);
  const { ask, dialog } = useAsk(onRefused, 'upload-ask', uploads.refresh);
  return (
    <>
      <Bar tabs={tabs} />
      <List id="uploads" rows={uploads.rows} error={uploads.error} busy={uploads.busy} onRetry={uploads.refresh} empty="no uploads">
        {uploads.rows?.map((u) => {
          const at = u.board !== null && u.thread !== null && u.post !== null ? boardPath(u.board, u.thread) : null;
          return (
            <li key={u.id} className={ROW}>
              <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center">
                {u.kind === 'image' && at ? <Thumb id={u.id} removed={u.removed} /> : u.kind === 'video' && at && u.poster ? <Thumb id={u.poster} removed={u.removed} video /> : <Chip>{u.kind}</Chip>}
              </span>
              <When at={u.createdAt} />
              <span className="ml-auto flex items-center gap-2">
                {at ? (
                  <a href={at} onClick={linkClick(at)} className={cn('font-code hover:text-primaryBlue', FOCUS)}>
                    /{u.board}/ &gt;&gt;{u.post}
                  </a>
                ) : (
                  <Chip>unposted</Chip>
                )}
                {u.removed ? (
                  <Chip tone="red">taken down</Chip>
                ) : (
                  <Button id={`upload-take-down-${u.id}`} variant="outline-danger" onClick={() => ask({ heading: `take down ${uploadName(u)}?`, yes: 'take down', danger: true, run: () => takeDownUpload(u.id) })}>
                    take down
                  </Button>
                )}
              </span>
            </li>
          );
        })}
      </List>
      <More id="uploads-more" more={uploads.more} busy={uploads.busy} onMore={uploads.next} />
      {dialog}
      {uploads.notice}
    </>
  );
}
