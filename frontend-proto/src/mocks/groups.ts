import type { LiveGroup, LiveLine } from '@/api/live'

export const MOCK_GROUPS: LiveGroup[] = [
  {
    name: 'auto-5575',
    title: 'auto',
    tag: 5575,
    badge: 'auto',
    color: '#bc8cff',
    text_color: '#000000',
    about: 'small cars and long drives',
    members: 3,
    icon: 1797237142,
    banner: 1797237142,
    public: true,
    score: 14,
    channels: [
      { name: 'general', home: true, kind: 'text', about: '' },
      { name: 'rules', kind: 'text', about: 'rules' },
      { name: 'voice', kind: 'voice', about: '' }
    ]
  },
  {
    name: 'bunni-9264',
    title: 'bunni',
    tag: 9264,
    badge: 'bunni',
    color: '#5865f2',
    about: 'quiet hangout with pictures of buns',
    members: 4,
    icon: 1796612012,
    banner: 1796612013,
    public: true,
    score: 4,
    channels: [
      { name: 'general', home: true, kind: 'text' },
      { name: 'voice', kind: 'voice' }
    ]
  },
  {
    name: 't4t-7236',
    title: 'gay',
    tag: 7236,
    badge: 'T4T',
    color: '#5865f2',
    about: 'a place to talk',
    members: 6,
    icon: 1796612139,
    banner: 1796612140,
    public: true,
    score: 3,
    channels: [
      { name: 'general', home: true, kind: 'text' },
      { name: 'voice', kind: 'voice' }
    ]
  },
  {
    name: 'yuri-9294',
    title: 'yuri',
    tag: 9294,
    badge: 'yuri',
    color: '#3fb950',
    text_color: '#000000',
    about: 'stories and recommendations',
    members: 3,
    icon: 1796806335,
    banner: 1796806336,
    public: true,
    score: 2,
    channels: [
      { name: 'general', home: true, kind: 'text' },
      { name: 'voice', kind: 'voice' }
    ]
  },
  {
    name: 'tech-8633',
    title: 'tech',
    tag: 8633,
    badge: 'tech',
    color: '#79c0ff',
    about: 'setups and small fixes',
    members: 2,
    public: true,
    score: 1,
    channels: [
      { name: 'general', home: true, kind: 'text' },
      { name: 'voice', kind: 'voice' }
    ]
  }
]

export function mockGroup(name: string): LiveGroup {
  return (
    MOCK_GROUPS.find((group) => group.name === name) ?? {
      name,
      title: name,
      badge: name.slice(0, 4),
      color: '#4f8bff',
      about: 'a preview group',
      members: 1,
      public: true,
      channels: [
        { name: 'general', home: true, kind: 'text' },
        { name: 'voice', kind: 'voice' }
      ]
    }
  )
}

export function mockLines(channel: string): LiveLine[] {
  if (channel === 'voice') return []
  const now = Date.now()
  return [
    { id: 'mock-a', from: 'lostincause', text: 'this preview line sits in until the room answers', at: now - 50 * 60_000, avatar: null, verified: true },
    { id: 'mock-b', from: 'real-admin', text: 'say something. it stays on this screen', at: now - 20 * 60_000, avatar: null, verified: true }
  ]
}
