import { RiArrowLeftSLine } from '@remixicon/react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import type { PhoneBack } from '@/infra/back-trail';
import { PhoneYou } from '@/shared-components/PhoneYou';
import { Bone } from '@/shared-components/Skeleton';

export function PhoneBar({ back, name, color, titleId, note, noted = false, children }: { back: PhoneBack; name: string | null; color?: string; titleId?: string; note?: string; noted?: boolean; children?: ReactNode }) {
  const Name = titleId ? 'h1' : 'span';
  const goesTo = `back to ${back.label === 'back' ? 'last page' : back.label}`;
  return (
    <div className="relative flex h-14 min-w-0 items-center whitespace-nowrap">
      <Link
        id="phone-back"
        to={back.to}
        replace={back.replace}
        onClick={back.onClick}
        aria-label={name && name !== back.label ? `${name}, ${goesTo}` : goesTo}
        className="mr-auto flex h-full min-w-11 items-center gap-1.5 rounded-control pl-2 pr-2.5 active:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue"
      >
        <RiArrowLeftSLine aria-hidden size={20} className="shrink-0 text-textTertiary" />
        {name ? (
          <span className="min-w-0 font-code">
            <Name id={titleId} className="block truncate text-lg font-bold leading-[22px]" style={{ color }}>
              {name}
            </Name>
            {note && <p className="truncate text-[11px] leading-[14px] tabular-nums text-textTertiary">{note}</p>}
          </span>
        ) : (
          <span className="flex flex-col gap-1">
            <Bone className="h-[18px] w-24" />
            {noted && <Bone className="h-3 w-16" />}
          </span>
        )}
      </Link>
      {children}
      <PhoneYou />
      {color && <span aria-hidden id="phone-board-rule" className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5" style={{ background: color }} />}
    </div>
  );
}
