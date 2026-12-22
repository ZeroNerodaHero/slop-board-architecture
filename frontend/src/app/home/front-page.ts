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

export function editionDay(now: Date): string {
  return now.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '').toLowerCase()
}

export const HOME_VIEWS = ['bulletin', 'boards', 'groups'] as const

export type HomeView = (typeof HOME_VIEWS)[number]

export function viewAt(asked: string | null): number {
  return Math.max(0, HOME_VIEWS.findIndex((view) => view === asked))
}

export function homePath(at: number): string {
  return at > 0 ? `/?view=${HOME_VIEWS[at]}` : '/'
}
