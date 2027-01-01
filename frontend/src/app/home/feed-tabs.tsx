import { createContext, type ReactNode, useContext, useLayoutEffect, useMemo, useState } from 'react'
import { useNavigationType, useSearchParams } from 'react-router-dom'

import { useGalleryPages } from '@/app/board/data'
import { useFeedHeld } from '@/app/home/feed-hold'
import { NEW_LINE, SECTION_TITLE } from '@/shared-components/section'
import { cn } from '@/utils/cn'
import { roveTabs } from '@/utils/tabs'

export type FeedTab = 'posts' | 'media'

interface FeedTabs {
  tab: FeedTab
  pick: (tab: FeedTab) => void
  seen: (tab: FeedTab) => boolean
}

const KEY = 'home-feed-tab'
const WORDS: readonly (readonly [FeedTab, string])[] = [
  ['posts', 'new posts'],
  ['media', 'media']
]
export const MEDIA_TITLE = 'home-media-title'
export const MEDIA_PANEL = 'home-gallery'
const TAB =
  "relative whitespace-nowrap rounded-t-control text-sm after:absolute after:inset-x-0 after:-bottom-2 after:-top-1 after:content-[''] bubble:before:hidden bubble:after:-inset-y-0.5 max-md:pb-2 max-md:after:-bottom-1.5 max-md:after:-top-2.5 max-md:bubble:py-2 max-md:bubble:after:-inset-y-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue"
const OFF = 'border-primaryStroke text-textTertiary hover:text-textPrimary bubble:bg-transparent'
const MARK = 'h-2 w-2 shrink-0'
const PAUSED = 'bg-[linear-gradient(90deg,rgb(var(--decrease))_3px,transparent_3px_5px,rgb(var(--decrease))_5px)]'

const FeedTabContext = createContext<FeedTabs>({ tab: 'posts', pick: () => undefined, seen: () => false })

export const useFeedTab = () => useContext(FeedTabContext)

function keptTab(): FeedTab {
  try {
    return sessionStorage.getItem(KEY) === 'media' ? 'media' : 'posts'
  } catch {
    return 'posts'
  }
}

function keepTab(tab: FeedTab) {
  try {
    sessionStorage.setItem(KEY, tab)
  } catch {
    return
  }
}

export function FeedTabKeeper({ children }: { children: ReactNode }) {
  const arrived = useNavigationType()
  const [params] = useSearchParams()
  const [back] = useState(arrived === 'POP' || params.has('view'))
  const [tab, setTab] = useState<FeedTab>(() => (back ? keptTab() : 'posts'))
  const [left, setLeft] = useState<readonly FeedTab[]>([])
  useLayoutEffect(() => keepTab(tab), [tab])
  const value = useMemo(
    () => ({
      tab,
      pick: (next: FeedTab) => {
        if (next === tab) return
        setLeft((was) => [...was.filter((one) => one !== tab), tab])
        setTab(next)
      },
      seen: (one: FeedTab) => back || left.includes(one)
    }),
    [tab, left, back]
  )
  return <FeedTabContext value={value}>{children}</FeedTabContext>
}

function MediaAhead() {
  useGalleryPages(true)
  return null
}

function Mark({ on, paused }: { on: boolean; paused: boolean }) {
  if (paused) return <span role="img" aria-label="paused" className={cn(MARK, PAUSED)} />
  return <span aria-hidden className={cn(MARK, 'rounded-control', on ? 'bg-increase' : 'bg-secondaryStroke')} />
}

export function FeedTabRow({ title, panel }: { title: string; panel: string }) {
  const { tab: now, pick } = useFeedTab()
  const paused = useFeedHeld()
  const [wanted, setWanted] = useState(false)
  return (
    <span role="tablist" aria-label="newest" onKeyDown={roveTabs} className="flex w-full items-center justify-between">
      {wanted && now === 'posts' && <MediaAhead />}
      {WORDS.map(([tab, words]) => {
        const on = tab === now
        const media = tab === 'media'
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            id={media ? MEDIA_TITLE : title}
            aria-selected={on}
            aria-controls={on ? (media ? MEDIA_PANEL : panel) : undefined}
            tabIndex={on ? 0 : -1}
            onPointerEnter={media ? () => setWanted(true) : undefined}
            onClick={() => pick(tab)}
            className={cn(SECTION_TITLE, TAB, on ? cn(NEW_LINE, 'text-textPrimary') : OFF)}
          >
            <Mark on={on} paused={paused && !media} />
            {words}
          </button>
        )
      })}
    </span>
  )
}
