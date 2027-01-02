import { RiCloseLine } from '@remixicon/react'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'

import { useNow } from '@/app/board/clock'
import { useNewsAddress, useNewsJump } from '@/app/home/news-jump'
import { useNewsPages } from '@/app/home/news-pages'
import { newsSlot } from '@/app/home/news-slot'
import { findNews, newsNamed } from '@/app/home/news-slug'
import { LOG, NEWS_BUTTON, NewsBones, NewsJumpRail, NewsMissed, NewsRow, NewsToday, NOTE, NOTE_STRONG } from '@/app/home/NewsLog'
import type { SiteNewsTitle } from '@/contracts/get-site-news'
import { useIsMobile } from '@/infra/mobile'
import { useTabTitle } from '@/infra/use-tab-title'
import { Button } from '@/shared-components/Button'
import { PAGE_DIALOG } from '@/shared-components/MobileSheet'
import { PhoneHead } from '@/shared-components/PhoneTabs'
import { Skeleton } from '@/shared-components/Skeleton'
import { useFocusBack } from '@/shared-components/useFocusBack'
import { cn } from '@/utils/cn'

const BONES = [
  ['w-[58%]', 'w-[46%]'],
  ['w-[40%]', 'w-[70%]'],
  ['w-[52%]', 'w-[38%]'],
  ['w-[34%]', 'w-[60%]']
] as const

const WINDOW = cn(
  'overflow-hidden bg-backgroundSecondary p-0 text-base text-textPrimary open:flex flex-col',
  'md:m-auto md:h-[min(52rem,calc(100dvh-3rem))] md:max-h-none md:w-[max(50vw,45rem)] md:max-w-[calc(100vw-3rem)] md:rounded-panel md:border md:border-primaryStroke',
  'backdrop:bg-black/60 md:backdrop:backdrop-blur-sm',
  PAGE_DIALOG
)
const CLOSE =
  'absolute right-3 top-2 flex h-8 w-8 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary transition-colors duration-150 hover:border-primaryBlue hover:text-primaryBlue focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue'
const BODY = 'grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] md:grid-cols-[minmax(10.5rem,22%)_minmax(0,1fr)]'
const PANE =
  'relative min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain outline-none md:px-4 md:pt-4 max-md:pb-[max(1rem,env(safe-area-inset-bottom))]'

const NO_ROWS: SiteNewsTitle[] = []

const rowOf = (name: string): string => {
  const rows = [...document.querySelectorAll<HTMLAnchorElement>('#home-news a')]
  return (name && rows.find((row) => newsNamed(row) === name)?.id) || 'home-news-title'
}

function useOpened(pane: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = pane.current?.closest('dialog')
    if (!el || el.open) return
    el.showModal()
    pane.current?.focus({ preventScroll: true })
    return () => {
      if (el.open) el.close()
    }
  }, [pane])
}

export function NewsWindow({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <NewsDialog onClose={onClose} /> : null
}

function NewsDialog({ onClose }: { onClose: () => void }) {
  useTabTitle('site news')
  const dialog = useRef<HTMLDialogElement | null>(null)
  const pane = useRef<HTMLDivElement | null>(null)
  const pressedBackdrop = useRef(false)
  const phone = useIsMobile()
  const place = useLocation()
  const { stay, sought } = useNewsAddress()
  const [opener] = useState(() => {
    const name = newsNamed(place)
    return () => rowOf(name)
  })
  const [ring] = useState(() => !!document.activeElement?.matches(':focus-visible'))
  useFocusBack(opener, ring)

  const close = () => dialog.current?.close()
  return (
    <dialog
      ref={dialog}
      id="news-window"
      aria-labelledby="news-title"
      onClickCapture={stay}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) close()
      }}
      onClose={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className={WINDOW}
    >
      {phone ? (
        <PhoneHead
          id="news"
          mark={<img src="/icon-512.png" alt="" width={24} height={24} className="size-6 [image-rendering:pixelated]" />}
          title="site news"
          open={null}
          onBack={close}
          onClose={close}
        />
      ) : (
        <header className="relative flex h-12 shrink-0 items-center border-b border-primaryStroke px-4">
          <h2 id="news-title" className="border-l-4 border-primaryBlue pl-3 text-lg font-semibold leading-tight">
            site news
          </h2>
          <button id="news-close" type="button" aria-label="close" aria-keyshortcuts="Escape" onClick={close} className={CLOSE}>
            <RiCloseLine aria-hidden size={18} />
          </button>
        </header>
      )}
      <NewsBodyParts pane={pane} sought={sought} />
    </dialog>
  )
}

function NewsBodyParts({ pane, sought }: { pane: RefObject<HTMLDivElement | null>; sought: string }) {
  const { posts, rows, next, loading, failed, retrying, retry, seeking, asking, missed, more } = useNewsPages(sought)
  useOpened(pane)
  const now = useNow()
  const [seen, setSeen] = useState(false)
  const held = seeking && !missed && !seen
  const slot = newsSlot({ loading: loading || held, failed, count: posts.length })
  if (slot === 'list' && !seen) setSeen(true)
  const at = useNewsJump(pane, posts, slot === 'list', seeking)
  const current = (seeking && findNews(rows, sought)?.id) || at

  useLayoutEffect(() => {
    if (seeking && missed) pane.current?.scrollTo({ top: pane.current.scrollHeight, behavior: 'instant' })
  }, [pane, seeking, missed])

  useEffect(() => {
    const end = pane.current?.querySelector('#news-more')
    if (!end || asking || missed) return
    const near = new IntersectionObserver((all) => all.some((one) => one.isIntersecting) && void more(), { root: pane.current, rootMargin: '0px 0px 100% 0px' })
    near.observe(end)
    return () => near.disconnect()
  }, [pane, slot, next, asking, missed, more])

  return (
    <div className={BODY}>
      <NewsJumpRail posts={slot === 'list' ? rows : NO_ROWS} current={current} />
      <div ref={pane} id="news-pane" role="region" aria-labelledby="news-title" tabIndex={-1} className={PANE}>
        {slot === 'loading' && (
          <Skeleton id="news-loading">
            <ol className={LOG}>
              {BONES.map(([title, last]) => (
                <NewsBones key={title} title={title} last={last} />
              ))}
            </ol>
          </Skeleton>
        )}
        {slot === 'failed' && (
          <div id="news-failed">
            <NewsToday now={now} node="bad" ago="just now">
              <p className={NOTE_STRONG}>news did not load</p>
              <Button id="news-retry" size="sm" className={`mt-2 ${NEWS_BUTTON}`} disabled={retrying} onClick={retry}>
                try again
              </Button>
            </NewsToday>
          </div>
        )}
        {slot === 'empty' && (
          <div id="news-empty">
            <NewsToday now={now}>
              <img src="/icon-512.png" alt="" width={64} height={64} className="my-1 block size-16 [image-rendering:pixelated]" />
              <p className={NOTE}>no news yet</p>
            </NewsToday>
          </div>
        )}
        {slot === 'list' && (
          <ol id="news-list" className={LOG}>
            {posts.map((post, i) => (
              <NewsRow key={post.id} post={post} first={i === 0} now={now} />
            ))}
            {next !== null && <NewsMissed missed={missed} onRetry={() => void more()} />}
          </ol>
        )}
      </div>
    </div>
  )
}
