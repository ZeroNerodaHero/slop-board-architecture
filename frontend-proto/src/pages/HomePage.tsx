import { RiPauseLine, RiPlayLine, RiUserLine } from '@remixicon/react'
import { useQuery } from '@tanstack/react-query'
import { useLayoutEffect, useRef } from 'react'
import { Link } from 'react-router-dom'

import { bannerUrl, groupWords, readJson, type LiveGroup, type Trending } from '@/api/live'
import { Button } from '@/components/Button'
import { GroupIcon, SourceChip } from '@/components/Marks'
import { Tooltip } from '@/components/Tooltip'
import { getBoards } from '@/contracts/get-boards'
import { getFeed } from '@/contracts/get-feed'
import { getNews } from '@/contracts/get-news'
import { ago, exact } from '@/lib/time'
import { cn } from '@/lib/cn'
import { MOCK_GROUPS } from '@/mocks/groups'
import { useWorld, world } from '@/mocks/world'
import { usePrefs } from '@/prefs'

function useTrending() {
  const mock = usePrefs().forceMock
  return useQuery({
    queryKey: ['trending', mock],
    retry: false,
    refetchInterval: 30_000,
    queryFn: () => readJson<Trending>('/api/groups/trending')
  })
}

export function HomePage() {
  const prefs = usePrefs()
  useWorld()
  const trending = useTrending()
  const boards = getBoards().boards
  const counts = world.counts()
  const feed = getFeed()
  const news = getNews().items
  const liveGroups = trending.data?.ok ? (trending.data.data.groups ?? []).filter((group) => group.public !== false) : null
  const groups = (liveGroups ?? MOCK_GROUPS).slice().sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
  const mockedGroups = !trending.isPending && !trending.data?.ok
  const loadingGroups = trending.isPending && !prefs.forceMock
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const height = useRef(0)
  const now = Date.now()

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const next = el.scrollHeight
    const prev = height.current
    if (prev && !stick.current) el.scrollTop += next - prev
    height.current = el.scrollHeight
  }, [feed.posts])

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 p-3 md:h-full md:grid-cols-[minmax(220px,300px)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)_minmax(150px,210px)] md:overflow-hidden">
      <section aria-labelledby="home-boards-title" className="flex min-h-0 flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary max-md:max-h-none">
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-primaryStroke px-3">
          <h2 id="home-boards-title" className="border-b-4 border-primaryBlue pb-0.5 text-sm font-semibold">
            boards
          </h2>
          <SourceChip mocked />
        </header>
        <ul className="min-h-0 flex-1 overflow-y-auto p-2 max-md:max-h-80">
          {boards.map((board) => (
            <li key={board.slug}>
              <Link to={`/board/${board.slug}`} className="flex items-center gap-2 rounded-card border border-transparent px-2 py-2 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
                <span aria-hidden className="h-8 w-1 shrink-0 rounded-control" style={{ backgroundColor: `hsl(${board.hue} 55% 55%)` }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">/{board.title}/</span>
                  <span className="block truncate text-xs text-textTertiary">{board.line}</span>
                </span>
                <span className="text-xs tabular-nums text-textSecondary">{counts[board.slug] ?? 0}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="home-feed-title" className="flex min-h-0 flex-col overflow-hidden rounded-card border border-primaryStroke bg-background max-md:h-[70dvh]">
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-primaryStroke px-3">
          <h2 id="home-feed-title" className="border-b-4 border-increase pb-0.5 text-sm font-semibold">
            live posts
          </h2>
          <SourceChip mocked />
          <span className={cn('w-16 text-xs font-semibold tabular-nums text-primaryBlue', feed.queued > 0 ? '' : 'invisible')}>{feed.queued} new</span>
          <Button
            size="sm"
            className="ml-auto w-24"
            aria-pressed={feed.paused}
            onClick={() => world.setPaused(!feed.paused)}
          >
            {feed.paused ? <RiPlayLine aria-hidden size={14} /> : <RiPauseLine aria-hidden size={14} />}
            {feed.paused ? 'resume' : 'pause'}
          </Button>
        </header>
        <div
          id="home-feed"
          ref={box}
          className="overflow-anchor-none min-h-0 flex-1 overflow-y-auto"
          onScroll={() => {
            const el = box.current
            if (el) stick.current = el.scrollTop < 8
          }}
          onPointerEnter={() => world.setHover(true)}
          onPointerLeave={() => world.setHover(false)}
        >
          <ul className="flex flex-col gap-2 p-2">
            {feed.posts.map((post) => (
              <li key={post.postId}>
                <Link
                  to={`/board/${post.board}/${post.slug}#p${post.postId}`}
                  className="block rounded-card border border-primaryStroke bg-backgroundSecondary px-3 py-2 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
                >
                  <span className="flex items-baseline gap-2 text-xs text-textTertiary">
                    <span className="font-semibold text-primaryBlue">/{post.board}/</span>
                    <span className="min-w-0 flex-1 truncate text-textSecondary">{post.subject}</span>
                    <Tooltip content={exact(post.at)}>
                      <time dateTime={new Date(post.at).toISOString()} className="shrink-0">
                        {ago(post.at, now)}
                      </time>
                    </Tooltip>
                  </span>
                  <span className="mt-1 line-clamp-2 block text-sm text-textPrimary">{post.text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="home-groups-title" className="flex min-h-0 flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary">
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-primaryStroke px-3">
          <h2 id="home-groups-title" className="border-b-4 border-textTertiary pb-0.5 text-sm font-semibold">
            <Link to="/groups" className="rounded-control border border-transparent focus-visible:border-primaryBlue focus-visible:outline-none">
              trending groups
            </Link>
          </h2>
          <SourceChip mocked={mockedGroups} />
        </header>
        <ul className="min-h-0 flex-1 overflow-y-auto p-2 max-md:max-h-80" aria-label="trending groups">
          {loadingGroups &&
            Array.from({ length: 5 }, (_, i) => <li key={i} className="mb-1.5 h-14 rounded-card border border-primaryStroke bg-background" />)}
          {!loadingGroups &&
            groups.map((group) => <GroupRow key={group.name} group={group} />)}
        </ul>
      </section>

      <section className="grid min-h-0 grid-cols-1 gap-2 overflow-hidden md:grid-cols-4">
        {loadingGroups
          ? Array.from({ length: 3 }, (_, i) => <div key={i} className="min-h-24 rounded-card border border-primaryStroke bg-backgroundSecondary" />)
          : groups.slice(0, 3).map((group) => <Featured key={group.name} group={group} />)}
        <article className="flex min-h-0 flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary">
          <header className="flex h-9 shrink-0 items-center gap-2 px-3">
            <h2 className="text-sm font-semibold">site news</h2>
            <SourceChip mocked />
          </header>
          <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {news.map((item) => (
              <li key={item.id}>
                <Link to={item.href} className="block rounded-control border border-transparent px-2 py-1.5 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
                  <span className="block truncate text-sm font-semibold">{item.title}</span>
                  <span className="block truncate text-xs text-textTertiary">{item.text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </article>
      </section>
    </div>
  )
}

function GroupRow({ group }: { group: LiveGroup }) {
  const words = groupWords(group)
  const banner = bannerUrl(group.name, group.banner)
  return (
    <li className="mb-1.5">
      <Link
        to={`/groups/${group.name}`}
        className="relative flex h-14 items-center gap-2 overflow-hidden rounded-card border border-primaryStroke bg-background px-3 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
      >
        <span aria-hidden className="absolute inset-0 opacity-80" style={{ backgroundColor: group.color ?? '#4f8bff' }}>
          {banner && <img src={banner} alt="" className="h-full w-full object-cover opacity-70" />}
        </span>
        <GroupIcon name={group.name} color={group.color ?? '#4f8bff'} icon={group.icon} className="relative h-8 w-8" />
        <span className="relative min-w-0 flex-1 truncate text-sm font-semibold">
          {words.title}
          {words.tag && <span className="ml-1 font-normal text-textSecondary">#{words.tag}</span>}
        </span>
        <span className="relative flex items-center gap-1 text-xs font-semibold tabular-nums text-textSecondary">
          <RiUserLine aria-hidden size={13} />
          {group.members ?? 0}
        </span>
      </Link>
    </li>
  )
}

function Featured({ group }: { group: LiveGroup }) {
  const words = groupWords(group)
  const banner = bannerUrl(group.name, group.banner)
  return (
    <Link
      to={`/groups/${group.name}`}
      className="flex min-h-0 flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
    >
      <span aria-hidden className="relative h-14 shrink-0" style={{ backgroundColor: group.color ?? '#4f8bff' }}>
        {banner && <img src={banner} alt="" className="h-full w-full object-cover" />}
      </span>
      <span className="flex min-w-0 items-center gap-2 px-2 py-2">
        <GroupIcon name={group.name} color={group.color ?? '#4f8bff'} icon={group.icon} className="h-7 w-7" />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{words.title}</span>
        <span className="text-xs tabular-nums text-textTertiary">{group.members ?? 0}</span>
      </span>
    </Link>
  )
}
