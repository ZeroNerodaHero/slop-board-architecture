import type { GetSiteNewsResponse, SiteNewsPost } from '@/contracts/get-site-news'
import { allNumbers, allText, answered, cutText, everyRow, isFields, lastCopy } from '@/infra/last-copy'

export const NEWS_KEY = ['site-news']

const ROWS = 8
const WORDS = 300

export const newsCopy = lastCopy<GetSiteNewsResponse>({
  name: 'news',
  most: 8000,
  now: () => answered(NEWS_KEY),
  slim: ({ posts }) => ({ posts: posts.slice(0, ROWS).map((post) => ({ ...post, body: cutText(post.body, WORDS) })) }),
  open(raw) {
    const posts = isFields(raw) && everyRow<SiteNewsPost>(raw.posts, (row) => allText(row, 'id', 'title', 'body') && allNumbers(row, 'publishedAt'))
    return posts ? { posts } : null
  },
  from: ([name]) => name === NEWS_KEY[0]
})
