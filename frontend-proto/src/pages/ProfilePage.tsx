import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { readJson, type AboutPage, type LivePerson } from '@/api/live'
import { Button } from '@/components/Button'
import { Face, SourceChip, Verified } from '@/components/Marks'
import { PresenceSquare, type Presence } from '@/components/Presence'
import { fieldClass } from '@/components/Marks'
import { getDiary } from '@/contracts/get-diary'
import { postDiary } from '@/contracts/post-diary'
import { postDiaryPin } from '@/contracts/post-diary-pin'
import { mdPlain } from '@/lib/text'
import { ago, monthYear } from '@/lib/time'
import { cn } from '@/lib/cn'
import { useWorld, VIEWER, world } from '@/mocks/world'
import { usePrefs } from '@/prefs'

const GHOST = 'ghost-mira-4k2x'
const SKIP = new Set(['hi a few words about you.', 'a few words about you.'])

function presenceOf(value: string | undefined): Presence {
  if (value === 'online' || value === 'dnd' || value === 'streaming') return value
  return 'offline'
}

export function ProfilePage() {
  const { name = '' } = useParams()
  const mock = usePrefs().forceMock
  const snap = useWorld()
  const ghost = name === GHOST
  const mine = name === VIEWER
  const person = useQuery({
    queryKey: ['streamer', name, mock],
    enabled: !ghost && !mine,
    retry: false,
    queryFn: () => readJson<LivePerson>(`/api/streamers/${encodeURIComponent(name)}`)
  })
  const about = useQuery({
    queryKey: ['about', name, mock],
    enabled: !ghost && !mine,
    retry: false,
    queryFn: () => readJson<AboutPage>(`/api/streamers/${encodeURIComponent(name)}/about-blocks`)
  })
  const live = person.data?.ok ? person.data.data : null
  const mocked = ghost || mine || (!person.isPending && !live)
  const blocks = about.data?.ok ? (about.data.data.blocks ?? []) : []
  const paragraphs = blocks
    .map((block) => mdPlain(block.md ?? ''))
    .map((text) => text.replace(/\s+/g, ' ').trim())
    .filter((text) => text && !SKIP.has(text.toLowerCase()))
    .slice(0, 6)
  const entries = getDiary({ name }).entries
  const following = !!snap.follows[name]
  const joined = monthYear(live?.joined_at)
  const bio = mine ? 'a preview account' : ghost ? '' : (live?.bio ?? '').trim()

  return (
    <div className="md:h-full md:overflow-y-auto">
      <div className="mx-auto grid w-full max-w-[1100px] gap-4 px-4 py-4 md:grid-cols-[minmax(0,1fr)_280px]">
        <article className="min-w-0">
          <header className="flex flex-wrap items-center gap-3">
            <span className="relative">
              <Face name={name} version={live?.avatar} className="h-16 w-16 text-xl" />
              {!ghost && <PresenceSquare status={ghost ? 'offline' : presenceOf(live?.presence)} className="border-background" labelled />}
            </span>
            <div className="min-w-0">
              <h1 className={cn('flex items-center gap-2 text-2xl font-semibold', ghost && 'text-decrease')}>
                <span className="truncate">{name}</span>
                {ghost ? <Verified erased /> : live?.verified ? <Verified /> : null}
              </h1>
              {joined && <p className="text-sm text-textTertiary">joined {joined}</p>}
              {typeof live?.followers === 'number' && <p className="text-sm text-textSecondary">{live.followers} followers</p>}
            </div>
            <SourceChip mocked={mocked} />
            <div className="ml-auto flex gap-2">
              {!ghost && (
                <Button size="sm" className="w-24" aria-pressed={following} variant={following ? 'outline' : 'secondary'} onClick={() => world.toggleFollow(name)}>
                  {following ? 'following' : 'follow'}
                </Button>
              )}
              {ghost ? (
                <span className="inline-flex h-10 items-center rounded-control border border-decrease px-3 text-sm font-semibold text-decrease">identity erased</span>
              ) : (
                <Link
                  to={`/dms/${name}`}
                  onClick={() => world.openDm(name, { verified: !!live?.verified, erased: false })}
                  className="inline-flex h-10 items-center rounded-control border border-primaryStroke bg-backgroundSecondary px-3 text-sm font-semibold hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
                >
                  message
                </Link>
              )}
            </div>
          </header>
          {person.isPending && !ghost && !mine && <div className="mt-6 h-24 rounded-card border border-primaryStroke" />}
          {bio && <p className="mt-6 text-sm text-textSecondary">{bio}</p>}
          {!bio && !person.isPending && paragraphs.length === 0 && <p className="mt-6 text-sm text-textTertiary">no bio yet</p>}
          <div className="mt-4 flex flex-col gap-3">
            {paragraphs.map((text) => (
              <p key={text} className="rounded-card border border-primaryStroke bg-backgroundSecondary p-4 text-sm">
                {text}
              </p>
            ))}
          </div>
          {live?.badge && (
            <p className="mt-4 text-sm">
              <Link to={`/groups/${live.badge.name}`} className="rounded-control border border-transparent text-primaryBlue hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
                {live.badge.title || live.badge.name}
              </Link>
            </p>
          )}
        </article>
        <Diary name={name} mine={mine} entries={entries} />
      </div>
    </div>
  )
}

function Diary({ name, mine, entries }: { name: string; mine: boolean; entries: { id: string; text: string; at: number; fadeDays: number; pinned: boolean }[] }) {
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  return (
    <aside className="flex flex-col gap-3 rounded-card border border-primaryStroke bg-backgroundSecondary p-3">
      <header className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">diary</h2>
        <SourceChip mocked />
      </header>
      {mine && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!text.trim()) {
              setBad(true)
              return
            }
            postDiary({ name, text: text.trim() })
            setText('')
          }}
        >
          <label className="sr-only" htmlFor="diary-text">
            diary
          </label>
          <textarea
            id="diary-text"
            value={text}
            maxLength={280}
            rows={3}
            placeholder="note"
            aria-invalid={bad || undefined}
            onChange={(e) => {
              setText(e.target.value)
              setBad(false)
            }}
            className={fieldClass}
          />
          <div className="mt-2 flex items-center justify-between">
            <span className="w-16 text-xs tabular-nums text-textTertiary">
              {text.length}/280
            </span>
            <Button type="submit" size="sm" variant="primary">
              add note
            </Button>
          </div>
        </form>
      )}
      <ul className="flex flex-col gap-2">
        {entries.map((entry) => {
          const left = Math.max(0, Math.ceil((entry.at + entry.fadeDays * 86400_000 - Date.now()) / 86400_000))
          return (
            <li key={entry.id} className="rounded-card border border-primaryStroke bg-background p-3">
              <p className="text-sm">{entry.text}</p>
              <div className="mt-2 flex items-center gap-2 text-xs text-textTertiary">
                <span>{ago(entry.at)}</span>
                <span className="w-32">{entry.pinned ? 'pinned' : left === 1 ? 'fades in 1 day' : `fades in ${left} days`}</span>
                <Button
                  size="sm"
                  className="ml-auto"
                  aria-pressed={entry.pinned}
                  onClick={() => postDiaryPin({ id: entry.id, name })}
                >
                  {entry.pinned ? 'unpin' : 'pin'}
                </Button>
              </div>
            </li>
          )
        })}
        {entries.length === 0 && <li className="text-sm text-textTertiary">no notes yet</li>}
      </ul>
    </aside>
  )
}
