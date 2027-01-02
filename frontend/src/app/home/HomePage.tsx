import { RiArrowRightSLine, RiCompass3Line, RiUserLine } from '@remixicon/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router-dom';

import { fitRows, rowHeight, TIGHT_BELOW } from '@/app/home/fit-rows';
import { groupBanner, groupWords, type TrendingGroup } from '@/infra/api';
import { groupPath } from '@/infra/group-slugs';
import { dropWords } from '@/infra/kept-words';
import { useIsMobile } from '@/infra/mobile';
import { Button, buttonClassName } from '@/shared-components/Button';
import { GroupMark } from '@/shared-components/GroupMark';
import { KeptImage } from '@/shared-components/KeptImage';
import { useTrending } from '@/infra/atoms/home-atoms';
import { PageFrame } from '@/shared-components/PageFrame';
import { usePlainPicture } from '@/shared-components/PlainPicture';
import { NEW_LINE, SECTION_TITLE } from '@/shared-components/section';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import { WindowKeeper } from '@/shared-components/WindowKeeper';
import { cn } from '@/utils/cn';
import { compactCount } from '@/utils/count';
import { SiteNews } from '@/app/home/boards-feed';
import { Bulletin } from '@/app/home/bulletin';
import { useHeldFeed } from '@/app/home/feed-hold';
import { FeedTabKeeper } from '@/app/home/feed-tabs';
import { NewsWhenOpen } from '@/app/home/news-open';
import { PhoneHome } from '@/app/home/PhoneHome';
import { ThreadTabs, ThreadTiles } from '@/app/home/recent';
import { BoardCats } from '@/app/home/side';


const TITLE_LINK =
  'group/title outline-none hover:border-textPrimary focus-visible:border-textPrimary bubble:hover:bg-secondaryStroke bubble:focus-visible:bg-secondaryStroke';
const TITLE_ARROW =
  'shrink-0 self-center text-textTertiary group-hover/title:text-textPrimary group-focus-visible/title:text-textPrimary';

