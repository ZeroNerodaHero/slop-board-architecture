import { useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { boardPath, PostAuthor, threadPath } from '@/app/board/bits';
import { api, groupBanner, groupWords, type FeedPost, type TrendingGroup } from '@/infra/api';
import { homeNowAtom } from '@/infra/atoms/home-atoms';
import { onEvents, holdPresence, releasePresence } from '@/infra/events';
import { flagsAtom } from '@/infra/flags';
import { groupPath } from '@/infra/group-slugs';
import { takePrefetched } from '@/infra/prefetch';
import { ExternalLink } from '@/shared-components/ExternalLink';
import { GroupMark } from '@/shared-components/GroupMark';
import { PageFrame } from '@/shared-components/PageFrame';
import { Bone } from '@/shared-components/Skeleton';
import { useTabTitle } from '@/infra/use-tab-title';
import { cn } from '@/utils/cn';
import { ago } from '@/utils/since';

const FEED_CAP = 80;

function feedKey(post: FeedPost): string {
  return `${post.board}/${post.slug}/${post.postId}`;
}

function useFeed() {
  const query = useQuery({
    queryKey: ['board-feed'],
    queryFn: () => takePrefetched<{ posts: FeedPost[] }>('boards:feed')?.answer ?? api.boardFeed()
  });
  const [posts, setPosts] = useState<FeedPost[] | null>(null);
  const [paused, setPaused] = useState(false);
  const [hover, setHover] = useState(false);
  const [pending, setPending] = useState<FeedPost[]>([]);
  const box = useRef<HTMLDivElement | null>(null);
  const hold = paused || hover;

  useEffect(() => {
    if (query.data) setPosts(query.data.posts.slice(0, FEED_CAP));
  }, [query.data]);

  useEffect(() => {
    holdPresence('board:feed');
    return () => releasePresence('board:feed');
  }, []);

  useEffect(() => {
    return onEvents((event) => {
      if (event.type !== 'board_feed') return;
      const post: FeedPost = {
        postId: event.postId,
        board: event.board,
        slug: event.slug,
        subject: event.subject,
        anon: '',
        author: event.author,
        kind: event.kind === 'thread' ? 'thread' : 'reply',
        text: event.text,
        images: event.images ?? [],
        audio: event.audio ?? null,
        replyTo: event.replyTo ?? null,
        reply: event.reply ?? null,
        at: event.at,
        closed: event.closed,
        sunk: event.sunk
      };
      const scroller = box.current;
      const away = scroller ? scroller.scrollTop > 8 : false;
      setPosts((current) => {
        const list = current ?? [];
        if (list.some((item) => feedKey(item) === feedKey(post))) return list;
        if (hold || away) {
          setPending((queued) => (queued.some((item) => feedKey(item) === feedKey(post)) ? queued : [post, ...queued]));
          return list;
        }
        return [post, ...list].slice(0, FEED_CAP);
      });
    });
  }, [hold]);

  const flush = () => {
    setPosts((current) => {
      const list = current ?? [];
      const next = [...pending.filter((post) => !list.some((item) => feedKey(item) === feedKey(post))), ...list];
      return next.slice(0, FEED_CAP);
    });
    setPending([]);
    if (box.current) box.current.scrollTop = 0;
  };

  return { query, posts, paused, setPaused, setHover, pending, flush, box };
}

const ROW =
  'group relative flex h-14 shrink-0 items-center gap-3 overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary pl-3 pr-3 outline-none transition-[border-color] duration-150 hover:border-primaryBlue focus-visible:border-primaryBlue bubble:border-transparent';

function GroupArt({ group }: { group: TrendingGroup }) {
  const banner = groupBanner(group.name, group.banner, 'wide');
  const words = groupWords(group);
  return (
    <Link to={groupPath(group.name)} aria-label={words.title} className={ROW}>
      <span aria-hidden className="absolute inset-0 opacity-80" style={{ backgroundColor: group.color }}>
        {banner && <img src={banner.src} alt="" className="h-full w-full object-cover" />}
      </span>
      <span aria-hidden className="absolute inset-0 bg-gradient-to-r from-backgroundSecondary/85 via-backgroundSecondary/70 to-backgroundSecondary/25" />
      <GroupMark name={group.name} color={group.color} icon={group.icon} className="relative h-9 w-9 rounded-avatar" />
      <span className="relative min-w-0 flex-1 truncate font-semibold">{words.title}</span>
      <span className="relative text-xs text-textSecondary">{group.members}</span>
    </Link>
  );
}

function FeedRow({ post }: { post: FeedPost }) {
  const now = useAtomValue(homeNowAtom);
  return (
    <li>
      <Link
        to={threadPath(post.board, post.slug)}
        className="block rounded-card border border-transparent px-3 py-2 outline-none hover:border-primaryStroke hover:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
      >
        <span className="flex items-center gap-2 text-xs text-textTertiary">
          {post.author && <PostAuthor author={post.author} />}
          <span className="font-semibold text-primaryBlue">/{post.board}/</span>
          <span className="min-w-0 flex-1 truncate text-textSecondary">{post.subject}</span>
          <span className="shrink-0">{ago(post.at, now)}</span>
        </span>
        <span className="mt-1 line-clamp-2 block text-sm text-textPrimary">
          {post.text}
        </span>
      </Link>
    </li>
  );
}

export function BoardsHome() {
  useTabTitle('boards');
  const boardsOn = useAtomValue(flagsAtom).boards_enabled;
  const boards = useQuery({
    queryKey: ['boards'],
    queryFn: () => takePrefetched<Awaited<ReturnType<typeof api.boards>>>('boards:list')?.answer ?? api.boards(),
    enabled: boardsOn
  });
  const groups = useQuery({ queryKey: ['trending'], queryFn: () => api.trendingGroups(), enabled: boardsOn });
  const news = useQuery({ queryKey: ['board-blog'], queryFn: () => api.boardBlog(), enabled: boardsOn });
  const feed = useFeed();
  const featured = (groups.data?.groups ?? []).filter((group) => group.public !== false).slice(0, 3);
  const list = boards.data?.boards ?? [];

  return (
    <PageFrame wide shell fill>
      <div
        id="boards-home"
        className="grid gap-3 md:h-[calc(100dvh-var(--banner-h,0px)-0.75rem)] md:grid-cols-[minmax(16rem,22rem)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)_9.5rem] md:overflow-hidden md:pt-16 max-md:pb-8"
      >
        <aside className="flex min-h-0 flex-col gap-3 md:row-span-2 md:overflow-hidden">
          <section id="boards-list" aria-label="boards" className="shrink-0 overflow-y-auto md:max-h-[46%]">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-textTertiary">boards</h2>
            <ul className="flex flex-col gap-1">
              {boards.isPending && [0, 1, 2, 3, 4, 5, 6, 7].map((i) => <Bone key={i} className="h-9 rounded-control" />)}
              {list.map((board) => (
                <li key={board.slug}>
                  <Link
                    to={boardPath(board.slug)}
                    className="flex items-baseline gap-2 rounded-control border border-transparent px-2 py-1.5 outline-none hover:border-primaryStroke hover:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
                  >
                    <span className="font-semibold">/{board.slug}/</span>
                    <span className="min-w-0 flex-1 truncate text-sm text-textSecondary">{board.title}</span>
                    <span className="text-xs text-textTertiary">{board.threads}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          <section id="home-groups" aria-label="trending groups" className="flex min-h-0 flex-1 flex-col">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-textTertiary">trending groups</h2>
              <Link to="/groups" className="text-xs text-primaryBlue hover:underline">
                see all
              </Link>
            </div>
            <ul className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
              {groups.isPending && [0, 1, 2, 3].map((i) => <Bone key={i} className="h-14 shrink-0 rounded-card" />)}
              {(groups.data?.groups ?? [])
                .filter((group) => group.public !== false)
                .map((group) => (
                  <li key={group.name}>
                    <GroupArt group={group} />
                  </li>
                ))}
            </ul>
          </section>
        </aside>
        <section id="board-feed" aria-label="live posts" className="flex min-h-0 flex-col overflow-hidden rounded-card border border-primaryStroke bg-background">
          <div className="flex h-8 shrink-0 items-center justify-between border-b border-primaryStroke px-3">
            <button
              type="button"
              aria-pressed={feed.paused}
              onClick={() => feed.setPaused((was) => !was)}
              className="rounded-control border border-transparent px-2 py-0.5 text-xs text-textSecondary outline-none hover:border-primaryStroke focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
            >
              {feed.paused ? 'resume' : 'pause'}
            </button>
            <button
              type="button"
              onClick={feed.flush}
              className={cn(
                'rounded-control border border-transparent px-2 py-0.5 text-xs outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue',
                feed.pending.length > 0 ? 'text-primaryBlue' : 'text-textTertiary'
              )}
            >
              {feed.pending.length > 0 ? `${feed.pending.length} new` : 'live'}
            </button>
          </div>
          <div
            ref={feed.box}
            onPointerEnter={() => feed.setHover(true)}
            onPointerLeave={() => {
              feed.setHover(false);
              if ((feed.box.current?.scrollTop ?? 0) < 8) feed.flush();
            }}
            className="min-h-0 flex-1 overflow-y-auto"
          >
            {feed.query.isPending && (
              <div className="flex flex-col gap-2 p-3">
                {[0, 1, 2, 3, 4].map((i) => (
                  <Bone key={i} className="h-14 rounded-card" />
                ))}
              </div>
            )}
            {feed.posts && feed.posts.length === 0 && <p className="p-6 text-center text-sm text-textSecondary">nothing yet</p>}
            <ul>
              {(feed.posts ?? []).map((post) => (
                <FeedRow key={feedKey(post)} post={post} />
              ))}
            </ul>
          </div>
        </section>
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 md:min-h-0">
          {featured.map((group) => (
            <GroupArt key={group.name} group={group} />
          ))}
          {featured.length === 0 && groups.isPending && [0, 1, 2].map((i) => <Bone key={i} className="h-14 rounded-card" />)}
          <article id="site-news" className="flex h-full min-h-14 flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary p-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-textTertiary">updates</h2>
            {news.isPending && <Bone className="mt-2 h-8 rounded-control" />}
            {news.data && news.data.posts.length === 0 && <p className="mt-2 text-sm text-textSecondary">no updates</p>}
            <ul className="mt-1 min-h-0 flex-1 overflow-y-auto">
              {(news.data?.posts ?? []).map((post) => (
                <li key={post.slug} className="truncate text-sm">
                  <ExternalLink href={post.url} className="text-textPrimary hover:text-primaryBlue">
                    {post.title}
                  </ExternalLink>
                </li>
              ))}
            </ul>
          </article>
        </section>
      </div>
    </PageFrame>
  );
}
