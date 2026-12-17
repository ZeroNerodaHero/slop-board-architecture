import { useNow } from '@/app/board/clock'
import { useSiteNews } from '@/app/home/boards-feed'
import { PageFrame } from '@/shared-components/PageFrame'
import { ago } from '@/utils/since'

export function NewsPage() {
  const now = useNow()
  const news = useSiteNews()
  return (
    <PageFrame wide shell title="site news" titleId="news-title">
      <ul>
        {news.map((item) => {
          const at = new Date(item.publishedAt).toISOString()
          return (
            <li key={item.id} className="flex h-8 items-baseline gap-2 border-b border-primaryStroke last:border-b-0">
              <span className="min-w-0 flex-1 truncate text-sm">{item.title}</span>
              <time dateTime={at} className="shrink-0 text-xs text-textTertiary">
                {ago(at, now)}
              </time>
            </li>
          )
        })}
      </ul>
    </PageFrame>
  )
}
