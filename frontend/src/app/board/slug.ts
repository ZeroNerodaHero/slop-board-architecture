const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz'

export function slugifySubject(subject: string): string {
  const clean = subject
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')
  return clean || 'thread'
}

export function randomSlugSuffix(len = 6): string {
  let out = ''
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(len)
    crypto.getRandomValues(bytes)
    for (let i = 0; i < len; i++) out += BASE36[bytes[i]! % 36]!
    return out
  }
  for (let i = 0; i < len; i++) out += BASE36[Math.floor(Math.random() * 36)]!
  return out
}

export function makeThreadSlug(subject: string): string {
  return `${slugifySubject(subject)}-${randomSlugSuffix()}`
}
