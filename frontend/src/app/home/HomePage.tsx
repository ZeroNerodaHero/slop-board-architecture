import { RiArrowRightSLine, RiTimeLine, RiUserLine } from '@remixicon/react';
import { useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { CARD_LINK } from '@/app/home/cards';
import { Card, hoverOf, HoverPreviews, useCardHover } from '@/app/home/live-cards';
import { api, messageOf, type LiveStream, type Recent, type Server } from '@/infra/api';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { followingAtom, followingNamesAtom } from '@/infra/atoms/follow-atoms';
import { homeGroups, homeNowAtom } from '@/infra/atoms/home-atoms';
import { Face as PersonFace } from '@/shared-components/Face';
import { GroupSquare } from '@/shared-components/GroupSquare';
import { Carousel } from '@/shared-components/Carousel';
import { FollowButton } from '@/shared-components/FollowButton';
import { PageFrame } from '@/shared-components/PageFrame';
import { usePeek } from '@/shared-components/peek';
import { Who } from '@/shared-components/PersonRow';
import { ProfileLink, useShowProfile } from '@/shared-components/ProfileLink';
import { PresenceSquare } from '@/shared-components/PresenceSquare';
import { LIVE_LINE, OFFLINE_LINE, SECTION_COUNT, SECTION_TITLE } from '@/shared-components/section';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';
import { compactCount } from '@/utils/count';
import { ago } from '@/utils/since';
import { LiveWall, useLiveStreams } from '@/app/home/LiveWall';

const PEOPLE_POLL_MS = 10_000;
const PEEK_MS = 200;

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4';
const RECENT_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3';
const GROUP_ROW = '[&>li]:w-[168px] max-md:[&>li]:w-[132px]';
const GROUPS_GUESS = 6;
const RECENT_GUESS = 6;

const RECENT_COUNT_KEY = 'home:recent-count';
function recentSkeletonCount(): number {
  try {
    const raw = localStorage.getItem(RECENT_COUNT_KEY);
    if (raw !== null) {
      const n = parseInt(raw, 10);
      if (Number.isFinite(n) && n >= 0) return Math.min(n, 48);
    }
  } catch {
    return RECENT_GUESS;
  }
  return RECENT_GUESS;
}

const PersonCard = lazy(() => import('@/shared-components/PersonCard').then((m) => ({ default: m.PersonCard })));

function TimeAgo({ at }: { at: string }) {
  const now = useAtomValue(homeNowAtom);
  return <>{ago(at, now)}</>;
}

const TITLE_LINK =
  'group/title outline-none transition-[background-color,border-color,transform] duration-150 hover:border-textPrimary focus-visible:border-textPrimary active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 bubble:hover:bg-secondaryStroke bubble:focus-visible:bg-secondaryStroke';
const TITLE_ARROW =
  'shrink-0 self-center text-textTertiary transition-[color,transform] duration-150 group-hover/title:translate-x-0.5 group-hover/title:text-textPrimary group-focus-visible/title:translate-x-0.5 group-focus-visible/title:text-textPrimary motion-reduce:transition-none motion-reduce:group-hover/title:translate-x-0 motion-reduce:group-focus-visible/title:translate-x-0';

function Part({
  id,
  title,
  line,
  heading,
  to,
  label,
  linkId,
  children
}: {
  id: string;
  title: string;
  line: string;
  heading: ReactNode;
  to?: string;
  label?: string;
  linkId?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} data-title={title}>
      <h2 className="sticky top-[var(--banner-h,0px)] z-30 flex h-16 w-fit items-center max-md:static">
        {to && label ? (
          <Tooltip content={label}>
            <Link id={linkId} to={to} className={cn(SECTION_TITLE, line, TITLE_LINK)}>
              <span id={`${id}-title`} className="flex items-baseline gap-2">
                {heading}
              </span>
              <RiArrowRightSLine aria-hidden size={16} className={TITLE_ARROW} />
            </Link>
          </Tooltip>
        ) : (
          <span id={`${id}-title`} className={cn(SECTION_TITLE, line)}>
            {heading}
          </span>
        )}
      </h2>
      <div className="pb-6">{children}</div>
    </section>
  );
}

