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

export function findNews<T extends { id: string; slug: string }>(posts: T[], wanted: string): T | undefined {
  const clean = newsSlug(wanted)
  return posts.find((p) => p.id === wanted || p.slug === wanted) ?? posts.find((p) => clean !== '' && newsSlug(p.slug) === clean)
}
