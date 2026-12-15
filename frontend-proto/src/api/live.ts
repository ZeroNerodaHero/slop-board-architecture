import { prefStore } from '@/prefs'

export type Read<T> = { ok: true; data: T } | { ok: false }

export async function readJson<T>(path: string): Promise<Read<T>> {
  if (prefStore.get().forceMock) return { ok: false }
  try {
    const res = await fetch(path, { method: 'GET', credentials: 'omit', headers: { accept: 'application/json' } })
    if (!res.ok) return { ok: false }
    return { ok: true, data: (await res.json()) as T }
  } catch {
    return { ok: false }
  }
}

export interface LiveChannel {
  name: string
  about?: string
  home?: boolean
  kind?: string
}

export interface LiveGroup {
  name: string
  slug?: string
  title?: string | null
  tag?: number | null
  badge?: string
  color?: string
  text_color?: string | null
  about?: string
  members?: number
  icon?: number | null
  banner?: number | null
  public?: boolean
  score?: number
  channels?: LiveChannel[]
  mine?: boolean
}

export interface Trending {
  updated_at?: number
  groups?: LiveGroup[]
}

export interface Explore {
  yours?: LiveGroup[]
  discover?: LiveGroup[]
}

export interface LiveLine {
  id: string
  from: string
  text?: string
  at: number
  avatar?: number | null
  verified?: boolean
  oauth_verified?: boolean
}

export interface LiveMember {
  name: string
  owner?: boolean
  avatar?: number | null
}

export interface LivePerson {
  name: string
  bio?: string
  about?: string
  avatar?: number | null
  verified?: boolean
  oauth_verified?: boolean
  presence?: string
  followers?: number
  joined_at?: string | null
  badge?: { name: string; title?: string | null; color?: string } | null
}

export interface AboutBlock {
  kind?: string
  md?: string
}

export interface AboutPage {
  blocks?: AboutBlock[]
}

export function groupWords(group: { name: string; title?: string | null; tag?: number | null }): { title: string; tag: string } {
  const title = group.title && group.title.length > 0 ? group.title : group.name
  const tag = group.tag == null ? '' : String(group.tag).padStart(4, '0')
  return { title, tag }
}

export function bannerUrl(name: string, version?: number | null): string | null {
  if (version == null) return null
  return `/api/groups/${encodeURIComponent(name)}/banner?v=${version}&w=960`
}
