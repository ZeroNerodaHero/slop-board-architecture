import { useState } from 'react';

import { type BoardBan, deleteNews, liftBan, listBans, listNews, type NewsItem } from './api';
import { exact } from './audit-words';
import { Bar, byId, clip, List, More, ROW, useAsk, usePaged, When } from './board-kit';
import { BanForm, NewsForm } from './BoardForms';
import { NewsImageCount } from './NewsImages';
import { Button, Chip, Tooltip } from './ui';

const banned = (b: BoardBan) => b.user ?? (b.netHashPrefix ? `network ${b.netHashPrefix}` : `poster ${b.posterHashPrefix}`);

export function BansView({ onRefused }: { onRefused: () => void }) {
  const bans = usePaged('bans-note', listBans, byId, onRefused, true);
  const [adding, setAdding] = useState(false);
  const { ask, dialog } = useAsk(onRefused, 'ban-ask', bans.refresh);
  return (
    <>
      <Bar>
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

export function NewsView({ onRefused }: { onRefused: () => void }) {
  const news = usePaged('news-note', listNews, byId, onRefused, true);
  const [editing, setEditing] = useState<NewsItem | 'new' | null>(null);
  const { ask, dialog } = useAsk(onRefused, 'news-ask', news.refresh);
  return (
    <>
      <Bar>
        <Button id="news-new" variant="outline" onClick={() => setEditing('new')}>
          add news
        </Button>
      </Bar>
      <List id="news" rows={news.rows} error={news.error} busy={news.busy} onRetry={news.refresh} empty="no news">
        {news.rows?.map((n) => (
          <li key={n.id} className={ROW}>
            <span className="flex min-w-0 flex-col">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-semibold">{n.title}</span>
                <NewsImageCount images={n.images} />
              </span>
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