function Followed({ streams, playing, cardHover }: { streams: LiveStream[]; playing: string; cardHover: ReturnType<typeof useCardHover> }) {
  const me = useAtomValue(meAtom);
  const following = useAtomValue(followingAtom);
  const names = useAtomValue(followingNamesAtom);
  if (!me || !following || following.length === 0) return null;
  const list = streams.filter((stream) => names.has(stream.name));
  return (
    <Part
      id="followed"
      title="following"
      line={LIVE_LINE}
      heading={
        <>
          following
          <span id="followed-count" className={SECTION_COUNT}>
            {list.length}
          </span>
        </>
      }
    >
      {list.length === 0 && <p className="text-textSecondary">nobody you follow is live right now.</p>}
      {list.length > 0 && (
        <div id="followed-list" className={GRID}>
          {list.map((stream) => (
            <Card key={stream.name} stream={stream} featured={false} forcePlaying={stream.name === playing} {...hoverOf(cardHover, stream.name)} idPrefix="followed-" />
          ))}
        </div>
      )}
    </Part>
  );
}

function RecentCard({ person: p }: { person: Recent }) {
  const peek = usePeek(PEEK_MS);
  const { show } = useShowProfile();
  const target = { name: p.name, verified: p.verified, oauth_verified: p.oauth_verified, avatar: p.avatar };
  const open = () => {
    peek.close();
    show(target);
  };
  return (
    <article
      id={`recent-${p.name}`}
      data-presence={p.presence}
      className={cn(CARD_LINK, 'relative flex cursor-pointer items-center gap-2 p-2.5')}
      onPointerEnter={(e) => peek.show(e, e.currentTarget)}
      onPointerLeave={(e) => peek.leave(e.currentTarget)}
      onPointerDown={(e) => {
        if (e.target instanceof Element && e.target.closest('button, a') && !e.target.closest('[data-peek-hold]')) peek.close();
      }}
      onFocus={(e) => {
        if (!e.target.closest('button')) peek.focus(e, e.currentTarget);
      }}
      onBlur={peek.blur}
      onKeyDown={peek.keyDown}
    >
      <div className="relative flex shrink-0">
        <PersonFace name={p.name} version={p.avatar} className="h-10 w-10 text-base" />
        <PresenceSquare status={p.presence} className="border-backgroundSecondary" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <ProfileLink
          id={`recent-link-${p.name}`}
          person={target}
          className="flex min-w-0 rounded-card border border-transparent outline-none after:absolute after:inset-0 focus-visible:border-primaryBlue"
        >
          <Who name={p.name} verified={p.verified} oauthVerified={p.oauth_verified} className="text-base" />
        </ProfileLink>
        <div className="flex items-center gap-1.5 text-xs text-textTertiary">
          <RiTimeLine aria-hidden size={12} className="shrink-0" />
          <Tooltip content={new Date(p.ended_at).toLocaleString()}>
            <span id={`recent-when-${p.name}`} className="relative z-10 whitespace-nowrap" onClick={open}>
              <TimeAgo at={p.ended_at} />
            </span>
          </Tooltip>
          <span aria-hidden>·</span>
          <Tooltip content={`${p.followers} ${p.followers === 1 ? 'follower' : 'followers'}`}>
            <span
              id={`recent-followers-${p.name}`}
              role="img"
              aria-label={`${p.followers} ${p.followers === 1 ? 'follower' : 'followers'}`}
              className="relative z-10 flex items-center gap-1 tabular-nums"
              onClick={open}
            >
              <RiUserLine aria-hidden size={12} />
              {compactCount(p.followers)}
            </span>
          </Tooltip>
        </div>
      </div>
      <FollowButton id={`recent-follow-${p.name}`} name={p.name} compact className="relative z-10 shrink-0 self-center" />
      {peek.at && (
        <Suspense fallback={null}>
          <PersonCard id={`recent-peek-${p.name}`} person={p} at={peek.at} follow hold={peek.hold} />
        </Suspense>
      )}
    </article>
  );
}

