import { RiCloseLine } from '@remixicon/react';
import { useAtom, useAtomValue } from 'jotai';
import { Fragment, type KeyboardEvent, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { groupsLoadedAtom, myGroupsAtom } from '@/infra/atoms/groups-atoms';
import { myPresenceAtom } from '@/infra/atoms/presence-atoms';
import { myAvatarVersionAtom, myNameAtom } from '@/infra/atoms/profile-atoms';
import {
  DEFAULT_TAB,
  type UserTab,
  closeUserModal,
  openTabList,
  pickTab,
  tabsFor,
  userModalOpenAtom,
  userModalOverAtom,
  userPlaceAtom,
  userTabAtom
} from '@/infra/atoms/user-modal-atoms';
import { BUILD } from '@/infra/build';
import { useIsMobile } from '@/infra/mobile';
import { Badge } from '@/shared-components/Badge';
import { Face } from '@/shared-components/Face';
import { lazyPart } from '@/shared-components/lazy-part';
import { useSheetBack } from '@/shared-components/MobileSheet';
import { PHONE_PANE, PhoneHead, PhoneRail, type PhoneTab, PhoneTabList } from '@/shared-components/PhoneTabs';
import { HERE } from '@/infra/here';
import { PresenceSquare } from '@/shared-components/PresenceSquare';
import { TAB_ICONS } from '@/shared-components/user-modal/tab-icons';
import { useFocusBack } from '@/shared-components/useFocusBack';
import { cn } from '@/utils/cn';
import { TAB_OFF, TAB_ON } from '@/utils/tabs';
import { useTabTitle } from '@/infra/use-tab-title';

const TabBody = lazyPart(() => import('@/shared-components/user-modal/TabBody').then((m) => ({ default: m.TabBody })));

const TABS: Record<UserTab, { label: string; group: string }> = {
  profile: { label: 'profile', group: 'you' },
  groups: { label: 'groups', group: 'you' },
  security: { label: 'security', group: 'you' },
  notifications: { label: 'notifications', group: 'you' },
  appearance: { label: 'appearance', group: HERE },
  chat: { label: 'chat', group: HERE },
  voice: { label: 'voice', group: HERE },
  sidebar: { label: 'sidebar', group: HERE },
  advanced: { label: 'advanced', group: HERE }
};

const PHONE_TABS: readonly PhoneTab<UserTab>[] = tabsFor(true).map((id) => ({ id, ...TABS[id], icon: TAB_ICONS[id] }));

const GATE_FILL = 'flex-1 max-w-[760px] has-[#account-gate]:flex has-[#account-gate]:max-w-none has-[#account-gate]:flex-col';

const GROUP_LABEL = 'select-none px-3 pb-1 pt-3 text-xs font-semibold text-textTertiary first:pt-0';
const SIDE_TAB = cn(
  'flex shrink-0 scroll-my-8 items-center gap-2 whitespace-nowrap px-3 py-1.5 text-left text-sm font-semibold leading-tight transition-colors duration-150',
  'w-full rounded-control border-l-2 bubble:border-transparent',
  'focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue'
);

const STEP: Record<string, number | undefined> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

function roveTabs(e: KeyboardEvent<HTMLDivElement>, order: readonly UserTab[]) {
  const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const i = tabs.indexOf(e.target as HTMLButtonElement);
  if (i < 0) return;
  const step = STEP[e.key];
  const next = step !== undefined ? (i + step + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
  const target = order[next];
  const button = tabs[next];
  if (next < 0 || !target || !button) return;
  e.preventDefault();
  pickTab(target);
  button.focus({ preventScroll: true });
}

export function UserModal() {
  const open = useAtomValue(userModalOpenAtom);
  return open ? <UserDialog /> : null;
}

function UserDialog() {
  useTabTitle('settings');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedBackdrop = useRef(false);
  const kept = useAtomValue(userTabAtom);
  useFocusBack(useAtomValue(userModalOverAtom));
  const phone = useIsMobile();
  const tabs = tabsFor(phone);
  const tab = tabs.includes(kept) ? kept : DEFAULT_TAB;
  const [place, setPlace] = useAtom(userPlaceAtom);
  const listed = phone && place === 'list';
  const wasListed = useRef(listed);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    (dialog.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? dialog.querySelector<HTMLElement>('#user-modal-title'))?.focus({ preventScroll: true });
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  useLayoutEffect(() => {
    if (!phone) setPlace('direct');
  }, [phone, setPlace]);

  useLayoutEffect(() => {
    if (wasListed.current === listed) return;
    wasListed.current = listed;
    dialogRef.current
      ?.querySelector<HTMLElement>(listed ? `#tab-${tab}` : phone ? '#user-modal-title' : '[role="tab"][aria-selected="true"]')
      ?.focus({ preventScroll: true });
  }, [listed, phone, tab]);

  const close = () => dialogRef.current?.close();
  useSheetBack(close);
  useSheetBack(openTabList, place === 'tab');

  return (
    <dialog
      ref={dialogRef}
      id="user-modal"
      aria-labelledby={phone ? 'user-modal-title' : `panel-${tab}-title`}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) close();
      }}
      onClose={(event) => {
        if (event.target !== event.currentTarget) return;
        closeUserModal();
      }}
      className={cn(
        'overflow-hidden bg-backgroundSecondary p-0 text-base text-textPrimary',
        'open:flex flex-col md:flex-row',
        'm-0 h-dvh max-h-none w-full max-w-none border-0 max-md:mt-[var(--vvt,0px)] max-md:h-[var(--vvh,100dvh)]',
        'md:m-auto md:h-[min(680px,calc(100dvh-3rem))] md:w-[min(960px,calc(100vw-3rem))] md:rounded-panel md:border md:border-primaryStroke',
        'backdrop:bg-black/60 md:backdrop:backdrop-blur-sm'
      )}
    >
      {phone && (
        <PhoneHead
          id="user-modal"
          mark={<img src="/icon-512.png" alt="" width={24} height={24} className="size-6 [image-rendering:pixelated]" />}
          title="settings"
          open={listed ? null : TABS[tab].label}
          onBack={openTabList}
          onClose={close}
        />
      )}
      <div className="flex min-h-0 min-w-0 flex-1 md:contents">
        {!phone ? (
          <Rail tab={tab} tabs={tabs} />
        ) : listed ? null : (
          <PhoneRail id="user-tabs" prefix="tab-" panel="panel-" tabs={PHONE_TABS} tab={tab} onPick={pickTab} />
        )}
        {listed ? <PhoneTabList prefix="tab-" tabs={PHONE_TABS} onPick={pickTab} /> : <Pane tab={tab} phone={phone} onClose={close} />}
      </div>
    </dialog>
  );
}

