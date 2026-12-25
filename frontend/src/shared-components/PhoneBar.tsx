import { RiArrowLeftSLine } from '@remixicon/react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import type { PhoneBack } from '@/infra/back-trail';
import { PhoneYou } from '@/shared-components/PhoneYou';
import { Bone } from '@/shared-components/Skeleton';

export const BAR_BUTTON = "relative mx-1 mb-[5px] size-9 shrink-0 px-0 py-0 after:absolute after:-inset-[5px] after:content-[''] max-md:min-h-9";

export function PhoneBar({ back, name, color, titleId, tag, search, children }: { back: PhoneBack; name: string | null; color?: string; titleId?: string; tag?: string; search?: ReactNode; children?: ReactNode }) {
  const Name = titleId ? 'h1' : 'span';
  const goesTo = `back to ${back.label === 'back' ? 'last page' : back.label}`;
  return (
    <div className="relative flex h-14 min-w-0 items-center whitespace-nowrap">
      {search ?? (
        <>
          <Link
            id="phone-back"
            to={back.to}
            replace={back.replace}
            onClick={back.onClick}
            aria-label={name && name !== back.label ? `${name}, ${goesTo}` : goesTo}
            className="mr-auto flex h-full min-w-11 items-center gap-1.5 rounded-control pb-[5px] pl-2 pr-2.5 active:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue"
          >
            <RiArrowLeftSLine aria-hidden size={20} className="shrink-0 text-textTertiary" />
            {name ? (
              <span className="flex min-w-0 items-baseline gap-2 font-code">
                <Name id={titleId} className="min-w-0 truncate text-lg font-bold leading-[22px]" style={{ color }}>
                  {name}
                </Name>
                {tag && <span className="shrink-0 text-xs leading-[14px] text-textTertiary">{tag}</span>}
              </span>
            ) : (
              <Bone className="h-[18px] w-24" />
            )}
          </Link>
          {children}
        </>
      )}
      <PhoneYou />
      {color && <span aria-hidden id="phone-board-rule" className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5" style={{ background: color }} />}
    </div>
  );
}
