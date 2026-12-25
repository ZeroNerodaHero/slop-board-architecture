import { RiFingerprintLine, RiKey2Line, RiLockLine, RiRefreshLine, RiRestartLine, RiShieldLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type FormEvent, Suspense, useEffect, useState } from 'react';

import {
  addShieldPasskey,
  loadShield,
  lockShield,
  type PasskeyUnlock,
  removeShieldPasskey,
  renameShieldPasskey,
  setShieldRemember,
  shieldBusyAtom,
  shieldErrorAtom,
  shieldRememberAtom,
} from '@/infra/atoms/shield-atoms';
import { loadDms, shieldedDmsAtom } from '@/infra/atoms/dm-atoms';
import { setShieldPreviews, shieldPreviewsAtom } from '@/infra/atoms/settings-atoms';
import {
  loadShieldPasskeys,
  openShieldSetup,
  openWordsSheet,
  shieldConfigAtom,
  shieldDmsAtom,
  shieldLinkOnAtom,
  shieldPasskeysAtom,
  shieldPasskeysOnAtom,
  shieldStateAtom,
  shieldUnlockOnAtom
} from '@/infra/atoms/shield-state';
import type { ShieldPasskey } from '@/infra/api';
import { SHIELD_REMEMBER } from '@/infra/shield/flags';
import { PASSKEY_WORDS, type PrfSupport, prfSupport } from '@/infra/shield/passkey';
import { store } from '@/infra/store';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { Face } from '@/shared-components/Face';
import { INPUT } from '@/shared-components/input';
import { lazyPart } from '@/shared-components/lazy-part';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { PasskeyUnsupported } from '@/shared-components/shield/PasskeyUnsupported';
import { REMEMBER_LABEL } from '@/shared-components/shield/RememberCheck';
import { TurnOffChat } from '@/shared-components/shield/TurnOffChat';
import { Switch } from '@/shared-components/Switch';
import { useSaveShortcut } from '@/shared-components/useSaveShortcut';
import { Block, Checkbox, Status } from '@/shared-components/user-modal/parts';
import { useWindowUp } from '@/shared-components/window-hold';
import { cn } from '@/utils/cn';

const LinkGiver = lazyPart(() => import('@/shared-components/shield/LinkGiver').then((m) => ({ default: m.LinkGiver })), 'quiet');

const ROW = 'flex min-h-11 items-center justify-between gap-x-3 py-1';
const LABEL = 'flex min-w-0 items-center gap-2.5 text-sm font-semibold text-textPrimary slim:text-[0.9375rem]';
const ICON = 'shrink-0 text-textSecondary';

const passkeyWords = (result: PasskeyUnlock | null): string => (result && result !== 'ok' ? PASSKEY_WORDS[result] : '');

function usePrfSupport(on: boolean): PrfSupport | null {
  const [support, setSupport] = useState<PrfSupport | null>(null);
  useEffect(() => {
    let live = true;
    if (on) void prfSupport().then((s) => live && setSupport(s));
    return () => {
      live = false;
    };
  }, [on]);
  return on ? support : 'no';
}

export function ShieldSettingsSection() {
  const state = useAtomValue(shieldStateAtom);
  const unlockOn = useAtomValue(shieldUnlockOnAtom);
  const passkeysOn = useAtomValue(shieldPasskeysOnAtom);
  const support = usePrfSupport(passkeysOn);
  const dmsOn = useAtomValue(shieldDmsAtom);

  useEffect(() => {
    void loadShield();
  }, []);

  useEffect(() => {
    if (passkeysOn && state === 'ready') void loadShieldPasskeys();
  }, [passkeysOn, state]);

  if (state === 'hidden') return null;

  return (
    <>
      <Block
        id="shield-settings"
        title="private messages"
        inline={state === 'off' || state === 'unsupported' || state === 'locked'}
        tip={unlockOn ? 'a passkey opens private dms, your secret phrase is the backup' : 'your secret phrase opens private dms'}
      >
        {state === 'unsupported' && <p className="text-sm text-textSecondary">this browser can&apos;t do private messages</p>}
        {state === 'off' && (
          <Button id="shield-setup" size="sm" variant="primary" onClick={() => openShieldSetup()}>
            turn on
          </Button>
        )}
        {state === 'locked' && <Locked lost="lost my secret phrase" short="lost phrase" />}
        {state === 'ready' && <Ready support={support} />}
      </Block>
      {state === 'ready' && dmsOn && <ShieldedChats />}
    </>
  );
}

function ShieldedChats() {
  const chats = useAtomValue(shieldedDmsAtom);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void loadDms();
  }, []);

  return (
    <Block id="shield-chats" title="shielded chats" count={chats.length > 0 ? chats.length : undefined} inline>
      {chats.length > 0 ? (
        <Button id="shield-chats-view" size="sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          view
        </Button>
      ) : (
        <span id="shield-chats-none" className="text-sm text-textTertiary">
          none
        </span>
      )}
      {open && chats.length > 0 && <ShieldedChatsDialog onClose={() => setOpen(false)} />}
    </Block>
  );
}

