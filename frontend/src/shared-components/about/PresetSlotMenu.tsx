import { RiSaveLine } from '@remixicon/react';
import { type ReactNode, useState } from 'react';

import type { PresetSlots } from '@/infra/about-presets';
import { PRESS } from '@/shared-components/Button';
import { MenuButton, type MenuItem } from '@/shared-components/MenuButton';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

import type { PageMeta } from './BlockView';
import { slotLabel } from './preset-slot';
import { ReplacePresetConfirm } from './ReplacePresetConfirm';

const SLOT = cn(
  'group grid size-8 place-items-center rounded-control border text-sm font-medium tabular-nums transition-[color,background-color,border-color,transform] duration-100',
  'hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none active:scale-[0.97] motion-reduce:active:scale-100 max-md:size-11 [@media(pointer:coarse)]:size-11',
  PRESS
);
const FILLED = 'border-secondaryStroke bg-backgroundTertiary text-textPrimary';
const EMPTY = 'border-dashed border-primaryStroke bg-transparent text-textTertiary';
const FACE = 'col-start-1 row-start-1';

export function PresetSlotMenu({
  id,
  slots,
  onSave,
  name,
  meta,
  className,
  items = [],
  gap,
  children
}: {
  id: string;
  slots: PresetSlots;
  onSave: (i: number) => void;
  name: string;
  meta: PageMeta;
  className: string;
  items?: MenuItem[];
  gap?: number;
  children: ReactNode;
}) {
  const [replacing, setReplacing] = useState<number | null>(null);
  const doc = replacing === null ? null : slots[replacing];
  return (
    <>
      <MenuButton
        id={id}
        menuId={`${id}-menu`}
        label={items.length > 0 ? 'save to preset or discard draft' : 'save to preset'}
        gap={gap}
        items={items}
        className={className}
        menuClassName={cn('min-w-0 flex-row justify-center gap-1.5 p-1.5 soft:p-1.5 bubble:p-1.5', items.length > 0 && 'grid grid-cols-3 justify-items-center [&>li:last-child]:col-span-3 [&>li:last-child]:mt-0 [&>li:last-child]:w-full')}
        body={slots.map((slot, i) => {
          const label = slotLabel(i, !!slot);
          return (
            <li key={i} role="none" className="flex">
              <Tooltip content={label}>
                <button
                  id={`${id}-${i + 1}`}
                  role="menuitem"
                  type="button"
                  aria-label={label}
                  onClick={() => {
                    if (slot) setReplacing(i);
                    else onSave(i);
                  }}
                  className={cn(SLOT, slot ? FILLED : EMPTY)}
                >
                  <span aria-hidden className={cn(FACE, 'group-hover:invisible group-focus-visible:invisible')}>
                    {i + 1}
                  </span>
                  <RiSaveLine size={16} aria-hidden className={cn(FACE, 'invisible group-hover:visible group-focus-visible:visible')} />
                </button>
              </Tooltip>
            </li>
          );
        })}
      >
        {children}
      </MenuButton>
      {replacing !== null && doc && (
        <ReplacePresetConfirm
          id={id.replace('save-preset', 'replace-preset')}
          slot={replacing}
          doc={doc}
          name={name}
          meta={meta}
          onCancel={() => setReplacing(null)}
          onConfirm={() => {
            setReplacing(null);
            onSave(replacing);
          }}
        />
      )}
    </>
  );
}
