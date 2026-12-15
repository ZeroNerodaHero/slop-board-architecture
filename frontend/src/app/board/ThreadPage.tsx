import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';

import { Backlinks, boardPath, ContLinks, PostBody, PostImage, rememberYours, threadPath, YouMark, yoursLocal } from '@/app/board/bits';
import { ApiError, api, type BoardPost, messageOf } from '@/infra/api';
import { uploadBoardImage } from '@/infra/chat-attach';
import { meAtom, openAuthDialog } from '@/infra/atoms/auth-atoms';
import { onEvents, holdPresence, releasePresence } from '@/infra/events';
import { flagsAtom } from '@/infra/flags';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { PageFrame } from '@/shared-components/PageFrame';
import { Bone } from '@/shared-components/Skeleton';
import { homeNowAtom } from '@/infra/atoms/home-atoms';
import { useTabTitle } from '@/infra/use-tab-title';
import { ago } from '@/utils/since';

function marked(post: BoardPost, thread: string): BoardPost {
  const yours = post.yours || yoursLocal(thread, post.no);
  return yours === post.yours ? post : { ...post, yours };
}

export function ThreadPage() {
  const { slug = '', thread: threadSlug = '' } = useParams<{ slug: string; thread: string }>();
  const boardsOn = useAtomValue(flagsAtom).boards_enabled;
  const me = useAtomValue(meAtom);
  const now = useAtomValue(homeNowAtom);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['thread', slug, threadSlug],
    queryFn: () => api.boardThread(slug, threadSlug),
    enabled: boardsOn && slug.length > 0 && threadSlug.length > 0
  });
  const [posts, setPosts] = useState<BoardPost[] | null>(null);
  const [closed, setClosed] = useState(false);
  const [body, setBody] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = useRef<HTMLDivElement | null>(null);
  useTabTitle(query.data ? query.data.thread.subject : 'thread');

  useEffect(() => {
    if (!query.data) return;
    setPosts(query.data.posts.map((post) => marked(post, threadSlug)));
    setClosed(query.data.thread.closed);
  }, [query.data, threadSlug]);

  useEffect(() => {
    holdPresence('*');
    return () => releasePresence('*');
  }, []);

  useEffect(() => {
    return onEvents((event) => {
      if (event.type !== 'board' || event.board !== slug || event.thread !== threadSlug) return;
      const box = list.current;
      const stuck = box ? box.scrollHeight - box.scrollTop - box.clientHeight < 48 : false;
      const top = box?.scrollTop ?? 0;
      setPosts((current) => {
        const listNow = current ?? [];
        if (listNow.some((post) => post.no === event.no)) return listNow;
        const post: BoardPost = {
          no: event.no,
          anon: event.anon,
          body: event.body,
          image: event.image ?? null,
          at: new Date(event.at).toISOString(),
          yours: yoursLocal(threadSlug, event.no),
          to_you: false
        };
        const yoursNos = new Set(listNow.filter((item) => item.yours || yoursLocal(threadSlug, item.no)).map((item) => item.no));
        post.to_you = !post.yours && [...event.body.matchAll(/>>(\d+)/g)].some((hit) => yoursNos.has(Number(hit[1])));
        return [...listNow, post];
      });
      if (event.closed) setClosed(true);
      requestAnimationFrame(() => {
        const el = list.current;
        if (!el) return;
        if (stuck) el.scrollTop = el.scrollHeight;
        else el.scrollTop = top;
      });
    });
  }, [slug, threadSlug]);

  if (!boardsOn) return <Navigate to="/" replace />;
  const data = query.data;
  const shown = posts ?? [];

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (me === null || me === undefined) {
      openAuthDialog('login');
      return;
    }
    setBusy(true);
    try {
      const made = await api.replyThread(slug, threadSlug, { body, image: image ?? undefined });
      rememberYours(threadSlug, made.no);
      setBody('');
      setImage(null);
      if (made.closed) setClosed(true);
      await client.invalidateQueries({ queryKey: ['thread', slug, threadSlug] });
    } catch (err) {
      setError(err instanceof ApiError ? messageOf(err) : 'could not post');
    } finally {
      setBusy(false);
    }
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const made = await uploadBoardImage(file);
      setImage(made.id);
    } catch (err) {
      setError(err instanceof ApiError ? messageOf(err) : 'could not post');
    }
  };

  return (
    <PageFrame title={data?.thread.subject ?? 'thread'} titleId="thread-title" wide>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <Link to={boardPath(slug)} className="text-primaryBlue hover:underline">
          /{slug}/
        </Link>
        {data?.thread.closed && <span className="font-semibold text-textSecondary">comments closed</span>}
      </div>
      {data && (
        <div className="mb-4 flex flex-col gap-1">
          <ContLinks label="continued from" links={data.thread.from} />
          <ContLinks label="continued in" links={data.thread.into} />
        </div>
      )}
      {query.isPending && (
        <div className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <Bone key={i} className="h-24 rounded-card" />
          ))}
        </div>
      )}
      <div ref={list} className="flex flex-col gap-3">
        {shown.map((post) => {
          const you = post.yours || yoursLocal(threadSlug, post.no);
          const toYou =
            post.to_you ||
            (!you &&
              [...post.body.matchAll(/>>(\d+)/g)].some((hit) => shown.some((item) => item.no === Number(hit[1]) && (item.yours || yoursLocal(threadSlug, item.no)))));
          return (
            <article key={post.no} id={`post-${post.no}`} className="rounded-card border border-primaryStroke bg-backgroundSecondary p-4">
              <header className="mb-2 flex flex-wrap items-baseline gap-x-2 text-xs text-textTertiary">
                <span className="font-semibold text-textSecondary">anon {post.anon}</span>
                <a href={`#post-${post.no}`} className="hover:text-primaryBlue">
                  #{post.no}
                </a>
                <span>{ago(post.at, now)}</span>
                <YouMark on={you || toYou} />
              </header>
              <PostBody body={post.body} posts={shown} />
              {post.image && <PostImage id={post.image} alt="" />}
              <Backlinks no={post.no} posts={shown} />
            </article>
          );
        })}
      </div>
      <div className="mt-4 min-h-36">
        {closed || data?.thread.closed ? (
          <p className="rounded-card border border-primaryStroke px-4 py-6 text-center text-sm font-semibold text-textSecondary">comments closed</p>
        ) : (
          <form onSubmit={(event) => void send(event)} className="flex flex-col gap-2 rounded-card border border-primaryStroke p-3">
            <label htmlFor="thread-reply" className="sr-only">
              reply
            </label>
            <textarea
              id="thread-reply"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder="message"
              rows={4}
              maxLength={data?.board.post_max}
              className="w-full resize-none rounded-control border border-primaryStroke bg-background px-3 py-2 text-sm outline-none focus-visible:border-primaryBlue"
            />
            {data?.board.images !== false && (
              <div className="flex h-16 items-center gap-3">
                <label className="relative cursor-pointer rounded-control border border-primaryStroke px-3 py-1.5 text-sm text-textSecondary hover:border-primaryBlue">
                  image
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      void pick(file);
                    }}
                  />
                </label>
                {image && <PostImage id={image} alt="" />}
              </div>
            )}
            <div>
              <Button type="submit" variant="primary" disabled={busy || body.trim().length === 0}>
                reply
              </Button>
            </div>
          </form>
        )}
      </div>
      {error && (
        <ConfirmDialog
          id="thread-error"
          title="could not post"
          message={error.split(/\s+/).slice(0, 8).join(' ')}
          yes="ok"
          alone
          closable
          onYes={() => setError('')}
          onNo={() => setError('')}
        />
      )}
    </PageFrame>
  );
}