function RecentlyOffline({ liveKey }: { liveKey: string | null }) {
  const recent = useQuery({
    queryKey: ['recent'],
    queryFn: api.recent,
    refetchInterval: PEOPLE_POLL_MS
  });
  const seenKey = useRef<string | null>(null);
  const { refetch } = recent;
  const [skeletonCount] = useState(recentSkeletonCount);

  useEffect(() => {
    if (liveKey === null) return;
    if (seenKey.current !== null && seenKey.current !== liveKey) void refetch();
    seenKey.current = liveKey;
  }, [liveKey, refetch]);

  const list: Recent[] = recent.data ?? [];

  useEffect(() => {
    if (!recent.data) return;
    try {
      localStorage.setItem(RECENT_COUNT_KEY, String(list.length));
    } catch {
      return;
    }
  }, [recent.data, list.length]);

  const loading = !recent.data && !recent.error;
  if (loading) {
    if (skeletonCount === 0) return null;
    return (
      <Part id="recent" title="recently offline" line={OFFLINE_LINE} heading="recently offline">
        <Skeleton id="recent-loading" className={RECENT_GRID}>
          {Array.from({ length: skeletonCount }, (_, i) => (
            <div key={i} className={cn(CARD_LINK, 'flex items-center gap-2 p-2.5')}>
              <Bone className="h-10 w-10 shrink-0 rounded-avatar" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <Bone className="h-6 w-20 max-w-full" />
                <Bone className="h-4 w-28 max-w-full" />
              </div>
              <Bone className="h-11 w-16 shrink-0" />
            </div>
          ))}
        </Skeleton>
      </Part>
    );
  }
  if (!recent.data || list.length === 0) return null;
  return (
    <Part
      id="recent"
      title="recently offline"
      line={OFFLINE_LINE}
      heading={
        <>
          recently offline
          <span id="recent-count" className={SECTION_COUNT}>
            {list.length}
          </span>
        </>
      }
    >
      <div className={RECENT_GRID}>
        {list.map((p) => (
          <RecentCard key={p.name} person={p} />
        ))}
      </div>
    </Part>
  );
}

function Groups() {
  const query = useQuery({ queryKey: ['explore'], queryFn: homeGroups, refetchInterval: PEOPLE_POLL_MS });
  const groups: Server[] = query.data ? [...query.data.yours, ...query.data.discover].filter((group) => group.mine || group.public !== false) : [];
  const loading = !query.data && !query.error;
  return (
    <Part
      id="home-groups"
      title="groups"
      line={OFFLINE_LINE}
      heading={
        <>
          groups
          {query.data && (
            <span id="groups-count" className={SECTION_COUNT}>
              {groups.length}
            </span>
          )}
        </>
      }
      to="/groups"
      label="all groups"
      linkId="home-groups-more"
    >
      {loading && (
        <Skeleton id="home-groups-loading" className="flex gap-3 overflow-hidden">
          {Array.from({ length: GROUPS_GUESS }, (_, i) => (
            <Bone key={i} className="aspect-square w-[168px] shrink-0 rounded-card max-md:w-[132px]" />
          ))}
        </Skeleton>
      )}
      {query.error && <p className="text-textSecondary">{messageOf(query.error)}</p>}
      {query.data && groups.length === 0 && <p className="text-textSecondary">no groups yet.</p>}
      {groups.length > 0 && (
        <Carousel id="home-groups-row" label="groups" trackClassName={GROUP_ROW}>
          {groups.map((group) => (
            <GroupSquare key={group.name} server={group} id={`home-group-${group.name}`} />
          ))}
        </Carousel>
      )}
    </Part>
  );
}

export function HomePage() {
  const live = useLiveStreams();
  const { error, list, ranked, namesKey, lead, cardHover } = live;

  return (
    <PageFrame wide>
      <Part
        id="live"
        title="active streams"
        line={LIVE_LINE}
        to="/active"
        label="all active streams"
        linkId="home-live-more"
        heading={
          <>
            active streams
            {list && (
              <span id="live-count" className={SECTION_COUNT}>
                {list.length}
              </span>
            )}
          </>
        }
      >
        <LiveWall live={live} />
      </Part>
      <HoverPreviews names={namesKey} playing={lead} />
      {!error && <Groups />}
      {ranked && <Followed streams={ranked} playing={lead} cardHover={cardHover} />}
      {!error && <RecentlyOffline liveKey={list ? namesKey : null} />}
    </PageFrame>
  );
}
