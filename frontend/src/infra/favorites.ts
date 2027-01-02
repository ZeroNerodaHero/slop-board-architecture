import { useQuery } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import { ApiError, quietly, request, statusOf } from '@/infra/api'
import { askAgain } from '@/infra/ask-again'
import { authDialogAtom, meAtom, onAccountLeft, openAuthDialog, sameAccount, viewerIs } from '@/infra/atoms/auth-atoms'
import { onEvents } from '@/infra/events'
import { comesBack, heldFailure, useFirstLoad } from '@/infra/first-load'
import { lastWho, tellWho } from '@/infra/last-who'
import { type MyThread, type Opened, placeOf, startOf } from '@/infra/my-threads'
import { dropOnSignChange, PRIVATE_READ } from '@/infra/private-read'
import { onceMore, queryClient, TAB_LONG } from '@/infra/query-client'
import { store } from '@/infra/store'

export interface Favorite extends MyThread {
  unread: number
}

export interface Favorites {
  watches: Favorite[]
  away: string[]
}

export type Starred = Omit<MyThread, 'at'>

export function starredOf({ first, ...thread }: Opened): Starred {
  return { ...thread, excerpt: null, text: startOf(first?.text ?? ''), thumb: first?.thumb ?? null, ...(first?.thumbCover && { thumbCover: first.thumbCover }), video: first?.video ?? false, no: first?.no ?? null }
}

interface Wish {
  thread: Starred
  on: boolean
  at: number
}

type Wishes = ReadonlyMap<string, Wish>

const KEY = 'favorites'
const NONE: Favorites = { watches: [], away: [] }
const OFFLINE = 'could not reach the server'
const BROKE = 'the server hit an error'
const LIVE_MS = 2000
const SAVE_MS = 15_000
const CATCH_UP_MS = 1_000
const TRIES = 8
const TRIES_ON_RETURN = 2

const listeners = new Set<() => void>()
let wishes: Wishes = new Map()
let saving = new Set<string>()
let failure: string | null = null
let asked: Pick<Wish, 'thread' | 'on'> | null = null

function tell() {
  for (const run of listeners) run()
}

function subscribe(run: () => void) {
  listeners.add(run)
  return () => {
    listeners.delete(run)
  }
}

function wish(place: string, next: Wish | null) {
  const now = new Map(wishes)
  if (next) now.set(place, next)
  else now.delete(place)
  wishes = now
  tell()
}

export function withWish(list: Favorites, { thread, on, at }: Wish): Favorites {
  const place = placeOf(thread)
  if (!on) return { watches: list.watches.filter((one) => placeOf(one) !== place), away: list.away.filter((one) => one !== place) }
  if (list.away.includes(place) || list.watches.some((one) => placeOf(one) === place)) return list
  return { ...list, watches: [{ ...thread, at, unread: 0 }, ...list.watches] }
}

export function withWishes(list: Favorites, all: Wishes): Favorites {
  return [...all.values()].reduce(withWish, list)
}

const pathOf = (place: string) => `/api/me/watches/${place.split('/').map(encodeURIComponent).join('/')}`

function wordsOf(err: unknown): string {
  if (!(err instanceof ApiError)) return OFFLINE
  if (err.data && typeof err.data === 'object' && 'error' in err.data) return err.message
  return err.status >= 500 && err.status !== 502 && err.status !== 504 ? BROKE : OFFLINE
}

const keyNow = () => [KEY, store.get(meAtom) ?? '']

let outOfDate = false
let catchUp: ReturnType<typeof setTimeout> | undefined
const again = askAgain(
  () => void askAfresh(),
  () => outOfDate,
  TRIES,
  TRIES_ON_RETURN
)

async function askAfresh() {
  const queryKey = keyNow()
  outOfDate = true
  await queryClient.cancelQueries({ queryKey })
  await queryClient.invalidateQueries({ queryKey })
}

function upToDate() {
  outOfDate = false
  again.stop()
}

function answerLost(err: unknown) {
  const status = statusOf(err) ?? 0
  if (status >= 400 && status < 500) return
  clearTimeout(catchUp)
  catchUp = setTimeout(() => void askAfresh(), CATCH_UP_MS)
}

onEvents((event) => {
  if (event.type !== 'link' || event.phase !== 'open' || !outOfDate) return
  if (queryClient.isFetching({ queryKey: keyNow() }) > 0) void askAfresh()
  else again.returned()
})

async function land(change: (list: Favorites) => Favorites) {
  const queryKey = keyNow()
  const asking = outOfDate || queryClient.isFetching({ queryKey }) > 0
  await queryClient.cancelQueries({ queryKey })
  queryClient.setQueryData<Favorites>(queryKey, (list) => list && change(list))
  if (asking || queryClient.getQueryData(queryKey) === undefined) await queryClient.invalidateQueries({ queryKey })
}

