import { useSyncExternalStore } from 'react'

import {
  BOARDS,
  boardOf,
  cardOf,
  feedOf,
  type AnonChat,
  type AnonRequest,
  type CreateAnonRequestBody,
  type CreateDiaryBody,
  type CreateReplyBody,
  type CreateThreadBody,
  type DiaryEntry,
  type DmThread,
  type FeedItem,
  type Filter,
  type LocalLine,
  type NewsItem,
  type Note,
  type Post,
  type SendAnonBody,
  type SendDmBody,
  type Thread,
  type ThreadCard
} from '@/contracts/model'
import { LIVE_LINES, diaryPool, nextPostId, seedChats, seedDiary, seedDms, seedNews, seedNotes, seedRequests, seedThreads } from '@/mocks/seed'

const KEY = 'proto-world'
const YOU = 'c0ffee01'

interface Saved {
  anons?: Record<string, string>
  filters?: Record<string, Filter>
  watched?: Record<string, number>
  requests?: AnonRequest[]
  chats?: AnonChat[]
  diaryExtra?: DiaryEntry[]
  diaryPins?: Record<string, boolean>
  dms?: DmThread[]
  notes?: Note[]
  follows?: Record<string, boolean>
  joins?: Record<string, boolean>
  userPosts?: { thread: string; post: Post }[]
  userThreads?: Thread[]
  localLines?: Record<string, LocalLine[]>
}

interface State {
  threads: Thread[]
  feed: FeedItem[]
  paused: boolean
  hover: boolean
  queued: Post[]
  requests: AnonRequest[]
  chats: AnonChat[]
  diary: DiaryEntry[]
  notes: Note[]
  dms: DmThread[]
  watched: Record<string, number>
  filters: Record<string, Filter>
  follows: Record<string, boolean>
  joins: Record<string, boolean>
  anons: Record<string, string>
  localLines: Record<string, LocalLine[]>
  news: NewsItem[]
}

function emptyFilter(): Filter {
  return { keyword: '', hidden: [] }
}

function loadSaved(): Saved {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Saved) : {}
  } catch {
    return {}
  }
}

function hex4(): string {
  const bytes = new Uint8Array(4)
  crypto.getRandomValues(bytes)
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function build(): State {
  const now = Date.now()
  const saved = loadSaved()
  const threads = seedThreads(now)
  for (const thread of saved.userThreads ?? []) {
    if (!threads.some((item) => item.slug === thread.slug)) threads.push(thread)
  }
  for (const extra of saved.userPosts ?? []) {
    const thread = threads.find((item) => item.slug === extra.thread)
    if (!thread || thread.posts.some((post) => post.id === extra.post.id)) continue
    thread.posts.push(extra.post)
    thread.bumpedAt = Math.max(thread.bumpedAt, extra.post.at)
  }
  const requests = saved.requests ?? seedRequests(now)
  for (const request of requests) {
    const thread = threads.find((item) => item.slug === request.threadSlug)
    const post = thread?.posts.find((item) => item.id === request.postId) ?? thread?.posts[0]
    if (post) request.postId = post.id
  }
  const anons = { 'tech/fan-curve-2401': YOU, ...(saved.anons ?? {}) }
  const feed = threads
    .flatMap((thread) => thread.posts.map((post) => feedOf(thread, post)))
    .sort((a, b) => b.at - a.at)
    .slice(0, 60)
  return {
    threads,
    feed,
    paused: false,
    hover: false,
    queued: [],
    requests,
    chats: saved.chats ?? seedChats(now),
    diary: mergeDiary(seedDiary(now), saved),
    notes: saved.notes ?? seedNotes(now),
    dms: saved.dms ?? seedDms(now),
    watched: saved.watched ?? { 'fan-curve-2401': now - 30 * 60_000 },
    filters: saved.filters ?? {},
    follows: saved.follows ?? {},
    joins: saved.joins ?? {},
    anons,
    localLines: saved.localLines ?? {},
    news: seedNews(now)
  }
}

function mergeDiary(seed: DiaryEntry[], saved: Saved): DiaryEntry[] {
  const extras = saved.diaryExtra ?? []
  const pins = saved.diaryPins ?? {}
  const all = [...extras, ...seed]
  return all.map((entry) => (entry.id in pins ? { ...entry, pinned: pins[entry.id]! } : entry))
}

let state = build()
const listeners = new Set<() => void>()
let tickAt = 0

function emit() {
  listeners.forEach((fn) => fn())
}

function persist() {
  if (typeof localStorage === 'undefined') return
  const pins: Record<string, boolean> = {}
  for (const entry of state.diary) pins[entry.id] = entry.pinned
  const saved: Saved = {
    anons: state.anons,
    filters: state.filters,
    watched: state.watched,
    requests: state.requests,
    chats: state.chats,
    diaryExtra: state.diary.filter((entry) => entry.id.startsWith('user-')),
    diaryPins: pins,
    dms: state.dms,
    notes: state.notes,
    follows: state.follows,
    joins: state.joins,
    userPosts: state.threads.flatMap((thread) => thread.posts.filter((post) => post.you && post.id >= 40000).map((post) => ({ thread: thread.slug, post }))),
    userThreads: state.threads.filter((thread) => thread.id.startsWith('user-')),
    localLines: state.localLines
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(saved))
  } catch {
    return
  }
}

