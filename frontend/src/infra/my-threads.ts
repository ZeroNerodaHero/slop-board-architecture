import { useQuery } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import { request, type RequestOptions } from '@/infra/api'
import { accountAtom, meAtom, myIdAtom, onNobody, refreshMeInfo, viewerIs, viewerSure } from '@/infra/atoms/auth-atoms'
import { comesBack, quietAgain } from '@/infra/first-load'
import { forgetPicture } from '@/infra/kept-pictures'
import { lastWho } from '@/infra/last-who'
import { lastLogin } from '@/infra/login-mark'
import { dropOnSignChange } from '@/infra/private-read'
import { learnKeptCovers } from '@/infra/covered-pictures'
import { isRemoved, learnRemoved } from '@/infra/removed-pictures'
import { store } from '@/infra/store'

export interface MyThread {
  board: string
  hue: number
  slug: string
  subject: string
  archived: boolean
  excerpt: string | null
  text?: string | null
  thumb?: string | null
  thumbRemoved?: boolean
  thumbCover?: string
  video?: boolean
  no?: number | null
  replies?: number
  images?: number
  lastPostAt?: number | null
  at: number
}

interface Kept {
  opened: MyThread[]
  posted: MyThread[]
}

interface Answer {
  opened: Omit<MyThread, 'at'>[]
  posted: MyThread[]
}

const PREFIX = 'threads:mine:'
const GUEST = 'guest'
const MOST = 10
const EXCERPT = 140
export const KEPT_TEXT = 300
const QUERY = 'my-threads'
const NONE: Kept = { opened: [], posted: [] }

const unsaved = new Map<string, string>()
const listeners = new Set<() => void>()
let read: { key: string; text: string | null; kept: Kept } = { key: '', text: null, kept: NONE }

export const placeOf = ({ board, slug }: Pick<MyThread, 'board' | 'slug'>) => `${board}/${slug}`

function keyNow(): string | null {
  const me = store.get(meAtom)
  if (me === undefined) return null
  const id = me === null ? GUEST : store.get(myIdAtom)
  return id && PREFIX + id
}

function keyShown(): string | null {
  const who = store.get(meAtom) === undefined ? lastWho() : undefined
  return who ? PREFIX + (who.id ?? GUEST) : keyNow()
}

function textOf(key: string): string | null {
  const here = unsaved.get(key)
  if (here !== undefined) return here
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const isThread = (raw: unknown): raw is MyThread => {
  const one = raw as Partial<MyThread> | null
  return !!one && typeof one === 'object' && [one.board, one.slug, one.subject].every((word) => typeof word === 'string') && [one.hue, one.at].every(Number.isFinite)
}

const threadsIn = (raw: unknown): MyThread[] => (Array.isArray(raw) ? raw.filter(isThread) : [])

function keptAt(key: string | null): Kept {
  if (!key) return NONE
  const text = textOf(key)
  if (read.key === key && read.text === text) return read.kept
  let kept = NONE
  try {
    const raw = JSON.parse(text ?? '{}') as Partial<Kept> | null
    kept = { opened: threadsIn(raw?.opened), posted: threadsIn(raw?.posted) }
    learnRemoved(text ?? '', raw)
    learnKeptCovers(raw, text ?? '')
  } catch {}
  read = { key, text, kept }
  return kept
}

function tell() {
  for (const run of listeners) run()
}

function write(key: string, kept: Kept) {
  const text = JSON.stringify(kept)
  if (text === textOf(key)) return
  try {
    localStorage.setItem(key, text)
    unsaved.delete(key)
  } catch {
    unsaved.set(key, text)
  }
  tell()
}

function dropKeys(which: (key: string) => boolean) {
  for (const key of unsaved.keys()) if (which(key)) unsaved.delete(key)
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX) && which(key)) localStorage.removeItem(key)
  } catch {}
}

const newestFirst = (list: MyThread[]) => {
  const byPlace = new Map<string, MyThread>()
  for (const one of list) {
    const other = byPlace.get(placeOf(one))
    byPlace.set(placeOf(one), other && other.at > one.at ? other : one)
  }
  return [...byPlace.values()].toSorted((a, b) => b.at - a.at)
}

const anyone = () => true

export function recentOf({ opened, posted }: Kept, shown: (one: MyThread) => boolean = anyone): MyThread[] {
  const visits = newestFirst(opened)
  const visited = new Set(visits.map(placeOf))
  return [...visits, ...newestFirst(posted).filter((one) => !visited.has(placeOf(one)))].filter(shown).slice(0, MOST)
}

function takeOver() {
  const key = keyNow()
  if (!key || key === PREFIX + GUEST) return tell()
  const guest = keptAt(PREFIX + GUEST).opened
  dropKeys((other) => other !== key)
  const mine = keptAt(key)
  if (guest.length > 0) write(key, { ...mine, opened: newestFirst([...guest, ...mine.opened]).slice(0, MOST) })
  tell()
}

