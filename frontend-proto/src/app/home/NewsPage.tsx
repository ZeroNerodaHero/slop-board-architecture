import { useNow } from '@/app/board/clock'
import { getSiteNews } from '@/contracts/get-site-news'
import { PageFrame } from '@/shared-components/PageFrame'
import { ago } from '@/utils/since'

export function NewsPage() {
  const now = useNow()
  return (
    <PageFrame wide shell title="site news" titleId="news-title">
      <ul>
        {getSiteNews().map((item) => (
          <li key={item.id} className="flex h-8 items-baseline gap-2 border-b border-primaryStroke last:border-b-0">
            <span className="min-w-0 flex-1 truncate text-sm">{item.title}</span>
            <time dateTime={item.created_at} className="shrink-0 text-xs text-textTertiary">
              {ago(item.created_at, now)}
            </time>
          </li>
        ))}
      </ul>
    </PageFrame>
  )
}