function commit(keep = true) {
  state = { ...state }
  if (keep) persist()
  emit()
}

function holding(): boolean {
  return state.paused || state.hover
}

function threadBySlug(slug: string): Thread | undefined {
  return state.threads.find((thread) => thread.slug === slug)
}

function anonKey(board: string, slug: string): string {
  return `${board}/${slug}`
}

function ensureAnon(board: string, slug: string): string {
  const key = anonKey(board, slug)
  const have = state.anons[key]
  if (have) return have
  const anon = hex4()
  state.anons = { ...state.anons, [key]: anon }
  return anon
}

function applyPost(thread: Thread, post: Post) {
  thread.posts = [...thread.posts, post]
  if (!thread.sunk && !thread.closed && !thread.archived) thread.bumpedAt = post.at
  state.feed = [feedOf(thread, post), ...state.feed].slice(0, 80)
  state.threads = state.threads.map((item) => (item.slug === thread.slug ? thread : item))
}

function makeLive(): Post | null {
  const open = state.threads.filter((thread) => !thread.closed && !thread.archived)
  if (open.length === 0) return null
  const thread = open[tickAt % open.length]!
  tickAt += 1
  const lines = LIVE_LINES[thread.board] ?? ['a new post landed']
  const text = lines[tickAt % lines.length]!
  return {
    id: nextPostId(),
    threadId: thread.slug,
    board: thread.board,
    anon: ANON_POOL[tickAt % ANON_POOL.length]!,
    trip: null,
    text,
    image: null,
    at: Date.now(),
    you: false
  }
}

const ANON_POOL = ['a4e91c20', 'b71d88aa', '09fc33e1', 'd2a6b704', 'e85c19ff', '14ab77c0']

function flush() {
  if (state.queued.length === 0) return
  const queued = state.queued
  state.queued = []
  for (const post of queued) {
    const thread = threadBySlug(post.threadId)
    if (thread) applyPost(thread, post)
  }
}