store.sub(meAtom, takeOver)
store.sub(myIdAtom, takeOver)

onNobody(() => {
  dropKeys((key) => key !== PREFIX + GUEST)
  tell()
})

type First = { text: string; thumb: string | null; thumbCover?: string; video: boolean; no: number }
export type Opened = Pick<MyThread, 'board' | 'hue' | 'slug' | 'subject' | 'archived'> & { first: First | null }

export const startOf = (text: string, most = KEPT_TEXT) =>
  Array.from(text.slice(0, 2 * most))
    .slice(0, most)
    .join('')

export function keepOpened(thread: Opened) {
  const key = keyNow()
  if (!key) return
  const { first, board, hue, slug, subject, archived } = thread
  const kept = keptAt(key)
  const before = [...kept.opened, ...kept.posted].find((one) => placeOf(one) === placeOf(thread))
  const { text, thumb, thumbCover, video, no } = first ?? before ?? {}
  const { replies, images, lastPostAt } = before ?? {}
  const excerpt = archived ? null : startOf(text ?? '', EXCERPT)
  write(key, {
    ...kept,
    opened: newestFirst([{ board, hue, slug, subject, archived, excerpt, text: startOf(text ?? '', KEPT_TEXT), thumb, ...(isRemoved(thumb) && { thumbRemoved: true }), ...(thumbCover && { thumbCover }), video, no, replies, images, lastPostAt, at: Date.now() }, ...kept.opened]).slice(
      0,
      MOST
    )
  })
}

export function dropOpened(place: Pick<MyThread, 'board' | 'slug'>) {
  const key = keyNow()
  if (!key) return
  const { opened, posted } = keptAt(key)
  const stays = (one: MyThread) => placeOf(one) !== placeOf(place)
  write(key, { opened: opened.filter(stays), posted: posted.filter(stays) })
}

export function useKeepOpened(thread: Opened | null, missing: Pick<MyThread, 'board' | 'slug'> | null) {
  const me = useAtomValue(meAtom)
  const noted = useRef<string | null>(null)
  const at = thread && placeOf(thread)
  const gone = missing && placeOf(missing)
  useEffect(() => {
    if (me === undefined || !thread || noted.current === at) return
    noted.current = at
    keepOpened(thread)
  }, [me, at])
  useEffect(() => {
    if (missing) dropOpened(missing)
  }, [me, gone])
}

function join({ opened, posted }: Answer, asked: MyThread[], key: string) {
  const facts = new Map(opened.map((one) => [placeOf(one), one]))
  const wasAsked = new Set(asked.map(placeOf))
  const now = keptAt(key).opened
  const still = now.flatMap((one) => {
    if (!wasAsked.has(placeOf(one))) return one
    const fact = facts.get(placeOf(one))
    if (one.thumb && fact?.thumb !== one.thumb) forgetPicture(one.thumb)
    return fact ? { ...one, thumbCover: undefined, ...fact, at: one.at } : []
  })
  write(key, { posted, opened: still })
}

async function ask(signal: AbortSignal, options: RequestOptions): Promise<null> {
  const account = store.get(accountAtom)
  const login = lastLogin()
  if (!keyNow() && viewerSure()) await refreshMeInfo()
  const key = keyNow()
  const changed = () => key !== keyNow() || account !== store.get(accountAtom) || login !== lastLogin() || !viewerSure()
  if (!key || changed()) throw new Error('login changed')
  const asked = keptAt(key).opened
  const answer = await request<Answer>('GET', `/api/me/threads?opened=${encodeURIComponent(asked.map(placeOf).join())}`, undefined, { signal, ...options })
  if (changed()) throw new Error('login changed')
  join(answer, asked, key)
  return null
}

dropOnSignChange({ queryKey: [QUERY] })

function subscribe(run: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith(PREFIX)) run()
  }
  listeners.add(run)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(run)
    window.removeEventListener('storage', onStorage)
  }
}

const queryOf = (me: string | null | undefined) => {
  const queryKey = [QUERY, me ?? '']
  return { queryKey, queryFn: ({ signal }: { signal: AbortSignal }) => ask(signal, quietAgain(queryKey)), meta: me ? comesBack('board') : undefined }
}

export function useMyThreads(shown: (one: MyThread) => boolean = anyone, on = true): MyThread[] {
  const me = useAtomValue(meAtom)
  const kept = useSyncExternalStore(subscribe, () => keptAt(keyShown()))
  useQuery({
    ...queryOf(me),
    enabled: () => on && viewerIs(me) && (me !== null || kept.opened.length > 0),
    refetchOnMount: 'always',
    refetchOnReconnect: 'always'
  })
  return useMemo(() => recentOf(kept, shown), [kept, shown])
}

export function useThreadsAsked(): boolean {
  const me = useAtomValue(meAtom)
  const { isFetched, fetchStatus } = useQuery({ ...queryOf(me), enabled: false })
  return isFetched || fetchStatus === 'paused'
}
