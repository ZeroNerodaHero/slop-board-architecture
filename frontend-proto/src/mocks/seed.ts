import { boardOf, type AnonChat, type AnonRequest, type DiaryEntry, type DmThread, type NewsItem, type Note, type Post, type Thread } from '@/contracts/model'
import { svgImage } from '@/lib/text'

const ANONS = ['a4e91c20', 'b71d88aa', '09fc33e1', 'd2a6b704', 'e85c19ff', '14ab77c0', '9c30de55', 'f0e218ab', '77c1aa09', 'c0ffee01']

interface Spec {
  board: string
  slug: string
  subject: string
  lines: string[]
  archived?: boolean
  closed?: boolean
  sunk?: boolean
  continuesFrom?: string
  continuedIn?: string
  image?: number
  trip?: number
  you?: number
  ids?: number[]
}

const SPECS: Spec[] = [
  {
    board: 'tech',
    slug: 'fan-curve-2401',
    subject: 'linux fan curve',
    ids: [24011, 24012, 24013, 24014],
    image: 1,
    trip: 1,
    you: 3,
    lines: [
      'the fan sits at zero until 70c then slams to full. what curve are you using on a thinkpad',
      'this is the curve i settled on. quiet in a call, loud only while compiling',
      '>>24011 same laptop. i keep it flat until 65 then a straight line to 100 at 90',
      '>>24012 that graph is the one i copied. much less annoying on calls'
    ]
  },
  {
    board: 'tech',
    slug: 'nix-flake-2402',
    subject: 'nix flake will not build',
    lines: [
      'a flake that built last week now wants a newer nixpkgs input. pinning did not help',
      'run nix flake update on that one input only, then commit the lock',
      'that still pulls a broken openssl. i froze the whole nixpkgs rev instead',
      'paste the rev you froze and i will try it on a clean store'
    ]
  },
  {
    board: 'tech',
    slug: 'small-ups-2403',
    subject: 'ups for a small server',
    image: 0,
    lines: [
      'looking at a small ups for a home server and the router. runtime matters more than wattage',
      'get one that speaks usb so nut can shut the box down before the battery dies',
      'mine rides through short blinks and that was the whole point'
    ]
  },
  {
    board: 'tech',
    slug: 'old-distro-2501',
    subject: 'old distro notes',
    archived: true,
    closed: true,
    lines: ['keeping this for the partition notes', 'the iso link died years ago', 'leave it up, just stop adding to it']
  },
  {
    board: 'tech',
    slug: 'firmware-rows-2404',
    subject: 'keyboard firmware rows',
    lines: ['the top row on this board sends the wrong codes after a flash', 'hold the boot key and flash the default map again', 'that fixed the arrows. the media keys are still swapped']
  },
  {
    board: 'meta',
    slug: 'phone-sheets-1101',
    subject: 'phone sheets jump',
    lines: [
      'the sheet grows when the second step opens and the buttons hop down',
      'keep one height and pin the buttons. the picture can grow in the middle',
      'tried it on a small phone. the title stays put now'
    ]
  },
  {
    board: 'meta',
    slug: 'tripcode-toggle-1102',
    subject: 'tripcode on or off',
    lines: ['anon by default is right. the tripcode should be a switch, not a second name box', 'agreed. off means no trip is stored', 'and the same anon id stays for the whole thread']
  },
  {
    board: 'meta',
    slug: 'anon-per-thread-1103',
    subject: 'anon stays per thread',
    lines: ['if the anon id changed every post, quotes would be useless', 'one id per thread, shown as (you) on your own posts', 'backlinks should list every >> that points at you']
  },
  {
    board: 'meta',
    slug: 'home-groups-1104',
    subject: 'groups under the boards',
    lines: ['home should show boards first and groups under them', 'the live posts can take the big pane', 'news sits with the featured groups, not in a banner']
  },
  {
    board: 'random',
    slug: 'rain-on-glass-1201',
    subject: 'rain on the glass',
    lines: ['it has been the same grey rain since morning and the street is a mirror', 'good day to stay in and finish a page', 'the kettle is the only loud thing in the flat']
  },
  {
    board: 'random',
    slug: 'song-stuck-1202',
    subject: 'the song will not leave',
    lines: ['a chorus from a record i barely know has been looping since yesterday', 'sing a different one out loud and it swaps', 'that just gave me two of them']
  },
  {
    board: 'random',
    slug: 'desk-lamp-1203',
    subject: 'desk lamp died',
    image: 2,
    lines: ['the lamp flickered twice and quit. the bulb is new', 'check the cord where it bends. mine failed there', 'it was the switch. a new one and the corner is bright again']
  },
  {
    board: 'random',
    slug: 'making-today-1204',
    subject: 'what are you making',
    lines: ['not a project post. what is actually on your desk today', 'a scarf that is too long and a mug of tea', 'rewiring a lamp and avoiding the dishes']
  },
  {
    board: 'games',
    slug: 'friday-coop-2602',
    subject: 'friday co-op',
    lines: ['who is around friday night for something slow and co-op', 'i can do two hours after dinner', 'no ranked, no voice if you would rather type']
  },
  {
    board: 'games',
    slug: 'seed-share-2603',
    subject: 'roguelike seed share',
    lines: ['seed 44190 opens with a shop and a safe path left', 'died to the second elite anyway', 'the shop sells the boots. buy them']
  },
  {
    board: 'games',
    slug: 'one-shot-2604',
    subject: 'one shot tabletop',
    lines: ['running a three hour one shot this weekend. four seats', 'i can play if it stays sfw and we stop on time', 'seat taken. i will post the recap after']
  },
  {
    board: 'games',
    slug: 'patch-argument-2601',
    subject: 'patch notes argument',
    sunk: true,
    lines: [
      'the new patch slowed the whole early game and the notes pretend it is a buff',
      'it is a buff if you liked the long fights',
      'the numbers are lower. that is not a buff',
      'people will adapt in a week and this thread will still be here',
      'it hit the bump limit so it can sit at the bottom'
    ]
  },
  {
    board: 'auto',
    slug: 'civic-oil-2701',
    subject: 'civic oil spot',
    image: 0,
    lines: ['small oil spot under the civic after it sits overnight. no smoke', 'clean it, drive, and see if it comes back in the same place', 'it was the drain plug washer. new one, dry cardboard']
  },
  {
    board: 'auto',
    slug: 'chain-noise-2702',
    subject: 'bike chain noise',
    lines: ['the chain ticks once per pedal on the middle cog', 'check the hanger before you buy a new cassette', 'hanger was slightly bent. quiet after a alignment']
  },
  {
    board: 'auto',
    slug: 'winter-tires-2703',
    subject: 'winter tire choice',
    lines: ['narrow winters or the same width as the summers for a light car', 'narrow cuts the slush better on this car', 'either beats worn all seasons']
  },
  {
    board: 'auto',
    slug: 'green-wagon-2704',
    subject: 'green wagon spotted',
    image: 1,
    lines: ['a dark green wagon with a roof basket, parked by the bakery', 'no plates in the photo, just the paint', 'that colour should come back']
  },
  {
    board: 'anime',
    slug: 'season-recs-2801',
    subject: 'season recs no spoilers',
    lines: ['what are you actually finishing this season. no spoilers in the title or the first line', 'a quiet show about a kitchen. the food is the plot', 'dropped two after the third episode. the kitchen one stays']
  },
  {
    board: 'anime',
    slug: 'manga-pacing-2802',
    subject: 'manga pacing',
    lines: ['some of these volumes are one long conversation. i do not mind', 'mark the volume if you mention a twist', 'volume four is where it wakes up. that is all']
  },
  {
    board: 'anime',
    slug: 'show-ost-2803',
    subject: 'show soundtrack',
    lines: ['the credits theme is better than the show and i keep replaying it', 'the piano version is on the album, track nine', 'playing it while i cook now']
  },
  {
    board: 'anime',
    slug: 'old-general-2804',
    subject: 'old season general',
    archived: true,
    closed: true,
    lines: ['this general is full', 'recap lives in the next one', 'do not bump it']
  },
  {
    board: 'music',
    slug: 'this-year-2901',
    subject: 'album from this year',
    lines: ['an album that came out this year and still gets a full play', 'the second half is the one i replay', 'track six, then the closer']
  },
  {
    board: 'music',
    slug: 'mix-bus-2902',
    subject: 'mix bus too loud',
    lines: ['the mix is slamming the bus and the vocal disappears', 'turn the tracks down before you touch the limiter', 'that was it. the vocal is back and nothing clips']
  },
  {
    board: 'music',
    slug: 'cheap-box-2903',
    subject: 'cheap audio box',
    image: 0,
    lines: ['is the small two input box enough to record a guitar and a voice', 'yes if you do not need more mics', 'it is noisy if the gain is all the way up. leave some room']
  },
  {
    board: 'music',
    slug: 'one-track-2904',
    subject: 'one track each',
    lines: ['one share in this thread. a link or a description, not a pile', 'a two minute loop with a soft drum and a bass', 'mine is a voice memo of a verse. rough on purpose']
  },
  {
    board: 'soc',
    slug: 'intro-thread-3101',
    subject: 'intro thread',
    lines: ['say what you want to talk about. no real names, no cities, no schools', 'i like long threads about ordinary days', 'here for the groups more than the boards']
  },
  {
    board: 'soc',
    slug: 'room-picture-3103',
    subject: 'room picture',
    image: 0,
    lines: ['sfw room pictures. desks and corners, nothing that locates you', 'a desk, a plant, and a window with the blind half down', 'the plant is doing better than the desk pile']
  },
  {
    board: 'soc',
    slug: 'who-wants-to-hang-3104',
    subject: 'who wants to hang',
    continuedIn: 'hang-again-3105',
    lines: ['this one is full of intros. next hang lives in the continuation', 'typing is fine. no cams', 'continued so the old posts stay put']
  },
  {
    board: 'soc',
    slug: 'hang-again-3105',
    subject: 'hang again',
    continuesFrom: 'who-wants-to-hang-3104',
    lines: ['continued from the full hang thread. same rules', 'i am around in the evenings if anyone wants a slow chat', 'the group list is a better place if you want a room']
  },
  {
    board: 'soc',
    slug: 'blue-outfit-3106',
    subject: 'shades of blue',
    image: 2,
    lines: ['outfit pictures stay sfw. this is a jacket and a scarf', 'the blue is closer to the site accent than i meant', 'it works with the grey sky']
  }
]

