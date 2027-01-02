import { type MouseEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { findNews, isNewsPath, NEWS, newsHash, newsNamed, newsPath } from '@/app/home/news-slug'
import type { SiteNewsPost } from '@/contracts/get-site-news'
import { keptPlaces } from '@/infra/kept-tops'

const READING_ROOM = 48
const SCROLLS = ['wheel', 'touchmove'] as const
const PRESSES = ['keydown', 'pointerdown'] as const

interface Jump {
  asked: string
  landed: string
  id: string | null
  glides: boolean
  shape: string
}

interface Spot {
  id: string
  off: number
}

const spots = keptPlaces<Spot>('news-spots')
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const spotOf = (key: string) => (key === 'default' ? undefined : spots.get(key))

function measured(box: HTMLElement) {
  const list = () => box.querySelector<HTMLElement>('#news-list')
  const entries = () => [...box.querySelectorAll<HTMLElement>('#news-list > [data-entry]')]
  const entryOf = (id: string) => entries().find((one) => one.dataset.entry === id)
  const offOf = (entry: HTMLElement) => entry.getBoundingClientRect().top - box.getBoundingClientRect().top
  const clamped = (top: number) => Math.max(0, Math.min(box.scrollHeight - box.clientHeight, Math.round(top)))
  const topOf = (entry: HTMLElement) => clamped(offOf(entry) + box.scrollTop - (parseFloat(getComputedStyle(entry).scrollMarginTop) || 0))
  return {
    list,
    entries,
    entryOf,
    offOf,
    topOf,
    isAtTop: (entry: HTMLElement) => Math.abs(box.scrollTop - topOf(entry)) <= 1,
    shape: () => `${list()?.offsetHeight} ${box.clientHeight}`,
    to: (top: number, behavior: ScrollBehavior = 'instant') => box.scrollTo({ top, behavior })
  }
}

export function useNewsAddress() {
  const { key, pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const named = newsNamed({ pathname, hash })
  useEffect(() => {
    if (named && pathname !== NEWS) void navigate({ pathname: NEWS, search, hash: newsHash(named) }, { replace: true })
  }, [key])
  const stay = useCallback(
    (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest('a') : null
      if (!a || a.origin !== window.location.origin || (a.target && a.target !== '_self') || !isNewsPath(a.pathname)) return
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      const name = newsNamed(a)
      void navigate({ pathname: NEWS, hash: name ? newsHash(name) : '' }, { replace: true })
    },
    [navigate]
  )
  const [first] = useState(() => ({ key, name: pathname === NEWS ? spotOf(key)?.id : undefined }))
  return { stay, sought: (first.key === key && first.name) || named }
}

export function useNewsJump(ref: RefObject<HTMLElement | null>, posts: SiteNewsPost[], shown: boolean, waits: boolean): string | undefined {
  const place = useLocation()
  const navigate = useNavigate()
  const { key, hash, pathname, search } = place
  const named = newsNamed(place)
  const post = named ? findNews(posts, named) : undefined
  const aim = post?.id
  const [current, setCurrent] = useState(posts[0]?.id)
  const jump = useRef<Jump>({ asked: '', landed: '', id: null, glides: false, shape: '' })
  const renamed = useRef(false)
  const keyNow = useRef(key)

  const settle = useCallback(() => {
    const box = ref.current
    const now = jump.current
    if (!box || !now.id) return
    const at = measured(box)
    const entry = at.entryOf(now.id)
    if (!entry) return
    now.shape = at.shape()
    if (!at.isAtTop(entry)) at.to(at.topOf(entry), now.glides ? 'smooth' : 'instant')
    if (at.isAtTop(entry)) now.glides = false
    setCurrent(now.id)
  }, [ref])
  const resettle = useCallback(() => {
    if (ref.current && jump.current.shape !== measured(ref.current).shape()) settle()
  }, [ref, settle])

  useLayoutEffect(() => {
    keyNow.current = key
    const box = ref.current
    const now = jump.current
    if (!box || !shown || now.landed === key) return
    const before = now.asked
    if (renamed.current) {
      renamed.current = false
      now.asked = key
      now.landed = key
      return
    }
    if (waits) {
      now.id = null
      return
    }
    now.asked = key
    const at = measured(box)
    const spot = before === '' && pathname === NEWS ? spotOf(key) : undefined
    const entry = spot && at.entryOf(spot.id)
    if (!named || entry) {
      now.landed = key
      now.id = null
      if (!entry || !spot) return setCurrent((was) => was ?? posts[0]?.id)
      at.to(at.offOf(entry) + box.scrollTop - spot.off)
      const aimed = aim && at.entryOf(aim)
      if (aimed && at.isAtTop(aimed)) now.id = aim
      return settle()
    }
    if (!aim) {
      now.id = null
      if (before !== key) at.to(0)
      return
    }
    now.landed = key
    now.glides = before !== '' && before !== key && now.id !== aim && !still()
    now.id = aim
    settle()
    queueMicrotask(resettle)
  }, [ref, key, pathname, named, aim, shown, waits, settle, resettle])

  useEffect(() => {
    if (!post || pathname !== NEWS) return
    const right = newsPath(post)
    if (key !== 'default' && right === NEWS + hash) return
    renamed.current = true
    void navigate({ pathname: NEWS, search, hash: right.slice(NEWS.length) }, { replace: true })
  }, [key, post])

  useLayoutEffect(() => {
    const box = ref.current
    const log = shown && box && measured(box).list()
    if (!log) return
    const grown = new ResizeObserver(resettle)
    grown.observe(log)
    grown.observe(box)
    return () => grown.disconnect()
  }, [ref, shown, resettle])

  useEffect(() => {
    const box = ref.current
    if (!box) return
    const letGo = () => {
      jump.current.id = null
      jump.current.landed = keyNow.current
    }
    const pressed = () => {
      if (jump.current.glides) letGo()
    }
    for (const kind of SCROLLS) box.addEventListener(kind, letGo, { passive: true })
    for (const kind of PRESSES) window.addEventListener(kind, pressed, { passive: true })
    return () => {
      for (const kind of SCROLLS) box.removeEventListener(kind, letGo)
      for (const kind of PRESSES) window.removeEventListener(kind, pressed)
    }
  }, [ref])

  useEffect(() => {
    const box = ref.current
    if (!box || !shown) return
    const at = measured(box)
    let frame = 0
    const keep = (entry: HTMLElement | undefined) => {
      if (entry?.dataset.entry && jump.current.landed === keyNow.current && !jump.current.glides) spots.set(keyNow.current, { id: entry.dataset.entry, off: Math.round(at.offOf(entry)) })
    }
    const read = () => {
      frame = 0
      const now = jump.current
      const held = now.id && at.entryOf(now.id)
      if (held) {
        if (at.isAtTop(held)) now.glides = false
        else if (!now.glides && now.shape === at.shape()) now.id = null
        if (now.id) return keep(held)
      }
      const aimed = aim && at.entryOf(aim)
      if (aimed && at.isAtTop(aimed)) {
        keep(aimed)
        return setCurrent(aim)
      }
      let top: HTMLElement | undefined
      for (const entry of at.entries()) {
        if (top && at.offOf(entry) > READING_ROOM) break
        top = entry
      }
      keep(top)
      setCurrent(top?.dataset.entry)
    }
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(read)
    }
    read()
    box.addEventListener('scroll', soon, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      box.removeEventListener('scroll', soon)
    }
  }, [ref, posts, aim, key, shown])
  return current
}
