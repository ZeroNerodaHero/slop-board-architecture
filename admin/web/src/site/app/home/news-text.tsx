import { memo, type ReactNode, useMemo } from 'react'

import { siteMarkdownToHtml } from '@/infra/markdown'
import { HtmlView } from '@/shared-components/about/HtmlView'
import { cn } from '@/utils/cn'

const MARKS = cn(
  'gap-0 [&_h2]:font-semibold [&_h3]:font-code [&_h3]:text-xs [&_h3]:font-medium [&_h3]:text-textTertiary',
  '[&_ul]:list-none [&_ul]:pl-0 [&_ol]:list-none [&_ol]:pl-0 [&_ol]:[counter-reset:n_var(--from,0)]',
  '[&_li]:relative [&_li]:pl-6 [&_li]:before:absolute [&_li]:before:left-0 [&_li]:before:font-code [&_li]:before:text-xs [&_li]:before:text-textTertiary',
  "[&_ul>li]:before:content-['-'] [&_ol>li]:[counter-increment:n] [&_ol>li]:before:content-[counter(n)_'.']",
  '[&_ol[data-wide]>li]:pl-8',
  '[&_strong]:font-semibold [&_a]:rounded-card [&_a:hover]:text-primaryBlueHover'
)
const PART = cn(MARKS, 'text-[0.9375rem] leading-6 [&_h2]:text-[0.9375rem] [&_h2]:leading-6 [&_h3]:leading-6 [&_li]:before:leading-6')
const SMALL_PART = cn(MARKS, 'text-xs leading-4 [&_h2]:text-xs [&_h2]:leading-4 [&_h3]:leading-4 [&_li]:before:leading-4')
const FROM = 'posted in site news.'
const START = 2000
const KEPT = 16
const starts = new Map<string, string[]>()

export function newsParts(body: string): string[] {
  return body
    .replace(/\r\n?/g, '\n')
    .replace(/^([^\S\n]*)##(?= +\S)/gm, '$1###')
    .split(/\n(?:[^\S\n]*\n)+/)
    .filter((part) => part.trim())
}

export const NewsBody = memo(function NewsBody({ id, body }: { id?: string; body: string }) {
  const parts = useMemo(() => newsParts(body).map(siteMarkdownToHtml), [body])
  return (
    <div id={id} className="flex flex-col gap-3">
      {parts.map((html, i) => (
        <HtmlView key={i} site html={html} from={FROM} className={PART} />
      ))}
    </div>
  )
})

export function newsStart(body: string): string[] {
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

export function NewsStart({ body }: { body: string }) {
  return (
    <span className="flex flex-col gap-2">
      {newsStart(body).map((html, i) => (
        <HtmlView key={i} site plain html={html} from={FROM} className={SMALL_PART} />
      ))}
    </span>
  )
}

export function NewsCard({ heading, age, body }: { heading: ReactNode; age: ReactNode; body: string }) {
  return (
    <article className="relative px-4 pb-4 pt-3 text-left">
      <div className="font-code text-xs leading-5 text-textTertiary">{age}</div>
      <h2 className="truncate text-[1.0625rem] font-semibold leading-[44px] text-textPrimary">{heading}</h2>
      <NewsBody body={body} />
    </article>
  )
}
