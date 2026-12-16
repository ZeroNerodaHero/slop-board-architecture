import { useSyncExternalStore } from 'react'

import { makeThreadSlug } from '@/app/board/slug'
import { boardSubject, postsOf, shotImage, shotsOf, shotThumb, subscribeSeed } from '@/app/board/seed-images'
import { BOARDS, type FeedItem, type Post, type PostAccount, type PostFile, type PostImage, type PostVoice, type Thread, type ThreadCard } from '@/contracts/model'
import type { GroupBadge } from '@/infra/api'

const PIC_KEYS = ['curve', 'lamp', 'wagon', 'desk', 'album', 'kitchen'] as const

const PICS: Record<(typeof PIC_KEYS)[number], PostImage> = {
  curve: { src: '/board/curve.png', alt: 'fan curve', w: 320, h: 180 },
  lamp: { src: '/board/lamp.png', alt: 'desk lamp', w: 240, h: 320 },
  wagon: { src: '/board/wagon.png', alt: 'green wagon', w: 360, h: 200 },
  desk: { src: '/board/desk.png', alt: 'desk', w: 280, h: 180 },
  album: { src: '/board/album.png', alt: 'album', w: 220, h: 220 },
  kitchen: { src: '/board/kitchen.png', alt: 'kitchen', w: 300, h: 200 }
}

interface Spec {
  board: string
  slug: string
  subject: string
  lines: string[]
  pic?: (typeof PIC_KEYS)[number]
  archived?: boolean
  closed?: boolean
  sunk?: boolean
  continuesFrom?: string
  continuedIn?: string
  ids?: number[]
  replies?: (number | null)[]
  also?: number
  sticky?: boolean
}

