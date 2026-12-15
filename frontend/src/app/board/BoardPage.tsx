import { useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';

import { archivePath, boardPath, ContLinks, PostImage, threadPath } from '@/app/board/bits';
import { ApiError, api, messageOf, type BoardThreadCard } from '@/infra/api';
import { meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms';
import { homeNowAtom } from '@/infra/atoms/home-atoms';
import { flagsAtom } from '@/infra/flags';
import { onPrefetch, prefetch } from '@/infra/prefetch';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { PageFrame } from '@/shared-components/PageFrame';
import { Bone } from '@/shared-components/Skeleton';
import { useTabTitle } from '@/infra/use-tab-title';
import { ago } from '@/utils/since';

onPrefetch('board', (slug) => {
  prefetch(`board:${slug}`, null, 'drop', () => api.board(slug));
});

function ThreadCard({ board, thread }: { board: string; thread: BoardThreadCard }) {
  const now = useAtomValue(homeNowAtom);
  return (
    <article className="rounded-card border border-primaryStroke bg-backgroundSecondary p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Link
          to={threadPath(board, thread.slug)}
          className="min-w-0 text-base font-semibold text-textPrimary outline-none hover:text-primaryBlue focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
        >
          {thread.subject}
        </Link>
        <span className="text-xs text-textTertiary">
          anon {thread.op.anon} · {thread.replies} replies · {ago(thread.bumped_at, now)}
        </span>
        {thread.closed && <span className="text-xs font-semibold text-textSecondary">comments closed</span>}
      </div>
      {thread.op.image && <PostImage id={thread.op.image} alt="" />}
      <p className="mt-2 whitespace-pre-wrap text-sm text-textPrimary">{thread.op.body}</p>
      <div className="mt-2 flex flex-col gap-1">
        <ContLinks label="continued from" links={thread.from} />
        <ContLinks label="continued in" links={thread.into} />
      </div>
    </article>
  );
}

export function BoardPage({ archived = false }: { archived?: boolean }) {
  const { slug = '' } = useParams<{ slug: string }>();
  const boardsOn = useAtomValue(flagsAtom).boards_enabled;
  const me = useAtomValue(meAtom);
  const navigate = useNavigate();
  const [blocked, setBlocked] = useState(false);
  const query = useQuery({
    queryKey: ['board', slug, archived ? 'archive' : 'live'],
    queryFn: () => (archived ? api.boardArchive(slug) : api.board(slug)),
    enabled: boardsOn && slug.length > 0
  });
  useTabTitle(query.data ? `/${query.data.board.slug}/` : 'board');
  if (!boardsOn) return <Navigate to="/" replace />;
  const board = query.data?.board;
  const canThread = query.data?.me?.can_thread === true;
  return (
    <PageFrame title={board ? `/${board.slug}/` : 'board'} titleId="board-title" wide>
      {query.isPending && (
        <div className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <Bone key={i} className="h-28 rounded-card" />
          ))}
        </div>
      )}
      {query.isError && <p className="text-sm text-textSecondary">{messageOf(query.error)}</p>}
      {board && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-textSecondary">{board.description}</p>
              <p className="mt-1 text-xs text-textTertiary">
                {board.slots} threads · bump {board.bump_limit} · {board.post_max} chars
              </p>
            </div>
            <div className="flex gap-2">
              {archived ? (
                <Link to={boardPath(board.slug)} className="text-sm text-primaryBlue hover:underline">
                  catalogue
                </Link>
              ) : (
                <Link to={archivePath(board.slug)} className="text-sm text-primaryBlue hover:underline">
                  archive
                </Link>
              )}
              {!archived && (
                <Button
                  id="board-new"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (me === null || me === undefined) {
                      openAuthDialog('login');
                      return;
                    }
                    if (!canThread) {
                      setBlocked(true);
                      return;
                    }
                    navigate(`${boardPath(board.slug)}/new`);
                  }}
                >
                  new thread
                </Button>
              )}
            </div>
          </div>
          {(board.belong || board.dont) && (
            <div className="grid gap-3 md:grid-cols-2">
              {board.belong && (
                <p className="rounded-card border border-primaryStroke p-3 text-sm text-textSecondary">
                  <span className="font-semibold text-textPrimary">belongs </span>
                  {board.belong}
                </p>
              )}
              {board.dont && (
                <p className="rounded-card border border-primaryStroke p-3 text-sm text-textSecondary">
                  <span className="font-semibold text-textPrimary">doesn't </span>
                  {board.dont}
                </p>
              )}
            </div>
          )}
          {query.data && query.data.threads.length === 0 && <p className="text-sm text-textSecondary">{archived ? 'archive is empty' : 'nothing yet'}</p>}
          <div className="flex flex-col gap-3">
            {query.data?.threads.map((thread) => (
              <ThreadCard key={thread.id} board={board.slug} thread={thread} />
            ))}
          </div>
        </div>
      )}
      {query.error instanceof ApiError && query.error.status === 404 && <p className="text-sm text-textSecondary">no such board</p>}
      {blocked && (
        <ConfirmDialog
          id="board-too-new"
          title="too new to start"
          message="new accounts can reply"
          yes="ok"
          alone
          closable
          onYes={() => setBlocked(false)}
          onNo={() => setBlocked(false)}
        />
      )}
    </PageFrame>
  );
}