function ShieldedChatsDialog({ onClose }: { onClose: () => void }) {
  const chats = useAtomValue(shieldedDmsAtom);
  const [sure, setSure] = useState<string | null>(null);
  return (
    <ConfirmDialog id="shield-chats-list" title="shielded chats" closable stayOpen yes="done" yesVariant="secondary" no={null} onYes={onClose} onNo={onClose}>
      <ul id="shield-chats-rows" className="flex max-h-[min(360px,50vh)] flex-col overflow-y-auto">
        {chats.map((d) => (
          <li key={d.name} id={`shield-chat-${d.name}`} className="flex items-center justify-between gap-3 py-1.5">
            <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-textPrimary">
              <Face name={d.name} version={d.avatar} className="h-6 w-6 shrink-0 text-xs" />
              <span>{d.name}</span>
            </span>
            <Button id={`shield-chat-off-${d.name}`} size="sm" variant="outline-danger" className="shrink-0" onClick={() => setSure(d.name)}>
              turn off
            </Button>
          </li>
        ))}
      </ul>
      {sure !== null && (
        <TurnOffChat
          name={sure}
          onLate={(failed) => store.set(shieldErrorAtom, failed)}
          onDone={(off) => {
            setSure(null);
            if (off && chats.length <= 1) onClose();
          }}
        />
      )}
    </ConfirmDialog>
  );
}

const loadSetup = () => import('@/shared-components/shield/ShieldSetupModal');

function ResetDialog({ onClose }: { onClose: () => void }) {
  const shieldBusy = useAtomValue(shieldBusyAtom);
  const [loading, setLoading] = useState(false);
  const here = useWindowUp();
  async function reset() {
    setLoading(true);
    await loadSetup().catch(() => null);
    if (!here.current) return;
    openShieldSetup(true);
    onClose();
  }
  return (
    <ConfirmDialog
      id="shield-reset"
      title="reset private messages"
      heroIcon={RiRestartLine}
      heroDanger
      closable
      message="old messages stay locked forever"
      yes="reset"
      no="keep"
      stayOpen
      busy={loading || shieldBusy}
      onYes={() => void reset()}
      onNo={onClose}
    />
  );
}

function Locked({ lost, short }: { lost: string; short: string }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button id="shield-open-unlock" size="sm" variant="primary" onClick={openWordsSheet}>
        unlock
      </Button>
      <Button id="shield-lost" size="sm" variant="outline-danger" aria-label={lost} onClick={() => setAsking(true)}>
        <span className="max-md:hidden">{lost}</span>
        <span className="md:hidden">{short}</span>
      </Button>
      {asking && <ResetDialog onClose={() => setAsking(false)} />}
    </>
  );
}

function Ready({ support }: { support: PrfSupport | null }) {
  const busy = useAtomValue(shieldBusyAtom);
  const error = useAtomValue(shieldErrorAtom);
  const unfurl = !!useAtomValue(shieldConfigAtom)?.enabled.unfurl;
  const unlockOn = useAtomValue(shieldUnlockOnAtom);
  const passkeysOn = useAtomValue(shieldPasskeysOnAtom);
  const linkOn = useAtomValue(shieldLinkOnAtom);
  const previews = useAtomValue(shieldPreviewsAtom);
  const [sure, setSure] = useState(false);

  return (
    <div className="relative flex flex-col">
      <div className={ROW}>
        <p id="shield-on" className="flex min-w-0 items-center gap-2.5 text-sm font-semibold slim:text-[0.9375rem]">
          <RiShieldLine aria-hidden size={18} className="shrink-0 text-increase" />
          <span className="text-increase">private dms on</span>
        </p>
        {!SHIELD_REMEMBER && (
          <Button id="shield-lock" size="sm" disabled={busy} onClick={() => void lockShield()}>
            ask for passkey now
          </Button>
        )}
      </div>
      {SHIELD_REMEMBER && <RememberRow />}
      {SHIELD_REMEMBER && (
        <div className={ROW}>
          <span className={LABEL}>
            <RiLockLine aria-hidden size={18} className={ICON} />
            <span>passkey</span>
          </span>
          <Button id="shield-lock" size="sm" disabled={busy} onClick={() => void lockShield()}>
            ask for passkey now
          </Button>
        </div>
      )}
      {unfurl && (
        <div className={cn(ROW, 'slim:relative')}>
          <label htmlFor="shield-previews" className="text-sm font-semibold text-textPrimary slim:text-[0.9375rem] slim:after:absolute slim:after:inset-0">
            link previews in private chats
          </label>
          <Checkbox id="shield-previews" checked={previews} onChange={(e) => setShieldPreviews(e.target.checked)} />
        </div>
      )}
      {unlockOn && passkeysOn && <Passkeys support={support} />}
      {linkOn && (
        <Suspense fallback={null}>
          <LinkGiver />
        </Suspense>
      )}
      <div className={ROW}>
        <span className={LABEL}>
          <RiKey2Line aria-hidden size={18} className={ICON} />
          <span>secret phrase</span>
        </span>
        <Button id="shield-new" size="sm" variant="outline" onClick={() => setSure(true)}>
          new
        </Button>
      </div>
      {sure && <ResetDialog onClose={() => setSure(false)} />}
      <p id="shield-status" aria-live="polite" className="sr-only">
        {error}
      </p>
      {error && <TextNotice id="shield-status-dialog" text={error} onClose={() => store.set(shieldErrorAtom, '')} />}
    </div>
  );
}

