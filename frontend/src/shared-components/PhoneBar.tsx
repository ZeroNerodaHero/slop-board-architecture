import { RiArrowLeftSLine } from '@remixicon/react';
import { memo, type ReactNode, useRef } from 'react';
import { Link } from 'react-router-dom';

import { backWords, type PhoneBack } from '@/infra/back-trail';
import { PhoneYou } from '@/shared-components/PhoneYou';
import { SearchTurnContext, useSearchTurn } from '@/shared-components/search-turn';
import { Bone } from '@/shared-components/Skeleton';
import { cn } from '@/utils/cn';

export const BAR_BUTTON = "relative mx-1 mb-[5px] size-9 shrink-0 px-0 py-0 after:absolute after:-inset-[5px] after:content-[''] max-md:min-h-9";
export const TIGHT_BUTTON = cn(BAR_BUTTON, 'mx-[min(0.25rem,1.25vw)] size-[min(2.25rem,11.25vw)] max-md:min-h-0');

const LastRow = memo(({ row }: { row: ReactNode }) => row, (_, next) => !next.row);

export function PhoneBar({ back, name, color, titleId, tag, tight = false, search, children }: { back: PhoneBack; name: string | null; color?: string; titleId?: string; tag?: string; tight?: boolean; search?: ReactNode; children?: ReactNode }) {
  const Name = titleId ? 'h1' : 'span';
  const goesTo = backWords(back.label);
  const bar = useRef<HTMLDivElement>(null);
  const turn = useSearchTurn(bar, !!search);
  return (
    <SearchTurnContext value={turn}>
      <div ref={bar} className="relative flex h-14 min-w-0 items-center whitespace-nowrap">
        {turn.on && !turn.turning ? (
          <span className="flex-1" />
        ) : (
          <>
            <Link
              id="phone-back"
              data-search-away=""
              inert={turn.on}
              to={back.to}
              replace={back.replace}
              onClick={back.onClick}
              aria-label={name && name !== back.label ? `${name}, ${goesTo}` : goesTo}
              className={cn(
                'mr-auto flex h-full min-w-11 items-center gap-1.5 rounded-control pb-[5px] pl-2 pr-2.5 active:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue',
                tight && 'gap-[min(0.375rem,1.875vw)] pl-[min(0.5rem,2.5vw)] pr-[min(0.625rem,3.125vw)]'
              )}
            >
              <RiArrowLeftSLine aria-hidden size={20} className="shrink-0 text-textTertiary" />
              {name ? (
                <span className={cn('flex min-w-0 items-baseline gap-2 font-code', tight && 'gap-[min(0.5rem,1.5vw)]')}>
                  <Name id={titleId} className={cn('min-w-0 truncate text-lg font-bold leading-[22px]', tight && 'text-[min(1.125rem,5.625vw)] leading-[22px]')} style={{ color }}>
                    {name}
                  </Name>
                  {tag && <span className={cn('shrink-0 text-xs leading-[14px] text-textTertiary', tight && 'text-[min(0.75rem,3.4vw)] leading-[14px]')}>{tag}</span>}
                </span>
              ) : (
                <Bone className="h-[18px] w-24" />
              )}
            </Link>
            <div data-search-away="" inert={turn.on} className="flex h-full shrink-0 items-center">
              {children}
            </div>
          </>
        )}
        <PhoneYou />
        {(turn.on || turn.turning) && <div className="absolute left-0 right-14 top-0 h-14"><LastRow row={search} /></div>}
        {color && <span aria-hidden id="phone-board-rule" className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5" style={{ background: color }} />}
      </div>
    </SearchTurnContext>
  );
}
