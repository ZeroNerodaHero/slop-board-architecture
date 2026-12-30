import { RiAddLine, RiArrowRightLine, RiGroupLine, RiHashtag, RiSortAsc, RiSortDesc, RiStarFill, RiVolumeUpLine, type RemixiconComponentType } from '@remixicon/react';
import { useQuery } from '@tanstack/react-query';
import { useAtomValue, useSetAtom } from 'jotai';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { createAs, privateOwned, shownSections } from '@/app/explore/empty-states';
import { EmptyBand } from '@/app/explore/EmptyBand';
import { featuredGroup, GROUP_SORTS, type GroupSort, sortGroups } from '@/app/home/arrange';
import { api, groupBanner, groupMatches, groupWords, mayDiscover, mayMakeGroup, messageOf, type SearchHit, type Server } from '@/infra/api';
import { meAtom, onAccountLeft, openAuthDialog, sameAccount, viewerSure } from '@/infra/atoms/auth-atoms';
import { exploreQuery, isOwnExplore, isVisitorExplore, joinErrorAtom, joinGroup } from '@/infra/atoms/groups-atoms';
import { Button, buttonClassName } from '@/shared-components/Button';
import { Carousel } from '@/shared-components/Carousel';
import { GroupMark } from '@/shared-components/GroupMark';
import { BuryWall } from '@/shared-components/bury-wall';
import { GROUP_SQUARE_BOX, GroupSquare } from '@/shared-components/GroupSquare';
import { MakeGroupDialog } from '@/shared-components/MakeGroupDialog';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { PageFrame } from '@/shared-components/PageFrame';
import { PersonRow } from '@/shared-components/PersonRow';
import { PlainPicture } from '@/shared-components/PlainPicture';
import { SearchInput } from '@/shared-components/SearchInput';
import { Bone, Skeleton } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import { useWindowUp } from '@/shared-components/window-hold';
import { cn } from '@/utils/cn';
import { compactCount } from '@/utils/count';
import { useTabTitle } from '@/infra/use-tab-title';
import { useFirstLoad } from '@/infra/first-load';
import { groupPath } from '@/infra/group-slugs';
import { useKeptWords } from '@/infra/kept-words';
import { useIsMobile } from '@/infra/mobile';
import { samePage } from '@/infra/same-page';
import { olderThanOrRegrouped } from '@/infra/tab-return';
import { signPieces } from '@/shared-components/direction-marks';

const SQUARES = 'grid grid-cols-[repeat(auto-fill,minmax(156px,1fr))] gap-3 max-md:grid-cols-2';
const SUB_TITLE = 'flex min-w-0 items-baseline gap-2 font-semibold text-textSecondary';
const SUB_COUNT = 'font-normal text-textTertiary';
const SORT_ICON: Record<GroupSort, RemixiconComponentType> = { members: RiGroupLine, recent: RiSortDesc, oldest: RiSortAsc };
const SORT_BUTTON = 'h-8 w-8 shrink-0 p-0 text-textSecondary hover:text-textPrimary max-md:h-10 max-md:w-10';
const GROUP_ROW = '[&>li]:w-[168px] max-md:[&>li]:w-[136px]';
const PILL = 'relative flex items-center gap-1.5 rounded-control border border-white/10 bg-black/70 px-2 py-0.5 text-sm font-semibold text-white backdrop-blur-sm';
const SQUARES_GUESS = 6;
const FEATURED_CHANNELS = 3;
const FEATURED_CHANNELS_PHONE = 2;