function RememberRow() {
  const on = useAtomValue(shieldRememberAtom);
  return (
    <div className={ROW}>
      <span className={LABEL}>
        <RiRefreshLine aria-hidden size={18} className={ICON} />
        <label htmlFor="shield-remember-toggle">
          {REMEMBER_LABEL}
        </label>
      </span>
      <Switch id="shield-remember-toggle" checked={on} label={REMEMBER_LABEL} onChange={(next) => void setShieldRemember(next)} />
    </div>
  );
}

const day = (ms: number) => new Date(ms).toLocaleDateString();

function Passkeys({ support }: { support: PrfSupport | null }) {
  const passkeys = useAtomValue(shieldPasskeysAtom);
  const busy = useAtomValue(shieldBusyAtom);
  const [said, setSaid] = useState<PasskeyUnlock | null>(null);
  const [nope, setNope] = useState(false);
  const list = passkeys ?? [];

  return (
    <div id="shield-passkeys" className="relative flex flex-col gap-1.5 py-1">
      <div className={ROW}>
        <span className={LABEL}>
          <RiFingerprintLine aria-hidden size={18} className={ICON} />
          <span>fingerprint or face</span>
        </span>
        <Button
          id="shield-passkey-add"
          size="sm"
          variant="outline"
          disabled={busy || support === null}
          onClick={() => {
            setSaid(null);
            if (support === 'no') setNope(true);
            else
              void addShieldPasskey().then((result) => {
                if (result === 'none' || result === 'unsupported') setNope(true);
                else setSaid(result);
              });
          }}
        >
          set up
        </Button>
      </div>
      {list.length > 0 && (
        <ul className="flex flex-col gap-1.5 pl-[1.75rem]">
          {list.map((p) => (
            <PasskeyRow key={p.cred_hash} passkey={p} last={list.length === 1} />
          ))}
        </ul>
      )}
      <Status id="shield-passkey-status" text={said === 'none' ? 'unlock again first' : passkeyWords(said)} quiet />
      {nope && <PasskeyUnsupported id="shield-passkey-unsupported" onClose={() => setNope(false)} />}
    </div>
  );
}

function PasskeyRow({ passkey, last }: { passkey: ShieldPasskey; last: boolean }) {
  const busy = useAtomValue(shieldBusyAtom);
  const [mode, setMode] = useState<'view' | 'rename' | 'remove'>('view');
  const [label, setLabel] = useState(passkey.label);
  const id = passkey.cred_hash.slice(0, 8);
  const saveRef = useSaveShortcut({ dirty: label.trim() !== passkey.label, busy, enabled: mode === 'rename', press: false, save: () => rename() });

  async function rename(): Promise<boolean> {
    const clean = label.trim();
    if (!clean) return false;
    return !!(await renameShieldPasskey(passkey.cred_hash, clean));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (await rename()) setMode('view');
  }

  return (
    <li data-passkey={id} className="flex flex-col gap-1.5 rounded-card border border-primaryStroke px-3 py-2">
      {mode === 'rename' ? (
        <form className="flex flex-wrap gap-1.5" onSubmit={(e) => void save(e)}>
          <label htmlFor={`shield-passkey-name-${id}`} className="sr-only">
            passkey name
          </label>
          <input
            id={`shield-passkey-name-${id}`}
            value={label}
            maxLength={40}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="name"
            className={cn(INPUT, 'min-w-0 flex-1 basis-40')}
          />
          <Button ref={saveRef} size="sm" variant="outline" type="submit" disabled={busy || !label.trim()}>
            save
          </Button>
          <Button size="sm" onClick={() => setMode('view')}>
            cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-semibold text-textPrimary">{passkey.label}</span>
            <span className="text-xs text-textTertiary">
              added {day(passkey.created_at)} · {passkey.last_used_at ? `used ${day(passkey.last_used_at)}` : 'never used'}
            </span>
          </span>
          <span className="flex flex-wrap gap-1.5">
            <Button size="sm" onClick={() => setMode('rename')}>
              rename
            </Button>
            <Button size="sm" variant="outline-danger" onClick={() => setMode('remove')}>
              remove
            </Button>
          </span>
        </div>
      )}
      {mode === 'remove' && (
        <ConfirmDialog
          id={`shield-passkey-remove-${id}`}
          title="remove passkey"
          heroIcon={RiKey2Line}
          heroDanger
          closable
          message={last ? "you'll still have this browser and your secret phrase" : 'also delete it in your password manager'}
          yes="remove"
          no="keep"
          stayOpen
          busy={busy}
          onYes={() => void removeShieldPasskey(passkey.cred_hash).then(() => setMode((now) => (now === 'remove' ? 'view' : now)))}
          onNo={() => setMode('view')}
        />
      )}
    </li>
  );
}
