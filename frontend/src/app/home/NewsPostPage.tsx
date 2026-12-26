import { RiArrowLeftLine, RiHome5Line } from '@remixicon/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'

import { useNow } from '@/app/board/clock'
import { newsDayYear } from '@/app/home/news-log'
import { findNews, newsPath } from '@/app/home/news-slug'
import { NewsBody } from '@/app/home/news-text'
import { LOG, NEWS_BUTTON, NEWS_PAGE, NewsAgo, NewsBones, NewsEntry, NewsRail, NewsToday, NOTE_STRONG, STEP_BUTTON } from '@/app/home/NewsLog'
import { getNewsPost, getSiteNews, type GetSiteNewsResponse, type SiteNewsPost } from '@/contracts/get-site-news'
import { ApiError } from '@/infra/api'
import { NoAnswer } from '@/infra/ask-beside'
import { backWords, usePhoneBack } from '@/infra/back-trail'
import { loadOptions, comesBack, useFirstLoad } from '@/infra/first-load'
import { useTabTitle } from '@/infra/use-tab-title'
import { Button, buttonClassName } from '@/shared-components/Button'
import { PageFrame } from '@/shared-components/PageFrame'
import { PhoneYou } from '@/shared-components/PhoneYou'
import { Skeleton } from '@/shared-components/Skeleton'
import { Tooltip } from '@/shared-components/Tooltip'

const LIST_KEY = ['site-news']
const BAR_ICON =
  'flex size-11 shrink-0 items-center justify-center rounded-control border border-transparent text-textSecondary focus-visible:border-primaryBlue focus-visible:outline-none'

function PhoneNewsBar() {
  const back = usePhoneBack()
  return (
    <div className="flex h-14 items-center gap-1 pl-4">
      <Tooltip content="back">
        <Link id="phone-back" to={back.to} replace={back.replace} onClick={back.onClick} aria-label={backWords(back.label)} className={`-ml-2.5 ${BAR_ICON}`}>
          <RiArrowLeftLine aria-hidden size={22} />
        </Link>
      </Tooltip>
      <h1 id="news-title" className="min-w-0 flex-1 truncate text-lg font-semibold leading-tight">
        site news
      </h1>
      <Tooltip content="home">
        <Link id="home" to="/" aria-label="home" className={BAR_ICON}>
          <RiHome5Line aria-hidden size={22} />
        </Link>
      </Tooltip>
      <PhoneYou />
    </div>
  )
}

function Step({ id, post, children }: { id: string; post: SiteNewsPost | undefined; children: string }) {
  if (!post)
    return (
      <Button id={id} size="sm" className={STEP_BUTTON} disabled>
        {children}
      </Button>
    )
  return (
    <Link id={id} to={newsPath(post)} className={buttonClassName('secondary', STEP_BUTTON, 'sm')}>
      {children}
    </Link>
  )
}

export function NewsPostPage() {
  const { slug = '' } = useParams()
  const client = useQueryClient()
  const queryKey = ['site-news', 'post', slug]
  const query = useQuery({
    queryKey,
    queryFn: () => getNewsPost(slug, loadOptions(queryKey)),
    placeholderData: () => {
      const post = findNews(client.getQueryData<GetSiteNewsResponse>(LIST_KEY)?.posts ?? [], slug)
      return post ? { post } : undefined
    },
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && !(error instanceof NoAnswer) && count < 2,
    meta: comesBack()
  })
  const { failure, retry } = useFirstLoad(queryKey, query.refetch)
  const post = failure ? undefined : query.data?.post
  const missing = !post && query.error instanceof ApiError && query.error.status === 404
  const list = useQuery({ queryKey: LIST_KEY, queryFn: () => getSiteNews(loadOptions(LIST_KEY)), enabled: !!post, staleTime: 60_000, meta: comesBack() })
  const posts = list.data?.posts ?? []
  const place = post ? posts.findIndex((one) => one.id === post.id) : -1
  const now = useNow()
  useTabTitle(post?.title ?? 'site news')
  return (
    <PageFrame wide shell title="site news" titleId="news-title" backTo="/news" phoneBar={<PhoneNewsBar />}>
      <div className={NEWS_PAGE}>
        {post ? (
          <>
            <article id="news-post" aria-labelledby="news-post-title" className={LOG}>
              <NewsEntry as="div" node={place === 0 ? 'new' : 'plain'} date={newsDayYear(post.publishedAt)} ago={<NewsAgo at={post.publishedAt} now={now} />}>
                <h2 id="news-post-title" className="mb-2 break-words text-2xl font-semibold leading-7 text-textPrimary max-md:mb-2.5 max-md:mt-2 max-md:text-[1.375rem] max-md:leading-7">
                  {post.title}
                </h2>
                <NewsBody id="news-post-body" body={post.body} />
                <div className="mt-6 flex gap-2 max-md:mt-5">
                  <Link id="news-post-all" to="/news" className={buttonClassName('secondary', `mr-auto ${NEWS_BUTTON}`, 'sm')}>
                    all news
                  </Link>
                  <Step id="news-post-newer" post={posts[place - 1]}>
                    newer
                  </Step>
                  <Step id="news-post-older" post={place < 0 ? undefined : posts[place + 1]}>
                    older
                  </Step>
                </div>
              </NewsEntry>
            </article>
            <NewsRail posts={posts} current={post.id} />
          </>
        ) : query.isPending && !failure ? (
          <Skeleton id="news-post-loading">
            <div className={LOG}>
              <NewsBones as="div" post title="w-[58%]" last="w-[46%]" />
            </div>
          </Skeleton>
        ) : missing ? (
          <div id="news-post-missing">
            <NewsToday now={now}>
              <p className={NOTE_STRONG}>no such news</p>
              <Link to="/news" className={buttonClassName('secondary', `mt-2 ${NEWS_BUTTON}`, 'sm')}>
                all news
              </Link>
            </NewsToday>
          </div>
        ) : (
          <div id="news-post-failed">
            <NewsToday now={now} node="bad" ago="just now">
              <p className={NOTE_STRONG}>news did not load</p>
              <Button id="news-post-retry" size="sm" className={`mt-2 ${NEWS_BUTTON}`} disabled={query.isFetching && !failure} onClick={() => void retry()}>
                try again
              </Button>
            </NewsToday>
          </div>
        )}
      </div>
    </PageFrame>
  )
}
