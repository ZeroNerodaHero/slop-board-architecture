import { RiShieldCheckFill, RiShieldFill } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { meAtom } from '@/infra/atoms/auth-atoms';
import { acceptShield, askShield, closeShieldScreen, dmsAtom, dmThreadsAtom, dropShieldAsk, openShieldScreenAfterUnlock } from '@/infra/atoms/dm-atoms';
import { openShieldSetup, openUnlockSheet, shieldOptinAtom, shieldStateAtom, shieldUnlockOnAtom } from '@/infra/atoms/shield-state';
import { openUserModal } from '@/infra/atoms/user-modal-atoms';
import { OPTIN_SETUP_SUBTEXT, OPTIN_SUBTEXT, type OptinMode, optinMode } from '@/infra/shield/dm-logic';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { Face } from '@/shared-components/Face';
import { cn } from '@/utils/cn';

const ON_MOMENT_MS = 1600;

const PHONE_SHEET = 'max-md:open:flex max-md:flex-col max-md:h-[26rem] max-md:[&>[data-modal-body]]:min-h-0 max-md:[&>[data-modal-body]]:flex-1';

function NameTitle({ before = '', name, after = '' }: { before?: string; name: string; after?: string }) {
  return (
    <span className="flex min-w-0">
      {before && <span className="shrink-0 whitespace-pre">{before}</span>}
      <span className="min-w-0 truncate">{name}</span>
      {after && <span className="shrink-0 whitespace-pre">{after}</span>}
    </span>
  );
}

function titleOf(mode: OptinMode, name: string): ReactNode {
  if (mode === 'on') return 'shield on';
  if (mode === 'pending-mine') return <NameTitle before="waiting for " name={name} />;
  if (mode === 'pending-theirs') return <NameTitle name={name} after=" wants shield" />;
  return 'shield this chat';
}

type Footer = { yes: string; yesVariant: 'primary' | 'secondary'; onYes: () => void; no: string | null; onNoClick?: () => void };

export function ShieldOptinScreen({ name }: { name: string }) {
  const me = useAtomValue(meAtom);
  const optin = useAtomValue(shieldOptinAtom);
  const state = useAtomValue(shieldStateAtom);
  const unlockOn = useAtomValue(shieldUnlockOnAtom);
  const thread = useAtomValue(dmThreadsAtom)[name];
  const mode = optinMode(optin, thread?.shield, me);
  const [busy, setBusy] = useState(false);
  const opened = useRef(mode);
  const locking = useRef(false);
  const person = useAtomValue(dmsAtom).find((d) => d.name === name);
  const close = closeShieldScreen;

  useEffect(() => {
    if (mode === 'on' && locking.current) {
      const t = window.setTimeout(close, ON_MOMENT_MS);
      return () => window.clearTimeout(t);
    }
    if (mode === 'none' || mode === 'legacy' || (mode === 'on' && !locking.current)) close();
    if (mode === 'request' && (opened.current === 'pending-theirs' || opened.current === 'pending-mine') && !busy) close();
  }, [mode, busy]);

  useEffect(() => {
    if (mode === 'pending-mine' || mode === 'pending-theirs') opened.current = mode;
  }, [mode]);

  async function run(job: () => Promise<boolean>) {
    setBusy(true);
    await job();
    setBusy(false);
  }

  function toSettings() {
    close();
    openUserModal('security');
  }

  function toSetup() {
    close();
    openShieldSetup();
  }

  async function accept() {
    locking.current = true;
    setBusy(true);
    const ok = await acceptShield(name);
    if (!ok) locking.current = false;
    setBusy(false);
  }

  const decline = () => void run(() => dropShieldAsk(name, 'decline'));
  const needsSetup = state === 'off';
  const needsUnlock = state === 'locked';
  const on = mode === 'on';
  const sub = needsSetup && (mode === 'pending-theirs' || mode === 'request') ? OPTIN_SETUP_SUBTEXT : OPTIN_SUBTEXT;

  let footer: Footer = { yes: 'done', yesVariant: 'primary', onYes: close, no: null };
  if (mode === 'request' && needsSetup) footer = { yes: 'set up', yesVariant: 'primary', onYes: toSetup, no: 'not now' };
  else if (mode === 'request') footer = { yes: 'turn on', yesVariant: 'primary', onYes: () => void run(() => askShield(name)), no: 'not now' };
  else if (mode === 'pending-mine') footer = { yes: 'cancel request', yesVariant: 'secondary', onYes: () => void run(() => dropShieldAsk(name, 'cancel')), no: 'close' };
  else if (mode === 'pending-theirs' && needsSetup) footer = { yes: 'set up', yesVariant: 'primary', onYes: toSetup, no: 'decline', onNoClick: decline };
  else if (mode === 'pending-theirs' && needsUnlock)
    footer = {
      yes: 'unlock to accept',
      yesVariant: 'primary',
      onYes: () => {
        if (!unlockOn) {
          toSettings();
          return;
        }
        openShieldScreenAfterUnlock(name);
        close();
        openUnlockSheet();
      },
      no: 'decline',
      onNoClick: decline
    };
  else if (mode === 'pending-theirs') footer = { yes: 'accept', yesVariant: 'primary', onYes: () => void accept(), no: 'decline', onNoClick: decline };

  return (
    <ConfirmDialog
      id="shield-optin-screen"
      title={titleOf(mode, name)}
      closable
      stayOpen
      busy={busy}
      yes={footer.yes}
      yesVariant={footer.yesVariant}
      no={footer.no}
      onNoClick={footer.onNoClick}
      opensOn={mode === 'pending-theirs' ? 'close' : 'no'}
      onYes={footer.onYes}
      onNo={close}
      footer="split"
      className={PHONE_SHEET}
    >
      <div id="shield-optin-body" data-mode={mode} className="flex min-w-0 max-w-full flex-col items-center gap-3 pt-1 max-md:flex-1 max-md:self-stretch max-md:pt-0">
        <div id="shield-optin-hero" className="flex items-center justify-center max-md:flex-1 max-md:py-6">
          <span className="relative shrink-0">
            <Face name={name} version={person?.avatar ?? null} className="size-16 text-2xl max-md:size-28 max-md:text-5xl" />
            <span
              id="shield-optin-badge"
              aria-hidden
              className={cn(
                'absolute -bottom-1 -right-1 flex size-6 items-center justify-center rounded-[50%] border-2 border-backgroundSecondary text-background max-md:size-9',
                on ? 'bg-increase' : 'bg-primaryBlue'
              )}
            >
              {on ? <RiShieldCheckFill size={12} className="max-md:size-[18px]" /> : <RiShieldFill size={12} className="max-md:size-[18px]" />}
            </span>
          </span>
        </div>
        <div className="flex min-w-0 max-w-full flex-col items-center gap-0.5">
          <span id="shield-optin-peer" className="max-w-full truncate text-base font-medium text-textPrimary">
            {name}
          </span>
          <p id="shield-optin-sub" className="text-sm text-textSecondary">
            {sub}
          </p>
        </div>
      </div>
    </ConfirmDialog>
  );
}
