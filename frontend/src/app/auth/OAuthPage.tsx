import { useAtomValue } from 'jotai';
import { type FormEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RiCheckLine, RiCloseLine, RiLoader4Line, RiTimeLine } from '@remixicon/react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';

import { api, ApiError, messageOf } from '@/infra/api';
import { afterOauthDone } from '@/app/auth/oauth-done';
import { meAtom, newLogin, openAuthDialog, reloadMe, sessionGone } from '@/infra/atoms/auth-atoms';
import { identityChanged } from '@/infra/atoms/profile-atoms';
import { openUserModal } from '@/infra/atoms/user-modal-atoms';
import { DESKTOP_TOKEN } from '@/infra/desktop/login';
import { checkNames, mayClaim, type NameAnswer, nameStateOf, type NameState, typedName } from '@/infra/name-check';
import { cleanName, isValidName } from '@/infra/names';
import { takeReturn } from '@/infra/oauth';
import { store } from '@/infra/store';
import { useTabTitle } from '@/infra/use-tab-title';
import { Button } from '@/shared-components/Button';
import { PageFrame } from '@/shared-components/PageFrame';
import { GeneratedAvatar } from '@/shared-components/GeneratedAvatar';
import { Tooltip } from '@/shared-components/Tooltip';
import { HumanSlot, useTurnstile } from '@/shared-components/Turnstile';
import { INPUT } from '@/shared-components/input';
import { BUTTON, Status } from '@/shared-components/user-modal/parts';
import { cn } from '@/utils/cn';

function useGoBack() {
  const navigate = useNavigate();
  return useCallback(() => {
    const back = takeReturn();
    navigate(back.path, { replace: true });
    if (back.settings) openUserModal('security');
  }, [navigate]);
}

interface DesktopHandoff {
  code: string;
  state: string;
  next: 'done' | 'pick';
}

function readDesktop(hash: string): DesktopHandoff | 'bad' | null {
  const f = new URLSearchParams(hash.replace(/^#/, ''));
  if (!f.has('desktop')) return null;
  const code = f.get('desktop') ?? '';
  const state = f.get('state') ?? '';
  const next = f.get('next');
  if (!DESKTOP_TOKEN.test(code) || !DESKTOP_TOKEN.test(state) || (next !== 'done' && next !== 'pick')) return 'bad';
  return { code, state, next };
}

function BackToApp({ code, state, next }: DesktopHandoff) {
  const href = `nodentity://auth?code=${code}&state=${state}`;
  const opened = useRef(false);
  const open = useCallback(() => window.location.assign(href), [href]);

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    open();
  }, [open]);

  return (
    <PageFrame title={next === 'pick' ? 'almost there' : 'signed in'}>
      <p id="oauth-desktop" className="text-textSecondary">
        {next === 'pick' ? 'return to the app to finish signing up' : 'signed in, return to the app'}
      </p>
      <p className="mt-4">
        <Button id="oauth-open-app" variant="primary" onClick={open}>
          open app
        </Button>
      </p>
    </PageFrame>
  );
}

export function OAuthPage() {
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const me = useAtomValue(meAtom);
  const goBack = useGoBack();
  const desktop = readDesktop(hash);
  const error = desktop === 'bad' ? '' : params.get('error');
  const done = params.get('done');
  const linked = params.get('linked');
  const pick = params.get('pick');
  const [failed, setFailed] = useState(false);
  useTabTitle(linked !== null ? 'linked' : pick !== null ? 'pick your name' : 'log in');

  useEffect(() => {
    if (done === null && linked === null) return;
    let live = true;
    void (done === null ? reloadMe() : newLogin()).then(async () => {
      identityChanged();
      const next = done === null ? 'back' : await afterOauthDone(!!store.get(meAtom), sessionGone);
      if (!live) return;
      if (next === 'failed') return setFailed(true);
      if (next === 'retry') void reloadMe().then(identityChanged);
      goBack();
    });
    return () => {
      live = false;
    };
  }, [done, linked, goBack]);

  if (error !== null || failed) {
    return (
      <PageFrame title={me ? 'link' : 'log in'}>
        <p id="oauth-error" className="text-decrease">
          {error || 'that did not work. try again'}
        </p>
        <p className="mt-4">
          {me ? (
            <Button id="oauth-back" size="sm" onClick={goBack}>
              back to where you were
            </Button>
          ) : (
            <Button
              id="oauth-back"
              size="sm"
              onClick={() => {
                goBack();
                openAuthDialog('login');
              }}
            >
              back to log in
            </Button>
          )}
        </p>
      </PageFrame>
    );
  }
  if (desktop && desktop !== 'bad') return <BackToApp {...desktop} />;
  if (linked !== null) {
    return (
      <PageFrame title="linked">
        <p id="oauth-linked">taking you back…</p>
      </PageFrame>
    );
  }
  if (pick !== null) return <PickName />;
  if (done === null) return <Navigate to="/" replace />;
  return (
    <PageFrame title="log in">
      <p className="text-textSecondary">logging you in…</p>
    </PageFrame>
  );
}

