import { type RemixiconComponentType, RiCloseLine, RiLoader4Line } from '@remixicon/react';
import { type MouseEvent, type PointerEvent, type ReactNode, type SyntheticEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { canStandBeside, noticeHost, standBeside } from '@/infra/notice-focus';
import { TOOL } from '@/shared-components/about/tool';
import { Button } from '@/shared-components/Button';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { MODAL_BODY, SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet';
import { useSaveShortcut } from '@/shared-components/useSaveShortcut';
import { useEscapeHold, useWindowHold } from '@/shared-components/window-hold';
import { cn } from '@/utils/cn';

const FOOT = 'mt-6 flex items-center justify-end';
const BUSY_AFTER_MS = 300;

interface ConfirmDialogProps {
  id: string;
  title: ReactNode;
  className?: string;
  footer?: 'end' | 'split';
  icon?: ReactNode;
  hero?: ReactNode;
  heroIcon?: RemixiconComponentType;
  heroDanger?: boolean;
  closable?: boolean;
  message?: string;
  children?: ReactNode;
  footerStart?: ReactNode;
  yes: string;
  no?: string | null;
  yesVariant?: 'danger' | 'primary' | 'secondary';
  onNoClick?: () => void;
  stayOpen?: boolean;
  waits?: (wanted: () => boolean) => Promise<boolean>;
  alone?: boolean;
  busy?: boolean;
  error?: string;
  onSave?: () => void | Promise<unknown>;
  dirty?: boolean;
  keeps?: (by: 'press' | 'back') => boolean;
  onGone?: () => void;
  onYes: () => void;
  onNo: () => void;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [host, setHost] = useState<Element | null>(null);
  const byItself = props.keeps !== undefined;
  useLayoutEffect(() => {
    setHost(byItself ? noticeHost() : (anchor.current?.ownerDocument.body ?? null));
  }, [byItself]);
  return (
    <>
      <span ref={anchor} hidden />
      {host && createPortal(<ConfirmBox {...props} onMove={() => setHost(noticeHost())} />, host)}
    </>
  );
}

function ConfirmBox({
  id,
  title,
  className,
  footer = 'end',
  icon,
  hero,
  heroIcon: HeroIcon,
  heroDanger = false,
  closable = false,
  message,
  children,
  footerStart,
  yes,
  no = 'no',
  yesVariant = 'danger',
  onNoClick,
  stayOpen = false,
  waits,
  alone = false,
  busy = false,
  error,
  onSave,
  dirty = true,
  keeps,
  onGone,
  onMove,
  onYes,
  onNo
}: ConfirmDialogProps & { onMove: () => void }) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const yesRef = useSaveShortcut({ dirty, busy, enabled: !!onSave && stayOpen && !alone, press: false, save: () => onSave?.() });
  const held = useWindowHold(busy);
  useEscapeHold(dialogRef, held);
  const saidYes = useRef(false);
  const gone = useRef(false);
  const yesButton = useRef<HTMLButtonElement | null>(null);
  const working = useRef(false);
  const swiped = useRef(false);
  const [slow, setSlow] = useState(false);
  const [refused, setRefused] = useState(0);
  const pressedBackdrop = useRef(false);
  const room = useRef<HTMLDivElement | null>(null);
  const beside = useRef<(() => void) | null>(null);
  const [unfocused, setUnfocused] = useState(false);
  const [closedError, setClosedError] = useState('');
  if (!error && closedError) setClosedError('');

  const besideNoMore = () => {
    beside.current?.();
    beside.current = null;
  };
  const closeNow = useRef<() => void>(() => undefined);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    gone.current = false;
    const front = () => {
      dialog.showModal();
      (dialog.querySelector<HTMLElement>(`#${CSS.escape(id)}-${alone ? 'ok' : 'no'}`) ?? dialog.querySelector<HTMLElement>(`#${CSS.escape(id)}-yes`))?.focus();
    };
    const stand = (at: HTMLElement) => {
      dialog.setAttribute('open', '');
      setUnfocused(true);
      beside.current = standBeside(at, {
        close: () => closeNow.current(),
        front: () => {
          if (at.parentElement !== noticeHost()) return onMove();
          besideNoMore();
          dialog.removeAttribute('open');
          setUnfocused(false);
          front();
        }
      });
    };
    if (canStandBeside(room.current)) stand(room.current);
    else front();
    return () => {
      if (!dialog.open) return;
      const unread = beside.current !== null;
      besideNoMore();
      gone.current = true;
      dialog.close();
      if (!unread) (onGone ?? onNo)();
    };
  }, []);

  useLayoutEffect(() => {
    if (refused > 0) yesButton.current?.focus();
  }, [refused]);

  const said = message && (
    <p id={`${id}-message`} className={cn('text-textSecondary', closable && 'text-sm')}>
      {message}
    </p>
  );

  const close = () => {
    if (held) return;
    besideNoMore();
    dialogRef.current?.close();
  };
  useLayoutEffect(() => {
    closeNow.current = close;
  });
  const pressed = () => {
    if (!keeps?.('press')) close();
  };
  const sayYes = () => {
    saidYes.current = true;
    close();
  };
  const waitThenYes = async (ready: NonNullable<typeof waits>) => {
    if (working.current) return;
    working.current = true;
    const timer = setTimeout(() => setSlow(true), BUSY_AFTER_MS);
    const wanted = () => dialogRef.current?.open === true && !swiped.current;
    const done = await ready(wanted).catch(() => false);
    clearTimeout(timer);
    working.current = false;
    if (!wanted()) return;
    if (done) return sayYes();
    setSlow(false);
    setRefused((n) => n + 1);
  };
  const onCancel = (e: SyntheticEvent<HTMLDialogElement>) => {
    if (held || keeps?.('back')) e.preventDefault();
  };
  useSheetBack(() => !held && !keeps?.('back') && close());
  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget;
  };
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressedBackdrop.current && e.target === e.currentTarget) pressed();
  };

  const box = (
    <dialog
      ref={dialogRef}
      id={id}
      data-sheet=""
      aria-labelledby={`${id}-title`}
      aria-describedby={message ? `${id}-message` : undefined}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onCancel={onCancel}
      onClose={(event) => {
        event.stopPropagation();
        if (gone.current) return;
        if (saidYes.current) onYes();
        else onNo();
      }}
      className={cn(
        'm-auto w-[min(420px,calc(100vw-3rem))] md:rounded-panel border border-primaryStroke bg-backgroundSecondary p-6 text-base text-textPrimary backdrop:bg-black/60',
        closable && 'p-5',
        SHEET_DIALOG,
        className
      )}
    >
      <SheetGrab
        onDismiss={close}
        busy={held}
        onLetGo={() => {
          swiped.current = true;
        }}
      />
      <h2
        id={`${id}-title`}
        className={cn('border-l-4 border-primaryBlue pl-3 text-xl font-semibold leading-tight', icon && 'flex items-center gap-2', closable && 'pr-10')}
      >
        {icon}
        {title}
      </h2>
      {closable && (
        <button id={`${id}-close`} type="button" aria-label="close" disabled={held} onClick={pressed} className={cn(TOOL, 'absolute right-3.5 top-3.5')}>
          <RiCloseLine size={14} aria-hidden />
        </button>
      )}
      {(hero || HeroIcon || message || children) && (
        <div data-modal-body="" className={cn('mt-5', MODAL_BODY)}>
          {HeroIcon ? (
            <div className="flex flex-col items-center gap-3 self-center max-md:min-h-56 max-md:self-stretch">
              <span id={`${id}-icon`} className={cn('flex items-center justify-center max-md:flex-1 max-md:py-8', heroDanger ? 'text-decrease' : 'text-textSecondary')}>
                <HeroIcon aria-hidden className="size-11 max-md:size-24" />
              </span>
              {said}
            </div>
          ) : (
            <>
              {hero}
              {said}
            </>
          )}
          {children}
        </div>
      )}
      <p id={`${id}-error`} role="alert" className="sr-only">
        {error}
      </p>
      {error && error !== closedError && <TextNotice id={`${id}-error-dialog`} text={error} onClose={() => setClosedError(error)} />}
      {alone ? (
        <div className={cn(FOOT, (HeroIcon || message || children) && 'mt-5')}>
          <Button id={`${id}-ok`} size="sm" variant={yesVariant === 'secondary' ? 'secondary' : 'primary'} onClick={pressed}>
            {yes}
          </Button>
        </div>
      ) : stayOpen && footer === 'split' ? (
        <div className={cn('mt-6 grid gap-3', no !== null && 'grid-cols-2')}>
          {no !== null && (
            <Button id={`${id}-no`} size="sm" className="w-full" disabled={onNoClick ? busy : held} onClick={onNoClick ?? close}>
              {no}
            </Button>
          )}
          <Button ref={yesRef} id={`${id}-yes`} size="sm" variant={yesVariant} className="relative w-full" disabled={busy} aria-busy={busy} onClick={onYes}>
            <span className={cn(busy && 'invisible')}>{yes}</span>
            {busy && (
              <span className="absolute inset-0 flex items-center justify-center">
                <RiLoader4Line aria-hidden size={14} className="motion-safe:animate-spin" />
              </span>
            )}
          </Button>
        </div>
      ) : stayOpen ? (
        <div className={cn(FOOT, 'gap-3', footerStart && 'flex-wrap justify-between', (HeroIcon || message || children) && 'mt-5')}>
          {footerStart}
          <span className="ml-auto flex items-center gap-3">
            {no !== null && (
              <Button id={`${id}-no`} size="sm" disabled={onNoClick ? busy : held} onClick={onNoClick ?? close}>
                {no}
              </Button>
            )}
            {closable ? (
              <Button ref={yesRef} id={`${id}-yes`} size="sm" variant={yesVariant} className="relative" disabled={busy} aria-busy={busy} onClick={onYes}>
                <span className={cn(busy && 'invisible')}>{yes}</span>
                {busy && (
                  <span className="absolute inset-0 flex items-center justify-center">
                    <RiLoader4Line aria-hidden size={14} className="motion-safe:animate-spin" />
                  </span>
                )}
              </Button>
            ) : (
              <Button ref={yesRef} id={`${id}-yes`} size="sm" variant={yesVariant} className="gap-1.5" disabled={busy} aria-busy={busy} onClick={onYes}>
                {busy && <RiLoader4Line aria-hidden size={14} className="motion-safe:animate-spin" />}
                {yes}
              </Button>
            )}
          </span>
        </div>
      ) : (
        <div className={cn(FOOT, 'gap-3', (HeroIcon || message || children) && 'mt-5')}>
          <button id={`${id}-no`} type="button" className="text-base font-semibold text-textTertiary" onClick={close}>
            {no}
          </button>
          <Button
            ref={yesButton}
            id={`${id}-yes`}
            variant="danger"
            className="relative px-4 py-2"
            disabled={slow}
            aria-busy={slow}
            onClick={() => (waits ? void waitThenYes(waits) : sayYes())}
          >
            <span className={cn(slow && 'invisible')}>{yes}</span>
            {slow && (
              <span className="absolute inset-0 flex items-center justify-center">
                <RiLoader4Line aria-hidden size={14} className="motion-safe:animate-spin" />
              </span>
            )}
          </Button>
        </div>
      )}
    </dialog>
  );
  if (!keeps) return box;
  return (
    <div
      ref={room}
      id={`${id}-room`}
      data-notice-room=""
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) pressedBackdrop.current = true;
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) pressed();
      }}
    >
      {box}
      <p id={`${id}-said`} role="alert" className="sr-only">
        {unfocused && (
          <>
            {title} {message}
          </>
        )}
      </p>
    </div>
  );
}