const SPECS: Spec[] = [
  {
    board: 'tech',
    slug: 'linux-fan-curve-k3x9q2',
    subject: 'linux fan curve',
    ids: [24011, 24012, 24013, 24014, 24015],
    pic: 'curve',
    sticky: true,
    also: 2,
    replies: [null, null, 24011, null, 24012],
    lines: [
      '>the stock curve is a step\n\nthe fan sits at zero until the cpu hits 70c, then it jumps to full and stays there. on a call that sounds like a vacuum in the room.\n\ni tried a straight line from 55c to 90c. it stays quiet while the machine is idle and only gets loud when a compile is actually hot.\n\na line is easier to live with, and the laptop still finishes the build.\n\nif you have a thinkpad, tell me the curve you settled on. i care more about a call than about shaving a minute off a kernel build.',
      'i logged the same box for a week with the lid open and the lid shut. the sensor that matters is the one under the keyboard, not the package number the tool prints first.\n\na flat line until 60c keeps the fan off during mail and a call. after that i want a slope, not a cliff, because a cliff is what makes people mute themselves.\n\npwm below 30 percent just rattles. i start the slope where the fan is already smooth and let it reach full only at 92c.\n\nthe dust in the fin stack changes this more than the bios does. i blew it out once and the same curve ran five degrees cooler.\n\nso the picture is the curve, and the rest of this is the reason it looks like that. copy it if your thinkpad sounds the same.',
      'flat until 65, then a line to full at 90.',
      'i left the stock step in place for a month because i thought the firmware knew the fan better than i did. it does not. it only knows a temperature where it panics.\n\nonce the slope is in, the machine is boring in the best way. calls stay quiet. builds get loud late, and only while they are actually hot.\n\nif the room is already warm the whole line has to move up. i shift the start by two degrees in summer and leave the top where it is.',
      'that graph is the one i copied.'
    ]
  },
  {
    board: 'tech',
    slug: 'nix-flake-will-not-build-m8p4v1',
    subject: 'nix flake will not build',
    lines: ['a flake that built last week now wants a newer input', 'update that one input, then commit the lock', 'i froze the nixpkgs rev instead']
  },
  {
    board: 'tech',
    slug: 'ups-for-a-small-server-r7t2n5',
    subject: 'ups for a small server',
    lines: ['a small ups for the server and the router', 'one that speaks usb can shut the box down', 'mine rides through short blinks']
  },
  {
    board: 'tech',
    slug: 'old-distro-notes-w5b9c4',
    subject: 'old distro notes',
    archived: true,
    closed: true,
    lines: ['keeping this for the partition notes', 'leave it up']
  },
  {
    board: 'meta',
    slug: 'phone-sheets-jump-d4f8h2',
    subject: 'phone sheets jump',
    lines: ['the sheet grows and the buttons hop', 'keep one height and pin the buttons']
  },
  {
    board: 'meta',
    slug: 'anon-or-your-name-j6k3m9',
    subject: 'anon or your name',
    lines: ['anonymous unless you post as you', 'the face is the bury one']
  },
  {
    board: 'random',
    slug: 'rain-on-the-glass-p2q7s5',
    subject: 'rain on the glass',
    lines: ['grey rain and the street is a mirror', 'good day to stay in']
  },
  {
    board: 'random',
    slug: 'desk-lamp-died-v9w4x1',
    subject: 'desk lamp died',
    pic: 'lamp',
    lines: ['the lamp flickered and quit', 'it was the switch']
  },
  {
    board: 'games',
    slug: 'friday-co-op-b3c8d6',
    subject: 'friday co-op',
    lines: ['who is around friday for something slow', 'i can do two hours']
  },
  {
    board: 'games',
    slug: 'patch-notes-argument-f5g2h7',
    subject: 'patch notes argument',
    sunk: true,
    lines: ['the patch slowed the early game', 'the numbers are lower', 'it can sit at the bottom']
  },
  {
    board: 'auto',
    slug: 'civic-oil-spot-n8p3q6',
    subject: 'civic oil spot',
    pic: 'desk',
    lines: ['a small spot after it sits overnight', 'it was the drain plug washer']
  },
  {
    board: 'auto',
    slug: 'green-wagon-spotted-t4v9w2',
    subject: 'green wagon spotted',
    pic: 'wagon',
    lines: ['a dark green wagon by the bakery', 'no plates in the photo']
  },
  {
    board: 'anime',
    slug: 'season-recs-x7y2z5',
    subject: 'season recs',
    pic: 'kitchen',
    lines: ['what are you finishing. no spoilers', 'a quiet show about a kitchen']
  },
  {
    board: 'anime',
    slug: 'old-season-general-c9d4f8',
    subject: 'old season general',
    archived: true,
    closed: true,
    lines: ['this general is full', 'do not bump it']
  },
  {
    board: 'music',
    slug: 'album-from-this-year-h2j6k3',
    subject: 'album from this year',
    pic: 'album',
    lines: ['an album that still gets a full play', 'the second half is the one']
  },
  {
    board: 'music',
    slug: 'cheap-audio-box-m5n9p4',
    subject: 'cheap audio box',
    lines: ['is the small box enough for guitar and voice', 'yes if you do not need more mics']
  },
  {
    board: 'soc',
    slug: 'intro-thread-q8r3s7',
    subject: 'intro thread',
    lines: ['say what you want to talk about', 'here for the groups']
  },
  {
    board: 'soc',
    slug: 'who-wants-to-hang-v2w6x9',
    subject: 'who wants to hang',
    continuedIn: 'hang-again-y4z8b3',
    lines: ['this one is full', 'continued so the old posts stay']
  },
  {
    board: 'soc',
    slug: 'hang-again-y4z8b3',
    subject: 'hang again',
    continuesFrom: 'who-wants-to-hang-v2w6x9',
    lines: ['same rules as the full thread', 'evenings if you want a slow chat']
  }
]

const SEEDS = ['maple', 'cedar', 'birch', 'alder', 'holly', 'rowan']
const T4T: GroupBadge = { name: 't4t-7236', badge: 'T4T', color: '#5865f2', icon: 1796612139, title: 'gay' }
const BUNNI: GroupBadge = { name: 'bunni-9264', badge: 'bunni', color: '#5865f2', icon: 1796612012, title: 'bunni' }
const YURI: GroupBadge = { name: 'yuri-9294', badge: 'yuri', color: '#3fb950', icon: 1796806335, title: 'yuri' }
const ACCOUNTS: PostAccount[] = [
  { name: 'cockkiller', avatar: 1796794682, oauth: false, groups: [T4T] },
  { name: 'lostincause', avatar: null, oauth: true, groups: [BUNNI] },
  { name: 'real-admin', avatar: null, oauth: true, groups: [YURI] },
  { name: 'blugush', avatar: null, oauth: true, groups: [T4T] }
]
let seq = 50000

