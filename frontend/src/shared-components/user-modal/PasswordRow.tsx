import { RiArrowLeftLine, RiArrowRightSLine, RiCheckLine, RiCloseLine, RiEyeLine, RiEyeOffLine, RiLockLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { type FormEvent, type MouseEvent, type PointerEvent, type ReactNode, type Ref, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';

import { ApiError, messageOf } from '@/infra/api';
import { askPassword, clearPasswordStatus, hasPasswordAtom, isWrongPassword, passwordBusyAtom, passwordStatusAtom, passwordTeller } from '@/infra/atoms/auth-atoms';
import { passwordChecks, passwordOk } from '@/infra/password';
import { Button } from '@/shared-components/Button';
import { SHEET_DIALOG, useSheetBack } from '@/shared-components/MobileSheet';
import { Tooltip } from '@/shared-components/Tooltip';
import { CHECKS, type CheckKey } from '@/shared-components/user-modal/password-check-words';
import { ROW_NAME, Status } from '@/shared-components/user-modal/parts';
import { useStackedWindow } from '@/shared-components/useStackedWindow';
import { useEscapeHold, useWindowHold, useWindowUp } from '@/shared-components/window-hold';
import { cn } from '@/utils/cn';

type FieldKey = 'old' | 'new' | 'again';
type Saved = 'changed' | 'set';

const WORDS: Record<FieldKey, { word: string; label: string }> = {
  old: { word: 'current', label: 'current password' },
  new: { word: 'new', label: 'new password' },
  again: { word: 'again', label: 'new password again' }
};
const EMPTY: Record<FieldKey, string> = { old: '', new: '', again: '' };

const ICON_BUTTON =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-transparent text-textPrimary transition-colors duration-150 hover:bg-backgroundTertiary focus-visible:border-primaryBlue focus-visible:outline-none';

const notChanged = (err: unknown) => `not changed: ${err instanceof ApiError ? messageOf(err) : 'no connection'}`;

export function PasswordRow({ me }: { me: string }) {
  const hasPassword = useAtomValue(hasPasswordAtom);
  const busy = useAtomValue(passwordBusyAtom);
  const status = useAtomValue(passwordStatusAtom);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const here = useWindowUp();

  return (
    <section className="relative py-4 first:pt-0 last:pb-0">
      <button
        id="sec-password"
        type="button"
        aria-haspopup="dialog"
        disabled={busy && !open}
        onClick={() => {
          clearPasswordStatus();
          setSaved(null);
          setOpen(true);
        }}
        className="flex h-[50px] w-full items-center gap-3 rounded-card border border-primaryStroke bg-background px-3 text-left transition-colors duration-150 hover:bg-backgroundSecondary focus-visible:border-primaryBlue focus-visible:outline-none disabled:opacity-50"
      >
        <RiLockLine aria-hidden size={18} className="shrink-0 text-textSecondary" />
        <span className={cn(ROW_NAME, 'min-w-0 flex-1 truncate')}>password</span>
        {saved ? (
          <span className="flex shrink-0 items-center gap-1 text-[13px] text-increase">
            <RiCheckLine aria-hidden size={15} />
            {saved}
          </span>
        ) : (
          <span className="flex shrink-0 items-center gap-1 text-[13px] text-textTertiary">
            {hasPassword ? 'change' : 'set'}
            <RiArrowRightSLine aria-hidden size={16} />
          </span>
        )}
      </button>
      <Status id="sec-status" text={status} quiet onClosed={clearPasswordStatus} />
      {open && createPortal(<PasswordSheet me={me} hasPassword={hasPassword} rowHere={here} onSaved={setSaved} onClose={() => setOpen(false)} />, document.body)}
    </section>
  );
}

interface PasswordSheetProps {
  me: string;
  hasPassword: boolean;
  rowHere: RefObject<boolean>;
  onSaved: (saved: Saved) => void;
  onClose: () => void;
}

function PasswordSheet({ me, hasPassword, rowHere, onSaved, onClose }: PasswordSheetProps) {
  const [had] = useState(hasPassword);
  const fields: FieldKey[] = had ? ['old', 'new', 'again'] : ['new', 'again'];
  const pages = fields.length + 1;
  const busy = useAtomValue(passwordBusyAtom);
  const [step, setStep] = useState(0);
  const [typed, setTyped] = useState(EMPTY);
  const [failed, setFailed] = useState<{ at: FieldKey; text: string } | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputs = useRef<Partial<Record<FieldKey, HTMLInputElement | null>>>({});
  const doneRef = useRef<HTMLDivElement | null>(null);
  const pressedBackdrop = useRef(false);
  const unsure = useRef(false);
  const held = useWindowHold(busy);
  const here = useWindowUp();

  const field = fields[step];
  const done = field === undefined;
  const checks = passwordChecks(typed.new);
  const matches = !!typed.again && typed.again === typed.new;
  const states: Record<CheckKey, boolean> = { ...checks, match: matches };
  const newOk = passwordOk(checks);
  const oldOk = !had || !!typed.old;
  const last = field === 'again' || (field === 'old' && newOk && matches);
  const ready = last ? oldOk && newOk && matches : field === 'old' ? oldOk : newOk;
  const word = done ? 'done' : busy ? (had ? 'changing…' : 'setting…') : last ? (had ? 'change' : 'set') : 'next';

  useStackedWindow(dialogRef, 'password');
  useEscapeHold(dialogRef, held);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    inputs.current[had ? 'old' : 'new']?.focus({ preventScroll: true });
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [had]);

  const close = () => {
    if (held) return false;
    dialogRef.current?.close();
  };
  useSheetBack(close);

  function goTo(next: number) {
    flushSync(() => setStep(next));
    const to = fields[next];
    (to ? inputs.current[to] : doneRef.current)?.focus({ preventScroll: true });
  }

  function type(key: FieldKey, value: string) {
    if (key === 'new') unsure.current = false;
    setTyped((now) => ({ ...now, [key]: value }));
    setFailed((now) => (now?.at === key ? null : now));
  }

  async function send() {
    setFailed(null);
    const tell = passwordTeller();
    const answer = await askPassword(had ? typed.old : '', typed.new, unsure.current);
    unsure.current = !answer.ok && answer.unsure;
    if (answer.ok) {
      const saved = had ? 'changed' : 'set';
      if (rowHere.current) onSaved(saved);
      else tell(`password ${saved}`);
      if (!here.current) return;
      setTyped(EMPTY);
      goTo(fields.length);
      return;
    }
    if (!here.current) {
      tell(notChanged(answer.err));
      return;
    }
    if (had && isWrongPassword(answer.err)) {
      setTyped((now) => ({ ...now, old: '' }));
      setFailed({ at: 'old', text: 'wrong password' });
      goTo(0);
      return;
    }
    setFailed({ at: field ?? 'again', text: notChanged(answer.err) });
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (done) return void close();
    if (busy || !ready) return;
    if (last) void send();
    else goTo(step + 1);
  }

  const rules = (keys: readonly CheckKey[], id: string) => (
    <ul id={id} aria-label="new password needs" className={cn('grid gap-1.5', keys.length > 1 && 'grid-cols-4')}>
      {CHECKS.filter((it) => keys.includes(it.key)).map((it) => (
        <Rule key={it.key} id={`${id}-${it.key}`} word={it.word} on={states[it.key]} bad={it.key === 'match' && !!typed.again && !matches} />
      ))}
    </ul>
  );

  return (
    <dialog
      ref={dialogRef}
      id="sec-password-sheet"
      data-sheet=""
      aria-labelledby="sec-password-title"
      onPointerDown={(e: PointerEvent<HTMLDialogElement>) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e: MouseEvent<HTMLDialogElement>) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) close();
      }}
      onCancel={(e) => {
        if (held) e.preventDefault();
      }}
      onClose={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className={cn(
        'border border-primaryStroke bg-backgroundSecondary p-0 text-[15px] text-textPrimary backdrop:bg-background/70',
        SHEET_DIALOG,
        'max-md:pb-[max(15px,env(safe-area-inset-bottom))] max-md:[html[data-keyboard]_&]:pb-[15px]'
      )}
    >
      <form noValidate onSubmit={submit} className="relative">
        <div className="flex h-[52px] items-center gap-1 px-1">
          <Tooltip content="back">
            <button
              id="sec-password-back"
              type="button"
              aria-label="back"
              disabled={busy}
              onClick={() => goTo(step - 1)}
              className={cn(ICON_BUTTON, (step === 0 || done) && 'invisible')}
            >
              <RiArrowLeftLine aria-hidden size={20} />
            </button>
          </Tooltip>
          <div className="flex min-w-0 flex-1 flex-col items-center gap-[7px]">
            <h2 id="sec-password-title" className="font-semibold leading-[18px]">
              password
            </h2>
            <span id="sec-password-dots" role="img" aria-label={done ? 'done' : `step ${step + 1} of ${pages}`} className="flex gap-1.5">
              {Array.from({ length: pages }, (_, i) => (
                <span
                  key={i}
                  className={cn(
                    'h-1.5 rounded-control transition-[width,background-color] duration-200 motion-reduce:transition-none',
                    i === step ? 'w-[18px]' : 'w-1.5',
                    i === step ? (done ? 'bg-increase' : 'bg-primaryBlue') : i < step ? 'bg-textTertiary' : 'bg-secondaryStroke'
                  )}
                />
              ))}
            </span>
          </div>
          <button id="sec-password-close" type="button" aria-label="close" aria-keyshortcuts="Escape" onClick={close} className={ICON_BUTTON}>
            <RiCloseLine aria-hidden size={20} />
          </button>
        </div>
        <input type="text" name="username" value={me} autoComplete="username" readOnly tabIndex={-1} aria-hidden className="sr-only" />
        <div className="overflow-clip">
          <div
            className="flex transition-transform duration-[260ms] ease-out motion-reduce:transition-none"
            style={{ width: `${pages * 100}%`, transform: `translateX(-${(step * 100) / pages}%)` }}
          >
            {fields.map((key, i) => {
              const error = failed?.at === key ? failed.text : '';
              return (
                <Page key={key} id={`sec-step-${key}`} shown={i === step}>
                  <SheetField
                    ref={(el) => {
                      inputs.current[key] = el;
                    }}
                    id={`sec-${key}`}
                    word={WORDS[key].word}
                    label={WORDS[key].label}
                    value={typed[key]}
                    onChange={(value) => type(key, value)}
                    autoComplete={key === 'old' ? 'current-password' : 'new-password'}
                    enterKeyHint={i === step && last ? 'go' : 'next'}
                    invalid={key === 'old' ? !!error : key === 'again' && !!typed.again && !matches}
                    describedBy={error ? `sec-${key}-error` : key === 'old' ? undefined : `sec-${key}-checks`}
                    readOnly={busy}
                    shown={i === step}
                  />
                  <div className="mt-2.5 h-[34px]">
                    {error ? (
                      <p id={`sec-${key}-error`} role="alert" className="flex h-5 items-center gap-1.5 text-[13px] text-decrease">
                        <RiCloseLine aria-hidden size={14} className="shrink-0" />
                        <span className="min-w-0 truncate">{error}</span>
                      </p>
                    ) : key === 'new' ? (
                      rules(['length', 'number', 'symbol', 'match'], 'sec-new-checks')
                    ) : key === 'again' ? (
                      rules(['match'], 'sec-again-checks')
                    ) : null}
                  </div>
                </Page>
              );
            })}
            <Page id="sec-step-done" shown={done}>
              <div ref={doneRef} tabIndex={-1} className="flex h-[120px] flex-col items-center justify-center gap-3 outline-none">
                <span className="flex size-11 items-center justify-center rounded-control border-[1.5px] border-increase text-increase">
                  <RiCheckLine aria-hidden size={22} />
                </span>
                <p role="status" className="text-[17px] font-semibold leading-5">
                  {had ? 'password changed' : 'password set'}
                </p>
              </div>
            </Page>
          </div>
        </div>
        <div className="px-4">
          <Button id="sec-change" type="submit" variant="primary" className="mt-3.5 h-11 w-full py-0 text-[15px]" disabled={!done && (busy || !ready)} aria-busy={busy}>
            {word}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

function Page({ id, shown, children }: { id: string; shown: boolean; children: ReactNode }) {
  return (
    <div id={id} aria-hidden={!shown} className="min-w-0 flex-1 px-4 pt-1.5">
      {children}
    </div>
  );
}

function Rule({ id, word, on, bad }: { id: string; word: string; on: boolean; bad: boolean }) {
  return (
    <li id={id} data-on={on} className="flex flex-col gap-1.5">
      <span className={cn('h-1 rounded-control transition-colors duration-150', on ? 'bg-increase' : bad ? 'bg-decrease' : 'bg-secondaryStroke')} />
      <span className={cn('flex items-center gap-1 text-xs transition-colors duration-150', on ? 'text-increase' : bad ? 'text-decrease' : 'text-textTertiary')}>
        <span className="flex size-[13px] shrink-0 items-center justify-center">
          {on ? <RiCheckLine aria-hidden size={13} /> : bad ? <RiCloseLine aria-hidden size={13} /> : <span aria-hidden className="size-2 rounded-cell border-[1.5px] border-current" />}
        </span>
        {word}
      </span>
    </li>
  );
}

interface SheetFieldProps {
  ref: Ref<HTMLInputElement>;
  id: string;
  word: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  enterKeyHint: 'next' | 'go';
  invalid: boolean;
  describedBy?: string;
  readOnly: boolean;
  shown: boolean;
}

function SheetField({ ref, id, word, label, value, onChange, autoComplete, enterKeyHint, invalid, describedBy, readOnly, shown }: SheetFieldProps) {
  const [show, setShow] = useState(false);
  const eye = show ? 'hide' : 'show';
  return (
    <>
      <label htmlFor={id} className="mb-2 flex h-4 items-baseline text-xs font-semibold text-textTertiary">
        {word}
      </label>
      <div
        className={cn(
          'flex h-[52px] items-center rounded-control border bg-background transition-colors duration-150',
          invalid ? 'border-decrease' : 'border-secondaryStroke focus-within:border-primaryBlue'
        )}
      >
        <input
          ref={ref}
          id={id}
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="off"
          spellCheck={false}
          maxLength={128}
          enterKeyHint={enterKeyHint}
          readOnly={readOnly}
          tabIndex={shown ? undefined : -1}
          aria-label={label}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className="h-full min-w-0 flex-1 rounded-control border-0 bg-transparent pl-5 text-[17px] tracking-[.02em] text-textPrimary outline-none"
        />
        <Tooltip content={eye}>
          <button
            id={`${id}-show`}
            type="button"
            aria-label={eye}
            aria-pressed={show}
            tabIndex={shown ? undefined : -1}
            onClick={() => setShow((s) => !s)}
            className={cn(ICON_BUTTON, 'mr-1')}
          >
            {show ? <RiEyeOffLine aria-hidden size={18} /> : <RiEyeLine aria-hidden size={18} />}
          </button>
        </Tooltip>
      </div>
    </>
  );
}
