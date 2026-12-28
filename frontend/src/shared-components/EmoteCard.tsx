import { useAtomValue } from 'jotai';
import { type SyntheticEvent, useState } from 'react';
import { Link } from 'react-router-dom';

import { groupColorsAtom, groupIconsAtom } from '@/infra/atoms/groups-atoms';
import { paletteAtom } from '@/infra/atoms/settings-atoms';
import { emoteNativeSize } from '@/infra/emote-text';
import { type Emote, emoteCardWords, emoteSrc } from '@/infra/emotes';
import { emoteGroupInk } from '@/infra/group-ink';
import { groupTitle } from '@/shared-components/group-card';
import { GroupMark } from '@/shared-components/GroupMark';
import { PlainPicture } from '@/shared-components/PlainPicture';
import { cn } from '@/utils/cn';

export const EMOTE_TIP = 'w-auto max-w-[calc(100vw-16px)] whitespace-normal p-0 text-sm font-normal';
const ROW = 'flex min-w-0 items-center gap-1.5';

interface Size {
  width: number;
  height: number;
}

export function EmotePicture({ id, onSize, lazy, className }: { id: string; onSize?: (size: Size) => void; lazy?: boolean; className?: string }) {
  const [size, setSize] = useState<Size | null>(null);
  const native = size ? emoteNativeSize(size.width, size.height) : null;
  const loaded = (e: SyntheticEvent<HTMLImageElement>) => {
    const next = { width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight };
    setSize(next);
    onSize?.(next);
  };
  return (
    <PlainPicture
      src={emoteSrc(id)}
      forAnyone={false}
      draggable={false}
      loading={lazy ? 'lazy' : undefined}
      onLoad={loaded}
      data-emote-native={native ? '' : undefined}
      style={native ? { width: native.width, height: native.height } : undefined}
      className={cn('rounded-emote object-contain', native ? 'max-h-full max-w-full' : 'h-full w-full', !size && 'opacity-0', className)}
    />
  );
}

export function EmoteCard({
  id,
  name,
  info,
  link = false,
  phone = false
}: {
  id: string;
  name: string;
  info: Emote | null | undefined;
  link?: boolean;
  phone?: boolean;
}) {
  const words = emoteCardWords(name, info);
  const colors = useAtomValue(groupColorsAtom);
  const icons = useAtomValue(groupIconsAtom);
  const palette = useAtomValue(paletteAtom);
  const [ratio, setRatio] = useState(1);
  const group = words.group;
  const badge = info?.badge && info.badge.name === group ? info.badge : null;
  const color = group ? (colors.get(group) ?? badge?.color ?? null) : null;
  const icon = group ? (icons.has(group) ? icons.get(group) : badge?.icon) : undefined;
  const ink = emoteGroupInk(color, palette.backgroundSecondary);
  const from = group ? (
    <>
      <GroupMark name={group} color={color ?? 'rgb(var(--text-tertiary))'} icon={icon} className="h-4 w-4 shrink-0 rounded-avatar text-[9px] leading-none" />
      <span
        className={cn('min-w-0 truncate text-[13px] font-semibold leading-[18px] group-hover/from:brightness-125', !ink && 'text-textPrimary')}
        style={ink ? { color: ink } : undefined}
      >
        {groupTitle(badge ?? { name: group })}
      </span>
    </>
  ) : null;
  return (
    <span data-emote-card className={cn('flex flex-col', phone ? 'w-full' : 'w-[208px]')}>
      <span
        data-emote-card-picture
        className={cn('flex w-full items-center justify-center overflow-hidden bg-backgroundTertiary', phone && 'max-h-[240px]')}
        style={{ aspectRatio: Math.max(ratio, 1) }}
      >
        <EmotePicture id={info?.id ?? id} onSize={(size) => setRatio(size.height > 0 ? size.width / size.height : 1)} />
      </span>
      <span data-emote-card-foot className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-primaryStroke px-3 py-2.5">
        <span className="min-w-0 text-[15px] font-semibold leading-5 text-textPrimary [overflow-wrap:anywhere]">{words.name}</span>
        {from && words.href && link && (
          <Link
            to={words.href}
            data-emote-from={group}
            className={cn(
              ROW,
              'group/from -mx-1 ml-auto rounded-control border border-transparent px-1 no-underline outline-none focus-visible:border-primaryBlue',
              phone && 'min-h-11'
            )}
          >
            {from}
          </Link>
        )}
        {from && !link && (
          <span data-emote-from={group} className={cn(ROW, 'ml-auto')}>
            {from}
          </span>
        )}
      </span>
    </span>
  );
}
