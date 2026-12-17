import { RiArrowRightSLine, RiCompass3Line, RiUserLine } from '@remixicon/react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { liveCount } from '@/app/home/arrange';
import { ROW_H } from '@/app/home/fit-rows';
import { groupBanner, groupWords, messageOf, type TrendingGroup } from '@/infra/api';
import { groupPath } from '@/infra/group-slugs';
import { useIsMobile } from '@/infra/mobile';
import { buttonClassName } from '@/shared-components/Button';
import { GroupMark } from '@/shared-components/GroupMark';
import { homeGroups } from '@/infra/atoms/home-atoms';
import { PageFrame } from '@/shared-components/PageFrame';
import { OFFLINE_LINE, SECTION_TITLE } from '@/shared-components/section';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';
import { compactCount } from '@/utils/count';
import { SiteNews } from '@/app/home/boards-feed';
import { Bulletin } from '@/app/home/bulletin';
import { BoardCats, HomeStats } from '@/app/home/side';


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
  titleControl,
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
  titleControl?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} data-title={title} className={className}>
      <h2 className="sticky top-[var(--banner-h,0px)] z-30 flex h-16 w-fit items-center gap-2 max-md:static">
        {titleControl ? (
          titleControl
        ) : to && label ? (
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


const GROUPS_COUNT_KEY = 'home:groups-count';
const GROUPS_GUESS = 6;
const GROUPS_PHONE = 6;
const GROUPS_EAGER = 8;
const GROUP_ROW =
  'group relative flex h-16 items-center gap-3 overflow-hidden md:h-full md:min-h-[56px] md:gap-3 md:pl-4 md:pr-2 rounded-card border border-primaryStroke bg-backgroundSecondary pl-4 pr-3 outline-none transition-[border-color,transform] duration-150 hover:border-primaryBlue focus-visible:border-primaryBlue active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 bubble:border-transparent bubble:hover:border-primaryBlue bubble:focus-visible:border-primaryBlue';
const GROUP_LIST = 'flex flex-col gap-2 md:grid md:min-h-0 md:flex-1 md:gap-1.5';
const MEMBER_CHIP = 'relative flex h-6 shrink-0 items-center gap-1 rounded-card bg-backgroundSecondary/85 px-2 text-xs font-semibold tabular-nums text-textSecondary';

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


function GroupRow({ server, eager }: { server: TrendingGroup; eager: boolean }) {
  const banner = groupBanner(server.name, server.banner, 'wide');
  const words = groupWords(server);
  const live = liveCount(server);
  const members = server.members === 1 ? '1 member' : `${server.members} members`;
  return (
    <li>
      <Link
        id={`home-group-row-${server.name}`}
        to={groupPath(server.name)}
        aria-label={`${words.title}, ${members}${live > 0 ? `, ${live} live` : ''}${server.mine ? ', joined' : ''}`}
        data-mine={server.mine || undefined}
        className={GROUP_ROW}
      >
        <span
          aria-hidden
          className="absolute inset-0 opacity-80 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
          style={{ backgroundColor: server.color }}
        >
          {banner && (
            <img
              src={banner.src}
              srcSet={banner.srcSet}
              sizes="(max-width: 767.98px) 100vw, 34vw"
              alt=""
              loading={eager ? 'eager' : 'lazy'}
              decoding="async"
              className="h-full w-full object-cover object-center"
            />
          )}
        </span>
        <span aria-hidden className="absolute inset-0 bg-gradient-to-r from-backgroundSecondary/85 via-backgroundSecondary/75 to-backgroundSecondary/30" />
        {server.mine && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-primaryBlue" />}
        <GroupMark name={server.name} color={server.color} icon={server.icon} className="relative h-11 w-11 rounded-avatar md:h-9 md:w-9" />
        <span aria-hidden className="relative flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-1 font-semibold text-textPrimary">
            <span className="truncate">{words.title}</span>
            {words.tag && <span className="shrink-0 font-normal text-textSecondary">#{words.tag}</span>}
          </span>
          {live > 0 && (
            <span id={`home-group-live-${server.name}`} className="flex min-w-0 items-center gap-1 text-xs font-semibold text-increase">
              <span className="h-1.5 w-1.5 shrink-0 bg-increase bubble:rounded-avatar" />
              {live} live
            </span>
          )}
        </span>
        <span aria-hidden id={`home-group-members-${server.name}`} className={MEMBER_CHIP}>
          <RiUserLine size={13} />
          {compactCount(server.members)}
        </span>
      </Link>
    </li>
  );
}

const PEOPLE_POLL_MS = 10_000;

function Groups({ rows: fit }: { rows: number }) {
  const query = useQuery({ queryKey: ['trending'], queryFn: homeGroups, refetchInterval: PEOPLE_POLL_MS });
  const phone = useIsMobile();
  const [skeletonCount] = useState(groupsSkeletonCount);
  const groups: TrendingGroup[] = useMemo(() => (query.data ? query.data.groups.filter((group) => group.public !== false) : []), [query.data]);
  const loading = !query.data && !query.error;
  const rows = groups.slice(0, phone ? GROUPS_PHONE : fit);
  const grid = phone ? undefined : { gridTemplateRows: `repeat(${fit}, minmax(${ROW_H}px, 1fr))` };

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
      title="trending groups"
      line={OFFLINE_LINE}
      heading="trending groups"
      to="/groups"
      label="all groups"
      linkId="home-groups-more"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      bodyClassName="relative min-h-0 flex-1 md:mb-0 md:flex md:flex-col md:overflow-hidden md:pb-0"
    >
      {loading && (
        <Skeleton id="home-groups-loading" className={GROUP_LIST} style={grid}>
          {Array.from({ length: phone ? Math.max(skeletonCount, 1) : fit }, (_, i) => (
            <Bone key={i} className="h-16 shrink-0 rounded-card md:h-auto md:min-h-[56px]" />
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
        <ul id="home-groups-list" aria-label="trending groups" className={GROUP_LIST} style={grid}>
          {rows.map((group, at) => (
            <GroupRow key={group.name} server={group} eager={at < GROUPS_EAGER} />
          ))}
        </ul>
      )}
      {rows.length > 0 && (
        <Link id="home-groups-all" to={{ pathname: '/groups' }} className={buttonClassName('secondary', 'mt-2 h-12 w-full md:hidden')}>
          see all groups
        </Link>
      )}
    </Part>
  );
}

export function HomePage() {
  const phone = useIsMobile();
  const [params] = useSearchParams();
  const feedB = params.get('feed') === 'b';
  const box = useRef<HTMLDivElement>(null);
  const [groupRows, setGroupRows] = useState(4);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || phone) return;
    const measure = () => {
      const list = el.clientHeight - 64;
      const rows = Math.max(1, Math.floor((list + 6) / (ROW_H + 6)));
      setGroupRows((was) => (was === rows ? was : rows));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [phone]);

  return (
    <PageFrame wide shell fit={feedB}>
      <div className={cn('flex h-auto flex-col gap-6', feedB && 'md:h-full md:min-h-0')}>
        <div id="home-top" className={cn('grid h-auto gap-6 max-md:grid-cols-1 md:min-h-0 md:grid-cols-[minmax(240px,1fr)_minmax(0,2fr)]', feedB ? 'md:h-full' : 'md:h-dvh')}>
          <div className="flex min-h-0 flex-col">
            <Part
              id="home-boards"
              title="boards"
              line={OFFLINE_LINE}
              heading="boards"
              titleControl={
                <Link id="home-boards-title" to="/board" className={cn(SECTION_TITLE, OFFLINE_LINE, 'rounded-control text-sm outline-none hover:border-textPrimary focus-visible:border-textPrimary')}>
                  boards
                </Link>
              }
              className="shrink-0"
            >
              <BoardCats />
            </Part>
            <Part id="home-stats" title="stats" line={OFFLINE_LINE} heading="stats" className="shrink-0">
              <HomeStats />
            </Part>
            <div ref={box} className="min-h-0 flex-1 overflow-hidden max-md:overflow-visible max-md:min-h-64">
              <Groups rows={phone ? 6 : groupRows} />
            </div>
          </div>
          <div className="flex h-full min-h-0 flex-col">
            <Bulletin />
            {feedB && <SiteNews />}
          </div>
        </div>
        {!feedB && <SiteNews live />}
      </div>
    </PageFrame>
  );
}