export function ExplorePage() {
  useTabTitle('groups');
  const query = useQuery({ ...exploreQuery, enabled: viewerSure, refetchOnWindowFocus: olderThanOrRegrouped(10_000) });
  const { failure } = useFirstLoad(exploreQuery.queryKey, query.refetch);
  const error = failure ?? query.error;
  const data = query.data && (isOwnExplore(query.data) || isVisitorExplore(query.data)) ? query.data : undefined;
  const me = useAtomValue(meAtom);
  const [text, setText] = useKeptWords('groups', useIsMobile());
  const [making, setMaking] = useState<string | null>(null);
  const [q, setQ] = useState(() => text.trim().toLowerCase());
  const [sort, setSort] = useState<GroupSort>('members');
  const [people, setPeople] = useState<SearchHit[] | null>(q ? null : []);
  const joinError = useAtomValue(joinErrorAtom);
  const setJoinError = useSetAtom(joinErrorAtom);
  const here = useWindowUp();

  useEffect(() => () => setJoinError(''), [setJoinError]);

  useEffect(() => {
    const t = window.setTimeout(() => setQ(text.trim().toLowerCase()), 200);
    return () => window.clearTimeout(t);
  }, [text]);

  const clearSearch = useCallback(() => {
    setText('');
    setQ('');
  }, [setText]);

  const [searched, setSearched] = useState(q);
  if (searched !== q) {
    setSearched(q);
    setPeople(q ? null : []);
  }

  useEffect(() => {
    if (!q) return;
    let gone = false;
    api
      .search(q)
      .then((hits) => {
        if (!gone) setPeople(hits);
      })
      .catch(() => {
        if (!gone) setPeople([]);
      });
    return () => {
      gone = true;
    };
  }, [q]);
  const shownGroups = data ? [...data.yours, ...data.discover].filter((server) => server.mine || mayDiscover(server)) : [];
  const featured = featuredGroup(shownGroups);
  const yours = sortGroups(
    (data?.yours ?? []).filter((server) => groupMatches(server, q)),
    sort
  );
  const listed = sortGroups(
    (data?.discover ?? []).filter((server) => mayDiscover(server) && groupMatches(server, q)),
    sort
  );
  const canMake = !!me && !!data && mayMakeGroup(data);
  const owned = data ? data.yours.filter((server) => server.owner === true).length : 0;
  const cap = data?.groups_per_owner ?? 1;
  const shown = shownSections({ q, people: people === null ? null : people.length, yours: yours.length, discover: listed.length });
  const create = createAs(me, canMake);
  const location = useLocation();
  const navigate = useNavigate();
  const [spent, setSpent] = useState<string | null>(null);
  const askedToMake = (location.state as { make?: boolean } | null)?.make === true;
  const wantsMake = askedToMake && spent !== location.key;
  useLayoutEffect(
    () =>
      onAccountLeft(() => {
        clearSearch();
        setMaking(null);
        setSpent(location.key);
      }),
    [clearSearch, location.key]
  );

  const wished = wantsMake && canMake ? me : null;
  const [granted, setGranted] = useState<string | null>(null);
  if (wished && granted !== wished) setGranted(wished);
  if (!wantsMake && granted) setGranted(null);
  const opened = wantsMake && !!me && granted === me;

  const makeName = making ?? (wished || opened ? '' : null);
  const closeMake = () => {
    setMaking(null);
    if (wantsMake) void navigate('.', { replace: true, state: null });
  };

  useEffect(() => {
    if (!wantsMake || !data || me) return;
    openAuthDialog('login');
    void navigate('.', { replace: true, state: null });
  }, [wantsMake, me, data, navigate]);

  const turnedDown = wantsMake && !!me && !opened && !!data && !canMake && query.isFetchedAfterMount && !query.isFetching;
  useEffect(() => {
    if (!(turnedDown || (askedToMake && !wantsMake)) || (window.history.state as { key?: string } | null)?.key !== location.key) return;
    void navigate('.', { replace: true, state: null });
  }, [turnedDown, askedToMake, wantsMake, location.key, navigate]);
  const ownPrivate = data ? privateOwned(data.yours) : null;
  const findOne = () => {
    if (listed.length > 0) document.getElementById('public')?.scrollIntoView({ block: 'start' });
    else document.getElementById('groups-search')?.focus();
  };
  const createButton = (id: string, label: string, name: string, variant: 'primary' | 'secondary') =>
    create && (
      <Button id={id} size="sm" variant={variant} className="gap-1.5" onClick={create === 'make' ? () => setMaking(name) : () => openAuthDialog('login')}>
        <RiAddLine aria-hidden size={16} />
        {create === 'make' ? label : 'log in to create'}
      </Button>
    );

  const page = (
    <PageFrame wide section="offline" titleId="groups-title" title="groups">
      {!data && !error && <Bone className="mb-4 h-[300px] w-full rounded-card max-md:h-[280px]" />}
      {featured && !q && <FeaturedGroup group={featured} />}
      <TextNotice id="groups-join-error" text={joinError} onClose={() => setJoinError('')} />
      <div className="mb-8 flex flex-wrap items-center gap-2">
        <SearchInput
          id="groups-search"
          label="search groups and people"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onClear={() => setText('')}
          maxLength={100}
          autoComplete="off"
          className="flex-1 basis-60 max-md:basis-0"
        />
        <div role="group" aria-label="sort groups" className="flex shrink-0 gap-1">
          {GROUP_SORTS.map((option) => {
            const Icon = SORT_ICON[option.id];
            return (
              <Tooltip key={option.id} content={option.label}>
                <Button
                  id={`groups-sort-${option.id}`}
                  aria-label={option.label}
                  aria-pressed={sort === option.id}
                  className={cn(SORT_BUTTON, sort === option.id && 'border-primaryBlue text-primaryBlue hover:text-primaryBlue')}
                  onClick={() => setSort(option.id)}
                >
                  <Icon aria-hidden size={16} />
                </Button>
              </Tooltip>
            );
          })}
        </div>
      </div>
      {error && (
        <p className="rounded-card border border-decrease/40 bg-decrease/10 px-5 py-4 text-textSecondary" aria-live="polite">
          {messageOf(error)}
        </p>
      )}
      {!data && !error && (
        <Skeleton id="groups-loading" className="flex flex-col gap-10">
          {['your groups', 'discover'].map((title) => (
            <section key={title}>
              <h2 className={cn(SUB_TITLE, 'mb-2.5')}>{title}</h2>
              <SquaresRow pulse />
            </section>
          ))}
        </Skeleton>
      )}
      {shown.miss && (
        <EmptyBand
          id="groups-miss"
          line={
            <>
              nothing for <span className="text-primaryBlue">&quot;{q}&quot;</span>
            </>
          }
        >
          {createButton('groups-miss-create', `create ${q}`, q, 'primary')}
          <Button id="groups-miss-clear" size="sm" onClick={clearSearch}>
            clear search
          </Button>
        </EmptyBand>
      )}
      {shown.people && (
        <section id="people" aria-label="people" className="mb-10">
          <h2 className={cn(SUB_TITLE, 'mb-2.5')}>people</h2>
          {people === null ? (
            <p className="text-textSecondary">looking</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {people.map((hit) => (
                <li key={hit.name}>
                  <PersonRow
                    id={`person-${hit.name}`}
                    name={hit.name}
                    verified={hit.verified}
                    oauthVerified={hit.oauth_verified}
                    avatar={hit.avatar}
                    presence={hit.presence}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {data && (
        <div id="groups" className="flex flex-col gap-8">
          {shown.yours && (
            <section id="yours" aria-label="your groups">
              {yours.length === 0 ? (
                <>
                  <h3 className={cn(SUB_TITLE, 'mb-2.5 flex min-h-8 items-center')}>
                    your groups<span className={SUB_COUNT}>0</span>
                  </h3>
                  <EmptyBand id="yours-empty" line="no groups yet">
                    {createButton('groups-empty-create', 'create group', '', 'primary')}
                    <Button id="groups-empty-find" size="sm" onClick={findOne}>
                      find one
                    </Button>
                  </EmptyBand>
                </>
              ) : (
                <Carousel
                  id="yours-row"
                  label="your groups"
                  title={
                    <>
                      your groups<span className={SUB_COUNT}>{yours.length}</span>
                    </>
                  }
                  trackClassName={GROUP_ROW}
                >
                  {!q && me !== undefined && (
                    <li>
                      <MakeTile signedIn={me !== null} canMake={canMake} owned={owned} cap={cap} onMake={() => setMaking('')} />
                    </li>
                  )}
                  {yours.map((server) => (
                    <GroupSquare key={server.name} server={server} id={`server-open-${server.name}`} star={!!me} />
                  ))}
                </Carousel>
              )}
            </section>
          )}
          {shown.discover && (
            <Section
              id="public"
              title="discover"
              servers={listed}
              empty={
                <EmptyBand id="public-empty" line="nothing public yet">
                  {ownPrivate ? (
                    <Link id="public-empty-public" to={`${groupPath(ownPrivate)}?manage`} className={buttonClassName('secondary', 'gap-1.5', 'sm')}>
                      <RiAddLine aria-hidden size={16} />
                      make one public
                    </Link>
                  ) : (
                    createButton('public-empty-create', 'create group', '', 'secondary')
                  )}
                </EmptyBand>
              }
            />
          )}
        </div>
      )}
    </PageFrame>
  );
  return (
    <>
      {page}
      {makeName !== null && <MakeGroupDialog initialName={makeName} onClose={closeMake} onLateError={(text) => here.current && setJoinError(text)} />}
    </>
  );
}

function FeaturedGroup({ group }: { group: Server }) {
  const me = useAtomValue(meAtom);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const words = groupWords(group);
  const banner = groupBanner(group.name, group.banner, 'wide');
  const channels = group.channels.slice(0, FEATURED_CHANNELS);
  const more = group.channels.length - FEATURED_CHANNELS;
  const morePhone = group.channels.length - FEATURED_CHANNELS_PHONE;

  async function join() {
    if (me === null) {
      openAuthDialog('login');
      return;
    }
    if (!me || busy) return;
    const here = samePage();
    const same = sameAccount();
    setBusy(true);
    const joined = await joinGroup(group.name, group.title);
    setBusy(false);
    if (joined && same() && here()) navigate(groupPath(group.name));
  }

  return (
    <article
      id="featured-group"
      data-group={group.name}
      aria-labelledby="featured-group-title"
      className="group/featured relative isolate mb-4 grid overflow-hidden rounded-card border border-primaryStroke bg-clip-padding bubble:border-transparent md:min-h-[300px] has-[>a:focus-visible]:outline has-[>a:focus-visible]:outline-2 has-[>a:focus-visible]:outline-offset-2 has-[>a:focus-visible]:outline-primaryBlue"
      style={{ backgroundColor: group.color }}
    >
      <span aria-hidden className="absolute inset-0">
        {banner ? (
          <PlainPicture
            src={banner.src}
            srcSet={banner.srcSet}
            sizes="100vw"
            decoding="async"
            className="h-full w-full object-cover opacity-40 transition-opacity duration-150 group-has-[>a:hover]/featured:opacity-50"
          />
        ) : (
          <BuryWall
            color={group.color}
            seed={group.name}
            className="block h-full w-full opacity-40 transition-opacity duration-150 group-has-[>a:hover]/featured:opacity-50"
          />
        )}
        <span className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/40 to-black/60 transition-opacity duration-150 group-has-[>a:hover]/featured:opacity-80" />
      </span>
      <Link id="featured-open" to={groupPath(group.name)} aria-label={`open ${words.title}`} className="absolute inset-0 outline-none" />
      <span
        id="featured-chip"
        className="pointer-events-none absolute right-3 top-3 z-10 flex items-center gap-1 rounded-control border border-black/15 bg-amber-400 px-2 py-0.5 text-[13px] font-semibold text-neutral-900 md:right-4 md:top-4"
      >
        <RiStarFill aria-hidden size={14} className="shrink-0" />
        featured group
      </span>
      <div className="pointer-events-none relative flex min-w-0 flex-col justify-end px-7 pb-6 pt-16 text-white max-md:min-h-[280px] max-md:px-5 max-md:pb-5">
        <GroupMark
          name={group.name}
          color={group.color}
          icon={group.icon}
          className="mb-3.5 h-24 w-24 rounded-avatar border-[3px] border-black/40 text-3xl max-md:h-20 max-md:w-20"
        />
        <h2 id="featured-group-title" className="flex min-w-0 items-baseline gap-2 text-[32px] font-bold leading-tight max-md:text-[26px]">
          <span className="truncate underline decoration-transparent decoration-2 underline-offset-4 transition-[text-decoration-color] duration-150 group-has-[>a:hover]/featured:decoration-current group-has-[>a:focus-visible]/featured:decoration-current">
            {words.title}
          </span>
          {words.tag && <span className="shrink-0 text-[22px] font-normal text-white/60">#{words.tag}</span>}
        </h2>
        {group.about && <p className="mt-1.5 line-clamp-2 max-w-xl text-[15px] text-white/80 [overflow-wrap:anywhere]">{signPieces(group.about)}</p>}
        <div className={cn('mt-3 flex flex-wrap gap-2', group.mine ? 'max-md:pr-8' : 'max-md:pr-28', 'md:pr-36')}>
          <span className={cn(PILL, 'tabular-nums')}>
            {compactCount(group.members)} {group.members === 1 ? 'member' : 'members'}
          </span>
          {channels.length > 0 && (
            <span id="featured-channels" className="contents">
              {channels.map((channel, i) => (
                <span key={channel.name} className={cn(PILL, 'max-w-full', i >= FEATURED_CHANNELS_PHONE && 'max-md:hidden')}>
                  {channel.kind === 'voice' ? <RiVolumeUpLine aria-hidden size={14} className="shrink-0" /> : <RiHashtag aria-hidden size={14} className="shrink-0" />}
                  <span className="max-w-[160px] truncate">{channel.name}</span>
                </span>
              ))}
              {more > 0 && <span className={cn(PILL, 'tabular-nums max-md:hidden')}>+{more} more</span>}
              {morePhone > 0 && <span className={cn(PILL, 'tabular-nums md:hidden')}>+{morePhone}</span>}
            </span>
          )}
        </div>
      </div>
      <div className="pointer-events-none absolute bottom-[19px] right-4 z-10 flex items-center gap-2 max-md:bottom-[15px] max-md:right-3">
        {!group.mine && (
          <Button
            id="featured-join"
            variant="primary"
            disabled={busy}
            aria-busy={busy}
            className="pointer-events-auto relative z-10 box-border h-9 min-h-0 border px-5 py-0 text-sm leading-none max-md:min-h-0"
            onClick={() => void join()}
          >
            join
          </Button>
        )}
        <span
          aria-hidden
          className="box-border flex h-9 w-9 items-center justify-center rounded-control border border-white/30 bg-black/80 text-white opacity-0 transition-opacity duration-150 group-has-[>a:hover]/featured:opacity-100 group-has-[>a:focus-visible]/featured:opacity-100 max-md:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <RiArrowRightLine size={18} />
        </span>
      </div>
    </article>
  );
}

function MakeTile({ signedIn, canMake, owned, cap, onMake }: { signedIn: boolean; canMake: boolean; owned: number; cap: number; onMake: () => void }) {
  return (
    <button
      type="button"
      id="groups-create"
      disabled={signedIn && !canMake}
      onClick={signedIn ? onMake : () => openAuthDialog('login')}
      className={cn(
        GROUP_SQUARE_BOX,
        'flex w-full flex-col items-center justify-center gap-1.5 border-dashed border-secondaryStroke bg-transparent p-3 text-center text-sm font-semibold text-textSecondary',
        'transition-[border-color,color,transform] duration-100 hover:border-primaryBlue hover:text-textPrimary focus-visible:border-primaryBlue active:scale-[0.97] motion-reduce:active:scale-100',
        'disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-secondaryStroke disabled:hover:text-textSecondary disabled:active:scale-100'
      )}
    >
      <span className="mb-1 flex h-10 w-10 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary">
        <RiAddLine aria-hidden size={20} />
      </span>
      {signedIn ? 'create group' : 'log in to create'}
      {signedIn && (
        <span id="groups-made" className="text-xs font-normal text-textTertiary">
          {owned} of {cap} made
        </span>
      )}
    </button>
  );
}

function SquaresRow({ pulse = false }: { pulse?: boolean }) {
  return (
    <div aria-hidden className={cn(SQUARES, 'grid-rows-1 auto-rows-[0] gap-y-0 overflow-hidden')}>
      {Array.from({ length: SQUARES_GUESS }, (_, i) => (
        <span key={i} className={cn(GROUP_SQUARE_BOX, pulse && 'motion-safe:animate-pulse')} />
      ))}
    </div>
  );
}

function Section({ id, title, empty, servers }: { id: string; title: string; empty: ReactNode; servers: Server[] }) {
  return (
    <section id={id} aria-label={title}>
      <h2 className={cn(SUB_TITLE, 'mb-2.5 min-h-8')}>
        {title}
        <span className={SUB_COUNT}>{servers.length}</span>
      </h2>
      {servers.length === 0 ? (
        empty
      ) : (
        <ul className={SQUARES}>
          {servers.map((server) => (
            <GroupSquare key={server.name} server={server} id={`server-open-${server.name}`} />
          ))}
        </ul>
      )}
    </section>
  );
}