const thumbBySrc = new Map<string, PostImage>()
const cardBySlug = new Map<string, ThreadCard>()

function sameCard(a: ThreadCard, b: ThreadCard): boolean {
  const keys = Object.keys(a) as (keyof ThreadCard)[]
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

function imageFor(board: string, n: number): PostImage {
  const fallback = PICS[PIC_KEYS[Math.abs(n) % PIC_KEYS.length]!]!
  const image = shotImage(board, n, fallback)
  thumbBySrc.set(image.src, shotThumb(board, n, image))
  return image
}

function retint() {
  let n = 0
  threads = threads.map((thread) => ({
    ...thread,
    posts: thread.posts.map((post) => {
      if (post.images.length === 0) return post
      const image = imageFor(thread.board, n)
      n += 1
      return { ...post, images: [image] }
    })
  }))
}

function freshSeed(n: number): string {
  return (Math.imul(n, 0x9e3779b1) >>> 0).toString(36).padStart(6, '0').slice(0, 6)
}

function identity(index: number, i: number, account: boolean): Pick<Post, 'anon' | 'account'> {
  if (!account) return { anon: SEEDS[(index + i) % SEEDS.length]!, account: null }
  return { anon: null, account: ACCOUNTS[(index + i) % ACCOUNTS.length]! }
}

function countThreads(now: number): Thread[] {
  const boards = ['meta', 'random', 'tech', 'games', 'auto', 'anime', 'music', 'soc']
  const out: Thread[] = []
  let n = 800000
  boards.forEach((board) => {
    ;[1, 5, 20].forEach((replies, nth) => {
      const slug = `replies-${replies}-${board}-${freshSeed(replies * 17 + board.length)}`
      const subject = replies === 20 ? 'a long one' : replies === 5 ? 'a few notes' : 'one note'
      const start = now - (replies + 3) * 60_000
      const posts: Post[] = []
      const opId = n++
      const opener = ACCOUNTS[nth % ACCOUNTS.length]!
      posts.push({
        id: opId,
        board,
        slug,
        anon: null,
        account: opener,
        text: 'opening note',
        images: [imageFor(board, opId)],
        voice: null,
        replyTo: null,
        at: start
      })
      for (let i = 0; i < replies; i += 1) {
        const id = n++
        const account = i % 3 === 1 ? null : ACCOUNTS[i % ACCOUNTS.length]!
        const prev = posts[posts.length - 1]!.id
        const quote = i % 4 === 2
        const green = i % 4 === 3
        posts.push({
          id,
          board,
          slug,
          anon: account ? null : freshSeed(id),
          account,
          text: quote ? `>>${prev}\n>same read` : green ? '>worth a look' : 'still here',
          images: i === replies - 1 && replies > 1 ? [imageFor(board, id)] : [],
          voice: null,
          replyTo: quote ? prev : null,
          at: start + (i + 1) * 60_000
        })
      }
      const images = posts.reduce((sum, post) => sum + post.images.length, 0)
      out.push({
        id: slug,
        board,
        slug,
        subject,
        createdAt: start,
        bumpedAt: now - nth * 1000,
        archived: false,
        closed: false,
        sunk: false,
        sticky: false,
        listedReplies: replies,
        listedImages: images,
        continuesFrom: null,
        continuedIn: [],
        posts
      })
    })
  })
  return out
}

function build(now: number): Thread[] {
  const order = ['meta', 'random', 'tech', 'games', 'auto', 'anime', 'music', 'soc']
  const made = SPECS.map((spec, index) => {
    const slot = Math.max(0, order.indexOf(spec.board))
    const nth = SPECS.filter((item) => item.board === spec.board).indexOf(spec)
    const step = 11 * 60 * 1000
    const end = now - (slot * 9 + nth * 75) * 60 * 1000
    const start = end - (spec.lines.length - 1) * step
    const pic = imageFor(spec.board, index)
    const posts: Post[] = spec.lines.map((text, i) => ({
      id: spec.ids?.[i] ?? seq++,
      board: spec.board,
      slug: spec.slug,
      ...identity(index, i, i % 2 === 0),
      text,
      images: i === 0 ? [pic] : spec.also === i ? [imageFor(spec.board, index + i + 1)] : [],
      voice: null,
      replyTo: spec.replies?.[i] ?? null,
      at: start + i * step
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
      sticky: spec.sticky ?? false,
      continuesFrom: spec.continuesFrom ? { board: spec.board, slug: spec.continuesFrom, subject: spec.continuesFrom } : null,
      continuedIn: spec.continuedIn ? [{ board: spec.board, slug: spec.continuedIn, subject: spec.continuedIn }] : [],
      posts
    }
  })
  return [...made, ...countThreads(now)]
}

function quoteOf(thread: Thread, post: Post): string | null {
  if (!post.replyTo) return null
  const quoted = thread.posts.find((item) => item.id === post.replyTo)
  if (!quoted) return null
  return quoted.text.trim().slice(0, 80) || null
}

function shownSubject(raw: string, com: string): string {
  const head = boardSubject(raw || '').replace(/\s+/g, ' ').trim()
  const first = (com || '').split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).find(Boolean) ?? ''
  const missing = !head || head === 'thread'
  const dumped = !!first && (head.startsWith('>') || head.length >= 100) && (first === head || first.startsWith(head))
  if (!missing && !dumped) return head
  const source = !missing ? head : first
  return source.split(/\s+/).filter(Boolean).slice(0, 6).join(' ') || 'thread'
}

function toFeed(thread: Thread, post: Post, index: number): FeedItem {
  const op = thread.posts[0]
  const quoted = index === 0 || !post.replyTo || post.replyTo === op?.id ? null : quoteOf(thread, post)
  const subject = thread.subject.replace(/\s+/g, ' ').trim()
  const quote = quoted && quoted.replace(/\s+/g, ' ').trim() !== subject ? quoted : null
  return {
    postId: post.id,
    board: thread.board,
    slug: thread.slug,
    subject: thread.subject,
    kind: index === 0 ? 'thread' : 'reply',
    text: post.text,
    quote,
    image: post.images[0] ?? null,
    at: post.at
  }
}

let threads = build(Date.now())
arrangeFeed(Date.now())
let paused = false
let hover = false
let away = false
let queued = 0
let tick = 0
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((fn) => fn())
}

function holding() {
  return paused || hover || away
}

function feedOf(): FeedItem[] {
  const items: FeedItem[] = []
  for (const thread of threads) {
    if (thread.archived) continue
    thread.posts.forEach((post, index) => items.push(toFeed(thread, post, index)))
  }
  return items.sort((a, b) => b.at - a.at || b.postId - a.postId).slice(0, 72)
}

function arrangeFeed(now: number): void {
  type Slot = { thread: Thread; post: Post; index: number }
  const buckets = threads
    .filter((thread) => !thread.archived && thread.subject !== 'attachment dump' && thread.posts[0])
    .map((thread) => ({ thread, opening: false, replies: thread.posts.slice(1), at: 0 }))
  const picked: Slot[] = []
  let cursor = 0
  let replyN = 0
  const banned = () => {
    if (picked.length < 2) return ''
    const last = picked[picked.length - 1]!
    const prev = picked[picked.length - 2]!
    return last.thread.id === prev.thread.id ? last.thread.id : ''
  }
  const take = (openings: boolean, force: boolean): Slot | null => {
    const ban = force ? '' : banned()
    for (let n = 0; n < buckets.length; n += 1) {
      const bucket = buckets[(cursor + n) % buckets.length]!
      if (!force && bucket.thread.id === ban) continue
      if (openings && !bucket.opening) {
        cursor = (cursor + n + 1) % buckets.length
        bucket.opening = true
        return { thread: bucket.thread, post: bucket.thread.posts[0]!, index: 0 }
      }
      if (!openings && bucket.at < bucket.replies.length) {
        const post = bucket.replies[bucket.at]!
        bucket.at += 1
        cursor = (cursor + n + 1) % buckets.length
        return { thread: bucket.thread, post, index: bucket.at }
      }
    }
    return null
  }
  let sinceOpen = 4
  while (picked.length < 72 && buckets.length > 0) {
    const wantOpen = sinceOpen >= 4
    const item = take(wantOpen, false) ?? take(!wantOpen, false) ?? take(wantOpen, true) ?? take(!wantOpen, true)
    if (!item) break
    if (item.index === 0) sinceOpen = 0
    else {
      sinceOpen += 1
      if (replyN % 4 === 3 && item.post.images.length === 0) item.post.images = [imageFor(item.thread.board, item.post.id)]
      if (replyN % 4 !== 3) item.post.images = []
      replyN += 1
    }
    picked.push(item)
  }
  const chosen = new Set(picked.map((item) => item.post.id))
  const rest = threads.flatMap((thread) => thread.posts.filter((post) => !chosen.has(post.id))).sort((a, b) => b.at - a.at)
  rest.forEach((post, index) => {
    post.at = now - (90 + index) * 60_000
  })
  picked.forEach((item, index) => {
    item.post.at = now - index * 45_000
  })
}

let feed = feedOf()
let rev = 0

function commit() {
  feed = feedOf()
  rev += 1
  emit()
}

const LINES = ['a new line landed on this thread', 'still here. the last note holds', 'adding this under the same subject']

function uniqueSlug(board: string, subject: string): string {
  for (let i = 0; i < 8; i++) {
    const slug = makeThreadSlug(subject)
    if (!threads.some((item) => item.board === board && item.slug === slug)) return slug
  }
  return makeThreadSlug(subject)
}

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
      ...identity(tick, 1, tick % 2 === 0),
      text: LINES[tick % LINES.length]!,
      images: tick % 4 === 0 ? [imageFor(thread.board, tick)] : [],
      voice: null,
      replyTo: tick % 3 === 0 ? (thread.posts[0]?.id ?? null) : null,
      at: Date.now()
    }
    thread.posts = [...thread.posts, post]
    if (!thread.sunk) thread.bumpedAt = post.at
    threads = threads.map((item) => (item.slug === thread.slug ? thread : item))
    return
  }
  const id = seq++
  const slug = uniqueSlug(thread.board, 'fresh thread')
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
    sticky: false,
    continuesFrom: null,
    continuedIn: [],
    posts: [
      {
        id,
        board: thread.board,
        slug,
        ...identity(tick, 0, true),
        text: 'opening line for a new thread',
        images: [imageFor(thread.board, tick)],
        voice: null,
        replyTo: null,
        at: Date.now()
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
  version: () => rev,
  get: () => feed,
  paused: () => paused,
  queued: () => queued,
  boards: () => BOARDS,
  fallbackPics: () => Object.values(PICS),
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
  setAway(next: boolean) {
    if (away === next) return
    away = next
    if (!holding()) queued = 0
    emit()
  },
  held: () => holding(),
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
    const card = (thread: Thread): ThreadCard => {
      const pic = thread.posts.find((post) => post.images.length > 0)?.images[0] ?? null
      const shown = pic ? (thumbBySrc.get(pic.src) ?? pic) : null
      const next: ThreadCard = {
        slug: thread.slug,
        board: thread.board,
        subject: thread.subject,
        no: thread.posts[0]?.id ?? 0,
        bumpedAt: thread.bumpedAt,
        replies: Math.max(0, thread.posts.length - 1),
        images: thread.posts.reduce((sum, post) => sum + post.images.length, 0),
        archived: thread.archived,
        closed: thread.closed,
        sunk: thread.sunk,
        sticky: thread.sticky,
        excerpt: thread.posts[0]?.text ?? '',
        thumb: shown?.src ?? null,
        thumbW: shown?.w,
        thumbH: shown?.h
      }
      const key = `${thread.board}/${thread.slug}`
      const prev = cardBySlug.get(key)
      if (prev && sameCard(prev, next)) return prev
      cardBySlug.set(key, next)
      return next
    }
    const active = mine
      .filter((thread) => !thread.archived)
      .sort((a, b) => {
        if (a.sticky !== b.sticky) return a.sticky ? -1 : 1
        return a.sunk === b.sunk ? b.bumpedAt - a.bumpedAt : a.sunk ? 1 : -1
      })
      .map(card)
    const archived = mine.filter((thread) => thread.archived).map(card)
    return { active, archived }
  },
  thread(board: string, slug: string) {
    return threads.find((thread) => thread.board === board && thread.slug === slug) ?? null
  },
  open(board: string, subject: string, text: string, images: PostImage[], voice: PostVoice | null, account: PostAccount | null, files: PostFile[] = []) {
    const id = seq++
    const slug = uniqueSlug(board, subject)
    const at = Date.now()
    const made: Thread = {
      id: slug,
      board,
      slug,
      subject,
      createdAt: at,
      bumpedAt: at,
      archived: false,
      closed: false,
      sunk: false,
      sticky: false,
      continuesFrom: null,
      continuedIn: [],
      posts: [{ id, board, slug, anon: account ? null : freshSeed(id), account, text, images, files, voice, replyTo: null, at, isMine: true }]
    }
    threads = [made, ...threads]
    commit()
    return slug
  },
  reply(board: string, slug: string, text: string, images: PostImage[], voice: PostVoice | null, account: PostAccount | null, replyTo: number | null, files: PostFile[] = []) {
    const thread = threads.find((item) => item.board === board && item.slug === slug)
    if (!thread || thread.closed || thread.archived) return 0
    const id = seq++
    const post: Post = { id, board, slug, anon: account ? null : freshSeed(id), account, text, images, files, voice, replyTo, at: Date.now(), isMine: true }
    thread.posts = [...thread.posts, post]
    thread.bumpedAt = post.at
    threads = threads.map((item) => (item.slug === slug ? thread : item))
    commit()
    return id
  }
}

