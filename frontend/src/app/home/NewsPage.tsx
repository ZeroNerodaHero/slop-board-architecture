import { useNow } from '@/app/board/clock'
import { useSiteNews } from '@/app/home/boards-feed'
import { useNewsAddress } from '@/app/home/news-jump'
import { newsSlot } from '@/app/home/news-slot'
import { LOG, NEWS_BUTTON, NEWS_PAGE, NewsBones, NewsJumpRail, NewsRow, NewsToday, NOTE, NOTE_STRONG } from '@/app/home/NewsLog'
import { useTabTitle } from '@/infra/use-tab-title'
import { Button } from '@/shared-components/Button'
import { PageFrame } from '@/shared-components/PageFrame'
import { Skeleton } from '@/shared-components/Skeleton'

const BONES = [
  ['w-[58%]', 'w-[46%]'],
  ['w-[40%]', 'w-[70%]'],
  ['w-[52%]', 'w-[38%]'],
  ['w-[34%]', 'w-[60%]']
] as const

export function NewsPage() {
  useTabTitle('site news')
  const { posts, loading, failed, retrying, retry } = useSiteNews()
  const now = useNow()
  const slot = newsSlot({ loading, failed, count: posts.length })
  const stay = useNewsAddress(slot !== 'list')
  return (
    <PageFrame wide shell bleed title="site news" titleId="news-title">
      <div className={NEWS_PAGE} onClickCapture={stay}>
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
          <>
            <ol id="news-list" className={LOG}>
              {posts.map((post, i) => (
                <NewsRow key={post.id} post={post} first={i === 0} now={now} />
              ))}
            </ol>
            <NewsJumpRail posts={posts} />
          </>
        )}
      </div>
    </PageFrame>
  )
}
