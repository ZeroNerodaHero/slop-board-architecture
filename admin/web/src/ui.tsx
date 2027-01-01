import { RiCheckLine, RiCloseLine } from '@remixicon/react';
import { type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { AVATAR_SIZE } from './avatar-data';
import { cn } from './cn';
import { faceKey, paintFace } from './generated-face';

type Variant = 'primary' | 'secondary' | 'outline' | 'outline-danger';
type Size = 'md' | 'sm';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-primaryBlue border-primaryBlue text-background hover:bg-primaryBlueHover hover:border-primaryBlueHover disabled:hover:bg-primaryBlue disabled:hover:border-primaryBlue',
  secondary: 'bg-backgroundSecondary border-primaryStroke text-textPrimary hover:border-secondaryStroke hover:bg-backgroundTertiary disabled:hover:border-primaryStroke disabled:hover:bg-backgroundSecondary',
  outline: 'bg-transparent border-primaryBlue text-primaryBlue hover:bg-primaryBlue/10 disabled:hover:bg-transparent',
  'outline-danger': 'bg-transparent border-decrease/60 text-decrease hover:border-decrease hover:bg-decrease/10 disabled:hover:bg-transparent'
};

export const FIELD =
  'h-11 w-full rounded-control border border-primaryStroke bg-background px-3 text-sm text-textPrimary placeholder:text-textTertiary focus-visible:border-primaryBlue focus-visible:outline-none aria-[invalid=true]:border-decrease max-md:text-base';

const SIZES: Record<Size, string> = {
  md: 'h-11 px-5 text-sm',
  sm: 'h-8 px-3 text-sm max-md:h-11'
};

export const CONTROL = 'h-11 md:h-8';

export function buttonClass(variant: Variant = 'secondary', size: Size = 'sm', className?: string): string {
  return cn(
    'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-control border font-semibold transition-[color,background-color,border-color,transform] duration-100 active:scale-[0.97] motion-reduce:active:scale-100',
    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue',
    'disabled:cursor-not-allowed disabled:opacity-50',
    SIZES[size],
    VARIANTS[variant],
    className
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export function Button({ variant = 'secondary', size = 'sm', className, type = 'button', ...props }: ButtonProps) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}

export const EXTERNAL_REL = 'noopener noreferrer nofollow';

export function ExternalLink(props: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'target' | 'rel'> & { href: string }) {
  return <a {...props} target="_blank" rel={EXTERNAL_REL} />;
}

export const held = () => new Promise<void>((done) => window.setTimeout(done, 700));

export function DoneLabel({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <span className="grid place-items-center [&>*]:col-start-1 [&>*]:row-start-1">
      <span className={cn(done && 'invisible')}>{children}</span>
      {done && <RiCheckLine role="img" aria-label="done" size={16} />}
    </span>
  );
}

const GAP = 6;
const EDGE = 4;

export function Tooltip({ content, children }: { content: string | null; children: ReactNode }) {
  const id = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const el = tip.current;
    const anchor = wrap.current?.firstElementChild;
    if (!el || !anchor) return;
    if (!open || !content) {
      if (el.matches(':popover-open')) el.hidePopover();
      return;
    }
    el.showPopover();
    const a = anchor.getBoundingClientRect();
    const t = el.getBoundingClientRect();
    const left = Math.min(Math.max(EDGE, a.left + a.width / 2 - t.width / 2), window.innerWidth - t.width - EDGE);
    const above = a.top - t.height - GAP;
    const top = above >= EDGE ? above : a.bottom + GAP;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, [open, content]);

  const show = () => setOpen(true);
  const hide = () => setOpen(false);

  return (
    <span
      ref={wrap}
      className="contents"
      onPointerEnter={show}
      onPointerLeave={hide}
      onFocus={(e) => {
        if (e.target.matches(':focus-visible')) show();
      }}
      onBlur={hide}
      onPointerDown={hide}
      onKeyDown={(e) => {
        if (e.key === 'Escape') hide();
      }}
    >
      {children}
      <span
        ref={tip}
        id={id}
        popover="manual"
        role="tooltip"
        className="tip pointer-events-none fixed whitespace-nowrap rounded-card border border-primaryStroke bg-backgroundSecondary px-2 py-1 text-xs font-semibold text-textPrimary"
      >
        {content}
      </span>
    </span>
  );
}

export function Cut({ text }: { text: string }) {
  return (
    <Tooltip content={text}>
      <span className="block min-w-0">
        <span className="pointer-events-none block truncate">{text}</span>
      </span>
    </Tooltip>
  );
}

export function LoadFailed({ id, error, busy, onRetry }: { id: string; error: string; busy?: boolean; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 py-10">
      <p id={id} role="alert" className="text-center text-sm text-decrease">
        {error}
      </p>
      <Button id={`${id}-retry`} disabled={busy} onClick={onRetry}>
        retry
      </Button>
    </div>
  );
}