function seedShapes(): { small: PostImage; tall: PostImage; wide: PostImage; gif: PostImage } {
  const fallback = {
    small: { src: '/board/small.png', alt: '', w: 160, h: 120 },
    tall: { src: '/board/tall.png', alt: '', w: 200, h: 520 },
    wide: { src: '/board/wide.png', alt: '', w: 640, h: 180 },
    gif: { src: '/board/loop.gif', alt: '', w: 160, h: 120 }
  }
  const seen = new Set<string>()
  const pics: PostImage[] = []
  for (const board of ['tech', 'games', 'anime', 'auto', 'music', 'meta', 'random', 'soc']) {
    for (const shot of shotsOf(board)) {
      if (!shot.src || seen.has(shot.src) || shot.w < 1 || shot.h < 1) continue
      seen.add(shot.src)
      pics.push({ src: shot.src, alt: '', w: shot.w, h: shot.h })
    }
  }
  const usable = pics.filter((pic) => pic.w > 180 && pic.h > 180)
  if (usable.length < 3) return fallback
  const gif = pics.find((pic) => /\.gif($|\?)/i.test(pic.src)) ?? fallback.gif
  const rest = usable.filter((pic) => pic.src !== gif.src)
  const tall = rest.filter((pic) => pic.h / pic.w > 1.25).sort((a, b) => b.h / b.w - a.h / a.w)[0] ?? fallback.tall
  const wide = rest.filter((pic) => pic.src !== tall.src && pic.w / pic.h > 1.5).sort((a, b) => b.w / b.h - a.w / a.h)[0] ?? fallback.wide
  const small =
    rest.filter((pic) => pic.src !== tall.src && pic.src !== wide.src && pic.w / pic.h > 0.75 && pic.w / pic.h < 1.35).sort((a, b) => a.w * a.h - b.w * b.h)[0] ??
    fallback.small
  return { small, tall, wide, gif }
}

