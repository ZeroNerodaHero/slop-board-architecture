import type { GetSiteNewsResponse, SiteNewsPost } from '@/contracts/get-site-news'
import { allNumbers, allText, answered, cutText, everyRow, type Fields, isFields, lastCopy } from '@/infra/last-copy'

export const NEWS_KEY = ['site-news']

const ROWS = 8
const WORDS = 300
const PICTURES = 10

const isPicture = (row: Fields) => allText(row, 'id', 'src') && allNumbers(row, 'width', 'height')

export const newsCopy = lastCopy<GetSiteNewsResponse>({
  name: 'news',
  most: 8000,
  now: () => answered(NEWS_KEY),
  slim: ({ posts }, share) => ({
    posts: posts.slice(0, ROWS).map(({ images, ...post }) => ({
      ...post,
      body: cutText(post.body, WORDS),
      ...(images?.length ? { images: images.slice(0, Math.ceil(PICTURES * share)) } : {})
    }))
  }),
  open(raw) {
    const posts = isFields(raw) && everyRow<SiteNewsPost>(raw.posts, (row) => allText(row, 'id', 'title', 'body') && allNumbers(row, 'publishedAt') && (row.images === undefined || everyRow(row.images, isPicture) !== null))
    return posts ? { posts } : null
  },
  from: ([name]) => name === NEWS_KEY[0]
})