async function save(place: string) {
  const mine = saving
  const same = sameAccount()
  mine.add(place)
  try {
    for (let goal = wishes.get(place); goal; ) {
      const sent = goal
      await request(sent.on ? 'PUT' : 'DELETE', pathOf(place), undefined, { timeoutMs: SAVE_MS })
      if (!same()) return
      await land((list) => withWish(list, sent))
      if (!same()) return
      goal = wishes.get(place)
      if (goal?.on !== sent.on) continue
      wish(place, null)
      return
    }
  } catch (err) {
    if (!same()) return
    failure = wordsOf(err)
    wish(place, null)
    answerLost(err)
  } finally {
    mine.delete(place)
  }
}

export function setFavorite(thread: Starred, on: boolean) {
  const me = store.get(meAtom)
  if (typeof me !== 'string') {
    if (me === null && !on) return
    asked = { thread, on }
    if (me === null) openAuthDialog('login')
    return
  }
  const place = placeOf(thread)
  wish(place, { thread, on, at: Date.now() })
  if (!saving.has(place)) void save(place)
}

store.sub(meAtom, () => {
  const me = store.get(meAtom)
  if (!asked || me === undefined) return
  const { thread, on } = asked
  if (me === null && on) return openAuthDialog('login')
  asked = null
  setFavorite(thread, on)
})

store.sub(authDialogAtom, () => {
  if (store.get(authDialogAtom) === null && store.get(meAtom) === null) asked = null
})

onAccountLeft(() => {
  wishes = new Map()
  saving = new Set()
  failure = null
  asked = null
  clearTimeout(catchUp)
  upToDate()
  tell()
})

dropOnSignChange({ queryKey: [KEY] })

queryClient.getQueryCache().subscribe((event) => {
  if (event.type !== 'updated' || event.query.queryKey[0] !== KEY) return
  const { action } = event
  const me = store.get(meAtom)
  if (outOfDate && event.query.queryKey[1] === me) {
    if (action.type === 'fetch') again.asking()
    else if (action.type === 'success' && !action.manual) upToDate()
    else if (action.type === 'error' && !again.missed(action.error)) upToDate()
  }
  if (action.type !== 'success') return
  const stars = event.query.state.data as Favorites | undefined
  if (stars && typeof me === 'string' && event.query.queryKey[1] === me) tellWho({ stars })
})

export const useFavoriteFailure = (): string | null => useSyncExternalStore(subscribe, () => failure)

export function clearFavoriteFailure() {
  failure = null
  tell()
}

export function useFavorites({ on = true, fresh = false, last = false }: { on?: boolean; fresh?: boolean; last?: boolean } = {}) {
  const me = useAtomValue(meAtom)
  const wanted = useSyncExternalStore(subscribe, () => wishes)
  const queryKey = [KEY, me ?? '']
  const { data: own, isError, isFetching, refetch } = useQuery({
    queryKey,
    queryFn: ({ signal }) => request<Favorites>('GET', '/api/me/watches', undefined, { signal, ...quietly(outOfDate || !!heldFailure(queryKey)) }),
    retry: (count, err) => !outOfDate && onceMore(count, err),
    enabled: () => on && typeof me === 'string' && viewerIs(me),
    ...PRIVATE_READ,
    ...TAB_LONG,
    meta: comesBack(),
    refetchOnMount: fresh ? 'always' : true
  })
  const { failure: broken, retry } = useFirstLoad(queryKey, refetch)
  const data = own ?? (last ? lastWho()?.stars : undefined)
  const list = useMemo(() => withWishes(data ?? NONE, wanted), [data, wanted])
  const places = useMemo(() => new Set([...list.watches.map(placeOf), ...list.away]), [list])
  return {
    threads: list.watches,
    has: (place: string) => places.has(place),
    saved: (place: string) => !wanted.has(place) && places.has(place),
    known: me === null || data !== undefined,
    failed: me !== null && data === undefined && (!!broken || (isError && !isFetching)),
    retry: () => void retry()
  }
}

const unseen = (list: Favorites, place: string): Favorites => ({ ...list, watches: list.watches.map((one) => (placeOf(one) === place && one.unread > 0 ? { ...one, unread: 0 } : one)) })

async function saw(place: string) {
  const same = sameAccount()
  try {
    await request('POST', `${pathOf(place)}/seen`, {}, { report: false })
    if (same()) await land((list) => unseen(list, place))
  } catch {}
}

export function useSeenFavorite(place: string, starred: boolean, newest: number | undefined) {
  const told = useRef({ place: '', newest: 0 })
  useEffect(() => {
    if (!starred || newest === undefined) return
    if (told.current.place !== place) told.current = { place, newest: 0 }
    const now = () => {
      if (document.visibilityState !== 'visible' || told.current.newest >= newest) return
      told.current = { place, newest }
      void saw(place)
    }
    const timer = window.setTimeout(now, told.current.newest === 0 ? 0 : LIVE_MS)
    document.addEventListener('visibilitychange', now)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', now)
    }
  }, [place, starred, newest])
}
