import { RiDeleteBinLine, RiKey2Line, RiShieldCheckFill, RiShieldFill, RiShieldLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { Suspense, useEffect, useRef, useState } from 'react';

import type { ShieldKey } from '@/infra/api';
import { meAtom } from '@/infra/atoms/auth-atoms';
import {
  clearDmPrompt,
  closeShieldScreen,
  deleteMyPlaintext,
  dmThreadsAtom,
  dropShieldAsk,
  openShieldScreen,
  openShieldScreenAfterUnlock,
  setDmPrompt,
  shieldScreenAtom,
  toggleShield,
  verifyPeer
} from '@/infra/atoms/dm-atoms';
import { openShieldSetup, openUnlockSheet, shieldDmsAtom, shieldOptinAtom, shieldStateAtom, shieldUnlockOnAtom } from '@/infra/atoms/shield-state';
import { type OptinMode, optinMode } from '@/infra/shield/dm-logic';
import { store } from '@/infra/store';
import { ColorPop, popFocusables } from '@/shared-components/about/ColorPop';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { lazyPart } from '@/shared-components/lazy-part';
import { TurnOffChat } from '@/shared-components/shield/TurnOffChat';
import { Tooltip } from '@/shared-components/Tooltip';
import { useWindowUp } from '@/shared-components/window-hold';
import { cn } from '@/utils/cn';

const SafetyCodeDialog = lazyPart(() => import('@/shared-components/shield/SafetyCodeDialog').then((m) => ({ default: m.SafetyCodeDialog })), (props) => props.onClose());
const ShieldOptinScreen = lazyPart(() => import('@/shared-components/shield/ShieldOptinScreen').then((m) => ({ default: m.ShieldOptinScreen })), closeShieldScreen);

const PURGE_LABEL = 'delete my old unencrypted messages';

export function useShieldShown(name: string): boolean {
  const gate = useAtomValue(shieldDmsAtom);
  const state = useAtomValue(shieldStateAtom);
  const thread = useAtomValue(dmThreadsAtom)[name];
  return gate && state !== 'unsupported' && !!thread?.shield;
}

function useOptinMode(name: string): OptinMode {
  const optin = useAtomValue(shieldOptinAtom);
  const me = useAtomValue(meAtom);
  const thread = useAtomValue(dmThreadsAtom)[name];
  return optinMode(optin, thread?.shield, me);
}

function OptinToggle({ name, className, size, mode }: { name: string; className: string; size: number; mode: Exclude<OptinMode, 'none' | 'legacy'> }) {
  const state = useAtomValue(shieldStateAtom);
  const thread = useAtomValue(dmThreadsAtom)[name];
  const screen = useAtomValue(shieldScreenAtom);

  function press() {
    if (mode === 'request' && state === 'off') {
      openShieldSetup();
      return;
    }
    if (mode === 'request' && state === 'locked') {
      if (!store.get(shieldUnlockOnAtom)) {
        setDmPrompt(name, 'unlock');
        return;
      }
      openShieldScreenAfterUnlock(name);
      openUnlockSheet();
      return;
    }
    openShieldScreen(name);
  }

  const label = mode === 'on' ? 'shielded' : mode === 'request' ? 'not shielded' : 'private dm pending';
  return (
    <>
      {mode === 'on' && thread?.shield?.on ? (
        <ShieldPop name={name} label="shielded" className={className} size={size} mode={mode} />
      ) : mode === 'on' ? (
        <Tooltip content={label}>
          <span id="friend-chat-shield" role="img" aria-label={label} data-optin={mode} className={cn(className, 'text-increase')}>
            <RiShieldFill aria-hidden size={size} />
          </span>
        </Tooltip>
      ) : (
        <Tooltip content={label} hideOnPress>
          <button
            id="friend-chat-shield"
            type="button"
            aria-label={label}
            aria-haspopup="dialog"
            data-optin={mode}
            onClick={press}
            className={cn(className, mode === 'request' ? 'text-textTertiary hover:text-textPrimary' : 'relative text-textSecondary hover:text-textPrimary')}
          >
            <RiShieldLine aria-hidden size={size} />
            {mode !== 'request' && (
              <span
                aria-hidden
                data-dot={mode}
                className={cn(
                  'pointer-events-none absolute h-2.5 w-2.5 border-2 border-backgroundSecondary soft:rounded-[3px] bubble:rounded-avatar',
                  size > 16 ? 'right-2.5 top-2.5' : 'right-px top-px',
                  mode === 'pending-theirs'
                    ? 'bg-textTertiary'
                    : 'bg-backgroundSecondary after:absolute after:inset-0 after:rounded-[inherit] after:border-[1.5px] after:border-textTertiary'
                )}
              />
            )}
          </button>
        </Tooltip>
      )}
      {screen === name && (
        <Suspense fallback={null}>
          <ShieldOptinScreen name={name} />
        </Suspense>
      )}
    </>
  );
}

export function ShieldToggle({ name, className, size }: { name: string; className: string; size: number }) {
  const mode = useOptinMode(name);
  const shown = useShieldShown(name);
  if (!shown) return null;
  if (mode !== 'none' && mode !== 'legacy') return <OptinToggle name={name} className={className} size={size} mode={mode} />;
  return <LegacyToggle name={name} className={className} size={size} />;
}

async function legacyOff(name: string): Promise<string | null> {
  await toggleShield(name, false);
  clearDmPrompt(name);
  return null;
}

function LegacyToggle({ name, className, size }: { name: string; className: string; size: number }) {
  const shown = useShieldShown(name);
  const state = useAtomValue(shieldStateAtom);
  const thread = useAtomValue(dmThreadsAtom)[name];
  const [busy, setBusy] = useState(false);
  if (!shown || !thread?.shield) return null;
  const on = thread.shield.on;
  const label = 'not shielded';
  if (on) return <ShieldPop name={name} label="private" className={className} size={size} mode="legacy" off={legacyOff} />;

  async function flip() {
    if (state === 'off') {
      openShieldSetup();
      return;
    }
    if (state !== 'ready') {
      if (state === 'locked' && store.get(shieldUnlockOnAtom)) {
        openUnlockSheet();
        return;
      }
      setDmPrompt(name, 'unlock');
      return;
    }
    if (!on && !thread?.keys?.them) {
      setDmPrompt(name, 'nudge');
      return;
    }
    setBusy(true);
    const done = await toggleShield(name, !on);
    setBusy(false);
    if (done === 'nudge') setDmPrompt(name, 'nudge');
    else clearDmPrompt(name);
  }

  return (
    <Tooltip content={label} hideOnPress>
      <button
        id="friend-chat-shield"
        type="button"
        aria-label={label}
        aria-pressed={on}
        aria-busy={busy || undefined}
        disabled={busy}
        onClick={() => void flip()}
        className={cn(className, 'disabled:opacity-50', on ? 'text-increase' : 'text-textTertiary hover:text-textPrimary')}
      >
        <RiShieldLine aria-hidden size={size} />
      </button>
    </Tooltip>
  );
}

const BAR_BUTTON = 'h-6 px-2.5 py-0 text-xs font-medium max-md:min-h-0';

function AskCard({ name, mine }: { name: string; mine: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <div
      id="friend-chat-shield-ask"
      data-mine={mine || undefined}
      className="absolute inset-x-0 -top-px border-t border-primaryStroke bg-backgroundSecondary bubble:border-transparent"
    >
      <div className="flex h-8 items-center gap-2 border-b border-primaryBlue/20 bg-primaryBlue/[0.09] px-3 text-xs text-textPrimary">
        <RiShieldLine aria-hidden size={14} className={cn('shrink-0', mine ? 'text-textTertiary' : 'text-primaryBlue')} />
        <span className="min-w-0 flex-1 truncate">private dm pending</span>
        {mine ? (
          <Button
            id="friend-chat-shield-cancel"
            size="sm"
            className={BAR_BUTTON}
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void dropShieldAsk(name, 'cancel').then(() => setBusy(false));
            }}
          >
            cancel
          </Button>
        ) : (
          <Button id="friend-chat-shield-view" size="sm" variant="primary" className={BAR_BUTTON} aria-haspopup="dialog" onClick={() => openShieldScreen(name)}>
            view
          </Button>
        )}
      </div>
    </div>
  );
}