export function Notice({ id, open, text, onClose }: { id: string; open: boolean; text: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      id={id}
      aria-labelledby={`${id}-text`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="w-[min(22rem,calc(100vw-2rem))] rounded-panel border border-secondaryStroke bg-backgroundSecondary p-4 text-textPrimary backdrop:bg-background/70 max-md:mb-0 max-md:mt-auto max-md:w-full max-md:max-w-none max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:pb-[calc(1rem+env(safe-area-inset-bottom))]"
    >
      <button
        id={`${id}-close`}
        type="button"
        aria-label="close"
        onClick={onClose}
        className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-control border border-primaryStroke text-textSecondary transition-[color,background-color,border-color,transform] duration-100 hover:bg-backgroundTertiary hover:text-textPrimary active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue motion-reduce:active:scale-100 max-md:h-11 max-md:w-11"
      >
        <RiCloseLine aria-hidden size={16} />
      </button>
      <div className="flex flex-col gap-3">
        <p id={`${id}-text`} className="px-8 pb-2 pt-6 text-center text-sm font-semibold max-md:pb-6 max-md:pt-10">
          {text}
        </p>
        <div className="flex justify-end">
          <Button id={`${id}-ok`} variant="primary" className="max-md:flex-1" onClick={onClose}>
            ok
          </Button>
        </div>
      </div>
    </dialog>
  );
}

const SHEET =
  'rounded-panel border border-secondaryStroke bg-backgroundSecondary p-0 text-textPrimary backdrop:bg-background/70 max-md:mb-0 max-md:mt-auto max-md:w-full max-md:max-w-none max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0';

const CLOSE =
  'absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-control border border-primaryStroke text-textSecondary transition-[color,background-color,border-color,transform] duration-100 hover:bg-backgroundTertiary hover:text-textPrimary active:scale-[0.97] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue disabled:opacity-50 motion-reduce:active:scale-100 max-md:h-11 max-md:w-11';

export const MODAL_BODY =
  'flex flex-col items-center justify-center gap-3 py-2 text-center text-sm [&_fieldset]:w-full [&_form]:w-full [&_input]:w-full [&_label]:w-full [&_table]:w-full [&_ul]:w-full';

function useShown(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      const first = el.querySelector<HTMLElement>('input:not([hidden])');
      (first ?? el).focus();
    }
    if (!open && el.open) el.close();
  }, [open]);
  return ref;
}