function Part({
  id,
  title,
  named,
  wide,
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
  named?: string;
  wide?: boolean;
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
    <section id={id} aria-label={named} aria-labelledby={named ? undefined : `${id}-title`} data-title={title} className={className}>
      <h2 className={cn('sticky top-0 z-30 flex h-12 w-fit bubble:h-14 bubble:pt-2 items-center gap-2 max-md:static', wide && 'w-full')}>
        {titleControl ? (
          titleControl
        ) : to && label ? (
          <Tooltip content={label}>
            <Link id={linkId} to={to} className={cn(SECTION_TITLE, line, 'text-sm', TITLE_LINK)}>
              <span id={`${id}-title`} className="flex items-baseline gap-2">
                {heading}
              </span>
              <RiArrowRightSLine aria-hidden size={14} className={TITLE_ARROW} />
            </Link>
          </Tooltip>
        ) : (
          <span id={`${id}-title`} className={cn(SECTION_TITLE, line, 'text-sm')}>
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
  'group relative flex h-16 items-center gap-3 overflow-hidden md:h-full rounded-card border border-primaryStroke bg-backgroundSecondary pl-4 pr-3 outline-none hover:border-primaryBlue focus-visible:border-primaryBlue bubble:border-transparent bubble:hover:border-primaryBlue bubble:focus-visible:border-primaryBlue';
const GROUP_ROW_WIDE = 'md:min-h-[56px] md:gap-3 md:pl-4 md:pr-2';
const GROUP_ROW_TIGHT = 'md:min-h-[44px] md:gap-2 md:pl-3 md:pr-1.5';
const GROUP_LIST = 'flex flex-col gap-2 md:grid md:grid-cols-1 md:min-h-0 md:flex-1 md:gap-1.5';
const MEMBER_CHIP = 'relative flex h-6 shrink-0 items-center gap-1 rounded-card bg-backgroundSecondary/85 px-2 text-xs font-semibold tabular-nums text-textSecondary';
const MEMBER_CHIP_TIGHT = 'md:h-5 md:gap-0.5 md:px-1.5 md:text-[0.6875rem]';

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


function GroupRow({ server, eager, tight }: { server: TrendingGroup; eager: boolean; tight: boolean }) {
  const banner = groupBanner(server.name, server.banner, 'wide');
  const picture = usePlainPicture(banner && banner.src);
  const words = groupWords(server);
  const members = server.members === 1 ? '1 member' : `${server.members} members`;
  return (
    <li>
      <Link
        id={`home-group-row-${server.name}`}
        to={groupPath(server.name)}
        aria-label={`${words.title}, ${members}${server.mine ? ', joined' : ''}`}
        data-mine={server.mine || undefined}
        className={cn(GROUP_ROW, tight ? GROUP_ROW_TIGHT : GROUP_ROW_WIDE)}
      >
        <span
          aria-hidden
          className="absolute inset-0 opacity-80 group-hover:opacity-100 group-focus-visible:opacity-100"
          style={{ backgroundColor: server.color }}
        >
          {banner && (
            <KeptImage
              key={picture.round}
              src={banner.src}
              srcSet={banner.srcSet}
              sizes="(max-width: 767.98px) 100vw, 34vw"
              eager={eager || picture.back}
              home
              onError={picture.onLost}
              className="object-center"
            />
          )}
          {picture.waiting}
        </span>
        <span aria-hidden className="absolute inset-0 bg-gradient-to-r from-backgroundSecondary/85 via-backgroundSecondary/75 to-backgroundSecondary/30" />
        {server.mine && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-primaryBlue" />}
        <GroupMark name={server.name} color={server.color} icon={server.icon} className={cn('relative h-11 w-11 rounded-avatar', tight ? 'md:h-7 md:w-7' : 'md:h-9 md:w-9')} />
        <span aria-hidden className="relative flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cn('flex min-w-0 items-baseline gap-1 font-semibold text-textPrimary', tight && 'md:text-base')}>
            <span className="truncate">{words.title}</span>
            {words.tag && <span className={cn('shrink-0 font-normal text-textSecondary', tight && 'md:max-w-[calc(100%-2.5rem)] md:truncate md:text-sm')}>#{words.tag}</span>}
          </span>
        </span>
        <span aria-hidden id={`home-group-members-${server.name}`} className={cn(MEMBER_CHIP, tight && MEMBER_CHIP_TIGHT)}>
          <RiUserLine size={tight ? 11 : 13} />
          {compactCount(server.members)}
        </span>
      </Link>
    </li>
  );
}

function Groups({ rows: fit, tight }: { rows: number; tight: boolean }) {
  const { data, failed, asking, retry } = useTrending();
  const phone = useIsMobile();
  const [skeletonCount] = useState(groupsSkeletonCount);
  const failedHeight = Math.max(skeletonCount, 1) * 72 - 8;
  const inline = phone && failedHeight < 160;
  const groups: TrendingGroup[] = useMemo(() => (data ? data.groups.filter((group) => group.public !== false) : []), [data]);
  const loading = !data && !failed;
  const rows = groups.slice(0, phone ? GROUPS_PHONE : fit);
  const grid = phone ? undefined : { gridTemplateRows: `repeat(${fit}, minmax(${rowHeight(tight)}px, 1fr))` };

  useEffect(() => {
    if (!data) return;
    try {
      localStorage.setItem(GROUPS_COUNT_KEY, String(groups.length));
    } catch {
      return;
    }
  }, [data, groups.length]);

  return (
    <Part
      id="home-groups"
      title="trending groups"
      line={NEW_LINE}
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
            <Bone key={i} className={cn('h-16 shrink-0 rounded-card md:h-auto', tight ? 'md:min-h-[44px]' : 'md:min-h-[56px]')} />
          ))}
        </Skeleton>
      )}
      {failed && (
        <div
          id="home-groups-failed"
          aria-live="polite"
          className={cn(
            'flex items-center justify-center gap-3 rounded-card border border-dashed border-secondaryStroke px-6 text-center md:absolute md:inset-x-0 md:bottom-2 md:top-0',
            inline ? 'flex-row' : 'flex-col'
          )}
          style={phone ? { height: failedHeight } : undefined}
        >
          {!inline && <RiCompass3Line aria-hidden size={32} className="text-textTertiary" />}
          <p className="text-textSecondary">groups did not load</p>
          <Button size="sm" className={inline ? undefined : 'mt-2'} disabled={asking} onClick={retry}>
            try again
          </Button>
        </div>
      )}
      {data && groups.length === 0 && (
        <div
          id="home-groups-empty"
          aria-live="polite"
          className="flex flex-col items-center justify-center gap-3 rounded-card border border-dashed border-secondaryStroke px-6 text-center max-md:h-64 md:absolute md:inset-x-0 md:bottom-2 md:top-0"
        >
          <RiCompass3Line aria-hidden size={32} className="text-textTertiary" />
          <p className="text-textSecondary">no groups yet</p>
          <Link id="home-groups-make" to={{ pathname: '/groups' }} state={{ make: true }} data-brings="make" className={buttonClassName('primary', 'mt-2')}>
            create group
          </Link>
        </div>
      )}
      {rows.length > 0 && (
        <ul id="home-groups-list" aria-label="trending groups" className={GROUP_LIST} style={grid}>
          {rows.map((group, at) => (
            <GroupRow key={group.name} server={group} eager={at < GROUPS_EAGER} tight={tight} />
          ))}
        </ul>
      )}
    </Part>
  );
}

function Recent() {
  return (
    <Part id="home-recent" title="recent" named="your threads" wide line={NEW_LINE} heading={null} titleControl={<ThreadTabs />} className="shrink-0" bodyClassName="pb-3">
      <ThreadTiles />
    </Part>
  );
}

dropWords('home-groups');

export function HomePage() {
  const phone = useIsMobile();
  useHeldFeed();
  return (
    <>
      <WindowKeeper>
        <FeedTabKeeper>{phone ? <PhoneHome /> : <WideHome />}</FeedTabKeeper>
      </WindowKeeper>
      <NewsWhenOpen />
    </>
  );
}

function WideHome() {
  const box = useRef<HTMLDivElement>(null);
  const [groupRows, setGroupRows] = useState(4);
  const [tight, setTight] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const narrow = el.clientWidth < TIGHT_BELOW;
      setTight(narrow);
      setGroupRows(fitRows(el.clientHeight - (el.querySelector('h2')?.offsetHeight ?? 0), narrow));
    };
    measure();
    const watch = new ResizeObserver(() => flushSync(measure));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  return (
    <PageFrame wide shell fit fitMin="md:min-h-[40rem]">
      <div id="home-top" className="grid h-auto gap-6 max-md:grid-cols-1 md:h-full md:min-h-0 md:grid-cols-[minmax(240px,1fr)_minmax(0,2fr)]">
          <div className="flex min-h-0 flex-col">
            <Part
              id="home-boards"
              title="boards"
              line={NEW_LINE}
              heading="boards"
              titleControl={
                <Link id="home-boards-title" to="/board" className={cn(SECTION_TITLE, NEW_LINE, 'rounded-control text-sm outline-none hover:border-textPrimary focus-visible:border-textPrimary')}>
                  boards
                </Link>
              }
              className="shrink-0"
              bodyClassName="pb-3"
            >
              <BoardCats />
            </Part>
            <Recent />
            <div ref={box} className="min-h-0 flex-1 overflow-hidden max-md:overflow-visible">
              <Groups rows={groupRows} tight={tight} />
            </div>
          </div>
          <div className="flex min-h-0 flex-col gap-6 md:h-full">
            <Bulletin />
            <SiteNews />
          </div>
        </div>
    </PageFrame>
  );
}
