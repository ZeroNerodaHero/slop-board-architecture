import { useCallback, useState } from 'react';

import { listPosts } from './api';
import { byId, List, More, ROW, Thumb, usePaged, When } from './board-kit';
import { BanForm } from './BoardForms';
import { cn } from './cn';
import { Button, Chip, Notice } from './ui';

export function BoardPosts({ slug, thread, onRefused }: { slug: string; thread: string; onRefused: () => void }) {
  const fetchPage = useCallback((page: number) => listPosts(slug, thread, page), [slug, thread]);
  const posts = usePaged('posts-note', fetchPage, byId, onRefused);
  const [banning, setBanning] = useState<number | null>(null);
  const [banned, setBanned] = useState(false);

  return (
    <div id="posts-page" className="flex min-w-0 flex-col gap-4">
      <h2 className="flex min-w-0 items-baseline gap-2 text-base font-semibold">
        <code className="font-code">/{slug}/</code>
        <span className="truncate text-textSecondary">{thread}</span>
      </h2>
      <List id="posts" rows={posts.rows} error={posts.error} busy={posts.busy} onRetry={posts.refresh} empty="no posts">
        {posts.rows?.map((p) =>
          'removedBy' in p ? (
            <li key={p.id} className={ROW}>
              <code className="font-code text-textSecondary">&gt;&gt;{p.id}</code>
              <Chip tone="red">removed</Chip>
              <span className="text-textSecondary">by {p.removedBy ?? 'unknown'}</span>
              <When at={p.removedAt} />
            </li>
          ) : (
            <li key={p.id} className={cn(ROW, 'flex-col items-stretch')}>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <code className="font-code text-textSecondary">&gt;&gt;{p.id}</code>
                <span className="font-semibold">{p.anon ?? 'anon'}</span>
                {p.author && <span className="text-textSecondary">{p.author}</span>}
                <When at={p.at} />
                {p.audio && <Chip>audio</Chip>}
                {p.file && <Chip>{p.file}</Chip>}
                <Button id={`post-ban-${p.id}`} variant="outline-danger" className="ml-auto" onClick={() => setBanning(p.id)}>
                  ban
                </Button>
              </span>
              {p.text && <p className="whitespace-pre-wrap break-words">{p.text}</p>}
              {p.images.length > 0 && (
                <span className="flex flex-wrap gap-2">
                  {p.images.map((id) => (
                    <Thumb key={id} id={id} size="md" />
                  ))}
                </span>
              )}
            </li>
          )
        )}
      </List>
      <More id="posts-more" more={posts.more} busy={posts.busy} onMore={posts.next} />
      {banning !== null && (
        <BanForm
          postId={banning}
          onClose={() => setBanning(null)}
          onDone={() => {
            setBanned(true);
            setBanning(null);
          }}
          onRefused={onRefused}
        />
      )}
      <Notice id="post-banned" open={banned} text="banned" onClose={() => setBanned(false)} />
      {posts.notice}
    </div>
  );
}
