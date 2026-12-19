import { RiCheckLine, RiEyeLine, RiEyeOffLine, RiLoader4Line } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { api } from '@/infra/api';
import { authBusyAtom, authErrorAtom, clearAuthError, login, meAtom, register } from '@/infra/atoms/auth-atoms';
import { authenticate, intentOf, submitLabel } from '@/infra/auth-intent';
import { checkNames, type NameAnswer, nameStateOf } from '@/infra/name-check';
import { identityChanged } from '@/infra/atoms/profile-atoms';
import { passwordChecks, passwordOk } from '@/infra/password';
import { Button } from '@/shared-components/Button';
import { OAuthButtons } from '@/shared-components/OAuthButtons';
import { turnstileConfigAtom, useTurnstile } from '@/shared-components/Turnstile';
import { INPUT } from '@/shared-components/input';
import { NoticeDialog } from '@/shared-components/NoticeDialog';
import { Tooltip } from '@/shared-components/Tooltip';
import { BUTTON } from '@/shared-components/user-modal/parts';
import { cn } from '@/utils/cn';

interface AuthFormProps {
  onDone: () => void;
}

const FIELD = 'px-3 py-2.5';

export function AuthForm({ onDone }: AuthFormProps) {
  const me = useAtomValue(meAtom);
  const busy = useAtomValue(authBusyAtom);
  const error = useAtomValue(authErrorAtom);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [answer, setAnswer] = useState<NameAnswer | null>(null);
  const [raced, setRaced] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [sending, setSending] = useState(false);
  const [tried, setTried] = useState(false);
  const checker = useRef<ReturnType<typeof checkNames> | null>(null);
  const waiting = useRef<((token: string | undefined) => void) | null>(null);
  const human = useTurnstile('auth-turnstile', 'auth-submit');
  const humanOn = useAtomValue(turnstileConfigAtom)?.enabled;
  const [humanSlot] = useState(humanOn !== false);
  const intent = intentOf(nameStateOf(name, answer, raced));
  const checks = intent === 'signup' ? passwordChecks(password) : null;
  const unmet = checks !== null && !passwordOk(checks);
  const rules = checks ?? passwordChecks('');
  const eye = show ? 'hide password' : 'show password';
  const working = busy || sending;

  useEffect(() => {
    clearAuthError();
    const c = checkNames((n) => api.nameFree(n).then((r) => r.free), setAnswer);
    checker.current = c;
    return () => c.stop();
  }, []);

  useEffect(() => {
    checker.current?.typed(name);
  }, [name]);

  useEffect(() => {
    if (!human.ready || !waiting.current) return;
    const resolve = waiting.current;
    waiting.current = null;
    resolve(human.token);
  }, [human.ready, human.token, round]);

  function freshToken(): Promise<string | undefined> {
    return new Promise((resolve) => {
      waiting.current = resolve;
      setRound((r) => r + 1);
    });
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (working || unmet || !human.ready) return;
    const token = human.token;
    const spend = () => human.spent();
    setTried(true);
    setSending(true);
    const outcome = await authenticate(intent, {
      free: () =>
        api
          .nameFree(name)
          .then((r) => {
            setAnswer({ name, free: r.free });
            return r.free;
          })
          .catch(() => false),
      login: () => login(name, password, token).finally(spend),
      register: () => register(name, password, token).finally(spend),
      loginAgain: async () => {
        setRaced(name);
        return login(name, password, await freshToken()).finally(spend);
      },
      passwordOk: intent === 'signup' || passwordOk(passwordChecks(password))
    }).finally(() => setSending(false));
    if (outcome.done) {
      identityChanged();
      onDone();
    }
  }

  if (me && !tried) {
    return (
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <p className="text-base text-textSecondary">
          you are logged in as <span className="font-semibold text-textPrimary">{me}</span>.
        </p>
        <Button size="sm" variant="outline" onClick={onDone}>
          carry on
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="mt-4 flex flex-col gap-3">
      <OAuthButtons />
      <input
        id="auth-name"
        name="username"
        aria-label="username"
        value={name}
        onChange={(e) => {
          setName(
            e.target.value
              .toLowerCase()
              .replace(/[^a-z0-9_-]/g, '')
              .slice(0, 32)
          );
          clearAuthError();
        }}
        placeholder="username"
        autoComplete="username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="next"
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || password || e.nativeEvent.isComposing) return;
          e.preventDefault();
          document.getElementById('auth-password')?.focus();
        }}
        maxLength={32}
        required
        className={cn(INPUT, FIELD)}
      />

      <div className="flex flex-col gap-1">
        <div className="relative">
          <input
            id="auth-password"
            name="password"
            aria-label="password"
            placeholder="password"
            type={show ? 'text' : 'password'}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              clearAuthError();
            }}
            autoComplete={intent === 'signup' ? 'new-password' : 'current-password'}
            minLength={intent === 'signup' ? 8 : undefined}
            maxLength={128}
            enterKeyHint="go"
            required
            aria-invalid={(password && unmet) || error ? true : undefined}
            aria-describedby={checks ? 'auth-password-rules' : undefined}
            className={cn(INPUT, FIELD, 'pr-9', error && 'border-decrease focus:border-decrease')}
          />
          {password && (
            <Tooltip content={eye}>
              <button
                id="auth-show"
                type="button"
                aria-label={eye}
                aria-pressed={show}
                onClick={() => setShow((s) => !s)}
                className="absolute right-2 top-1/2 flex -translate-y-1/2 text-textTertiary hover:text-textPrimary focus-visible:text-textPrimary"
              >
                {show ? <RiEyeOffLine aria-hidden size={16} /> : <RiEyeLine aria-hidden size={16} />}
              </button>
            </Tooltip>
          )}
        </div>
        <ul
          id="auth-password-rules"
          aria-live="polite"
          aria-hidden={checks ? undefined : true}
          className={cn('flex h-5 items-center gap-3 whitespace-nowrap transition-opacity duration-150', !checks && 'invisible', checks && !password && 'opacity-60')}
        >
          <Rule ok={rules.length}>8–128 characters</Rule>
          <Rule ok={rules.number}>a number</Rule>
          <Rule ok={rules.symbol}>a symbol</Rule>
        </ul>
      </div>
      {error && <NoticeDialog id="auth-error" title={intent === 'signup' ? 'not signed up' : 'not logged in'} message={error} onClose={clearAuthError} />}

      <div className="flex flex-col gap-3">
        {humanSlot ? (
          <div
            id="auth-human-slot"
            className={cn(
              'relative h-[65px] overflow-hidden rounded-[min(var(--r-control),10px)] border',
              humanOn ? 'border-primaryStroke bg-background' : 'border-transparent'
            )}
          >
            {humanOn && (
              <div aria-hidden className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-textTertiary">
                {human.token ? <RiCheckLine size={16} /> : !human.failed && <RiLoader4Line size={16} className="motion-safe:animate-spin" />}
                {human.token ? 'human check passed' : !human.failed && "checking you're human"}
              </div>
            )}
            <div className="relative -m-px w-[calc(100%+2px)] leading-none">{human.widget}</div>
          </div>
        ) : (
          human.widget
        )}
        {human.failed ? (
          <Button key="retry" id="auth-submit" type="button" variant="primary" data-intent="retry" className={cn(BUTTON, 'w-full')} onClick={human.retry}>
            retry human check
          </Button>
        ) : (
          <Button
            id="auth-submit"
            type="submit"
            variant="primary"
            data-intent={intent ?? 'continue'}
            className={cn(BUTTON, 'relative w-full', working && 'disabled:opacity-100')}
            disabled={working || !name || !password || unmet || !human.ready}
            aria-busy={working}
            aria-label={submitLabel(intent)}
          >
            <span className={cn(working && 'invisible')}>{submitLabel(intent)}</span>
            {working && (
              <span className="absolute inset-0 flex items-center justify-center">
                <RiLoader4Line aria-hidden size={16} className="motion-safe:animate-spin" />
              </span>
            )}
          </Button>
        )}
      </div>
    </form>
  );
}

function Rule({ ok, children }: { ok: boolean; children: string }) {
  return (
    <li className={`flex items-center gap-1.5 text-xs leading-5 ${ok ? 'text-textPrimary' : 'text-textSecondary'}`}>
      <span
        role="img"
        aria-label={ok ? 'met' : 'not yet'}
        className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center border transition-colors duration-150 rounded-control ${
          ok ? 'border-primaryBlue bg-primaryBlue text-background' : 'border-primaryStroke bg-background'
        }`}
      >
        {ok && <RiCheckLine aria-hidden size={10} />}
      </span>
      {children}
    </li>
  );
}