export const world = {
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  get: () => state,
  boards: () => BOARDS,
  news: () => state.news,
  feed: () => state.feed,
  paused: () => state.paused,
  queued: () => state.queued.length,
  setPaused(paused: boolean) {
    state.paused = paused
    if (!holding()) flush()
    commit(false)
  },
  setHover(hover: boolean) {
    state.hover = hover
    if (!holding()) flush()
    commit(false)
  },
  tick() {
    const post = makeLive()
    if (!post) return
    if (holding()) {
      state.queued = [...state.queued, post].slice(-30)
      commit(false)
      return
    }
    const thread = threadBySlug(post.threadId)
    if (!thread) return
    applyPost(thread, post)
    commit(false)
  },
  counts() {
    const counts: Record<string, number> = {}
    for (const board of BOARDS) counts[board.slug] = state.threads.filter((thread) => thread.board === board.slug && !thread.archived).length
    return counts
  },
  threadsFor(board: string): { active: ThreadCard[]; archived: ThreadCard[] } {
    const spec = boardOf(board)
    const mine = state.threads.filter((thread) => thread.board === board)
    const archived = mine.filter((thread) => thread.archived).map(cardOf)
    let active = mine.filter((thread) => !thread.archived).sort((a, b) => {
      if (a.sunk !== b.sunk) return a.sunk ? 1 : -1
      return b.bumpedAt - a.bumpedAt
    })
    if (spec && !spec.sinkOnly && active.length > spec.slots) {
      archived.unshift(...active.slice(spec.slots).map(cardOf))
      active = active.slice(0, spec.slots)
    }
    return { active: active.map(cardOf), archived }
  },
  thread(board: string, slug: string): Thread | undefined {
    return state.threads.find((thread) => thread.board === board && thread.slug === slug)
  },
  anon(board: string, slug: string): string {
    return state.anons[anonKey(board, slug)] ?? ''
  },
  ensureAnon(board: string, slug: string): string {
    const anon = ensureAnon(board, slug)
    commit()
    return anon
  },
  filter(board: string): Filter {
    return state.filters[board] ?? emptyFilter()
  },
  setKeyword(board: string, keyword: string) {
    const prev = state.filters[board] ?? emptyFilter()
    state.filters = { ...state.filters, [board]: { ...prev, keyword } }
    commit()
  },
  hide(board: string, slug: string) {
    const prev = state.filters[board] ?? emptyFilter()
    if (prev.hidden.includes(slug)) return
    state.filters = { ...state.filters, [board]: { ...prev, hidden: [...prev.hidden, slug] } }
    commit()
  },
  unhide(board: string, slug: string) {
    const prev = state.filters[board] ?? emptyFilter()
    state.filters = { ...state.filters, [board]: { ...prev, hidden: prev.hidden.filter((item) => item !== slug) } }
    commit()
  },
  watch(slug: string, on: boolean) {
    const watched = { ...state.watched }
    if (on) watched[slug] = Date.now()
    else delete watched[slug]
    state.watched = watched
    commit()
  },
  seen(slug: string) {
    if (!(slug in state.watched)) return
    state.watched = { ...state.watched, [slug]: Date.now() }
    commit()
  },
  unread(slug: string): number {
    const seen = state.watched[slug]
    if (seen == null) return 0
    const thread = threadBySlug(slug)
    if (!thread) return 0
    return thread.posts.filter((post) => post.at > seen).length
  },
  unreadTotal(): number {
    return Object.keys(state.watched).reduce((sum, slug) => sum + world.unread(slug), 0)
  },
  createThread(body: CreateThreadBody): Thread | null {
    const board = boardOf(body.board)
    if (!board) return null
    const id = `user-${nextPostId()}`
    const slug = `${body.subject.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'thread'}-${id}`
    const anon = ensureAnon(body.board, slug)
    const now = Date.now()
    const post: Post = { id: nextPostId(), threadId: slug, board: body.board, anon, trip: body.trip, text: body.text, image: body.image, at: now, you: true }
    const prev = body.continues ? threadBySlug(body.continues) : undefined
    const thread: Thread = {
      id,
      board: body.board,
      slug,
      subject: body.subject.trim(),
      createdAt: now,
      bumpedAt: now,
      archived: false,
      closed: false,
      sunk: false,
      continuesFrom: prev ? prev.slug : null,
      continuedIn: null,
      posts: [post]
    }
    if (prev && !prev.continuedIn) {
      prev.continuedIn = slug
      state.threads = state.threads.map((item) => (item.slug === prev.slug ? { ...prev } : item))
    }
    state.threads = [thread, ...state.threads]
    state.feed = [feedOf(thread, post), ...state.feed]
    commit()
    return thread
  },
  createReply(body: CreateReplyBody): Post | null {
    const thread = state.threads.find((item) => item.board === body.board && item.slug === body.slug)
    if (!thread || thread.closed || thread.archived) return null
    const anon = ensureAnon(body.board, body.slug)
    const post: Post = {
      id: nextPostId(),
      threadId: thread.slug,
      board: thread.board,
      anon,
      trip: body.trip,
      text: body.text,
      image: body.image,
      at: Date.now(),
      you: true
    }
    applyPost(thread, post)
    commit()
    return post
  },
  requests: () => state.requests,
  pendingCount(): number {
    return state.requests.filter((request) => request.incoming && request.status === 'pending').length
  },
  createRequest(body: CreateAnonRequestBody): AnonRequest {
    const request: AnonRequest = {
      id: `req-${nextPostId()}`,
      board: body.board,
      threadSlug: body.threadSlug,
      postId: body.postId,
      fromAnon: ensureAnon(body.board, body.threadSlug),
      text: body.text,
      at: Date.now(),
      incoming: false,
      status: 'sent',
      chatId: null
    }
    state.requests = [request, ...state.requests]
    commit()
    return request
  },
  ignore(id: string) {
    state.requests = state.requests.map((request) => (request.id === id ? { ...request, status: 'ignored' } : request))
    commit()
  },
  accept(id: string, reveal: boolean): string | null {
    const request = state.requests.find((item) => item.id === id)
    if (!request || request.status !== 'pending') return request?.chatId ?? null
    const chatId = `chat-${nextPostId()}`
    const chat: AnonChat = {
      id: chatId,
      themAnon: request.fromAnon,
      youRevealed: reveal,
      themRevealed: false,
      themName: null,
      messages: [{ id: `m-${nextPostId()}`, from: 'them', text: request.text, at: request.at }]
    }
    state.chats = [chat, ...state.chats]
    state.requests = state.requests.map((item) => (item.id === id ? { ...item, status: reveal ? 'reveal' : 'anon', chatId } : item))
    commit()
    return chatId
  },
  chats: () => state.chats,
  chat(id: string): AnonChat | undefined {
    return state.chats.find((chat) => chat.id === id)
  },
  sendAnon(body: SendAnonBody) {
    state.chats = state.chats.map((chat) =>
      chat.id === body.id ? { ...chat, messages: [...chat.messages, { id: `m-${nextPostId()}`, from: 'you', text: body.text, at: Date.now() }] } : chat
    )
    commit()
  },
  reveal(id: string) {
    state.chats = state.chats.map((chat) => (chat.id === id ? { ...chat, youRevealed: true } : chat))
    commit()
  },
  generatedDiary(name: string): DiaryEntry[] {
    const pool = diaryPool()
    let h = 0
    for (let i = 0; i < name.length; i++) h = (h + name.charCodeAt(i)) % pool.length
    const now = Date.now()
    return [0, 1, 2].map((i) => ({
      id: `gen-${name}-${i}`,
      name,
      text: pool[(h + i) % pool.length]!,
      at: now - (i + 1) * 18 * 3600_000,
      fadeDays: 4,
      pinned: i === 0
    }))
  },
  diaryFor(name: string): DiaryEntry[] {
    const now = Date.now()
    const own = state.diary.filter((entry) => entry.name === name)
    const list = own.length > 0 ? own : world.generatedDiary(name)
    return list.filter((entry) => entry.pinned || entry.at + entry.fadeDays * 86400_000 > now)
  },
  ensureDiary(name: string) {
    if (state.diary.some((entry) => entry.name === name)) return
    state.diary = [...world.generatedDiary(name), ...state.diary]
    commit()
  },
  addDiary(body: CreateDiaryBody): DiaryEntry {
    const entry: DiaryEntry = { id: `user-${nextPostId()}`, name: body.name, text: body.text.slice(0, 280), at: Date.now(), fadeDays: 5, pinned: false }
    state.diary = [entry, ...state.diary]
    commit()
    return entry
  },
  pinDiary(id: string) {
    state.diary = state.diary.map((entry) => (entry.id === id ? { ...entry, pinned: !entry.pinned } : entry))
    commit()
  },
  notes: () => state.notes,
  noteUnread(): number {
    return state.notes.filter((note) => !note.read).length
  },
  readNote(id: string) {
    state.notes = state.notes.map((note) => (note.id === id ? { ...note, read: true } : note))
    commit()
  },
  dms: () => state.dms,
  openDm(name: string, flags: { verified: boolean; erased: boolean }) {
    if (state.dms.some((thread) => thread.name === name)) return
    state.dms = [{ name, verified: flags.verified, erased: flags.erased, messages: [] }, ...state.dms]
    commit()
  },
  sendDm(body: SendDmBody) {
    const text = body.text
    state.dms = state.dms.map((thread) =>
      thread.name === body.name && !thread.erased ? { ...thread, messages: [...thread.messages, { id: `d-${nextPostId()}`, from: 'you', text, at: Date.now() }] } : thread
    )
    commit()
  },
  following(name: string): boolean {
    return !!state.follows[name]
  },
  toggleFollow(name: string) {
    state.follows = { ...state.follows, [name]: !state.follows[name] }
    commit()
  },
  joined(name: string): boolean {
    return !!state.joins[name]
  },
  toggleJoin(name: string) {
    state.joins = { ...state.joins, [name]: !state.joins[name] }
    commit()
  },
  lines(group: string, channel: string): LocalLine[] {
    return state.localLines[`${group}/${channel}`] ?? []
  },
  say(group: string, channel: string, text: string) {
    const key = `${group}/${channel}`
    const line: LocalLine = { id: `local-${nextPostId()}`, from: 'you', text, at: Date.now() }
    state.localLines = { ...state.localLines, [key]: [...(state.localLines[key] ?? []), line] }
    commit()
  }
}

export function useWorld(): State {
  return useSyncExternalStore(world.subscribe, world.get, world.get)
}

export const VIEWER = 'you'
