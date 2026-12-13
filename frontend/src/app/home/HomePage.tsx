import { RiArrowRightSLine, RiCompass3Line, RiTimeLine, RiUserLine } from '@remixicon/react';
import { useQuery } from '@tanstack/react-query';
import { useAtomValue } from 'jotai';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { CARD_LINK } from '@/app/home/cards';
import { Card, hoverOf, HoverPreviews, useCardHover } from '@/app/home/live-cards';
import { liveCount, sortGroups } from '@/app/home/arrange';
import { api, groupBanner, groupWords, messageOf, type LiveStream, type Recent, type Server } from '@/infra/api';
import { groupPath } from '@/infra/group-slugs';
import { useIsMobile } from '@/infra/mobile';
import { buttonClassName } from '@/shared-components/Button';
import { GroupMark } from '@/shared-components/GroupMark';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { followingAtom, followingNamesAtom } from '@/infra/atoms/follow-atoms';
import { homeGroups, homeNowAtom } from '@/infra/atoms/home-atoms';
import { Face as PersonFace } from '@/shared-components/Face';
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
import { LiveColumn, useLiveStreams } from '@/app/home/LiveWall';

const PEOPLE_POLL_MS = 10_000;
const PEEK_MS = 200;

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-4';
const RECENT_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3';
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
  className,
  bodyClassName,
  children
}: {
  id: string;
  title: string;
  line: string;
  heading: ReactNode;
  to?: string;
  label?: string;
  linkId?: string;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} data-title={title} className={className}>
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
      <div className={cn('pb-6', bodyClassName)}>{children}</div>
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

const GROUPS_COUNT_KEY = 'home:groups-count';
const GROUPS_GUESS = 6;
const GROUPS_PHONE = 6;
const GROUPS_EAGER = 8;
const GROUP_ROW =
  'group relative flex h-16 items-center gap-3 overflow-hidden md:h-[52px] md:gap-2.5 md:px-2.5 rounded-card border border-primaryStroke bg-backgroundSecondary px-3 outline-none transition-[border-color,transform] duration-150 hover:border-primaryBlue focus-visible:border-primaryBlue active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 bubble:border-transparent bubble:hover:border-primaryBlue bubble:focus-visible:border-primaryBlue';
const GROUP_LIST = 'flex flex-col gap-2 md:absolute md:gap-1.5 md:inset-0 md:overflow-y-auto';

function groupsSkeletonCount(): number {
  try {
    const raw = localStorage.getItem(GROUPS_COUNT_KEY);
    if (raw !== null) {
      const n = parseInt(raw, 10);
      if (Number.isFinite(n) && n >= 0) return Math.min(n, GROUPS_PHONE);
    }
  } catch {
    return GROUPS_GUESS;
  }
  return GROUPS_GUESS;
}