function Screen({ id, label, onClose, children }: { id: string; label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      id={id}
      aria-label={label}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      className="m-0 hidden h-[100dvh] max-h-none w-screen max-w-none flex-col overflow-y-auto border-0 bg-background p-0 text-textPrimary open:flex"
    >
      {children}
    </dialog>
  );
}

const FACE = 'h-[148px] w-[148px] text-5xl max-md:h-[120px] max-md:w-[120px]';
const COOLDOWN = '30 day cooldown on name changes';

function CloseScreen({ onClose }: { onClose: () => void }) {
  return (
    <div className="flex shrink-0 justify-end p-4">
      <button
        id="oauth-close"
        type="button"
        aria-label="close"
        onClick={onClose}
        className="flex h-8 w-8 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary transition-colors duration-150 hover:border-primaryBlue hover:text-primaryBlue focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue max-md:h-11 max-md:w-11"
      >
        <RiCloseLine aria-hidden size={18} />
      </button>
    </div>
  );
}

function ProfileUrl({ name }: { name: string }) {
  return (
    <p id="oauth-url" className="mt-6 max-w-full break-all text-center text-[28px] leading-tight max-md:text-[22px]">
      <span className="text-textTertiary">{location.host}/profile/</span>
      <span className="font-semibold text-primaryBlue">{name}</span>
    </p>
  );
}

function useNameState(wanted: string, takenOnClaim: string | null): NameState {
  const [answer, setAnswer] = useState<NameAnswer | null>(null);
  const checker = useRef<ReturnType<typeof checkNames> | null>(null);

  useEffect(() => {
    const c = checkNames((n) => api.nameFree(n).then((r) => r.free), setAnswer);
    checker.current = c;
    return () => c.stop();
  }, []);

  useEffect(() => {
    checker.current?.typed(wanted);
  }, [wanted]);

  return nameStateOf(wanted, answer, takenOnClaim);
}

