import { RiHashtag, RiHeadphoneLine, RiMicLine, RiVolumeUpLine } from '@remixicon/react'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { groupWords, readJson, type LiveGroup, type LiveLine, type LiveMember } from '@/api/live'
import { Button } from '@/components/Button'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Face, SourceChip, Verified } from '@/components/Marks'
import { fieldClass } from '@/components/Marks'
import { ago } from '@/lib/time'
import { cn } from '@/lib/cn'
import { mockGroup, mockLines } from '@/mocks/groups'
import { useWorld, world } from '@/mocks/world'
import { usePrefs } from '@/prefs'

export function GroupPage() {
  const { name = '', channel: asked } = useParams()
  const mock = usePrefs().forceMock
  const snap = useWorld()
  const [voiceOff, setVoiceOff] = useState(false)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(70)
  const [membersOpen, setMembersOpen] = useState(false)
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const groupQuery = useQuery({
    queryKey: ['group', name, mock],
    retry: false,
    queryFn: () => readJson<LiveGroup>(`/api/groups/${encodeURIComponent(name)}`)
  })
  const msgQuery = useQuery({
    queryKey: ['group-messages', name, mock],
    retry: false,
    refetchInterval: 20_000,
    queryFn: () => readJson<Record<string, LiveLine[]>>(`/api/groups/${encodeURIComponent(name)}/messages?limit=40`)
  })
  const memberQuery = useQuery({
    queryKey: ['group-members', name, mock],
    retry: false,
    queryFn: () => readJson<LiveMember[]>(`/api/groups/${encodeURIComponent(name)}/members`)
  })
  const live = groupQuery.data?.ok ? groupQuery.data.data : null
  const group = live ?? mockGroup(name)
  const channels = group.channels?.length ? group.channels : mockGroup(name).channels ?? []
  const home = channels.find((channel) => channel.home)?.name ?? channels.find((channel) => channel.kind !== 'voice')?.name ?? 'general'
  const channel = channels.some((item) => item.name === asked) ? asked! : home
  const current = channels.find((item) => item.name === channel)
  const voice = current?.kind === 'voice'
  const waitingLines = msgQuery.isPending && !mock
  const remote = msgQuery.data?.ok ? (msgQuery.data.data[channel] ?? []) : null
  const lines = waitingLines ? [] : [...(remote ?? mockLines(channel)), ...world.lines(name, channel)].sort((a, b) => a.at - b.at)
  const members = memberQuery.data?.ok ? memberQuery.data.data : []
  const mocked = !groupQuery.isPending && !live
  const words = groupWords(group)
  const joined = !!snap.joins[name]

  function send() {
    if (!text.trim()) {
      setBad(true)
      return
    }
    world.say(name, channel, text.trim())
    setText('')
  }

  return (
    <div className="flex h-[calc(100dvh-var(--header-h))] min-h-0 flex-col md:grid md:grid-cols-[200px_minmax(0,1fr)] xl:grid-cols-[200px_minmax(0,1fr)_220px]">
      <nav aria-label="channels" className="flex shrink-0 gap-1 overflow-x-auto border-b border-primaryStroke p-2 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r">
        <p className="hidden px-2 pb-2 text-sm font-semibold md:block">
          {words.title}
          {words.tag && <span className="ml-1 font-normal text-textSecondary">#{words.tag}</span>}
        </p>
        {channels.map((item) => (
          <Link
            key={item.name}
            to={`/groups/${name}/${item.name}`}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 rounded-control border px-2 py-1.5 text-sm',
              item.name === channel ? 'border-primaryBlue text-primaryBlue' : 'border-transparent text-textSecondary hover:border-primaryStroke hover:text-textPrimary',
              'focus-visible:border-primaryBlue focus-visible:outline-none'
            )}
          >
            {item.kind === 'voice' ? <RiVolumeUpLine aria-hidden size={16} /> : <RiHashtag aria-hidden size={16} />}
            {item.name}
          </Link>
        ))}
      </nav>
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-primaryStroke px-3">
          <h1 className="min-w-0 truncate text-sm font-semibold">{channel}</h1>
          <SourceChip mocked={mocked} />
          <span className="ml-auto hidden text-xs text-textTertiary sm:inline">not sent</span>
          <Button size="sm" className="xl:hidden" onClick={() => setMembersOpen(true)}>
            members
          </Button>
          <Button size="sm" className="w-20" aria-pressed={joined} variant={joined ? 'outline' : 'secondary'} onClick={() => world.toggleJoin(name)}>
            {joined ? 'joined' : 'join'}
          </Button>
        </header>
        {voice ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
            <RiHeadphoneLine aria-hidden size={36} className="text-textTertiary" />
            <p className="text-sm text-textSecondary">voice</p>
            <div className="flex gap-2">
              <Button size="sm" aria-pressed={muted} onClick={() => setMuted((v) => !v)}>
                <RiMicLine aria-hidden size={16} />
                {muted ? 'muted' : 'mute'}
              </Button>
              <Button size="sm" variant="primary" onClick={() => setVoiceOff(true)}>
                join voice
              </Button>
            </div>
            <label className="flex w-56 items-center gap-2 text-sm text-textSecondary">
              <span className="w-16">volume</span>
              <input aria-label="volume" type="range" min={0} max={100} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="min-w-0 flex-1 accent-primaryBlue" />
            </label>
            <p className="text-sm text-textTertiary">nobody in voice</p>
          </div>
        ) : (
          <>
            <ol className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
              {waitingLines &&
                Array.from({ length: 4 }, (_, i) => <li key={i} className="mb-3 h-12 rounded-card border border-primaryStroke" />)}
              {lines.map((line) => (
                <li key={line.id} className="mb-3 flex gap-2">
                  <span className="relative mt-0.5">
                    <Face name={line.from} version={'avatar' in line ? line.avatar : null} className="h-8 w-8" />
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-sm">
                      <span className="font-semibold">{line.from}</span>
                      {'verified' in line && line.verified && <Verified />}
                      <span className="text-xs text-textTertiary">{ago(line.at)}</span>
                    </span>
                    <span className="block whitespace-pre-wrap text-sm">{line.text}</span>
                  </span>
                </li>
              ))}
              {!waitingLines && lines.length === 0 && <li className="text-sm text-textTertiary">no messages yet</li>}
            </ol>
            <form
              className="shrink-0 border-t border-primaryStroke p-3"
              onSubmit={(e) => {
                e.preventDefault()
                send()
              }}
            >
              <label className="sr-only" htmlFor="group-message">
                message
              </label>
              <textarea
                id="group-message"
                value={text}
                rows={2}
                placeholder="message"
                aria-invalid={bad || undefined}
                onChange={(e) => {
                  setText(e.target.value)
                  setBad(false)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    send()
                  }
                }}
                className={fieldClass}
              />
              <div className="mt-2 flex justify-end">
                <Button type="submit" size="sm" variant="primary">
                  send
                </Button>
              </div>
            </form>
          </>
        )}
      </section>
      <aside className="hidden min-h-0 flex-col border-l border-primaryStroke xl:flex">
        <h2 className="px-3 py-3 text-sm font-semibold">members</h2>
        <MemberList members={members} loading={memberQuery.isPending && !mock} />
      </aside>
      {membersOpen && (
        <ConfirmDialog id="members" title="members" yes="ok" alone onYes={() => setMembersOpen(false)} onNo={() => setMembersOpen(false)}>
          <MemberList members={members} loading={false} />
        </ConfirmDialog>
      )}
      {voiceOff && <ConfirmDialog id="voice-off" title="voice" message="voice stays off here" yes="ok" alone onYes={() => setVoiceOff(false)} onNo={() => setVoiceOff(false)} />}
    </div>
  )
}

function MemberList({ members, loading }: { members: LiveMember[]; loading: boolean }) {
  if (loading) return <ul className="px-2">{Array.from({ length: 4 }, (_, i) => <li key={i} className="mb-2 h-10 rounded-card border border-primaryStroke" />)}</ul>
  if (members.length === 0) return <p className="px-3 text-sm text-textTertiary">no members yet</p>
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto px-2">
      {members.map((member) => (
        <li key={member.name}>
          <Link to={`/profile/${member.name}`} className="flex items-center gap-2 rounded-control border border-transparent px-2 py-1.5 hover:border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none">
            <span className="relative">
              <Face name={member.name} version={member.avatar} className="h-8 w-8" />
            </span>
            <span className="min-w-0 truncate text-sm">{member.name}</span>
            {member.owner && <span className="ml-auto text-xs text-textTertiary">owner</span>}
          </Link>
        </li>
      ))}
    </ul>
  )
}
