import { RiNewspaperLine } from '@remixicon/react'
import { Link } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { useSiteNews } from '@/app/home/boards-feed'
import { newsPath } from '@/app/home/news-slug'
import { NewsLinkMark, NewsPreview } from '@/app/home/news-text'
import { useTabTitle } from '@/infra/use-tab-title'
import { Button } from '@/shared-components/Button'
import { PageFrame } from '@/shared-components/PageFrame'
import { Bone, Skeleton } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'

const SLOT = 'flex flex-col items-center justify-center gap-3 py-16 text-center'
const ROW = 'border-b border-primaryStroke last:border-b-0'
const CARD =
  'flex flex-col gap-1 rounded-card px-3 py-3 outline-none hover:bg-backgroundTertiary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue'

export function NewsPage() {
  useTabTitle('site news')
  const { posts, loading, failed, retrying, retry } = useSiteNews()
  return (
    <PageFrame wide shell title="site news" titleId="news-title">
      {loading ? (
        <Skeleton id="news-loading">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className={`${ROW} flex flex-col gap-2 px-3 py-3`}>
              <Bone className="h-4 w-1/2" />
              <Bone className="h-3 w-full" />
              <Bone className="h-3 w-2/3" />
            </div>
          ))}
        </Skeleton>
      ) : failed ? (
        <div id="news-failed" className={SLOT}>
          <RiNewspaperLine aria-hidden size={32} className="text-textTertiary" />
          <p className="text-textSecondary">news did not load</p>
          <Button id="news-retry" size="sm" disabled={retrying} onClick={retry}>
            try again
          </Button>
        </div>
      ) : posts.length === 0 ? (
        <div id="news-empty" className={SLOT}>
          <RiNewspaperLine aria-hidden size={32} className="text-textTertiary" />
          <p className="text-textSecondary">no news yet</p>
        </div>
      ) : (
        <ul id="news-list">
          {posts.map((item) => (
            <li key={item.id} className={ROW}>
              <Link to={newsPath(item)} className={CARD}>
                <span className="flex items-baseline gap-3">
                  <span className="min-w-0 flex-1 truncate text-base font-semibold text-textPrimary">{item.title}</span>
                  <Tooltip content={new Date(item.publishedAt).toLocaleString()}>
                    <Ago at={item.publishedAt} className="shrink-0 text-xs text-textTertiary" />
                  </Tooltip>
                </span>
                <NewsPreview body={item.body} className="line-clamp-3 text-sm leading-5" />
                {item.href && (
                  <span className="flex text-xs">
                    <NewsLinkMark href={item.href} />
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PageFrame>
  )
}