let seq = 40000

function anonAt(index: number, you: boolean): string {
  if (you) return 'c0ffee01'
  return ANONS[index % ANONS.length]!
}

export function seedThreads(now: number): Thread[] {
  return SPECS.map((spec, index) => {
    const board = boardOf(spec.board)
    const hue = board?.hue ?? 200
    const step = 11 * 60 * 1000
    const end = now - index * 38 * 60 * 1000
    const start = end - (spec.lines.length - 1) * step
    const posts: Post[] = spec.lines.map((text, i) => {
      const id = spec.ids?.[i] ?? seq++
      const you = spec.you === i
      return {
        id,
        threadId: spec.slug,
        board: spec.board,
        anon: anonAt(index + i, you),
        trip: spec.trip === i ? 'm4n7q2px' : null,
        text,
        image: spec.image === i ? svgImage(spec.subject, hue) : null,
        at: start + i * step,
        you
      }
    })
    const thread: Thread = {
      id: spec.slug.split('-').pop() ?? spec.slug,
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
    return thread
  })
}

export const LIVE_LINES: Record<string, string[]> = {
  meta: ['the sheet height should stay put when the view changes', 'a short label beat a paragraph here', 'boards first on the home page feels right'],
  random: ['the rain eased off and the street is shining', 'tea is done. the page is not', 'someone down the hall is playing a piano slowly'],
  tech: ['the fan stays quiet until the compile really starts', 'locked the flake input and the build is green', 'the ups beeped once and the server never noticed'],
  games: ['friday still has a seat if you only want an hour', 'the shop seed is still the one to open', 'the one shot recap is up, no twists in the title'],
  auto: ['cardboard under the civic is still dry', 'the chain is quiet in every cog now', 'the green wagon was gone by evening'],
  anime: ['finishing the kitchen show. no spoilers', 'volume four is as far as i will hint', 'track nine is on while the soup cooks'],
  music: ['played the album through on a walk', 'the vocal sits in the mix without the limiter', 'one loop today, two minutes, soft drums'],
  soc: ['evening chat is open if you want to type', 'the plant got rotated toward the window', 'same rules on the continuation thread']
}

export function seedNews(now: number): NewsItem[] {
  return [
    { id: 'news-boards', title: 'boards are open', text: 'eight boards, anon by default', at: now - 2 * 3600_000, href: '/board/meta' },
    { id: 'news-ghost', title: 'a name was erased', text: 'the tombstone is on their page', at: now - 26 * 3600_000, href: '/profile/ghost-mira-4k2x' },
    { id: 'news-groups', title: 'groups stay', text: 'chat and voice sit beside the boards', at: now - 5 * 3600_000, href: '/groups' }
  ]
}

export function seedRequests(now: number): AnonRequest[] {
  return [
    { id: 'req-1', board: 'tech', threadSlug: 'fan-curve-2401', postId: 24011, fromAnon: 'b71d88aa', text: 'your curve post was useful. want to keep talking about thinkpads', at: now - 50 * 60_000, incoming: true, status: 'pending', chatId: null },
    { id: 'req-2', board: 'soc', threadSlug: 'intro-thread-3101', postId: 0, fromAnon: '09fc33e1', text: 'the ordinary days line. say hi if you want a slow chat', at: now - 3 * 3600_000, incoming: true, status: 'pending', chatId: null },
    { id: 'req-3', board: 'music', threadSlug: 'this-year-2901', postId: 0, fromAnon: 'e85c19ff', text: 'which album did you mean. i will not ask who you are', at: now - 8 * 3600_000, incoming: true, status: 'pending', chatId: null },
    { id: 'req-4', board: 'games', threadSlug: 'friday-coop-2602', postId: 0, fromAnon: '14ab77c0', text: 'saved a seat if you only want to type', at: now - 2 * 86400_000, incoming: true, status: 'ignored', chatId: null }
  ]
}

export function seedChats(now: number): AnonChat[] {
  return [
    {
      id: 'chat-anon-1',
      themAnon: 'd2a6b704',
      youRevealed: false,
      themRevealed: false,
      themName: null,
      messages: [
        { id: 'm1', from: 'them', text: 'thanks for the flake note', at: now - 6 * 3600_000 },
        { id: 'm2', from: 'you', text: 'happy to. still both anon here', at: now - 5 * 3600_000 }
      ]
    },
    {
      id: 'chat-reveal-1',
      themAnon: '77c1aa09',
      youRevealed: false,
      themRevealed: true,
      themName: 'lostincause',
      messages: [
        { id: 'm3', from: 'them', text: 'i showed my name. you do not have to', at: now - 86400_000 },
        { id: 'm4', from: 'you', text: 'noted. staying anon for now', at: now - 20 * 3600_000 }
      ]
    }
  ]
}

const DIARY = [
  'the long thread is the one i come back to',
  'left the lamp on so the corner stays warm',
  'a quiet evening and a half finished page',
  'walked without headphones for once',
  'the plant needed turning toward the glass',
  'wrote the verse down before it left',
  'soup and the same record again',
  'nothing dramatic. the day was enough',
  'kept the window open until the rain',
  'sorted the desk and found a pencil',
  'the group was kinder than the timeline',
  'saved a seat in my head for later'
]

export function seedDiary(now: number): DiaryEntry[] {
  const names = ['you', 'ghost-mira-4k2x', 'lostincause', 'real-admin']
  const entries: DiaryEntry[] = []
  names.forEach((name, n) => {
    const count = name.startsWith('ghost-') ? 2 : 3
    for (let i = 0; i < count; i++) {
      const text = name.startsWith('ghost-')
        ? i === 0
          ? 'the name comes off the door. the posts can stay'
          : 'no new words after this. the page is a stone'
        : DIARY[(n * 3 + i) % DIARY.length]!
      entries.push({
        id: `diary-${name}-${i}`,
        name,
        text,
        at: now - (i + 1 + n) * 20 * 3600_000,
        fadeDays: 3 + ((n + i) % 5),
        pinned: i === 0 && !name.startsWith('ghost-') ? n % 2 === 0 : i === 0
      })
    }
  })
  return entries
}

export function diaryPool(): string[] {
  return DIARY
}

export function seedDms(now: number): DmThread[] {
  return [
    {
      name: 'lostincause',
      verified: true,
      erased: false,
      messages: [
        { id: 'd1', from: 'them', text: 'the preview can show a dm. nothing here is sent', at: now - 4 * 3600_000 },
        { id: 'd2', from: 'you', text: 'understood. this stays on this screen', at: now - 3 * 3600_000 }
      ]
    },
    {
      name: 'ghost-mira-4k2x',
      verified: false,
      erased: true,
      messages: [
        { id: 'd3', from: 'them', text: 'this was the last note before the name went', at: now - 9 * 86400_000 },
        { id: 'd4', from: 'you', text: 'i kept the thread', at: now - 8 * 86400_000 }
      ]
    }
  ]
}

export function seedNotes(now: number): Note[] {
  return [
    { id: 'n1', text: 'a reply on linux fan curve', at: now - 15 * 60_000, href: '/board/tech/fan-curve-2401#p24013', read: false },
    { id: 'n2', text: 'an anon wants to talk', at: now - 50 * 60_000, href: '/inbox', read: false },
    { id: 'n3', text: 'a name was erased', at: now - 26 * 3600_000, href: '/profile/ghost-mira-4k2x', read: true },
    { id: 'n4', text: 'auto is busy tonight', at: now - 2 * 3600_000, href: '/groups', read: true }
  ]
}

export function nextPostId(): number {
  seq += 1
  return seq
}