function PickName() {
  const me = useAtomValue(meAtom);
  const goBack = useGoBack();
  const [name, setName] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [gone, setGone] = useState(false);
  const [takenOnClaim, setTakenOnClaim] = useState<string | null>(null);
  const [claimed, setClaimed] = useState<string | null>(null);
  const human = useTurnstile('oauth-turnstile', 'oauth-submit');

  useEffect(() => {
    api
      .oauthSignupInfo()
      .then((r) => setName(typedName(r.suggested)))
      .catch((err) => {
        setGone(true);
        setStatus(messageOf(err));
      });
  }, []);

  const wanted = cleanName(name);
  useEffect(() => human.drop(), [wanted]);
  const state = useNameState(wanted, takenOnClaim);
  const ready = !busy && !gone && isValidName(wanted) && mayClaim(wanted, state) && human.ready;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setStatus('');
    try {
      const pass = await human.pass();
      if (!pass) return;
      human.spent();
      await api.oauthSignup(wanted, pass.token);
      await newLogin();
      identityChanged();
      setClaimed(wanted);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && /name taken/.test(err.message)) setTakenOnClaim(wanted);
      else setStatus(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  if (claimed) return <Claimed name={claimed} onLook={goBack} />;

  return (
    <Screen id="oauth-pick" label="pick your name" onClose={goBack}>
      <CloseScreen onClose={goBack} />
      <form onSubmit={(e) => void submit(e)} className="m-auto flex w-full max-w-[452px] flex-col items-center px-4 pb-20 pt-2">
        <GeneratedAvatar name={wanted} className={FACE} />
        {me && (
          <span id="oauth-second" className="mt-3 text-xs font-semibold text-textTertiary">
            second account
          </span>
        )}
        <ProfileUrl name={wanted} />
        <div className="mt-8 flex w-full items-center gap-2 text-sm">
          <label htmlFor="oauth-name" className="font-semibold text-textSecondary">
            name
          </label>
          <span className="text-textTertiary">a-z 0-9 _ -</span>
          <Tooltip content={COOLDOWN}>
            <span
              id="oauth-cooldown"
              role="img"
              aria-label={COOLDOWN}
              tabIndex={0}
              className="ml-auto inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-textTertiary hover:text-textPrimary focus-visible:text-textPrimary"
            >
              30
              <RiTimeLine aria-hidden size={14} />
            </span>
          </Tooltip>
        </div>
        <div className="relative mt-2 w-full">
          <input
            id="oauth-name"
            value={name}
            onChange={(e) => {
              setName(typedName(e.target.value));
              setStatus('');
            }}
            placeholder="username"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={32}
            required
            disabled={gone}
            aria-invalid={state === 'taken' ? true : undefined}
            aria-describedby="oauth-name-state"
            className={cn(
              INPUT,
              'px-3.5 py-2.5 pr-20',
              state === 'free' && 'border-increase focus:border-increase',
              state === 'taken' && 'border-decrease focus:border-decrease'
            )}
          />
          <span
            id="oauth-name-state"
            aria-live="polite"
            className={cn(
              'pointer-events-none absolute right-3.5 top-1/2 flex -translate-y-1/2 items-center gap-1 text-sm font-semibold',
              state === 'free' ? 'text-increase' : 'text-decrease'
            )}
          >
            {state === 'free' && (
              <>
                <RiCheckLine aria-hidden size={16} />
                free
              </>
            )}
            {state === 'taken' && 'taken'}
          </span>
        </div>
        <div className="mt-3 flex w-full flex-col gap-3">
          {!gone && <HumanSlot id="oauth-human-slot" human={human} />}
          {gone ? (
            <Button
              id="oauth-restart"
              type="button"
              variant="primary"
              className={cn(BUTTON, 'w-full')}
              onClick={() => {
                goBack();
                openAuthDialog('login');
              }}
            >
              start again
            </Button>
          ) : human.failed ? (
            <Button key="retry" id="oauth-submit" type="button" variant="primary" className={cn(BUTTON, 'w-full')} onClick={human.retry}>
              retry human check
            </Button>
          ) : (
            <Button id="oauth-submit" type="submit" variant="primary" className={cn(BUTTON, 'relative w-full', busy && 'disabled:opacity-100')} disabled={!ready} aria-busy={busy} aria-label="claim">
              <span className={cn(busy && 'invisible')}>claim</span>
              {busy && (
                <span className="absolute inset-0 flex items-center justify-center">
                  <RiLoader4Line aria-hidden size={16} className="motion-safe:animate-spin" />
                </span>
              )}
            </Button>
          )}
        </div>
        <Status id="oauth-status" text={status} />
      </form>
    </Screen>
  );
}

function Claimed({ name, onLook }: { name: string; onLook: () => void }) {
  return (
    <Screen id="oauth-done" label={name} onClose={onLook}>
      <div className="m-auto flex w-full max-w-[452px] flex-col items-center px-4 py-10">
        <GeneratedAvatar name={name} className={FACE} />
        <p className="mt-6 max-w-full break-all text-center text-[28px] font-semibold leading-tight text-primaryBlue max-md:text-[24px]">{name}</p>
        <p className="mt-2 max-w-full break-all text-center text-sm text-textTertiary">
          {location.host}/profile/{name}
        </p>
        <div className="mt-6 grid w-full grid-cols-1 gap-3">
          <Button id="oauth-look" variant="secondary" className={BUTTON} onClick={onLook}>
            look around
          </Button>
        </div>
      </div>
    </Screen>
  );
}
