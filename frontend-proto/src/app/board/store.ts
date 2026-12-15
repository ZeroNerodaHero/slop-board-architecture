import { useSyncExternalStore } from 'react'

import { BOARDS, type FeedItem, type Post, type PostImage, type Thread, type ThreadCard } from '@/contracts/model'

function picture(label: string, hue: number, w: number, h: number): PostImage {
  const safe = label.replace(/[<>&"]/g, '')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="hsl(${hue} 42% 32%)"/><text x="50%" y="54%" fill="white" font-size="28" font-family="sans-serif" text-anchor="middle">${safe}</text></svg>`
  return { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, alt: safe.toLowerCase(), w, h }
}

interface Spec {
  board: string
  slug: string
  subject: string
  lines: string[]
  image?: number
  size?: [number, number]
  archived?: boolean
  closed?: boolean
  sunk?: boolean
  continuesFrom?: string
  continuedIn?: string
  ids?: number[]
  you?: number
  trip?: number
}

const SPECS: Spec[] = [
  {
    board: 'tech',
    slug: 'fan-curve-2401',
    subject: 'linux fan curve',
    ids: [24011, 24012, 24013, 24014],
    image: 1,
    size: [960, 540],
    trip: 1,
    you: 3,
    lines: [
      'the fan sits at zero until 70c then slams to full. what curve are you using on a thinkpad',
      'this is the curve i settled on. quiet in a call, loud only while compiling',
      '>>24011 same laptop. flat until 65 then a line to 100 at 90',
      '>>24012 that graph is the one i copied'
    ]
  },
  {
    board: 'tech',
    slug: 'nix-flake-2402',
    subject: 'nix flake will not build',
    lines: ['a flake that built last week now wants a newer input', 'update that one input, then commit the lock', 'i froze the nixpkgs rev instead']
  },
  {
    board: 'tech',
    slug: 'small-ups-2403',
    subject: 'ups for a small server',
    image: 0,
    size: [800, 800],
    lines: ['a small ups for the server and the router', 'one that speaks usb can shut the box down', 'mine rides through short blinks']
  },
  {
    board: 'tech',
    slug: 'old-distro-2501',
    subject: 'old distro notes',
    archived: true,
    closed: true,
    lines: ['keeping this for the partition notes', 'leave it up']
  },
  {
    board: 'meta',
    slug: 'phone-sheets-1101',
    subject: 'phone sheets jump',
    lines: ['the sheet grows and the buttons hop', 'keep one height and pin the buttons']
  },
  {
    board: 'meta',
    slug: 'tripcode-toggle-1102',
    subject: 'tripcode on or off',
    lines: ['anon by default. tripcode is a switch', 'off means no trip is stored']
  },
  {
    board: 'random',
    slug: 'rain-on-glass-1201',
    subject: 'rain on the glass',
    lines: ['grey rain and the street is a mirror', 'good day to stay in']
  },
  {
    board: 'random',
    slug: 'desk-lamp-1203',
    subject: 'desk lamp died',
    image: 0,
    size: [640, 480],
    lines: ['the lamp flickered and quit', 'it was the switch']
  },
  {
    board: 'games',
    slug: 'friday-coop-2602',
    subject: 'friday co-op',
    lines: ['who is around friday for something slow', 'i can do two hours']
  },
  {
    board: 'games',
    slug: 'patch-argument-2601',
    subject: 'patch notes argument',
    sunk: true,
    lines: ['the patch slowed the early game', 'the numbers are lower', 'it can sit at the bottom']
  },
  {
    board: 'auto',
    slug: 'civic-oil-2701',
    subject: 'civic oil spot',
    image: 0,
    size: [1200, 500],
    lines: ['a small spot after it sits overnight', 'it was the drain plug washer']
  },
  {
    board: 'auto',
    slug: 'green-wagon-2704',
    subject: 'green wagon spotted',
    image: 1,
    size: [480, 720],
    lines: ['a dark green wagon by the bakery', 'no plates in the photo']
  },
  {
    board: 'anime',
    slug: 'season-recs-2801',
    subject: 'season recs',
    lines: ['what are you finishing. no spoilers', 'a quiet show about a kitchen']
  },
  {
    board: 'anime',
    slug: 'old-general-2804',
    subject: 'old season general',
    archived: true,
    closed: true,
    lines: ['this general is full', 'do not bump it']
  },
  {
    board: 'music',
    slug: 'this-year-2901',
    subject: 'album from this year',
    lines: ['an album that still gets a full play', 'the second half is the one']
  },
  {
    board: 'music',
    slug: 'cheap-box-2903',
    subject: 'cheap audio box',
    image: 0,
    size: [700, 400],
    lines: ['is the small box enough for guitar and voice', 'yes if you do not need more mics']
  },
  {
    board: 'soc',
    slug: 'intro-thread-3101',
    subject: 'intro thread',
    lines: ['say what you want to talk about', 'here for the groups']
  },
  {
    board: 'soc',
    slug: 'who-wants-to-hang-3104',
    subject: 'who wants to hang',
    continuedIn: 'hang-again-3105',
    lines: ['this one is full', 'continued so the old posts stay']
  },
  {
    board: 'soc',
    slug: 'hang-again-3105',
    subject: 'hang again',
    continuesFrom: 'who-wants-to-hang-3104',
    lines: ['same rules as the full thread', 'evenings if you want a slow chat']
  }
]

const ANONS = ['a4e91c20', 'b71d88aa', '09fc33e1', 'd2a6b704', 'e85c19ff', '14ab77c0']
let seq = 50000

function build(now: number): Thread[] {
  return SPECS.map((spec, index) => {
    const hue = BOARDS.find((board) => board.slug === spec.board)?.hue ?? 200
    const step = 11 * 60 * 1000
    const end = now - index * 40 * 60 * 1000
    const start = end - (spec.lines.length - 1) * step
    const posts: Post[] = spec.lines.map((text, i) => ({
      id: spec.ids?.[i] ?? seq++,
      board: spec.board,
      slug: spec.slug,
      anon: spec.you === i ? 'c0ffee01' : ANONS[(index + i) % ANONS.length]!,
      trip: spec.trip === i ? 'm4n7q2px' : null,
      text,
      image: spec.image === i ? picture(spec.subject, hue, spec.size?.[0] ?? 800, spec.size?.[1] ?? 500) : null,
      at: start + i * step,
      you: spec.you === i
    }))
    return {
      id: spec.slug,
      board: spec.board,
      slug: spec.slug,
      subject: spec.subject,
      createdAt: start,
      bumpedAt: posts[posts.length - 1]?.at ?? start,
      archived: spec.archived ?? false,
      closed: spec.closed ?? false,
      sunk: spec.sunk ?? false,
      continuesFrom: spec.continuesFrom ?? null,
      continuedIn: spec.continuedIn ?? null,
      posts
    }
  })
}

function quoteOf(thread: Thread, text: string): string | null {
  const match = />>(\d+)/.exec(text)
  if (!match) return null
  const post = thread.posts.find((item) => item.id === Number(match[1]))
  if (!post) return null
  const line = post.text.replace(/>>\d+/g, '').trim()
  return line.slice(0, 80)
}

function toFeed(thread: Thread, post: Post, index: number): FeedItem {
  return {
    postId: post.id,
    board: thread.board,
    slug: thread.slug,
    subject: thread.subject,
    kind: index === 0 ? 'thread' : 'reply',
    text: post.text,
    quote: index === 0 ? null : quoteOf(thread, post.text),
    image: post.image,
    at: post.at
  }
}

let threads = build(Date.now())
let paused = false
let hover = false
let queued = 0
let tick = 0
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((fn) => fn())
}

function holding() {
  return paused || hover
}

function feedOf(): FeedItem[] {
  const items = threads.flatMap((thread) => thread.posts.map((post, index) => toFeed(thread, post, index)))
  const replies = items.filter((item) => item.kind === 'reply')
  const openings = items.filter((item) => item.kind === 'thread')
  return [...replies, ...openings.slice(0, Math.max(2, Math.ceil(replies.length / 6)))].sort((a, b) => b.at - a.at).slice(0, 40)
}

let feed = feedOf()

function commit() {
  feed = feedOf()
  emit()
}

const LINES = ['a new line landed on this thread', 'still here. the last note holds', 'adding this under the same subject']

function push(kind: 'thread' | 'reply') {
  const open = threads.filter((thread) => !thread.closed && !thread.archived)
  const thread = open[tick % open.length]
  tick += 1
  if (!thread) return
  if (kind === 'reply') {
    const post: Post = {
      id: seq++,
      board: thread.board,
      slug: thread.slug,
      anon: ANONS[tick % ANONS.length]!,
      trip: null,
      text: tick % 3 === 0 ? `>>${thread.posts[0]?.id ?? 0} ${LINES[tick % LINES.length]}` : LINES[tick % LINES.length]!,
      image: null,
      at: Date.now(),
      you: false
    }
    thread.posts = [...thread.posts, post]
    if (!thread.sunk) thread.bumpedAt = post.at
    threads = threads.map((item) => (item.slug === thread.slug ? thread : item))
    return
  }
  const id = seq++
  const slug = `fresh-${id}`
  const made: Thread = {
    id: slug,
    board: thread.board,
    slug,
    subject: 'fresh thread',
    createdAt: Date.now(),
    bumpedAt: Date.now(),
    archived: false,
    closed: false,
    sunk: false,
    continuesFrom: null,
    continuedIn: null,
    posts: [
      {
        id,
        board: thread.board,
        slug,
        anon: ANONS[tick % ANONS.length]!,
        trip: null,
        text: 'opening line for a new thread',
        image: null,
        at: Date.now(),
        you: false
      }
    ]
  }
  threads = [made, ...threads]
}

export const boardStore = {
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  get: () => feed,
  paused: () => paused,
  queued: () => queued,
  boards: () => BOARDS,
  setPaused(next: boolean) {
    paused = next
    if (!holding() && queued) {
      queued = 0
    }
    emit()
  },
  setHover(next: boolean) {
    hover = next
    if (!holding()) queued = 0
    emit()
  },
  tick() {
    const kind: 'thread' | 'reply' = tick % 5 === 0 ? 'thread' : 'reply'
    if (holding()) {
      queued += 1
      emit()
      return
    }
    push(kind)
    commit()
  },
  flush() {
    const n = queued
    queued = 0
    for (let i = 0; i < n; i++) push(i === n - 1 && n % 5 === 0 ? 'thread' : 'reply')
    commit()
  },
  threadsFor(board: string): { active: ThreadCard[]; archived: ThreadCard[] } {
    const mine = threads.filter((thread) => thread.board === board)
    const card = (thread: Thread): ThreadCard => ({
      slug: thread.slug,
      board: thread.board,
      subject: thread.subject,
      bumpedAt: thread.bumpedAt,
      replies: Math.max(0, thread.posts.length - 1),
      images: thread.posts.filter((post) => post.image).length,
      archived: thread.archived,
      closed: thread.closed,
      sunk: thread.sunk,
      excerpt: thread.posts[0]?.text ?? '',
      thumb: thread.posts.find((post) => post.image)?.image?.src ?? null
    })
    const active = mine
      .filter((thread) => !thread.archived)
      .sort((a, b) => (a.sunk === b.sunk ? b.bumpedAt - a.bumpedAt : a.sunk ? 1 : -1))
      .map(card)
    const archived = mine.filter((thread) => thread.archived).map(card)
    return { active, archived }
  },
  thread(board: string, slug: string) {
    return threads.find((thread) => thread.board === board && thread.slug === slug) ?? null
  },
  reply(board: string, slug: string, text: string, image: PostImage | null) {
    const thread = threads.find((item) => item.board === board && item.slug === slug)
    if (!thread || thread.closed || thread.archived) return
    const post: Post = { id: seq++, board, slug, anon: 'c0ffee01', trip: null, text, image, at: Date.now(), you: true }
    thread.posts = [...thread.posts, post]
    thread.bumpedAt = post.at
    threads = threads.map((item) => (item.slug === slug ? thread : item))
    commit()
  }
}

export function useFeed() {
  return useSyncExternalStore(boardStore.subscribe, boardStore.get, boardStore.get)
}