function attachmentDump(before: number): Thread {
  const board = 'tech'
  const slug = 'attachment-dump-k7m2p9'
  const cock = ACCOUNTS.find((item) => item.name === 'cockkiller') ?? null
  const lost = ACCOUNTS.find((item) => item.name === 'lostincause') ?? null
  const blu = ACCOUNTS.find((item) => item.name === 'blugush') ?? null
  const admin = ACCOUNTS.find((item) => item.name === 'real-admin') ?? null
  const who = (id: number, account: PostAccount | null): Pick<Post, 'anon' | 'account'> =>
    account ? { anon: null, account } : { anon: freshSeed(id), account: null }
  const placed = seedShapes()
  const small = placed.small
  const tall = placed.tall
  const wide = placed.wide
  const gif = placed.gif
  for (const image of [small, tall, wide, gif]) thumbBySrc.set(image.src, image)
  const start = before - 8 * 60_000
  const at = (i: number) => start + i * 60_000
  const clip: PostFile = {
    kind: 'video',
    name: 'clip.mp4',
    size: 22606,
    src: '/board/clip.mp4',
    mime: 'video/mp4',
    poster: '/board/clip.jpg',
    w: 640,
    h: 360
  }
  const longNote: PostFile = { kind: 'text', name: 'long.txt', size: 292, src: '/board/long.txt', mime: 'text/plain' }
  const shortNote: PostFile = { kind: 'text', name: 'short.txt', size: 32, src: '/board/short.txt', mime: 'text/plain' }
  const pages: PostFile = { kind: 'pdf', name: 'notes.pdf', size: 1140, src: '/board/notes.pdf', mime: 'application/pdf', pages: 2 }
  const posts: Post[] = [
    { id: 50110, board, slug, ...who(50110, cock), text: 'images', images: [small, tall, wide], voice: null, replyTo: null, at: at(0) },
    { id: 50111, board, slug, ...who(50111, null), text: 'gif', images: [gif], voice: null, replyTo: null, at: at(1) },
    { id: 50112, board, slug, ...who(50112, lost), text: 'clip', images: [], files: [clip], voice: null, replyTo: null, at: at(2) },
    { id: 50113, board, slug, ...who(50113, null), text: 'long note', images: [], files: [longNote], voice: null, replyTo: null, at: at(3) },
    { id: 50114, board, slug, ...who(50114, blu), text: 'short note', images: [], files: [shortNote], voice: null, replyTo: null, at: at(4) },
    { id: 50115, board, slug, ...who(50115, admin), text: 'pages', images: [], files: [pages], voice: null, replyTo: null, at: at(5) },
    {
      id: 50116,
      board,
      slug,
      ...who(50116, null),
      text: 'voice',
      images: [],
      voice: { src: '/board/voice.wav', durationMs: 2000, peaks: [0.2, 0.6, 0.4, 0.9, 0.3, 0.7, 0.5, 0.8] },
      replyTo: null,
      at: at(6)
    },
    {
      id: 50117,
      board,
      slug,
      ...who(50117, lost),
      text: 'together',
      images: [small],
      files: [shortNote, pages],
      voice: null,
      replyTo: null,
      at: at(7)
    }
  ]
  const images = posts.reduce((sum, post) => sum + post.images.length, 0)
  return {
    id: slug,
    board,
    slug,
    subject: 'attachment dump',
    createdAt: start,
    bumpedAt: before - 1,
    archived: false,
    closed: false,
    sunk: false,
    sticky: true,
    listedReplies: posts.length - 1,
    listedImages: images,
    continuesFrom: null,
    continuedIn: [],
    posts
  }
}

