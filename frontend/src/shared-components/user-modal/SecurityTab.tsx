import { RiCheckLine, RiLinkUnlinkM, RiLogoutBoxRLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { api, messageOf, type OAuthIdentities } from '@/infra/api';
import {
  accountAtom,
  changePassword,
  hasPasswordAtom,
  loadOAuthProviders,
  oauthProvidersAtom,
  oauthStartUrl,
  refreshMeInfo,
  clearPasswordStatus,
  logout,
  logoutAll,
  meAtom,
  passwordBusyAtom,
  passwordStatusAtom,
  passwordTeller,
  sameAccount
} from '@/infra/atoms/auth-atoms';
import { identityChanged } from '@/infra/atoms/profile-atoms';
import { addShieldPasskey, shieldBusyAtom, shieldErrorAtom } from '@/infra/atoms/shield-atoms';
import { logoutCheck, logoutWarnKindAtom, logoutWarningAtom, PASSKEY_TOAST, shieldPasskeysOnAtom } from '@/infra/atoms/shield-state';
import { toastAtom } from '@/infra/atoms/toast-atom';
import { PASSKEY_WORDS } from '@/infra/shield/passkey';
import { closeUserModal } from '@/infra/atoms/user-modal-atoms';
import { store } from '@/infra/store';
import { providerLabel, rememberReturn } from '@/infra/oauth';
import { useIsMobile } from '@/infra/mobile';
import { passwordChecks, passwordOk } from '@/infra/password';
import { Button, buttonClassName } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { PROVIDER_GUESS, ProviderIcon, providerBrandStyle } from '@/shared-components/OAuthButtons';
import { FaceIdHero } from '@/shared-components/shield/FaceIdHero';
import { PasskeyUnsupported } from '@/shared-components/shield/PasskeyUnsupported';
import { AccountGate } from '@/shared-components/user-modal/AccountGate';
import { ShieldSettingsSection } from '@/shared-components/shield/ShieldSettingsSection';
import { OAUTH_MARK_WORDS } from '@/shared-components/OAuthMark';
import { SaveTip } from '@/shared-components/SaveTip';
import { Bone } from '@/shared-components/Skeleton';
import { Tooltip } from '@/shared-components/Tooltip';
import { useSaveShortcut } from '@/shared-components/useSaveShortcut';
import { Block, PasswordInput, Status } from '@/shared-components/user-modal/parts';
import { CHECKS, type CheckKey } from '@/shared-components/user-modal/password-check-words';
import { PasswordRow } from '@/shared-components/user-modal/PasswordRow';
import { useWindowUp } from '@/shared-components/window-hold';
import { cn } from '@/utils/cn';

export function SecurityTab() {
  const me = useAtomValue(meAtom);
  const account = useAtomValue(accountAtom);
  if (!me) return <AccountGate tab="security" />;
  return (
    <div className="divide-y divide-primaryStroke">
      <LoggedIn key={account} me={me} />
    </div>
  );
}

const LOGOUT_WARNING = {
  last: { title: 'last device with private messages', message: 'no fingerprint or face unlock yet', yes: 'log out anyway', add: 'add fingerprint or face' },
  note: { title: 'log out', message: 'unlock later with another device or phrase', yes: 'log out', add: 'add fingerprint or face first' },
  words: { title: 'last device with private messages', message: "you'll need your secret phrase", yes: 'log out anyway', add: '' }
};

function LogoutWarning({ kind }: { kind: 'last' | 'note' | 'words' }) {
  const busy = useAtomValue(shieldBusyAtom);
  const [said, setSaid] = useState('');
  const [nope, setNope] = useState(false);
  const here = useWindowUp();
  const words = LOGOUT_WARNING[kind];
  const keep = () => store.set(logoutWarningAtom, false);
  const out = () => {
    keep();
    void logout().then((left) => left && identityChanged());
  };
  const add = () => {
    setSaid('');
    const same = sameAccount();
    void addShieldPasskey().then((result) => {
      if (!here.current) {
        if (same() && result !== 'ok' && result !== 'none' && result !== 'unsupported') store.set(shieldErrorAtom, PASSKEY_WORDS[result]);
        return;
      }
      if (result === 'ok') return keep();
      if (result === 'unsupported') setNope(true);
      else setSaid(result === 'none' ? '' : PASSKEY_WORDS[result]);
    });
  };
  return (
    <>
      <ConfirmDialog
        id="sec-last-device"
        title={words.title}
        icon={words.add ? <RiLogoutBoxRLine aria-hidden size={20} /> : undefined}
        heroIcon={words.add ? undefined : RiLogoutBoxRLine}
        closable
        message={words.add ? undefined : words.message}
        yes={words.yes}
        no="keep"
        stayOpen
        late="typing"
        busy={busy}
        error={said}
        footerStart={
          words.add && (
            <Button id="sec-add-passkey" size="sm" variant="outline" disabled={busy} onClick={add}>
              {words.add}
            </Button>
          )
        }
        onYes={out}
        onNo={keep}
      >
        {words.add && (
          <>
            <FaceIdHero />
            <p id="sec-last-device-message" className="text-sm text-textSecondary">
              {words.message}
            </p>
          </>
        )}
      </ConfirmDialog>
      {nope && <PasskeyUnsupported id="shield-passkey-unsupported" onClose={() => setNope(false)} />}
    </>
  );
}

function Mark({ on }: { on: boolean }) {
  return on ? (
    <RiCheckLine aria-hidden size={13} className="text-increase" />
  ) : (
    <span aria-hidden className="block size-2 rounded-full border border-textTertiary" />
  );
}

function PasswordChecks({ id, fresh, again }: { id: string; fresh: string; again: string }) {
  const base = passwordChecks(fresh);
  const state: Record<CheckKey, boolean> = { ...base, match: !!again && again === fresh };
  return (
    <ul id={id} className="grid grid-cols-4 gap-1" aria-label="new password needs">
      {CHECKS.map((it) => {
        const on = state[it.key];
        const bad = it.key === 'match' && !!again && !on;
        return (
          <li key={it.key} id={`${id}-${it.key}`} data-on={on} className="flex flex-col gap-1">
            <span className={cn('h-1.5 rounded-control transition-colors duration-150', on ? 'bg-increase' : bad ? 'bg-decrease' : 'bg-secondaryStroke')} />
            <span className={cn('flex items-center gap-1 text-xs font-semibold transition-colors duration-150', on ? 'text-increase' : bad ? 'text-decrease' : 'text-textTertiary')}>
              <span className="flex size-3.5 shrink-0 items-center justify-center">
                <Mark on={on} />
              </span>
              {it.word}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function PasswordForm({ me }: { me: string }) {
  const hasPassword = useAtomValue(hasPasswordAtom);
  const busy = useAtomValue(passwordBusyAtom);
  const status = useAtomValue(passwordStatusAtom);
  const [old, setOld] = useState('');
  const [fresh, setFresh] = useState('');
  const [again, setAgain] = useState('');
  const unsure = useRef(false);
  const ready = passwordOk(passwordChecks(fresh)) && again === fresh && (!hasPassword || !!old);
  const changeRef = useSaveShortcut({ dirty: ready, busy, save: change });

  async function change() {
    if (!ready || busy) return;
    const tell = passwordTeller();
    const answer = await changePassword(hasPassword ? old : '', fresh, unsure.current);
    unsure.current = !answer.ok && answer.unsure;
    if (answer.ok) {
      setOld('');
      setFresh('');
      setAgain('');
      tell(hasPassword ? 'password changed' : 'password set');
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    await change();
  }

  return (
    <Block title="password" note={!hasPassword ? <p className="ml-auto min-w-0 truncate text-xs text-textTertiary">no password yet</p> : undefined}>
      <form onSubmit={(e) => void submit(e)}>
        <input type="text" name="username" value={me} autoComplete="username" readOnly tabIndex={-1} aria-hidden className="sr-only" />
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-1.5 md:flex-row">
            {hasPassword && (
              <PasswordInput
                id="sec-old"
                value={old}
                onChange={setOld}
                autoComplete="current-password"
                placeholder="current"
                label="current password"
                className="min-w-0 md:flex-1"
              />
            )}
            <PasswordInput
              id="sec-new"
              value={fresh}
              onChange={(value) => {
                unsure.current = false;
                setFresh(value);
              }}
              autoComplete="new-password"
              minLength={8}
              placeholder="new"
              label="new password"
              describedBy="sec-checks"
              className="min-w-0 md:flex-1"
            />
            <PasswordInput
              id="sec-again"
              value={again}
              onChange={setAgain}
              autoComplete="new-password"
              placeholder="again"
              label="new password again"
              describedBy="sec-checks"
              className="min-w-0 md:flex-1"
            />
            <SaveTip label={hasPassword ? 'change' : 'set'}>
              <Button
                ref={changeRef}
                id="sec-change"
                type="submit"
                size="sm"
                variant="outline"
                className="shrink-0 max-md:min-h-10 max-md:self-end"
                disabled={busy || !ready}
              >
                {hasPassword ? 'change' : 'set'}
              </Button>
            </SaveTip>
          </div>
          <PasswordChecks id="sec-checks" fresh={fresh} again={again} />
        </div>
        <Status id="sec-status" text={status} quiet onClosed={clearPasswordStatus} />
      </form>
    </Block>
  );
}

function LoggedIn({ me }: { me: string }) {
  const phone = useIsMobile();
  const [sure, setSure] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const warn = useAtomValue(logoutWarningAtom);
  const warnKind = useAtomValue(logoutWarnKindAtom);
  const passkeysOn = useAtomValue(shieldPasskeysOnAtom);

  useEffect(() => clearPasswordStatus, []);

  return (
    <>
      {phone ? <PasswordRow me={me} /> : <PasswordForm me={me} />}

      <LinkedLogins />

      <ShieldSettingsSection />

      <Block title="sessions" inline>
        {warn && <LogoutWarning kind={passkeysOn ? warnKind : 'words'} />}
        <div className="flex flex-wrap gap-2">
          <Button
            id="sec-logout"
            size="sm"
            aria-disabled={loggingOut}
            aria-busy={loggingOut}
            className={loggingOut ? 'cursor-not-allowed opacity-50 hover:border-primaryStroke hover:bg-backgroundSecondary' : undefined}
            onClick={() => {
              if (loggingOut) return;
              setLoggingOut(true);
              const same = sameAccount();
              void logoutCheck()
                .then((w) => {
                  if (!same()) return;
                  if (w === 'last' || w === 'note') {
                    store.set(logoutWarnKindAtom, w);
                    store.set(logoutWarningAtom, true);
                    return;
                  }
                  if (w === 'toast') {
                    closeUserModal();
                    store.set(toastAtom, PASSKEY_TOAST);
                  }
                  return logout().then((left) => left && identityChanged());
                })
                .finally(() => setLoggingOut(false));
            }}
          >
            log out
          </Button>
          <Button id="sec-logout-all" size="sm" variant="outline-danger" onClick={() => setSure(true)}>
            log out all
          </Button>
        </div>
        {sure && (
          <ConfirmDialog
            id="sec-logout-all-confirm"
            title="log out every device"
            heroIcon={RiLogoutBoxRLine}
            closable
            yes="log out all"
            no="keep"
            stayOpen
            busy={leaving}
            onYes={() => {
              setLeaving(true);
              void logoutAll()
                .then((left) => left && identityChanged())
                .finally(() => {
                  setLeaving(false);
                  setSure(false);
                });
            }}
            onNo={() => setSure(false)}
          />
        )}
      </Block>
    </>
  );
}

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue';
const CHIP =
  'flex min-w-0 items-center gap-2 rounded-control border border-primaryStroke bg-backgroundSecondary py-1.5 pl-1.5 pr-3 text-sm font-semibold leading-5 text-textPrimary max-md:min-h-11 slim:min-h-9';

function LinkedPicture({ provider, src }: { provider: string; src?: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  const box = 'flex size-5 shrink-0 items-center justify-center rounded-avatar border border-primaryStroke bg-background';
  if (!src || broken === src) {
    return (
      <span className={box}>
        <ProviderIcon provider={provider} size={14} />
      </span>
    );
  }
  return <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setBroken(src)} className={`${box} object-cover`} />;
}

const SLOT_BONE = 'h-[34px] w-14 shrink-0 max-md:h-11 slim:h-9';

function LinkedLoginsSkeleton() {
  return (
    <Block id="sec-linked" title="linked logins" tip="verified: the blue mark by your name">
      <ul aria-busy="true" aria-label="loading" className="flex flex-col">
        {Array.from({ length: PROVIDER_GUESS }, (_, i) => (
          <li key={i} className="flex items-center justify-between gap-x-4 py-1.5">
            <Bone className="h-5 w-24" />
            <Bone className={SLOT_BONE} />
          </li>
        ))}
      </ul>
    </Block>
  );
}

function LinkedLogins() {
  const providers = useAtomValue(oauthProvidersAtom);
  const [linked, setLinked] = useState<OAuthIdentities | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  function readLinked() {
    api
      .oauthIdentities()
      .then(setLinked)
      .catch(() => {
        setLinked(null);
        setFailed(true);
      });
  }

  useEffect(() => {
    void loadOAuthProviders();
    readLinked();
  }, []);

  if (providers === undefined) return <LinkedLoginsSkeleton />;
  const mine = linked?.identities.map((i) => i.provider) ?? [];
  const shown = [...new Set([...providers, ...mine])];
  if (!shown.length) return null;
  const lastWayIn = !!linked && !linked.has_password && mine.length <= 1;
  const verified = linked ? (linked.oauth_verified ?? mine.length > 0) : false;

  async function unlink(p: string) {
    setBusy(true);
    setStatus('');
    try {
      await api.oauthUnlink(p);
      setLinked(await api.oauthIdentities());
    } catch (err) {
      setStatus(`not unlinked: ${messageOf(err)}`);
    } finally {
      setSure((now) => (now === p ? null : now));
      setBusy(false);
      void refreshMeInfo();
    }
  }

  return (
    <Block id="sec-linked" title="linked logins" tip="verified: the blue mark by your name">
      <div className="relative">
        <ul id="sec-verified" data-verified={verified} className="flex flex-col">
          {shown.map((p) => {
            const on = linked?.identities.find((i) => i.provider === p);
            return (
              <li
                key={p}
                id={`sec-provider-${p}`}
                data-linked={on ? 'true' : 'false'}
                className={`flex items-center justify-between gap-x-4 gap-y-1.5 py-1.5 slim:flex-wrap ${on ? '' : 'flex-wrap'}`}
              >
                <span className="flex shrink-0 items-center gap-2 text-sm font-semibold slim:text-[0.9375rem]">
                  <ProviderIcon provider={p} />
                  {providerLabel(p)}
                </span>
                {on ? (
                  <span className="flex min-w-0 items-center gap-1.5 slim:ml-auto">
                    <span className={CHIP}>
                      <LinkedPicture provider={p} src={on.avatar} />
                      <Tooltip content={`since ${new Date(on.linked_at).toLocaleDateString()}`}>
                        <span id={`sec-linked-name-${p}`} tabIndex={0} className={`min-w-0 max-w-[180px] truncate rounded-control ${FOCUS}`}>
                          {on.name || 'linked'}
                        </span>
                      </Tooltip>
                    </span>
                    {lastWayIn ? (
                      <Tooltip content="your only login">
                        <span id={`sec-unlink-${p}-why`} tabIndex={0} aria-label="unlink: your only login" className={`flex shrink-0 rounded-control ${FOCUS}`}>
                          <Button size="sm" variant="outline-danger" disabled className="pointer-events-none">
                            unlink
                          </Button>
                        </span>
                      </Tooltip>
                    ) : (
                      <Button id={`sec-unlink-${p}`} size="sm" variant="outline-danger" className="shrink-0" onClick={() => setSure(p)}>
                        unlink
                      </Button>
                    )}
                  </span>
                ) : !linked ? (
                  failed ? (
                    <span aria-hidden className={SLOT_BONE} />
                  ) : (
                    <Bone className={SLOT_BONE} />
                  )
                ) : providers.includes(p) ? (
                  <a
                    id={`sec-link-${p}`}
                    href={oauthStartUrl(p, true)}
                    onClick={() => rememberReturn(true)}
                    aria-label={`link ${providerLabel(p)}`}
                    style={providerBrandStyle(p)}
                    className={buttonClassName(
                      'primary',
                      'border-[var(--brand)] bg-[var(--brand)] text-[var(--brand-on)] hover:border-[var(--brand-hover)] hover:bg-[var(--brand-hover)]',
                      'sm'
                    )}
                  >
                    link
                  </a>
                ) : null}
              </li>
            );
          })}
        </ul>
        <p className="sr-only">{OAUTH_MARK_WORDS}</p>
        {failed && !linked && (
          <div id="sec-linked-failed" className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-card bg-background text-center">
            <p className="text-sm text-textSecondary">could not load</p>
            <Button
              id="sec-linked-retry"
              size="sm"
              onClick={() => {
                setStatus('');
                setFailed(false);
                readLinked();
              }}
            >
              try again
            </Button>
          </div>
        )}
      </div>
      {sure && (
        <ConfirmDialog
          id="sec-unlink-confirm"
          title={`unlink ${providerLabel(sure)}`}
          heroIcon={RiLinkUnlinkM}
          closable
          yes="unlink"
          no="keep"
          stayOpen
          busy={busy}
          onYes={() => void unlink(sure)}
          onNo={() => setSure(null)}
        />
      )}
      <Status id="sec-linked-status" text={status} quiet />
    </Block>
  );
}

