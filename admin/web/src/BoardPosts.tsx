import { RiCloseLine, RiExternalLinkLine, RiForbidLine } from '@remixicon/react';
import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { listPosts, MAIN_SITE } from './api';
import { byId, IconAction, List, More, ROW, Thumb, usePaged, When } from './board-kit';
import { BanForm } from './BoardForms';
import { cn } from './cn';
import { postOf } from './nav';
import { PostText } from './PostText';
import { buttonClass, Chip, Cut, ExternalLink, Tooltip } from './ui';

const LANDED = 'bg-primaryBlue/10';

const rowOf = (post: number) => `post-${post}`;

function useLanding(posts: { rows: { id: number }[] | null; more: boolean; busy: boolean; error: string | null; next: () => void }) {
  const [post] = useState(() => postOf(window.location.hash));
  const [looking, setLooking] = useState(post !== null);
  const { rows, more, busy, error, next } = posts;

  useLayoutEffect(() => {
    if (!looking || post === null || !rows) return;
    const row = document.getElementById(rowOf(post));
    if (!row) {
      if (error || (!busy && (!more || (rows[rows.length - 1]?.id ?? 0) > post))) setLooking(false);
      else if (!busy) next();
      return;
    }
    setLooking(false);
    const pane = row.closest('#thread-panel-posts');
    const { top, height } = row.getBoundingClientRect();
    const seen = pane?.getBoundingClientRect() ?? { top: 0, height: window.innerHeight };
    (pane ?? window).scrollBy(0, top - seen.top - Math.max(0, (seen.height - height) / 2));
  }, [looking, post, rows, more, busy, error, next]);

  return post;
}

function Posts({ slug, thread, version, wide, onRefused }: { slug: string; thread: string; version: number; wide: boolean; onRefused: () => void }) {
  const fetchPage = useCallback((page: number) => listPosts(slug, thread, page), [slug, thread]);
  const posts = usePaged('posts-note', fetchPage, byId, onRefused);
  const [banning, setBanning] = useState<number | null>(null);
  const { refresh } = posts;
  const seen = useRef(version);
  const landed = useLanding(posts);

  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    refresh();
  }, [version, refresh]);

  return (
    <>
      <List id="posts" rows={posts.rows} error={posts.error} busy={posts.busy} onRetry={posts.refresh} empty="no posts">
        {posts.rows?.map((p) =>
          'removedBy' in p ? (
            <li key={p.id} id={rowOf(p.id)} className={cn(ROW, p.id === landed && LANDED)}>
              <code className="font-code text-textSecondary">&gt;&gt;{p.id}</code>
              <Chip tone="red">removed</Chip>
              <span className="text-textSecondary [overflow-wrap:anywhere]">by {p.removedBy ?? 'unknown'}</span>
              <When at={p.removedAt} />
            </li>
          ) : (
            <li key={p.id} id={rowOf(p.id)} className={cn(ROW, 'flex-col items-stretch', p.id === landed && LANDED)}>
              <span className="flex items-start gap-3">
                <span className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 max-lg:min-h-11">
                  <code className="font-code text-textSecondary">&gt;&gt;{p.id}</code>
                  <span className="font-semibold">{p.anon ?? 'anon'}</span>
                  {p.author && <span className="text-textSecondary [overflow-wrap:anywhere]">{p.author}</span>}
                  <When at={p.at} />
                  {p.audio && <Chip>audio</Chip>}
                  {p.file && <Chip>{p.file}</Chip>}
                </span>
                <IconAction id={`post-ban-${p.id}`} word="ban" Icon={RiForbidLine} alone={wide} danger onClick={() => setBanning(p.id)} />
              </span>
              {p.text && <PostText text={p.text} />}
              {p.images.length > 0 && (
                <span className="flex flex-wrap gap-2">
                  {p.images.map((id) => (
                    <Thumb key={id} id={id} size="md" cover={p.covers?.[id]} removed={p.removedImages?.includes(id)} />
                  ))}
                </span>
              )}
            </li>
          )
        )}
      </List>
      <More id="posts-more" more={posts.more} busy={posts.busy} onMore={posts.next} />
      {banning !== null && <BanForm postId={banning} onClose={() => setBanning(null)} onDone={() => setBanning(null)} onRefused={onRefused} />}
      {posts.notice}
    </>
  );
}

export function BoardPosts({ slug, thread, version, onRefused }: { slug: string; thread: string; version: number; onRefused: () => void }) {
  return (
    <div id="posts-page" className="flex min-w-0 flex-col gap-4">
      <h2 className="flex min-w-0 items-baseline gap-2 text-base font-semibold">
        <code className="font-code">/{slug}/</code>
        <span className="truncate text-textSecondary">{thread}</span>
      </h2>
      <Posts slug={slug} thread={thread} version={version} wide={false} onRefused={onRefused} />
    </div>
  );
}

const LEAST = 320;

function useSeenHeight(column: RefObject<HTMLElement | null>, pane: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const outer = column.current;
    const inner = pane.current;
    if (!outer || !inner) return;
    const fit = () => {
      const { top, bottom } = outer.getBoundingClientRect();
      const seen = Math.min(bottom, window.innerHeight) - Math.max(top, 0);
      inner.style.height = `${Math.max(Math.min(LEAST, bottom - top), seen)}px`;
    };
    fit();
    const sizes = new ResizeObserver(fit);
    sizes.observe(outer);
    window.addEventListener('scroll', fit, { passive: true });
    window.addEventListener('resize', fit);
    return () => {
      sizes.disconnect();
      window.removeEventListener('scroll', fit);
      window.removeEventListener('resize', fit);
    };
  }, [column, pane]);
}

export function ThreadPanel({
  slug,
  thread,
  subject,
  states,
  version,
  onClose,
  onRefused
}: {
  slug: string;
  thread: string;
  subject: string;
  states: ReactNode;
  version: number;
  onClose: () => void;
  onRefused: () => void;
}) {
  const column = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLElement>(null);
  useSeenHeight(column, pane);

  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return;
      close.current();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  return (
    <div ref={column} className="absolute inset-0 border-l border-primaryStroke bg-backgroundSecondary/55">
      <section ref={pane} id="thread-panel" aria-label="posts" className="sticky top-0 flex min-w-0 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-primaryStroke px-4">
          <h2 id="thread-panel-subject" className="min-w-0 flex-1 border-l-2 border-primaryBlue pl-2 text-sm font-semibold">
            <Cut text={subject} />
          </h2>
          <span id="thread-panel-states" className="flex shrink-0 gap-1">
            {states}
          </span>
          <Tooltip content="view thread on site">
            <ExternalLink
              id="thread-on-site"
              href={`${MAIN_SITE}/board/${encodeURIComponent(slug)}/${encodeURIComponent(thread)}`}
              aria-label="view thread on site"
              className={buttonClass('secondary', 'sm', 'w-8 px-0')}
            >
              <RiExternalLinkLine aria-hidden size={15} />
            </ExternalLink>
          </Tooltip>
          <Tooltip content="close">
            <button id="thread-close" type="button" aria-label="close" onClick={onClose} className={buttonClass('secondary', 'sm', 'w-8 px-0')}>
              <RiCloseLine aria-hidden size={16} />
            </button>
          </Tooltip>
        </div>
        <div
          key={thread}
          id="thread-panel-posts"
          role="region"
          aria-label="posts of this thread"
          tabIndex={0}
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-2 pt-3 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue [&>*]:shrink-0"
        >
          <Posts slug={slug} thread={thread} version={version} wide onRefused={onRefused} />
        </div>
      </section>
    </div>
  );
}