export function ShieldAsk({ name }: { name: string }) {
  const mode = useOptinMode(name);
  const shown = useShieldShown(name);
  if (!shown || (mode !== 'pending-mine' && mode !== 'pending-theirs')) return null;
  return <AskCard name={name} mine={mode === 'pending-mine'} />;
}

const POP_BUTTON = 'w-full justify-start gap-2';

function ShieldPop({
  name,
  label,
  className,
  size,
  mode,
  off
}: {
  name: string;
  label: string;
  className: string;
  size: number;
  mode: string;
  off?: (name: string) => Promise<string | null>;
}) {
  const thread = useAtomValue(dmThreadsAtom)[name];
  const state = useAtomValue(shieldStateAtom);
  const unlockOn = useAtomValue(shieldUnlockOnAtom);
  const [open, setOpen] = useState(false);
  const [modal, setModal] = useState<'purge' | 'purging' | 'off' | null>(null);
  const purging = useWindowUp(modal === 'purging');
  const [code, setCode] = useState<{ name: string; them: ShieldKey } | null>(null);
  const keep = useRef<HTMLSpanElement>(null);
  const them = thread?.keys?.them ?? null;
  const verified = !!thread?.verified;
  const status = verified ? label + ' · verified' : label;

  useEffect(() => {
    if (open) popFocusables('friend-chat-shield-pop')[0]?.focus();
  }, [open]);

  function shut(back: boolean) {
    setOpen(false);
    if (back) document.getElementById('friend-chat-shield')?.focus();
  }

  function pick(next: 'purge' | 'off') {
    setOpen(false);
    setModal(next);
  }

  return (
    <>
      <span ref={keep} className="contents">
        <Tooltip content={open ? '' : status} hideOnPress>
          <button
            id="friend-chat-shield"
            type="button"
            aria-label={status}
            aria-haspopup="dialog"
            aria-expanded={open}
            data-optin={mode}
            data-verified={verified || undefined}
            onClick={() => setOpen((o) => !o)}
            className={cn(className, 'text-increase')}
          >
            {verified ? <RiShieldCheckFill aria-hidden size={size} /> : <RiShieldFill aria-hidden size={size} />}
          </button>
        </Tooltip>
      </span>
      {open && (
        <ColorPop id="friend-chat-shield-pop" label="shield" anchorId="friend-chat-shield" keep={keep} onClose={shut} align="end" className="w-56 p-3 max-md:w-56 max-md:p-3">
          <div className="flex flex-col gap-2">
            {state === 'locked' && unlockOn && (
              <Button
                id="friend-chat-shield-unlock"
                size="sm"
                variant="outline"
                className={POP_BUTTON}
                onClick={() => {
                  setOpen(false);
                  openUnlockSheet();
                }}
              >
                <RiShieldLine aria-hidden size={16} />
                unlock
              </Button>
            )}
            {them && (
              <Button
                id="friend-chat-safety-code"
                size="sm"
                className={POP_BUTTON}
                aria-haspopup="dialog"
                onClick={() => {
                  setOpen(false);
                  setCode({ name, them });
                }}
              >
                <RiKey2Line aria-hidden size={16} />
                safety code
              </Button>
            )}
            <Button id="friend-chat-delete-plaintext" size="sm" className={POP_BUTTON} aria-haspopup="dialog" onClick={() => pick('purge')}>
              <RiDeleteBinLine aria-hidden size={16} />
              delete old messages
            </Button>
            <Button id="friend-chat-shield-off" size="sm" variant="outline-danger" className={POP_BUTTON} aria-haspopup="dialog" onClick={() => pick('off')}>
              <RiShieldLine aria-hidden size={16} />
              turn off
            </Button>
          </div>
        </ColorPop>
      )}
      {(modal === 'purge' || modal === 'purging') && (
        <ConfirmDialog
          id="friend-chat-delete-plaintext-confirm"
          title={PURGE_LABEL + '?'}
          heroIcon={RiDeleteBinLine}
          heroDanger
          yes="delete"
          no="cancel"
          stayOpen
          busy={modal === 'purging'}
          onYes={() => {
            setModal('purging');
            void deleteMyPlaintext(name).then(() => purging.current && setModal(null));
          }}
          onNo={() => setModal(null)}
        />
      )}
      {modal === 'off' && <TurnOffChat name={name} off={off} onDone={() => setModal(null)} />}
      {code && (
        <Suspense fallback={null}>
          <SafetyCodeDialog
            {...code}
            verified={verified && code.name === name && code.them.kid === them?.kid}
            onVerify={(sure) => void verifyPeer(code.name, sure, code.them)}
            onClose={() => setCode(null)}
          />
        </Suspense>
      )}
    </>
  );
}
