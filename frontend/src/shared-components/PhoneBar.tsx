import { RiArrowLeftSLine, RiArrowRightSLine } from '@remixicon/react';
import type { MouseEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';

import type { PhoneBack } from '@/infra/back-trail';

export function PhoneBar({ back, children }: { back: PhoneBack; children?: ReactNode }) {
  return (
    <div className="flex h-14 min-w-0 items-center gap-2 whitespace-nowrap pr-2">
      <Link
        id="phone-back"
        to={back.to}
        onClick={back.onClick}
        aria-label={`back to ${back.label === 'back' ? 'last page' : back.label}`}
        className="flex h-full min-w-11 max-w-[45%] shrink-0 items-center gap-1 rounded-r-control border-r border-primaryStroke bg-backgroundSecondary pl-2 pr-3.5 text-sm font-semibold text-textPrimary hover:bg-backgroundTertiary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue"
      >
        <RiArrowLeftSLine aria-hidden size={18} className="shrink-0" />
        <span className="min-w-0 truncate">{back.label}</span>
      </Link>
      {children}
    </div>
  );
}

export function PhoneBoardLink({ to, name, color, onClick }: { to: string; name: string; color: string; onClick?: (e: MouseEvent<HTMLAnchorElement>) => void }) {
  return (
    <Link
      id="phone-board-link"
      to={to}
      onClick={onClick}
      style={{ ['--board' as string]: color }}
      className="flex h-11 min-w-11 items-center gap-0.5 rounded-control bg-[color-mix(in_srgb,var(--board)_18%,rgb(var(--background)))] pl-2.5 pr-1.5 font-code text-sm font-semibold text-[color:var(--board)] hover:bg-[color-mix(in_srgb,var(--board)_30%,rgb(var(--background)))] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue bubble:pl-3.5"
    >
      <span className="min-w-0 truncate">{name}</span>
      <RiArrowRightSLine aria-hidden size={18} className="shrink-0" />
    </Link>
  );
}