export function Modal({
  id,
  open,
  heading,
  busy = false,
  wide = false,
  size = wide ? 'w-[min(30rem,calc(100vw-2rem))]' : 'w-[min(24rem,calc(100vw-2rem))]',
  pinned = false,
  onClose,
  footer,
  children
}: {
  id: string;
  open: boolean;
  heading: string;
  busy?: boolean;
  wide?: boolean;
  size?: string;
  pinned?: boolean;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const ref = useShown(open);
  return (
    <dialog
      ref={ref}
      id={id}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      className={cn('focus-visible:outline-none', size, SHEET, pinned && 'overflow-hidden')}
    >
      <div className={cn('relative flex flex-col gap-4 p-4 max-md:gap-5 max-md:pb-[calc(1rem+env(safe-area-inset-bottom))]', pinned && 'max-h-[calc(100dvh-2.5rem)] max-md:gap-3')}>
        <h2 id={`${id}-title`} className="border-l-2 border-primaryBlue pl-2 pr-12 text-sm font-semibold leading-5 max-md:pt-3">
          {heading}
        </h2>
        <button id={`${id}-close`} type="button" aria-label="close" disabled={busy} onClick={onClose} className={CLOSE}>
          <RiCloseLine aria-hidden size={16} />
        </button>
        <div className={cn(MODAL_BODY, pinned && '-mx-4 block min-h-0 flex-1 overflow-y-auto overscroll-contain px-4')}>{children}</div>
        {footer && <div className={cn('flex justify-end gap-2', pinned ? 'flex-wrap items-center max-md:[&>button]:flex-1' : 'max-md:[&>*]:flex-1')}>{footer}</div>}
      </div>
    </dialog>
  );
}

export function ConfirmDialog({
  id,
  open,
  heading,
  text,
  yes,
  no = 'cancel',
  danger = false,
  done = false,
  busy,
  onYes,
  onNo,
  children
}: {
  id: string;
  open: boolean;
  heading: string;
  text?: string;
  yes: string;
  no?: string;
  danger?: boolean;
  done?: boolean;
  busy: boolean;
  onYes: () => void;
  onNo: () => void;
  children?: ReactNode;
}) {
  return (
    <Modal
      id={id}
      open={open}
      heading={heading}
      busy={busy}
      onClose={onNo}
      footer={
        <>
          <Button id={`${id}-no`} size="md" disabled={busy} onClick={onNo}>
            {no}
          </Button>
          <Button id={`${id}-yes`} size="md" variant={danger ? 'outline-danger' : 'primary'} disabled={busy} onClick={onYes}>
            <DoneLabel done={done}>{yes}</DoneLabel>
          </Button>
        </>
      }
    >
      {text && (
        <p id={`${id}-text`} className="text-textSecondary">
          {text}
        </p>
      )}
      {children}
    </Modal>
  );
}

export function Segmented<T extends string>({
  id,
  label,
  value,
  options,
  disabled = false,
  onPick
}: {
  id: string;
  label: string;
  value: T;
  options: readonly T[];
  disabled?: boolean;
  onPick: (v: T) => void;
}) {
  return (
    <div id={id} role="radiogroup" aria-label={label} className="inline-flex shrink-0 gap-0.5 rounded-control border border-primaryStroke bg-background p-0.5">
      {options.map((o) => {
        const on = o === value;
        return (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={on}
            data-value={o}
            disabled={disabled}
            onClick={() => {
              if (!on) onPick(o);
            }}
            className={cn(
              'inline-flex h-10 min-w-12 items-center justify-center rounded-control border px-2.5 text-xs font-semibold transition-[color,background-color,border-color] duration-100 md:h-7',
              'focus-visible:border-primaryBlue focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
              on ? 'border-primaryBlue/60 bg-primaryBlue/10 text-primaryBlue' : 'border-transparent text-textSecondary hover:bg-backgroundTertiary hover:text-textPrimary'
            )}
          >
            {o}
          </button>
        );
      })}
    </div>
  );
}

export function Chip({ children, tone = 'plain', className }: { children: ReactNode; tone?: 'plain' | 'blue' | 'red' | 'green'; className?: string }) {
  const tones = {
    plain: 'border-primaryStroke text-textSecondary',
    blue: 'border-primaryBlue/50 text-primaryBlue',
    red: 'border-decrease/50 text-decrease',
    green: 'border-increase/50 text-increase'
  };
  return <span className={cn('inline-flex h-6 items-center rounded-control border px-2 text-xs font-semibold', tones[tone], className)}>{children}</span>;
}

export function Avatar({ name, src, size = 24, className }: { name: string; src: string | null; size?: number; className?: string }) {
  const [broken, setBroken] = useState(false);
  const letter = (name.match(/[a-z0-9]/i)?.[0] ?? '?').toUpperCase();
  const box = cn('inline-flex shrink-0 items-center justify-center overflow-hidden rounded-avatar border border-primaryStroke bg-backgroundTertiary', className);
  const style = { width: size, height: size };
  if (!src || broken) {
    return (
      <span aria-hidden className={cn(box, 'font-semibold text-textSecondary')} style={{ ...style, fontSize: Math.max(10, Math.round(size * 0.45)) }}>
        {letter}
      </span>
    );
  }
  return (
    <span aria-hidden className={box} style={style}>
      <img src={src} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setBroken(true)} className="h-full w-full object-cover" />
    </span>
  );
}

function GeneratedFace({ name }: { name: string }) {
  const key = faceKey(name);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (ctx && key) paintFace(ctx, key);
  }, [key]);
  return <canvas ref={ref} width={AVATAR_SIZE} height={AVATAR_SIZE} className="h-full w-full" style={{ imageRendering: 'pixelated' }} />;
}

export function Face({ name, src, size = 24, className }: { name: string; src: string | null; size?: number; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!faceKey(name)) return <Avatar name={name} src={null} size={size} className={className} />;
  return (
    <span aria-hidden className={cn('face inline-flex shrink-0 overflow-hidden rounded-avatar border border-primaryStroke bg-backgroundTertiary', className)} style={{ width: size, height: size }}>
      {src && !broken ? (
        <img src={src} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setBroken(true)} className="h-full w-full object-cover" />
      ) : (
        <GeneratedFace name={name} />
      )}
    </span>
  );
}

export function GroupIcon({ badge, color, src, size = 24, className }: { badge: string; color: string; src: string | null; size?: number; className?: string }) {
  const [broken, setBroken] = useState(false);
  const box = cn('group-icon inline-flex shrink-0 items-center justify-center overflow-hidden rounded-avatar', className);
  const style = { width: size, height: size };
  if (src && !broken) {
    return (
      <span aria-hidden className={cn(box, 'border border-primaryStroke bg-backgroundTertiary')} style={style}>
        <img src={src} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setBroken(true)} className="h-full w-full object-cover" />
      </span>
    );
  }
  const text = badge.trim() || '?';
  const fit = Math.max(8, Math.min(Math.round(size * 0.45), Math.floor((size * 1.5) / Math.max(text.length, 1))));
  return (
    <span aria-hidden className={cn(box, 'font-bold leading-none text-white')} style={{ ...style, backgroundColor: color, fontSize: fit }}>
      <span className="truncate px-0.5">{text}</span>
    </span>
  );
}

export function HereDot({ label = 'active now' }: { label?: string }) {
  return (
    <Tooltip content={label}>
      <span tabIndex={0} role="img" aria-label={label} className="here-dot inline-flex h-4 w-4 shrink-0 items-center justify-center">
        <span aria-hidden className="h-2 w-2 bg-increase" />
      </span>
    </Tooltip>
  );
}