function GroupRow({ server, eager }: { server: Server; eager: boolean }) {
  const banner = groupBanner(server.name, server.banner, 'wide');
  const words = groupWords(server);
  const live = liveCount(server);
  return (
    <li>
      <Link id={`home-group-row-${server.name}`} to={groupPath(server.name)} className={GROUP_ROW}>
        <span
          aria-hidden
          className="absolute inset-0 opacity-80 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
          style={{ backgroundColor: server.color }}
        >
          {banner && (
            <img
              src={banner.src}
              srcSet={banner.srcSet}
              sizes="(max-width: 767.98px) 100vw, 40vw"
              alt=""
              loading={eager ? 'eager' : 'lazy'}
              decoding="async"
              className="h-full w-full object-cover"
            />
          )}
        </span>
        <span aria-hidden className="absolute inset-0 bg-gradient-to-r from-backgroundSecondary/85 via-backgroundSecondary/75 to-backgroundSecondary/30" />
        <GroupMark name={server.name} color={server.color} icon={server.icon} className="relative h-11 w-11 rounded-avatar md:h-9 md:w-9" />
        <span className="relative flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-1 font-semibold text-textPrimary">
            <span className="truncate">{words.title}</span>
            {words.tag && <span className="shrink-0 font-normal text-textSecondary">#{words.tag}</span>}
          </span>
          <span className="flex min-w-0 items-center gap-2 text-xs text-textSecondary">
            {live > 0 && (
              <span id={`home-group-live-${server.name}`} className="flex shrink-0 items-center gap-1 font-semibold text-increase">
                <span aria-hidden className="h-1.5 w-1.5 bg-increase bubble:rounded-avatar" />
                {live} live
              </span>
            )}
            <span className="flex min-w-0 items-center gap-1 truncate tabular-nums">
              <RiUserLine aria-hidden size={12} className="shrink-0" />
              {server.public === false ? 'private · ' : ''}
              {compactCount(server.members)} {server.members === 1 ? 'member' : 'members'}
            </span>
          </span>
        </span>
        <RiArrowRightSLine
          aria-hidden
          size={18}
          className="relative shrink-0 text-textTertiary transition-colors duration-150 group-hover:text-textPrimary md:max-[1099.98px]:hidden"
        />
      </Link>
    </li>
  );
}

function Groups() {
  const query = useQuery({ queryKey: ['explore'], queryFn: homeGroups, refetchInterval: PEOPLE_POLL_MS });
  const phone = useIsMobile();
  const [skeletonCount] = useState(groupsSkeletonCount);
  const groups: Server[] = useMemo(() => {
    if (!query.data) return [];
    const shown = (group: Server) => group.mine || group.public !== false;
    return [...sortGroups(query.data.yours.filter(shown), 'members'), ...sortGroups(query.data.discover.filter(shown), 'members')];
  }, [query.data]);
  const loading = !query.data && !query.error;
  const rows = phone ? groups.slice(0, GROUPS_PHONE) : groups;

  useEffect(() => {
    if (!query.data) return;
    try {
      localStorage.setItem(GROUPS_COUNT_KEY, String(groups.length));
    } catch {
      return;
    }
  }, [query.data, groups.length]);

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
      className="flex min-w-0 flex-col"
      bodyClassName="relative min-h-0 flex-1 md:mb-6 md:pb-0"
    >
      {loading && (
        <Skeleton id="home-groups-loading" className={GROUP_LIST}>
          {Array.from({ length: phone ? Math.max(skeletonCount, 1) : GROUPS_EAGER }, (_, i) => (
            <Bone key={i} className="h-16 shrink-0 rounded-card md:h-[52px]" />
          ))}
        </Skeleton>
      )}
      {query.error && <p className="text-textSecondary">{messageOf(query.error)}</p>}
      {query.data && groups.length === 0 && (
        <div
          id="home-groups-empty"
          aria-live="polite"
          className="flex flex-col items-center justify-center gap-3 rounded-card border border-dashed border-secondaryStroke px-6 text-center max-md:h-64 md:absolute md:inset-0"
        >
          <RiCompass3Line aria-hidden size={32} className="text-textTertiary" />
          <p className="text-textSecondary">no groups yet</p>
          <Link id="home-groups-make" to={{ pathname: '/groups' }} state={{ make: true }} className={buttonClassName('primary', 'mt-2')}>
            make a group
          </Link>
        </div>
      )}
      {rows.length > 0 && (
        <ul id="home-groups-list" aria-label="groups" className={GROUP_LIST}>
          {rows.map((group, at) => (
            <GroupRow key={group.name} server={group} eager={at < GROUPS_EAGER} />
          ))}
        </ul>
      )}
    </Part>
  );
}

export function HomePage() {
  const live = useLiveStreams();
  const { error, list, ranked, namesKey, lead, cardHover } = live;

  return (
    <PageFrame wide>
      <div
        id="home-top"
        className="grid gap-6 max-md:grid-cols-1 max-md:gap-0 md:h-[clamp(520px,calc(100dvh-var(--banner-h,0px)),1200px)] md:grid-cols-[7fr_3fr] min-[1100px]:grid-cols-[2fr_1fr]"
      >
        <Part
          id="live"
          title="active streams"
          line={LIVE_LINE}
          to="/active"
          label="all active streams"
          linkId="home-live-more"
          className="flex min-w-0 flex-col"
          bodyClassName="min-h-0 flex-1"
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
          <LiveColumn live={live} />
        </Part>
        {!error && <Groups />}
      </div>
      <HoverPreviews names={namesKey} playing={lead} />
      {ranked && <Followed streams={ranked} playing={lead} cardHover={cardHover} />}
      {!error && <RecentlyOffline liveKey={list ? namesKey : null} />}
    </PageFrame>
  );
}
