import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { findNews, NEWS, newsHash, newsNamed, newsPath } from '@/app/home/news-slug'
import type { SiteNewsPost } from '@/contracts/get-site-news'
import { pageRoom, pageTo, pageTop } from '@/infra/keyboard'
import { keepsNoTop, keptTop } from '@/infra/scroll-memory'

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

const list = () => document.querySelector<HTMLElement>('#news-list')
const entries = () => [...document.querySelectorAll<HTMLElement>('#news-list > [data-entry]')]
const entryOf = (id: string) => entries().find((one) => one.dataset.entry === id)
const under = () => parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0
const shapeNow = () => `${list()?.offsetHeight} ${under()}`
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

function topOf(entry: HTMLElement): number {
  const margin = parseFloat(getComputedStyle(entry).scrollMarginTop) || 0
  return Math.max(0, Math.min(pageRoom(), Math.round(entry.getBoundingClientRect().top + pageTop() - under() - margin)))
}

const isAtTop = (entry: HTMLElement) => Math.abs(pageTop() - topOf(entry)) <= 1

export function useNewsAddress(waits: boolean) {
  const place = useLocation()
  const navigate = useNavigate()
  const named = newsNamed(place)
  const { key, pathname, search } = place
  useLayoutEffect(() => {
    if (!named || !waits) return
    keepsNoTop(key)
    pageTo(0)
    return () => keepsNoTop(null)
  }, [key, named, waits])
  useEffect(() => {
    if (named && pathname !== NEWS) void navigate({ pathname: NEWS, search, hash: newsHash(named) }, { replace: true })
  }, [key])
  return useCallback(
    (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest('a') : null
      if (!a || a.origin !== window.location.origin || (a.target && a.target !== '_self') || !newsNamed(a)) return
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      void navigate({ pathname: NEWS, hash: newsHash(newsNamed(a)) }, { replace: true })
    },
    [navigate]
  )
}

export function useNewsJump(posts: SiteNewsPost[]): string | undefined {
  const place = useLocation()
  const navigate = useNavigate()
  const { key, hash, pathname, search } = place
  const named = newsNamed(place)
  const post = named ? findNews(posts, named) : undefined
  const aim = post?.id
  const [current, setCurrent] = useState(posts[0]?.id)
  const jump = useRef<Jump>({ asked: '', landed: '', id: null, glides: false, shape: '' })
  const renamed = useRef(false)

  const settle = useCallback(() => {
    const now = jump.current
    const entry = now.id && entryOf(now.id)
    if (!now.id || !entry) return
    now.shape = shapeNow()
    if (!isAtTop(entry)) pageTo(topOf(entry), now.glides ? 'smooth' : 'instant')
    if (isAtTop(entry)) now.glides = false
    setCurrent(now.id)
  }, [])
  const resettle = useCallback(() => {
    if (jump.current.shape !== shapeNow()) settle()
  }, [settle])

  useLayoutEffect(() => {
    const now = jump.current
    if (now.landed === key) return
    const before = now.asked
    now.asked = key
    if (renamed.current) {
      renamed.current = false
      now.landed = key
      return
    }
    const kept = pathname === NEWS ? keptTop(key) : undefined
    if (!named || kept !== undefined) {
      now.landed = key
      now.id = null
      if (kept === undefined) return
      pageTo(kept)
      const entry = aim && entryOf(aim)
      if (entry && isAtTop(entry)) now.id = aim
      return settle()
    }
    if (!aim) {
      now.id = null
      if (before !== key) pageTo(0)
      return
    }
    now.landed = key
    now.glides = before !== '' && before !== key && now.id !== aim && !still()
    now.id = aim
    settle()
    queueMicrotask(resettle)
  }, [key, pathname, named, aim, settle, resettle])

  useEffect(() => {
    if (!post || pathname !== NEWS) return
    const right = newsPath(post)
    if (key !== 'default' && right === NEWS + hash) return
    renamed.current = true
    void navigate({ pathname: NEWS, search, hash: right.slice(NEWS.length) }, { replace: true })
  }, [key, post])

  useLayoutEffect(() => {
    const log = list()
    if (!log) return
    const grown = new ResizeObserver(resettle)
    grown.observe(log)
    return () => grown.disconnect()
  }, [resettle])

  useEffect(() => {
    const letGo = () => {
      jump.current.id = null
      jump.current.landed = jump.current.asked
    }
    const pressed = () => {
      if (jump.current.glides) letGo()
    }
    for (const kind of SCROLLS) window.addEventListener(kind, letGo, { passive: true })
    for (const kind of PRESSES) window.addEventListener(kind, pressed, { passive: true })
    return () => {
      for (const kind of SCROLLS) window.removeEventListener(kind, letGo)
      for (const kind of PRESSES) window.removeEventListener(kind, pressed)
    }
  }, [])

  useEffect(() => {
    let frame = 0
    const read = () => {
      frame = 0
      const now = jump.current
      const held = now.id && entryOf(now.id)
      if (held) {
        if (isAtTop(held)) now.glides = false
        else if (!now.glides && now.shape === shapeNow()) now.id = null
        if (now.id) return
      }
      const aimed = aim && entryOf(aim)
      if (aimed && isAtTop(aimed)) return setCurrent(aim)
      const line = under() + READING_ROOM
      let at = posts[0]?.id
      for (const entry of entries()) {
        if (entry.getBoundingClientRect().top > line) break
        at = entry.dataset.entry
      }
      setCurrent(at)
    }
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(read)
    }
    const resized = () => {
      settle()
      soon()
    }
    read()
    window.addEventListener('scroll', soon, { passive: true })
    window.addEventListener('resize', resized)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', soon)
      window.removeEventListener('resize', resized)
    }
  }, [posts, aim, settle])
  return current
}
