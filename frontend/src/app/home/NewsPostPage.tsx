import { RiExternalLinkLine, RiNewspaperLine } from '@remixicon/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { findNews, newsLinkShown } from '@/app/home/news-slug'
import { NewsBody } from '@/app/home/news-text'
import { getNewsPost, type GetSiteNewsResponse } from '@/contracts/get-site-news'
import { ApiError } from '@/infra/api'
import { NoAnswer } from '@/infra/ask-beside'
import { loadOptions, comesBack, useFirstLoad } from '@/infra/first-load'
import { useTabTitle } from '@/infra/use-tab-title'
import { Button, buttonClassName } from '@/shared-components/Button'
import { ExternalLink } from '@/shared-components/ExternalLink'
import { PageFrame } from '@/shared-components/PageFrame'
import { Bone, Skeleton } from '@/shared-components/Skeleton'

const SLOT = 'flex flex-col items-center justify-center gap-3 py-16 text-center'
const LINK_BUTTON = buttonClassName('outline', 'max-w-full gap-1.5 self-start', 'sm')

function NewsLinkButton({ href }: { href: string }) {
  const inner = (
    <>
      <RiExternalLinkLine aria-hidden size={14} className="shrink-0" />
      <span className="truncate">{newsLinkShown(href)}</span>
    </>
  )
  if (href.startsWith('/')) {
    return (
      <Link id="news-post-link" to={href} className={LINK_BUTTON}>
        {inner}
      </Link>
    )
  }
  return (
    <ExternalLink id="news-post-link" href={href} className={LINK_BUTTON}>
      {inner}
    </ExternalLink>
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
      const post = findNews(client.getQueryData<GetSiteNewsResponse>(['site-news'])?.posts ?? [], slug)
      return post ? { post } : undefined
    },
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && !(error instanceof NoAnswer) && count < 2,
    meta: comesBack()
  })
  const { failure, retry } = useFirstLoad(queryKey, query.refetch)
  const post = failure ? undefined : query.data?.post
  const missing = !post && query.error instanceof ApiError && query.error.status === 404
  useTabTitle(post?.title ?? 'site news')
  return (
    <PageFrame wide shell title="site news" titleId="news-title" backTo="/news">
      {post ? (
        <article id="news-post" aria-labelledby="news-post-title" className="mx-auto flex w-full max-w-2xl flex-col gap-4 py-2">
          <header className="flex flex-col gap-1">
            <h1 id="news-post-title" className="break-words text-2xl font-semibold text-textPrimary">
              {post.title}
            </h1>
            <p className="flex items-baseline gap-2 text-sm text-textTertiary">
              <span>{new Date(post.publishedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</span>
              <span aria-hidden>·</span>
              <Ago at={post.publishedAt} />
            </p>
          </header>
          {post.body.trim() && <NewsBody body={post.body} />}
          {post.href && <NewsLinkButton href={post.href} />}
          <Link id="news-post-all" to="/news" className={buttonClassName('secondary', 'self-start', 'sm')}>
            all news
          </Link>
        </article>
      ) : query.isPending && !failure ? (
        <Skeleton id="news-post-loading" className="mx-auto flex w-full max-w-2xl flex-col gap-3 py-2">
          <Bone className="h-7 w-2/3" />
          <Bone className="h-4 w-32" />
          <Bone className="mt-2 h-4 w-full" />
          <Bone className="h-4 w-5/6" />
        </Skeleton>
      ) : missing ? (
        <div id="news-post-missing" className={SLOT}>
          <RiNewspaperLine aria-hidden size={32} className="text-textTertiary" />
          <p className="text-textSecondary">no such news</p>
          <Link to="/news" className={buttonClassName('secondary', undefined, 'sm')}>
            all news
          </Link>
        </div>
      ) : (
        <div id="news-post-failed" className={SLOT}>
          <RiNewspaperLine aria-hidden size={32} className="text-textTertiary" />
          <p className="text-textSecondary">news did not load</p>
          <Button id="news-post-retry" size="sm" disabled={query.isFetching && !failure} onClick={() => void retry()}>
            try again
          </Button>
        </div>
      )}
    </PageFrame>
  )
}
