import { RiCheckLine, RiLoader4Line } from '@remixicon/react';
import { atom, useAtomValue } from 'jotai';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import { api, quietly } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { NoAnswer, Stay } from '@/infra/ask-beside';
import { paletteAtom } from '@/infra/atoms/settings-atoms';
import { store } from '@/infra/store';
import { schemeOf } from '@/infra/theme';
import { NoticeDialog } from '@/shared-components/NoticeDialog';
import { cn } from '@/utils/cn';

interface TurnstileConfig {
  enabled: boolean;
  siteKey: string | null;
}

interface TurnstileApi {
  render: (el: HTMLElement, options: Record<string, unknown>) => string | undefined;
  reset: (id: string) => void;
  remove: (id: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export const turnstileConfigAtom = atom<TurnstileConfig | undefined>(undefined);

const PRESS_WAIT_MS = 30_000;

let configAsked: Promise<void> | null = null;
let readers = 0;
const configAgain = askAgain(
  () => void readTurnstileConfig(),
  () => readers > 0
);

const readTurnstileConfig = () => loadTurnstileConfig().catch(() => undefined);

export function loadTurnstileConfig(): Promise<void> {
  if (store.get(turnstileConfigAtom)) return Promise.resolve();
  if (!configAsked) {
    const options = configAgain.missing() ? quietly(true) : { beside: new Stay() };
    configAgain.asking();
    configAsked = api
      .turnstileConfig(options)
      .then((r) => {
        store.set(turnstileConfigAtom, { enabled: r.enabled === true && !!r.siteKey, siteKey: r.siteKey });
        configAgain.stop();
      })
      .catch((err: unknown) => {
        if (readers === 0 || !configAgain.missed(err)) configAgain.stop();
        throw err;
      })
      .finally(() => {
        configAsked = null;
      });
  }
  return configAsked;
}

let scriptLoaded: Promise<TurnstileApi> | null = null;

export function loadScript(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!scriptLoaded) {
    scriptLoaded = new Promise<TurnstileApi>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SCRIPT_URL;
      script.async = true;
      script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('no turnstile')));
      script.onerror = () => {
        script.remove();
        reject(new Error('turnstile did not load'));
      };
      document.head.appendChild(script);
    }).catch((err: unknown) => {
      scriptLoaded = null;
      throw err;
    });
  }
  return scriptLoaded;
}

interface TurnstileProps {
  id: string;
  onToken: (token: string | null) => void;
  onAsk?: (asking: boolean) => void;
  onFail?: () => void;
  onGone?: () => void;
  resetKey: number;
  quietReset?: boolean;
}

export function Turnstile({ id, onToken, onAsk, onFail, onGone, resetKey, quietReset = false }: TurnstileProps) {
  const config = useAtomValue(turnstileConfigAtom);
  const palette = useAtomValue(paletteAtom);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const widgetRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const onAskRef = useRef(onAsk);
  const onFailRef = useRef(onFail);
  const onGoneRef = useRef(onGone);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const siteKey = config?.enabled ? config.siteKey : null;
  const theme = useRef(schemeOf(palette));

  useEffect(() => {
    onTokenRef.current = onToken;
    onAskRef.current = onAsk;
    onFailRef.current = onFail;
    onGoneRef.current = onGone;
  });

  useEffect(() => {
    readers += 1;
    void readTurnstileConfig();
    return () => {
      readers -= 1;
      if (readers === 0) configAgain.stop();
    };
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    if (!siteKey || !box) return;
    let gone = false;
    loadScript()
      .then((turnstile) => {
        if (gone) return;
        const say = (token: string | null) => {
          if (!gone) onTokenRef.current(token);
        };
        widgetRef.current =
          turnstile.render(box, {
            sitekey: siteKey,
            theme: theme.current,
            size: 'flexible',
            appearance: 'interaction-only',
            callback: (token: string) => say(token),
            'expired-callback': () => say(null),
            'timeout-callback': () => say(null),
            'error-callback': () => {
              say(null);
              if (!gone) onFailRef.current?.();
            },
            'before-interactive-callback': () => {
              if (gone) return;
              setAsking(true);
              onAskRef.current?.(true);
            },
            'after-interactive-callback': () => {
              if (gone) return;
              setAsking(false);
              onAskRef.current?.(false);
            }
          }) ?? null;
      })
      .catch(() => {
        if (gone) return;
        setFailed(true);
        onFailRef.current?.();
      });
    return () => {
      gone = true;
      if (widgetRef.current) window.turnstile?.remove(widgetRef.current);
      widgetRef.current = null;
      onGoneRef.current?.();
    };
  }, [siteKey]);

  useEffect(() => {
    if (resetKey === 0 || !widgetRef.current) return;
    if (!quietReset) onTokenRef.current(null);
    window.turnstile?.reset(widgetRef.current);
  }, [resetKey]);

  if (!siteKey) return null;
  return (
    <div className={asking ? 'flex flex-col gap-1 pb-3' : 'flex flex-col'}>
      <div id={id} ref={boxRef} className="w-full" />
      {failed && (
        <NoticeDialog id={`${id}-failed`} title="human check did not load" message="reload, or allow challenges.cloudflare.com" onClose={() => setFailed(false)} />
      )}
    </div>
  );
}

