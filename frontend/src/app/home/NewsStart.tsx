import { NewsGallery } from '@/app/home/news-gallery'
import { FROM, MARKS, newsParts } from '@/app/home/news-text'
import type { SiteNewsPicture } from '@/contracts/get-site-news'
import { siteMarkdownToHtml } from '@/infra/markdown'
import { thumbSrc } from '@/infra/thumb'
import { HtmlView } from '@/shared-components/about/HtmlView'
import { MediaBox } from '@/shared-components/MediaBox'
import { cn } from '@/utils/cn'

const PART = cn(MARKS, 'text-xs leading-4 [&_h2]:text-xs [&_h2]:leading-4 [&_h3]:leading-4 [&_li]:before:leading-4')
const START = 2000
const KEPT = 16
const starts = new Map<string, string[]>()

function newsStart(body: string): string[] {
  const kept = starts.get(body)
  if (kept) return kept
  const parts: string[] = []
  let size = 0
  for (const part of newsParts(body)) {
    if (size >= START) break
    size += part.length
    parts.push(siteMarkdownToHtml(part))
  }
  if (starts.size >= KEPT) starts.delete(starts.keys().next().value ?? '')
  starts.set(body, parts)
  return parts
}

export function NewsStart({ body, pictures = [] }: { body: string; pictures?: readonly SiteNewsPicture[] }) {
  return (
    <span className="flex flex-col gap-2">
      {newsStart(body).map((html, i) => (
        <HtmlView key={i} site plain html={html} from={FROM} className={PART} />
      ))}
      <NewsGallery pictures={pictures} className="[--gallery-gap:4px] [--gallery-tall:13rem] max-md:[--gallery-tall:13rem]">
        {(picture) => <MediaBox src={thumbSrc(picture.src, 320)} fit="contain" lazy={false} className="absolute inset-0" />}
      </NewsGallery>
    </span>
  )
}
