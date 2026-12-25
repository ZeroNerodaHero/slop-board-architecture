export type StoryPlace = 'lead' | 'half' | 'ad' | 'wide-ad' | 'classified'

export const FRONT_STORIES = 16
const BIG_STORIES = 3

export function frontPage(count: number): StoryPlace[] {
  const small = count - BIG_STORIES
  return Array.from({ length: count }, (_, at) => {
    if (at === 0) return 'lead'
    if (small < 0) return 'classified'
    if (at < BIG_STORIES) return 'half'
    const left = small - (small % 3)
    if (at - BIG_STORIES < left) return 'ad'
    return small % 3 === 1 ? 'classified' : 'wide-ad'
  })
}

export function smallStories(count: number): number {
  return Math.max(0, count - BIG_STORIES)
}

export const HOME_VIEWS = ['bulletin', 'boards', 'groups', 'profile'] as const

export type HomeView = (typeof HOME_VIEWS)[number]

export function viewAt(asked: string | null): number {
  return Math.max(0, HOME_VIEWS.findIndex((view) => view === asked))
}

export function homePath(at: number): string {
  return at > 0 ? `/?view=${HOME_VIEWS[at]}` : '/'
}

export interface RailMark {
  x: number
  w: number
}

export function rowAt(marks: readonly RailMark[], part: number, room: number, pad: number): number {
  const rest = (at: number) => {
    const mark = marks[at]
    if (!mark) return 0
    const least = mark.x + mark.w + pad - room
    return least <= 0 ? 0 : Math.max(0, (marks.find((one) => one.x - pad >= least) ?? mark).x - pad)
  }
  const near = Math.max(0, Math.min(marks.length - 1, part))
  const from = rest(Math.floor(near))
  return from + (rest(Math.ceil(near)) - from) * (near % 1)
}

export function wordShows(mark: RailMark, left: number, room: number): boolean {
  return mark.x - left >= -1 && mark.x + mark.w - left <= room + 1
}

export function railAt(marks: readonly RailMark[], part: number): RailMark {
  const last = marks.length - 1
  const first = marks[0]
  const end = marks[last]
  if (!first || !end) return { x: 0, w: 0 }
  if (part <= 0) return { x: first.x, w: Math.max(0, first.w * (1 + part * 2)) }
  if (part >= last) {
    const w = Math.max(0, end.w * (1 - (part - last) * 2))
    return { x: end.x + end.w - w, w }
  }
  const at = Math.floor(part)
  const from = marks[at] ?? first
  const to = marks[at + 1] ?? end
  const f = part - at
  const slow = f < 0.5 ? f * 0.7 : 0.35 + (f - 0.5) * 1.3
  const fast = f < 0.5 ? f * 1.3 : 0.65 + (f - 0.5) * 0.7
  const x = from.x + (to.x - from.x) * slow
  const right = from.x + from.w + (to.x + to.w - from.x - from.w) * fast
  return { x, w: right - x }
}
