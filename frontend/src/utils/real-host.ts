export function shownHost(href: string): string {
  return new URL(href).hostname.replace(/^www\./, '')
}

export function realHost(typed: string, href: string): string | null {
  const host = (typed.replace(/^https?:\/\//i, '').split(/[/?#]/, 1)[0] ?? '').replace(/:\d*$/, '').replace(/[A-Z]+/g, (letters) => letters.toLowerCase())
  return host === new URL(href).hostname ? null : shownHost(href)
}
