export const SITE_NEWS_PATH = '/api/site-news'

export interface SiteNewsItem {
  id: string
  title: string
  body?: string
  created_at: string
}

const NEWS: SiteNewsItem[] = [
  { id: 'boards-open', title: 'boards are open', created_at: '2026-12-14T12:00:00Z' },
  { id: 'groups-stay', title: 'groups stay up', created_at: '2026-12-13T12:00:00Z' },
  { id: 'meta-up', title: 'meta stays on', created_at: '2026-12-12T12:00:00Z' },
  { id: 'voice-on', title: 'voice stays on', created_at: '2026-12-11T12:00:00Z' }
]

export function getSiteNews(): SiteNewsItem[] {
  return NEWS
}
