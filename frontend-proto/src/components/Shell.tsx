import { RiBookmarkLine, RiChat3Line, RiGroupLine, RiLayoutGridLine, RiMailLine, RiNotification3Line, RiSettings3Line } from '@remixicon/react'
import { type ReactNode, useEffect } from 'react'
import { Link, NavLink, Outlet } from 'react-router-dom'

import { buttonClassName } from '@/components/Button'
import { Face } from '@/components/Marks'
import { Tooltip } from '@/components/Tooltip'
import { cn } from '@/lib/cn'
import { world } from '@/mocks/world'
import { useWorld, VIEWER } from '@/mocks/world'
import { usePrefs, prefStore } from '@/prefs'

const ITEM = 'inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-control border border-transparent px-1.5 text-sm text-textSecondary hover:border-primaryStroke hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none md:h-10 md:px-2'

function Item({ to, label, icon }: { to: string; label: string; icon: ReactNode }) {
  return (
    <Tooltip content={label}>
      <NavLink id={`nav-${label}`} to={to} aria-label={label} className={({ isActive }) => cn(ITEM, isActive && 'border-primaryBlue text-primaryBlue')}>
        {icon}
        <span className="hidden lg:inline">{label}</span>
      </NavLink>
    </Tooltip>
  )
}

function Count({ n, id }: { n: number; id: string }) {
  return (
    <span id={id} className={cn('ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-control px-1 text-[10px] font-semibold tabular-nums', n > 0 ? 'bg-primaryBlue text-background' : 'invisible')}>
      {n > 0 ? n : 0}
    </span>
  )
}

export function Shell() {
  const prefs = usePrefs()
  const snap = useWorld()
  useEffect(() => {
    const id = window.setInterval(() => world.tick(), 7000)
    return () => window.clearInterval(id)
  }, [])
  useEffect(() => {
    const root = document.documentElement
    if (prefs.shape === 'block') delete root.dataset.shape
    else root.dataset.shape = prefs.shape
  }, [prefs.shape])
  const unread = Object.keys(snap.watched).reduce((sum, slug) => sum + world.unread(slug), 0)
  const pending = snap.requests.filter((request) => request.incoming && request.status === 'pending').length
  const notes = snap.notes.filter((note) => !note.read).length

  return (
    <div className="flex min-h-dvh flex-col md:h-dvh md:overflow-hidden">
      <header className="z-30 flex h-14 shrink-0 items-center gap-1 border-b border-primaryStroke bg-background px-2 md:gap-2 md:px-3">
        <Link to="/" className={cn(ITEM, 'w-auto px-1.5 font-semibold text-textPrimary md:px-2')}>
          nodentity
        </Link>
        <p className="hidden min-w-0 truncate text-xs text-textTertiary xl:block">befriend what people say, not who they are</p>
        <nav className="ml-auto flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto md:gap-1" aria-label="site">
          <Item to="/board/meta" label="boards" icon={<RiLayoutGridLine aria-hidden size={18} />} />
          <Item to="/groups" label="groups" icon={<RiGroupLine aria-hidden size={18} />} />
          <Item to="/watched" label="watched" icon={<><RiBookmarkLine aria-hidden size={18} /><Count id="watched-count" n={unread} /></>} />
          <Item to="/inbox" label="inbox" icon={<><RiMailLine aria-hidden size={18} /><Count id="inbox-count" n={pending} /></>} />
          <Item to="/notifications" label="notifications" icon={<><RiNotification3Line aria-hidden size={18} /><Count id="note-count" n={notes} /></>} />
          <Item to="/dms" label="messages" icon={<RiChat3Line aria-hidden size={18} />} />
          <Item to="/settings" label="settings" icon={<RiSettings3Line aria-hidden size={18} />} />
          {import.meta.env.DEV && (
            <button
              type="button"
              aria-pressed={prefs.forceMock}
              aria-label={prefs.forceMock ? 'mock on' : 'mock off'}
              onClick={() => prefStore.setMock(!prefs.forceMock)}
              className={buttonClassName(prefs.forceMock ? 'outline' : 'secondary', 'h-9 w-14 shrink-0 px-1 text-xs md:h-10 md:w-24', 'sm')}
            >
              <span className="md:hidden">mock</span>
              <span className="hidden md:inline">{prefs.forceMock ? 'mock on' : 'mock off'}</span>
            </button>
          )}
          <Tooltip content="your page">
            <Link to={`/profile/${VIEWER}`} aria-label="your page" className="inline-flex rounded-avatar border border-transparent focus-visible:border-primaryBlue focus-visible:outline-none">
              <Face name={VIEWER} className="h-9 w-9" />
            </Link>
          </Tooltip>
        </nav>
      </header>
      <div className="flex min-h-0 flex-1 flex-col">
        <Outlet />
      </div>
    </div>
  )
}