function threadsFromSeed(now: number): Thread[] | null {
  if (postsOf('tech').length < 8 && postsOf('auto').length < 8) return null
  const names = ['tech', 'meta', 'games', 'anime', 'music', 'soc', 'auto', 'random']
  const out: Thread[] = []
  names.forEach((board, bi) => {
    postsOf(board).forEach((item, i) => {
      const archived = i >= 30
      const id = item.no + (bi + 1) * 1_000_000_000
      const slug = `${item.slug}-${item.no}`.replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 72)
      const full: PostImage = { src: item.src, alt: '', w: item.w, h: item.h }
      thumbBySrc.set(full.src, { src: item.thumb || item.src, alt: '', w: item.tw || item.w, h: item.th || item.h })
      const at = now - (i + 1) * 3 * 60_000
      const quote: Post | null =
        i === 0 && !archived
          ? {
              id: id + 1,
              board,
              slug,
              anon: freshSeed(id + 1),
              account: null,
              text: `>>${id}\n>same here`,
              images: [],
              voice: null,
              replyTo: id,
              at: at + 60_000
            }
          : null
      const lost = ACCOUNTS.find((item) => item.name === 'lostincause') ?? null
      const blu = ACCOUNTS.find((item) => item.name === 'blugush') ?? null
      const samples: Post[] =
        i === 0 && !archived && board === 'tech' && lost && blu
          ? [
              {
                id: 50035,
                board,
                slug,
                anon: null,
                account: lost,
                text: `>>${id}\n>same read`,
                images: item.src ? [full] : [],
                voice: null,
                replyTo: id,
                at: at + 2 * 60_000
              },
              {
                id: 50036,
                board,
                slug,
                anon: freshSeed(50036),
                account: null,
                text: '>>50035\nstill here',
                images: [],
                voice: null,
                replyTo: 50035,
                at: at + 4 * 60_000
              },
              {
                id: 50037,
                board,
                slug,
                anon: null,
                account: blu,
                text: '>worth a look',
                images: [],
                voice: null,
                replyTo: null,
                at: at + 6 * 60_000
              },
              {
                id: 50038,
                board,
                slug,
                anon: freshSeed(50038),
                account: null,
                text: 'notes',
                images: [],
                files: [
                  { kind: 'text', name: 'notes.txt', size: 462, src: '/board/notes.txt', mime: 'text/plain' },
                  { kind: 'pdf', name: 'notes.pdf', size: 1140, src: '/board/notes.pdf', mime: 'application/pdf', pages: 2 }
                ],
                voice: null,
                replyTo: null,
                at: at + 8 * 60_000
              },
              {
                id: 50039,
                board,
                slug,
                anon: null,
                account: lost,
                text: 'clip',
                images: [],
                files: [
                  {
                    kind: 'video',
                    name: 'clip.mp4',
                    size: 22606,
                    src: '/board/clip.mp4',
                    mime: 'video/mp4',
                    poster: '/board/clip.jpg',
                    w: 640,
                    h: 360
                  }
                ],
                voice: null,
                replyTo: null,
                at: at + 10 * 60_000
              }
            ]
          : []
      out.push({
        id: slug,
        board,
        slug,
        subject: shownSubject(item.sub || '', item.com || ''),
        createdAt: at,
        bumpedAt: at,
        archived,
        closed: archived,
        sunk: false,
        sticky: item.sticky && !archived,
        listedReplies: 0,
        listedImages: 0,
        continuesFrom: null,
        continuedIn: [],
        posts: [
          {
            id,
            board,
            slug,
            anon: freshSeed(id),
            account: null,
            text: item.com,
            images: item.src ? [full] : [],
            voice: null,
            replyTo: null,
            at
          },
          ...(quote ? [quote] : []),
          ...samples
        ]
      })
    })
  })
  const seeded = out.map((thread) => ({
    ...thread,
    listedReplies: Math.max(0, thread.posts.length - 1),
    listedImages: thread.posts.reduce((sum, post) => sum + post.images.length, 0)
  }))
  const top = seeded.filter((thread) => thread.board === 'tech' && thread.sticky).reduce((max, thread) => Math.max(max, thread.bumpedAt), 0)
  const dump = attachmentDump(top || now)
  return seeded.length ? [dump, ...seeded, ...countThreads(now)] : null
}

subscribeSeed(() => {
  const made = threadsFromSeed(Date.now())
  if (made) threads = made
  else retint()
  arrangeFeed(Date.now())
  commit()
})

export function useFeed() {
  return useSyncExternalStore(boardStore.subscribe, boardStore.get, boardStore.get)
}

export function usePaused() {
  return useSyncExternalStore(boardStore.subscribe, boardStore.held, boardStore.held)
}

export function useBoardVersion() {
  return useSyncExternalStore(boardStore.subscribe, boardStore.version, boardStore.version)
}
