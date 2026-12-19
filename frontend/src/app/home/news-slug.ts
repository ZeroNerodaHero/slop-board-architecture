const SLUG_MAX = 80

export function newsSlug(text: string): string {
  let out = ''
  for (const ch of text) {
    if (/^[a-zA-Z0-9]$/.test(ch)) out += ch.toLowerCase()
    else if (out && !out.endsWith('-')) out += '-'
    if (out.length >= SLUG_MAX) break
  }
  return out.replace(/-+$/, '')
}

export function newsPath(post: { id: string; slug: string }): string {
  return `/news/${encodeURIComponent(newsSlug(post.slug) || post.id)}`
}

export function newsLinkShown(href: string): string {
  if (href.startsWith('/')) return href
  try {
    return new URL(href).hostname.replace(/^www\./, '')
  } catch {
    return href
  }
}

export function sameNews(post: { id: string; slug: string }, wanted: string): boolean {
  const clean = newsSlug(wanted)
  return post.id === wanted || post.slug === wanted || (clean !== '' && newsSlug(post.slug) === clean)
}
