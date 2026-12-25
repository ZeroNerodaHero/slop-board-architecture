const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const two = (n: number) => String(n).padStart(2, '0')
const dayNumber = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY)

export function newsDay(at: number): string {
  const d = new Date(at)
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`
}

export function newsDayYear(at: number): string {
  return `${newsDay(at)} ${new Date(at).getFullYear()}`
}

export function newsMonth(at: number): string {
  const d = new Date(at)
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

export function newsMoment(at: number): string {
  const d = new Date(at)
  return `${WEEKDAYS[d.getDay()]} ${newsDayYear(at)}, ${two(d.getHours())}:${two(d.getMinutes())}`
}

export function newsAgo(at: number, now: number): string {
  const then = new Date(at)
  const past = Math.max(0, now - then.getTime())
  if (past < MINUTE) return 'just now'
  if (past < HOUR) return `${Math.floor(past / MINUTE)} min ago`
  const hours = Math.floor(past / HOUR)
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`
  const days = Math.max(1, dayNumber(new Date(now)) - dayNumber(then))
  return days === 1 ? 'yesterday' : `${days} days ago`
}

export function newsParts(body: string): string[] {
  return body
    .replace(/\r\n?/g, '\n')
    .replace(/^([^\S\n]*)##(?= +\S)/gm, '$1###')
    .split(/\n(?:[^\S\n]*\n)+/)
    .filter((part) => part.trim())
}

export function byMonth<T extends { publishedAt: number }>(posts: T[]): { month: string; posts: T[] }[] {
  const groups: { month: string; posts: T[] }[] = []
  for (const post of posts) {
    const month = newsMonth(post.publishedAt)
    const last = groups.at(-1)
    if (last?.month === month) last.posts.push(post)
    else groups.push({ month, posts: [post] })
  }
  return groups
}
