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

export const NEWS = '/news'

export const newsHash = (name: string): string => `#${encodeURIComponent(name)}`

export function newsPath(post: { id: string; slug: string }): string {
  return NEWS + newsHash(newsSlug(post.slug) || post.id)
}

function plain(name: string): string {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

export function newsNamed({ pathname, hash }: { pathname: string; hash: string }): string {
  if (/^\/news\/?$/.test(pathname)) return plain(hash.slice(1))
  return plain(/^\/news\/([^/]+)\/?$/.exec(pathname)?.[1] ?? '')
}

export function findNews<T extends { id: string; slug: string }>(posts: T[], wanted: string): T | undefined {
  const clean = newsSlug(wanted)
  return posts.find((p) => p.id === wanted || p.slug === wanted) ?? posts.find((p) => clean !== '' && newsSlug(p.slug) === clean)
}

export const isNewsPath = (path: string): boolean => /^\/news(?:\/[^/]*)?\/?$/.test(path)
