import { useEffect } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';

import { DraftPost } from '@/app/board/draft';
import { PostImageButton } from '@/app/board/picture';
import { WatchButton } from '@/app/board/prefs';
import { getThread } from '@/contracts/get-thread';
import { postReply } from '@/contracts/post-reply';
import { PageFrame } from '@/shared-components/PageFrame';
import { cn } from '@/utils/cn';
import { ago } from '@/utils/since';

export function ThreadPage() {
  const { board = '', slug = '' } = useParams();
  const found = getThread(board, slug).thread;
  useEffect(() => {
    const id = window.location.hash.replace('#', '');
    if (!id) return;
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.dataset.hit = '1';
    const timer = window.setTimeout(() => {
      delete el.dataset.hit;
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [board, slug]);
  if (!found) return <Navigate to={`/board/${board}`} replace />;
  const thread = found;
  const closed = thread.closed || thread.archived;
  return (
    <PageFrame wide shell title={thread.subject} titleId="thread-title">
      <div className="mb-4 flex max-w-3xl items-center gap-3">
        <Link
          to={`/board/${board}`}
          className="rounded-control border border-transparent px-2 py-1 text-sm text-primaryBlue hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
        >
          /{board}/
        </Link>
        <WatchButton board={board} slug={slug} />
      </div>
      <ol id="thread" className="flex max-w-3xl flex-col gap-3">
        {thread.posts.map((post, index) => (
          <li
            key={post.id}
            id={`p${post.id}`}
            className={cn(
              'scroll-mt-24 rounded-card border border-primaryStroke bg-backgroundSecondary p-3 data-[hit]:bg-primaryBlue/10',
              index === 0 && 'border-l-4 border-l-primaryBlue'
            )}
          >
            <header className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-textTertiary">
              <span className="font-mono text-sm text-textSecondary">{post.anon}</span>
              {post.trip && <span className="font-mono text-primaryBlue">!!{post.trip}</span>}
              {post.you && <span className="text-primaryBlue">(you)</span>}
              <time dateTime={new Date(post.at).toISOString()} className="ml-auto">
                {ago(new Date(post.at).toISOString(), Date.now())}
              </time>
              <a
                href={`#p${post.id}`}
                className="rounded-control border border-transparent px-1 font-mono hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
              >
                #{post.id}
              </a>
            </header>
            {index === 0 && <p className="mt-2 text-base font-semibold">{thread.subject}</p>}
            <div className={cn('flex items-start gap-3', (post.image || post.text) && 'mt-2')}>
              {post.image && <PostImageButton image={post.image} />}
              {post.text && <p className="min-w-0 flex-1 whitespace-pre-wrap text-sm">{post.text}</p>}
            </div>
          </li>
        ))}
        <li>
          {closed ? (
            <p className="rounded-card border border-primaryStroke bg-backgroundSecondary px-3 py-6 text-center text-sm font-semibold text-textSecondary">
              comments closed
            </p>
          ) : (
            <DraftPost
              id="reply"
              kind="reply"
              onPost={(body) => {
                postReply({
                  board,
                  slug,
                  text: body.text,
                  image: body.image,
                  ...(body.author ? { author: body.author } : {}),
                  ...(body.tripcode ? { tripcode: body.tripcode } : {})
                });
              }}
            />
          )}
        </li>
      </ol>
    </PageFrame>
  );
}
