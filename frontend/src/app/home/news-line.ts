import { siteMarkdownToHtml } from '../../infra/markdown.ts'

const LINE_MAX = 400

export function newsLine(body: string): string {
  return siteMarkdownToHtml(body)
    .replace(/<br>|<\/(?:p|h2|h3|li|blockquote)>/g, ' ')
    .replace(/<[^>]*>/g, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LINE_MAX)
    .replace(/[\ud800-\udbff]$/, '')
}