export function NewThreadPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const boardsOn = useAtomValue(flagsAtom).boards_enabled;
  const me = useAtomValue(meAtom);
  const board = useQuery({ queryKey: ['board', slug, 'live'], queryFn: () => api.board(slug), enabled: boardsOn && slug.length > 0 });
  const archive = useQuery({ queryKey: ['board', slug, 'archive'], queryFn: () => api.boardArchive(slug), enabled: boardsOn && slug.length > 0 });
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [continues, setContinues] = useState('');
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [made, setMade] = useState<string | null>(null);
  useTabTitle('new thread');
  if (!boardsOn) return <Navigate to="/" replace />;
  if (made) return <Navigate to={threadPath(slug, made)} replace />;

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!me) {
      openAuthDialog('login');
      return;
    }
    setBusy(true);
    try {
      const opened = await api.openThread(slug, { subject, body, image: image ?? undefined, continues: continues.trim() || undefined });
      rememberYours(opened.slug, opened.no);
      setMade(opened.slug);
    } catch (err) {
      setError(err instanceof ApiError ? messageOf(err) : 'could not post');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageFrame title="new thread" titleId="new-thread-title" wide>
      <p className="mb-4 text-sm text-textSecondary">
        <Link to={boardPath(slug)} className="text-primaryBlue hover:underline">
          /{slug}/
        </Link>
      </p>
      <form onSubmit={(event) => void send(event)} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-textSecondary">subject</span>
          <input
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            placeholder="subject"
            maxLength={80}
            className="rounded-control border border-primaryStroke bg-background px-3 py-2 outline-none focus-visible:border-primaryBlue"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="sr-only">message</span>
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder="message"
            rows={6}
            maxLength={board.data?.board.post_max}
            className="rounded-control border border-primaryStroke bg-background px-3 py-2 outline-none focus-visible:border-primaryBlue"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-textSecondary">continued from</span>
          <span className="flex gap-2">
            <input
              value={continues}
              onChange={(event) => setContinues(event.target.value)}
              placeholder="thread"
              aria-label="continued from"
              className="min-w-0 flex-1 rounded-control border border-primaryStroke bg-background px-3 py-2 outline-none focus-visible:border-primaryBlue"
            />
            <Button type="button" size="sm" onClick={() => setPicking(true)}>
              pick
            </Button>
          </span>
        </label>
        <div className="flex h-16 items-center gap-3">
          <label className="relative cursor-pointer rounded-control border border-primaryStroke px-3 py-1.5 text-sm text-textSecondary">
            image
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                void uploadBoardImage(file)
                  .then((madeImage) => setImage(madeImage.id))
                  .catch((err: unknown) => setError(messageOf(err)));
              }}
            />
          </label>
        </div>
        <div>
          <Button type="submit" variant="primary" disabled={busy || subject.trim().length === 0 || body.trim().length === 0}>
            post
          </Button>
        </div>
      </form>
      {picking && (
        <ConfirmDialog id="pick-thread" title="continued from" yes="done" alone closable onYes={() => setPicking(false)} onNo={() => setPicking(false)}>
          <ul className="flex max-h-64 w-full flex-col gap-1 overflow-y-auto text-left">
            {(archive.data?.threads ?? []).map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => {
                    setContinues(`/board/${slug}/${item.slug}`);
                    setPicking(false);
                  }}
                  className="w-full rounded-control border border-transparent px-2 py-2 text-left text-sm hover:border-primaryStroke"
                >
                  {item.subject}
                </button>
              </li>
            ))}
            {archive.data && archive.data.threads.length === 0 && <li className="text-sm text-textSecondary">archive is empty</li>}
          </ul>
        </ConfirmDialog>
      )}
      {error && (
        <ConfirmDialog
          id="new-thread-error"
          title="could not post"
          message={error.split(/\s+/).slice(0, 8).join(' ')}
          yes="ok"
          alone
          closable
          onYes={() => setError('')}
          onNo={() => setError('')}
        />
      )}
    </PageFrame>
  );
}
