import { type RemixiconComponentType, RiArrowDownSLine, RiArrowLeftLine, RiArrowRightSLine, RiCloseLine, RiDeleteBinLine } from '@remixicon/react';
import { Fragment, type ReactNode, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { Button } from '@/shared-components/Button';
import { SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet';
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
const LIFT = 'hover:border-secondaryStroke focus-visible:border-primaryBlue focus-visible:bg-backgroundTertiary focus-visible:outline-none';
const PICKED = 'border-primaryBlue text-textPrimary hover:border-primaryBlue';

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
  picking: boolean;
  onBack: () => void;
  onPick: () => void;
  onClose: () => void;
}

export function PhoneHead({ id, mark, title, tag, open, picking, onBack, onPick, onClose }: PhoneHeadProps) {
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
        {open === null ? (
          <>
            <span className="truncate pl-0.5 text-[17px]">{title}</span>
            {tag && <span className="ml-2 shrink-0 font-code text-xs font-normal text-textTertiary">{tag}</span>}
          </>
        ) : (
          <button
            id={`${id}-pick`}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={picking}
            onClick={onPick}
            className={cn(
              'flex h-11 min-w-0 items-center gap-2 rounded-control border bg-backgroundSecondary pl-4 pr-3 text-base transition-colors duration-150 focus-visible:border-primaryBlue focus-visible:outline-none',
              picking ? 'border-primaryBlue' : 'border-primaryStroke hover:border-secondaryStroke'
            )}
          >
            <span className="truncate">{open}</span>
            <RiArrowDownSLine aria-hidden size={18} className={cn('shrink-0', picking ? 'rotate-180 text-primaryBlue' : 'text-textSecondary')} />
          </button>
        )}
      </h2>
      <button id={`${id}-close`} type="button" aria-label="close" aria-keyshortcuts="Escape" onClick={onClose} className={cn(HEAD_BUTTON, 'mr-1.5')}>
        <RiCloseLine aria-hidden size={20} />
      </button>
    </header>
  );
}

function DangerButton({ danger, suffix, className }: { danger: Danger; suffix: string; className?: string }) {
  return (
    <Button id={`${danger.id}${suffix}`} size="sm" variant="outline-danger" className={cn('h-11 w-full shrink-0 gap-2', className)} onClick={danger.onClick}>
      <RiDeleteBinLine aria-hidden size={18} />
      {danger.label}
    </Button>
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
      {danger && <DangerButton danger={danger} suffix="" />}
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

interface PhoneTabSheetProps<T extends string> extends PhoneTabsProps<T> {
  id: string;
  label: string;
  tab: T | null;
  rows?: boolean;
  onClose: () => void;
}

export function PhoneTabSheet<T extends string>(props: PhoneTabSheetProps<T>) {
  return createPortal(<TabSheet {...props} />, document.body);
}

const SHEET_STEP: Record<string, number | undefined> = { ArrowRight: 1, ArrowLeft: -1 };
const TILES = 4;

function TabSheet<T extends string>({ id, label, prefix, tabs, tab, danger, rows = false, onPick, onClose }: PhoneTabSheetProps<T>) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedBackdrop = useRef(false);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true });
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const close = () => dialogRef.current?.close();
  useSheetBack(close);

  return (
    <dialog
      ref={dialogRef}
      id={id}
      data-sheet=""
      aria-label={label}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) close();
      }}
      onClose={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className={cn('overflow-x-hidden border border-secondaryStroke bg-backgroundSecondary px-3 text-base text-textPrimary backdrop:bg-black/60', SHEET_DIALOG)}
    >
      <SheetGrab onDismiss={close} className="pb-3.5 pt-2.5 [&>span]:w-9 [&>span]:bg-secondaryStroke" />
      <div
        className={rows ? 'flex flex-col gap-1' : 'grid grid-cols-4 gap-2'}
        onKeyDown={(e) => {
          const step = SHEET_STEP[e.key] ?? (e.key === 'ArrowDown' ? (rows ? 1 : TILES) : e.key === 'ArrowUp' ? (rows ? -1 : -TILES) : 0);
          const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'));
          const i = buttons.indexOf(e.target as HTMLButtonElement);
          if (!step || i < 0) return;
          e.preventDefault();
          buttons[(i + step + buttons.length) % buttons.length]?.focus({ preventScroll: true });
        }}
      >
        {tabs.map(({ id: own, label: name, icon: Icon }) => {
          const on = own === tab;
          return (
            <button
              key={own}
              id={`${prefix}${own}`}
              type="button"
              aria-current={on ? 'true' : undefined}
              onClick={() => {
                onPick(own);
                close();
              }}
              className={cn(
                'flex min-w-0 items-center rounded-card border-2 bg-background font-medium transition-colors duration-150',
                rows ? 'h-12 gap-3.5 px-3.5 text-left text-[15px] leading-tight' : 'h-20 flex-col justify-center gap-2 text-[11px] leading-[15px]',
                LIFT,
                on ? PICKED : cn('border-background', !rows && 'text-textSecondary hover:text-textPrimary')
              )}
            >
              <Icon aria-hidden size={rows ? 20 : 28} className={cn('shrink-0', on ? 'text-primaryBlue' : rows && 'text-textSecondary')} />
              <span className="max-w-full truncate">{name}</span>
            </button>
          );
        })}
      </div>
      {danger && (
        <DangerButton
          danger={{
            ...danger,
            onClick: () => {
              close();
              danger.onClick();
            }
          }}
          suffix="-sheet"
          className="mt-3"
        />
      )}
    </dialog>
  );
}
