import { type RemixiconComponentType, RiArrowLeftLine, RiArrowRightSLine, RiCloseLine, RiDeleteBinLine } from '@remixicon/react';
import { Fragment, type ReactNode } from 'react';

import { Button } from '@/shared-components/Button';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';
import { roveTabs } from '@/utils/tabs';

export interface PhoneTab<T extends string> {
  id: T;
  label: string;
  group: string;
  icon: RemixiconComponentType;
}

interface Danger {
  id: string;
  label: string;
  onClick: () => void;
}

const HEAD_BUTTON =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-transparent text-textSecondary transition-colors duration-150 hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none';

export const PHONE_PANE = 'px-3.5 pt-4 pb-[max(2rem,env(safe-area-inset-bottom))] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

function grouped<T extends string>(tabs: readonly PhoneTab<T>[]): PhoneTab<T>[][] {
  const groups: PhoneTab<T>[][] = [];
  for (const tab of tabs) {
    const last = groups.at(-1);
    if (last?.[0]?.group === tab.group) last.push(tab);
    else groups.push([tab]);
  }
  return groups;
}

interface PhoneHeadProps {
  id: string;
  mark: ReactNode;
  title: string;
  tag?: string;
  open: string | null;
  onBack: () => void;
  onClose: () => void;
}

export function PhoneHead({ id, mark, title, tag, open, onBack, onClose }: PhoneHeadProps) {
  return (
    <header className="flex h-[52px] shrink-0 items-center border-b border-primaryStroke bg-background">
      <div className="flex w-[52px] shrink-0 items-center justify-center">
        {open === null ? (
          mark
        ) : (
          <Tooltip content="back">
            <button id={`${id}-back`} type="button" aria-label="back" onClick={onBack} className={HEAD_BUTTON}>
              <RiArrowLeftLine aria-hidden size={20} />
            </button>
          </Tooltip>
        )}
      </div>
      <h2 id={`${id}-title`} tabIndex={-1} className="flex min-w-0 flex-1 items-center pl-1.5 font-semibold leading-tight outline-none">
        <span className="truncate pl-0.5 text-[17px]">{open ?? title}</span>
        {open === null && tag && <span className="ml-2 shrink-0 font-code text-xs font-normal text-textTertiary">{tag}</span>}
      </h2>
      <button id={`${id}-close`} type="button" aria-label="close" aria-keyshortcuts="Escape" onClick={onClose} className={cn(HEAD_BUTTON, 'mr-1.5')}>
        <RiCloseLine aria-hidden size={20} />
      </button>
    </header>
  );
}

interface PhoneTabsProps<T extends string> {
  prefix: string;
  tabs: readonly PhoneTab<T>[];
  danger?: Danger;
  onPick: (tab: T) => void;
}

export function PhoneTabList<T extends string>({ prefix, tabs, danger, onPick }: PhoneTabsProps<T>) {
  return (
    <nav
      aria-label="sections"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden overscroll-contain px-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {grouped(tabs).map((group) => (
        <div key={group[0]?.id} className="flex shrink-0 flex-col rounded-card border border-primaryStroke bg-background">
          {group.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              id={`${prefix}${id}`}
              type="button"
              onClick={() => onPick(id)}
              className="group flex h-12 items-center gap-3.5 rounded-card border border-transparent pl-3.5 pr-2.5 text-left text-[15px] font-medium leading-tight transition-colors duration-150 hover:bg-backgroundTertiary focus-visible:border-primaryBlue focus-visible:outline-none"
            >
              <Icon aria-hidden size={18} className="shrink-0 text-textSecondary group-hover:text-primaryBlue" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              <RiArrowRightSLine aria-hidden size={18} className="shrink-0 text-textSecondary" />
            </button>
          ))}
        </div>
      ))}
      {danger && (
        <Button id={danger.id} size="sm" variant="outline-danger" className="h-11 w-full shrink-0 gap-2" onClick={danger.onClick}>
          <RiDeleteBinLine aria-hidden size={18} />
          {danger.label}
        </Button>
      )}
    </nav>
  );
}

interface PhoneRailProps<T extends string> extends PhoneTabsProps<T> {
  id: string;
  panel: string;
  tab: T | null;
}

export function PhoneRail<T extends string>({ id, prefix, panel, tabs, tab, danger, onPick }: PhoneRailProps<T>) {
  return (
    <div className="flex w-[52px] shrink-0 flex-col overflow-y-auto overflow-x-hidden overscroll-contain border-r border-primaryStroke bg-background pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div id={id} role="tablist" aria-orientation="vertical" aria-label="sections" onKeyDown={roveTabs} className="flex shrink-0 flex-col">
        {grouped(tabs).map((group, i) => (
          <Fragment key={group[0]?.id}>
            {i > 0 && <span aria-hidden className="mx-3 my-1.5 h-px bg-secondaryStroke" />}
            {group.map(({ id: own, label, icon: Icon }) => {
              const on = own === tab;
              return (
                <Tooltip key={own} content={label} at="right">
                  <button
                    id={`${prefix}${own}`}
                    type="button"
                    role="tab"
                    aria-label={label}
                    aria-selected={on}
                    aria-controls={on ? `${panel}${own}` : undefined}
                    tabIndex={on ? 0 : -1}
                    onClick={() => onPick(own)}
                    className={cn('group relative flex h-[50px] w-full items-center justify-center outline-none', on ? 'text-primaryBlue' : 'text-textSecondary')}
                  >
                    {on && <span aria-hidden className="absolute inset-y-[9px] left-0 w-1 rounded-r-control bg-primaryBlue" />}
                    <span
                      className={cn(
                        'flex h-11 w-[42px] items-center justify-center rounded-card border border-transparent transition-colors duration-150 group-hover:bg-backgroundTertiary group-focus-visible:border-primaryBlue',
                        !on && 'group-hover:text-textPrimary'
                      )}
                    >
                      <Icon aria-hidden size={22} />
                    </span>
                  </button>
                </Tooltip>
              );
            })}
          </Fragment>
        ))}
      </div>
      {danger && (
        <div className="mt-auto flex shrink-0 justify-center pt-3">
          <Tooltip content={danger.label} at="right">
            <Button id={danger.id} size="sm" variant="outline-danger" aria-label={danger.label} className="h-11 w-11 px-0 py-0" onClick={danger.onClick}>
              <RiDeleteBinLine aria-hidden size={20} />
            </Button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
