import { Link } from 'react-router-dom'

import { Button, buttonClassName } from '@/components/Button'
import { SourceChip } from '@/components/Marks'
import { getNotifications } from '@/contracts/get-notifications'
import { postNotificationRead } from '@/contracts/post-notification-read'
import { getWatched } from '@/contracts/get-watched'
import { putWatched } from '@/contracts/put-watched'
import { ago } from '@/lib/time'
import { cn } from '@/lib/cn'
import { useWorld } from '@/mocks/world'
import { prefStore, usePrefs, type Shape } from '@/prefs'

const SHAPES: Shape[] = ['block', 'soft', 'bubble']

export function NotificationsPage() {
  const snap = useWorld()
  const items = getNotifications().items
  void snap
  return (
    <div className="md:h-full md:overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3 px-4 py-4">
        <header className="flex items-center gap-2">
          <h1 className="border-l-4 border-primaryBlue pl-3 text-2xl font-semibold">notifications</h1>
          <SourceChip mocked />
        </header>
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                to={item.href}
                onClick={() => postNotificationRead({ id: item.id })}
                className="flex items-center gap-3 rounded-card border border-primaryStroke bg-backgroundSecondary px-3 py-3 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none"
              >
                <span className={cn('h-2 w-2 shrink-0 rounded-control', item.read ? 'invisible' : 'bg-primaryBlue')} />
                <span className="min-w-0 flex-1 truncate text-sm">{item.text}</span>
                <span className="text-xs text-textTertiary">{ago(item.at)}</span>
              </Link>
            </li>
          ))}
        </ul>
        {items.length === 0 && <p className="text-sm text-textTertiary">no notifications</p>}
      </div>
    </div>
  )
}

export function WatchedPage() {
  const snap = useWorld()
  const rows = getWatched().threads
  void snap
  return (
    <div className="md:h-full md:overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3 px-4 py-4">
        <header className="flex items-center gap-2">
          <h1 className="border-l-4 border-primaryBlue pl-3 text-2xl font-semibold">watched</h1>
          <SourceChip mocked />
        </header>
        {rows.length === 0 && <p className="text-sm text-textTertiary">nothing watched</p>}
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.slug} className="flex items-center gap-2 rounded-card border border-primaryStroke bg-backgroundSecondary px-3 py-2">
              <Link to={`/board/${row.board}/${row.slug}`} className="min-w-0 flex-1 truncate rounded-control border border-transparent text-sm hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
                <span className="text-textTertiary">/{row.board}/ </span>
                {row.subject}
              </Link>
              <span className={cn('w-8 text-right text-xs tabular-nums', row.unread > 0 ? 'text-primaryBlue' : 'invisible')}>{row.unread}</span>
              <Button size="sm" onClick={() => putWatched({ slug: row.slug, on: false })}>
                unwatch
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export function SettingsPage() {
  const prefs = usePrefs()
  return (
    <div className="md:h-full md:overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[640px] flex-col gap-6 px-4 py-4">
        <h1 className="border-l-4 border-primaryBlue pl-3 text-2xl font-semibold">settings</h1>
        <section aria-labelledby="shape-title">
          <h2 id="shape-title" className="mb-2 text-sm font-semibold">
            shape
          </h2>
          <div className="flex gap-2">
            {SHAPES.map((shape) => (
              <Button key={shape} size="sm" className="w-24" aria-pressed={prefs.shape === shape} variant={prefs.shape === shape ? 'outline' : 'secondary'} onClick={() => prefStore.setShape(shape)}>
                {shape}
              </Button>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}

export function NotFoundPage() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
      <h1 className="text-xl font-semibold">page not found</h1>
      <Link to="/" className={buttonClassName('primary', 'text-sm', 'sm')}>
        home
      </Link>
    </div>
  )
}
