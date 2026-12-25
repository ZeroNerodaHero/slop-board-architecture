import { type ReactNode, useMemo } from 'react'

import { siteMarkdownToHtml } from '@/infra/markdown'
import { HtmlView } from '@/shared-components/about/HtmlView'

export function NewsBody({ body, className }: { body: string; className?: string }) {
  const html = useMemo(() => siteMarkdownToHtml(body), [body])
  if (!html) return null
  return <HtmlView site html={html} from="posted in site news." className={className} />
}

export function NewsCard({ heading, age, body }: { heading: ReactNode; age: ReactNode; body: string }) {
  return (
    <article className="relative flex flex-col gap-1 px-3 py-3 text-left">
      <div className="flex items-baseline gap-3">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-textPrimary">{heading}</h2>
        <span className="relative shrink-0 text-xs text-textTertiary">{age}</span>
      </div>
      <NewsBody body={body} className="[&_a]:relative" />
    </article>
  )
}
