import { RiAtLine, RiChat3Line, RiHashtag, RiUserFollowLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type ReactNode, useEffect } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import {
  clearNotifySettingsNote,
  loadNotifications,
  notificationsFailedAtom,
  notifySettingsAtom,
  notifySettingsLoadedAtom,
  notifySettingsNoteAtom,
  setNotifySetting
} from '@/infra/atoms/notification-atoms';
import type { NotificationKind } from '@/infra/frames';
import { Button } from '@/shared-components/Button';
import { AccountGate } from '@/shared-components/user-modal/AccountGate';
import { Checkbox, FIELDSET, ROW_CARD, ROW_ICON, ROW_LIST, ROW_NAME, SECTION_TITLE, Status } from '@/shared-components/user-modal/parts';
import { SoundsSection } from '@/shared-components/user-modal/SoundsSection';
import { cn } from '@/utils/cn';

const KINDS: readonly { kind: Exclude<NotificationKind, 'shield' | 'friend_ask'>; label: string; icon: ReactNode }[] = [
  {
    kind: 'follow',
    label: 'friend requests',
    icon: <RiUserFollowLine aria-hidden size={24} />
  },
  {
    kind: 'dm',
    label: 'friend messages',
    icon: <RiChat3Line aria-hidden size={24} />
  },
  {
    kind: 'chat',
    label: 'group messages',
    icon: <RiHashtag aria-hidden size={24} />
  },
  {
    kind: 'mention',
    label: 'someone mentions you',
    icon: <RiAtLine aria-hidden size={24} />
  }
];

export function NotificationsTab() {
  const me = useAtomValue(meAtom);
  const settings = useAtomValue(notifySettingsAtom);
  const loaded = useAtomValue(notifySettingsLoadedAtom);
  const note = useAtomValue(notifySettingsNoteAtom);
  const failed = useAtomValue(notificationsFailedAtom);

  useEffect(() => {
    if (me) void loadNotifications();
    return clearNotifySettingsNote;
  }, [me]);

  if (!me) return <AccountGate tab="notifications" />;

  return (
    <div className="divide-y divide-primaryStroke">
      <fieldset className={FIELDSET}>
        <legend className={SECTION_TITLE}>inbox</legend>
        <div className="relative mt-2">
          <ul className={cn(ROW_LIST, 'gap-3')} inert={!loaded && failed}>
            {KINDS.map(({ kind, label, icon }) => {
              const on = loaded && settings[kind];
              return (
                <li key={kind}>
                  <label
                    htmlFor={`notify-${kind}`}
                    className={cn(
                      ROW_CARD,
                      'gap-4 p-4 transition-[border-color,color] duration-150',
                      loaded ? 'cursor-pointer' : 'cursor-default',
                      on ? 'border-primaryBlue' : 'border-primaryStroke hover:border-secondaryStroke',
                      'has-[:focus-visible]:border-primaryBlue'
                    )}
                  >
                    <span className={cn(ROW_ICON, on ? 'text-primaryBlue' : 'text-textTertiary')}>{icon}</span>
                    <span className={cn(ROW_NAME, 'min-w-0 flex-1')}>{label}</span>
                    <span className={cn('shrink-0 text-xs font-semibold', on ? 'text-primaryBlue' : 'text-textTertiary', !loaded && 'invisible')}>
                      {on ? 'on' : 'off'}
                    </span>
                    <Checkbox id={`notify-${kind}`} checked={on} disabled={!loaded} onChange={(e) => void setNotifySetting(kind, e.target.checked)} />
                  </label>
                </li>
              );
            })}
          </ul>
          {!loaded && failed && (
            <div id="notify-settings-failed" className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-card bg-background text-center">
              <p className="text-sm text-textSecondary">could not load</p>
              <Button id="notify-settings-retry" size="sm" onClick={() => void loadNotifications()}>
                try again
              </Button>
            </div>
          )}
        </div>
        <Status id="notify-settings-note" text={note} quiet />
      </fieldset>
      <SoundsSection />
    </div>
  );
}