interface Press {
  give: (pass: { token?: string } | null) => void;
  fail: (err: unknown) => void;
  limit: ReturnType<typeof setTimeout>;
}

export function useTurnstile(id: string, buttonId: string) {
  const config = useAtomValue(turnstileConfigAtom);
  const on = config?.enabled === true;
  const press = useRef<Press | null>(null);
  const refocus = useRef(false);
  const [token, setToken] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!refocus.current) return;
    const active = document.activeElement;
    if (active && active !== document.body) {
      refocus.current = false;
      return;
    }
    const button = document.getElementById(buttonId);
    if (!(button instanceof HTMLButtonElement) || button.disabled) return;
    refocus.current = false;
    button.focus();
  });

  function endPress(tell: (waiting: Press) => void) {
    const waiting = press.current;
    if (!waiting) return;
    press.current = null;
    clearTimeout(waiting.limit);
    tell(waiting);
  }

  const drop = () => endPress((waiting) => waiting.give(null));

  useEffect(() => {
    if (!config) return;
    if (!on || token !== null) endPress((waiting) => waiting.give({ token: token ?? undefined }));
    else if (failed) drop();
  }, [config, on, token, failed]);

  useEffect(() => drop, []);

  function pass(): Promise<{ token?: string } | null> {
    const known = store.get(turnstileConfigAtom);
    if (known && (!known.enabled || token !== null)) return Promise.resolve({ token: token ?? undefined });
    drop();
    return new Promise((give, fail) => {
      const tooLate = () => endPress(() => (store.get(turnstileConfigAtom) ? give(null) : fail(new NoAnswer())));
      const mine: Press = { give, fail, limit: setTimeout(tooLate, PRESS_WAIT_MS) };
      press.current = mine;
      loadTurnstileConfig().catch((err: unknown) => {
        if (press.current === mine) endPress(() => fail(err));
      });
    });
  }

  return {
    pass,
    drop,
    token: token ?? undefined,
    ready: !on || token !== null,
    failed: on && failed,
    retry: () => {
      refocus.current = true;
      setFailed(false);
      setToken(null);
      setAttempt((a) => a + 1);
    },
    spent: () => {
      setToken(null);
      setRound((r) => r + 1);
    },
    widget: (
      <Turnstile
        key={attempt}
        id={id}
        onToken={(t) => {
          setToken(t);
          if (t) setFailed(false);
        }}
        onFail={() => setFailed(true)}
        resetKey={round}
      />
    )
  };
}

interface HumanSlotProps {
  id: string;
  human: { token?: string; failed: boolean; widget: ReactNode };
}

export function HumanSlot({ id, human }: HumanSlotProps) {
  const on = useAtomValue(turnstileConfigAtom)?.enabled;
  const [slot] = useState(on !== false);
  if (!slot) return human.widget;
  return (
    <div
      id={id}
      className={cn('relative h-[65px] overflow-hidden rounded-[min(var(--r-control),10px)] border', on ? 'border-primaryStroke bg-background' : 'border-transparent')}
    >
      {on && (
        <div aria-hidden className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-textTertiary">
          {human.token ? <RiCheckLine size={16} /> : !human.failed && <RiLoader4Line size={16} className="motion-safe:animate-spin" />}
          {human.token ? 'human check passed' : !human.failed && "checking you're human"}
        </div>
      )}
      <div className="relative -m-px w-[calc(100%+2px)] leading-none">{human.widget}</div>
    </div>
  );
}