const POP = 'motion-safe:animate-[about-new_200ms_ease-out]';

function usePops(key: string | null) {
  const [seen, setSeen] = useState(key);
  const [pops, setPops] = useState(0);
  if (key !== null && key !== seen) {
    setSeen(key);
    if (seen !== null) setPops(pops + 1);
  }
  return pops;
}

function YouStatus({ me }: { me: string | null | undefined }) {
  const badge = useAtomValue(myGroupsAtom).find((g) => g.primary) ?? null;
  const loaded = useAtomValue(groupsLoadedAtom) === true;
  const pops = usePops(me && loaded ? (badge?.name ?? '') : null);
  if (me && badge) {
    return (
      <span key={pops} id="modal-you-badge" className={cn('flex h-4 items-center text-xs', pops > 0 && POP)}>
        <Badge group={badge} card className="min-w-0" />
      </span>
    );
  }
  return (
    <span key={pops} className={cn('block text-xs', me ? 'text-increase' : 'text-textTertiary', pops > 0 && POP)}>
      {me ? 'logged in ✓' : 'not logged in'}
    </span>
  );
}

function Rail({ tab, tabs }: { tab: UserTab; tabs: readonly UserTab[] }) {
  const me = useAtomValue(meAtom);
  const name = useAtomValue(myNameAtom);
  const avatar = useAtomValue(myAvatarVersionAtom);
  const presence = useAtomValue(myPresenceAtom);
  const column = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = column.current;
    if (!el) return;
    const fit = () => el.toggleAttribute('data-low', el.scrollHeight > el.clientHeight);
    if (fit()) el.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    const sized = new ResizeObserver(fit);
    sized.observe(el);
    return () => sized.disconnect();
  }, [tab]);
  return (
    <div className="flex w-56 shrink-0 flex-col border-r border-primaryStroke bg-background bubble:m-2 bubble:mr-0 bubble:rounded-panel bubble:border-transparent">
      <div className="flex items-center gap-3 border-b border-primaryStroke px-3 py-3 bubble:border-transparent">
        <span className="relative block shrink-0">
          <Face name={name} version={avatar} className="h-9 w-9 text-base" />
          {name && <PresenceSquare id="modal-presence" status={presence} labelled className="border-background" />}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-semibold leading-tight">{name || 'nobody yet'}</span>
          <YouStatus me={me} />
        </span>
      </div>

      <div
        ref={column}
        id="user-tabs"
        role="tablist"
        aria-orientation="vertical"
        aria-label="sections"
        onKeyDown={(e) => roveTabs(e, tabs)}
        className="flex min-h-0 flex-1 flex-col p-2 data-[low]:overflow-y-auto data-[low]:overflow-x-hidden"
      >
        {tabs.map((t, i) => {
          const { label, group } = TABS[t];
          const Icon = TAB_ICONS[t];
          const on = t === tab;
          const before = tabs[i - 1];
          const newGroup = before === undefined || TABS[before].group !== group;
          return (
            <Fragment key={t}>
              {newGroup && (
                <span aria-hidden className={GROUP_LABEL}>
                  {group}
                </span>
              )}
              <button
                id={`tab-${t}`}
                type="button"
                role="tab"
                aria-selected={on}
                aria-controls={on ? `panel-${t}` : undefined}
                tabIndex={on ? 0 : -1}
                onClick={() => pickTab(t)}
                className={cn(SIDE_TAB, on ? TAB_ON : TAB_OFF)}
              >
                <Icon aria-hidden size={18} />
                {label}
              </button>
            </Fragment>
          );
        })}
      </div>

      <p className="mt-auto px-3 py-2 text-[10px] text-textTertiary">
        <span className="select-all tabular-nums">build {BUILD.slice(0, 7)}</span>
      </p>
    </div>
  );
}

function Pane({ tab, phone, onClose }: { tab: UserTab; phone: boolean; onClose: () => void }) {
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {!phone && (
        <button
          id="user-modal-close"
          type="button"
          aria-label="close"
          aria-keyshortcuts="Escape"
          onClick={onClose}
          className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary transition-colors duration-150 hover:border-primaryBlue hover:text-primaryBlue focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue"
        >
          <RiCloseLine aria-hidden size={20} />
        </button>
      )}

      <div
        key={tab}
        id={`panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
        className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain', phone ? PHONE_PANE : 'px-8 py-5 [scrollbar-gutter:stable]')}
      >
        <div className={GATE_FILL}>
          {!phone && (
            <h2 id={`panel-${tab}-title`} className="mb-4 border-l-4 border-primaryBlue pl-3 pr-12 text-lg font-semibold leading-tight">
              {TABS[tab].label}
            </h2>
          )}
          <Suspense fallback={null}>
            <TabBody tab={tab} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
