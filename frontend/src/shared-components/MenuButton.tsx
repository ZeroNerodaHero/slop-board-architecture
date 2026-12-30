import { type KeyboardEvent, type MouseEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { focusBack } from '@/infra/focus-back';
import { shouldIgnore } from '@/infra/save-shortcut';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

export interface MenuItem {
  key: string;
  label: string;
  onPick: () => void | Promise<void>;
  danger?: boolean;
  disabled?: boolean;
  flash?: string;
  confirm?: string;
  divider?: boolean;
  icon?: ReactNode;
  trail?: ReactNode;
  id?: string;
  heading?: string;
  checked?: boolean;
  tone?: string;
}

type DataAttrs = Record<`data-${string}`, string | boolean | undefined>;

export function MenuButton({
  label,
  items,
  className,
  children,
  id,
  menuId,
  boxed = false,
  hideOnPress = false,
  tip = true,
  tipText,
  fromLeft = false,
  gap = fromLeft ? 8 : 0,
  note = null,
  buttonAttrs,
  menuAttrs,
  menuClassName,
  body
}: {
  label: string;
  items: MenuItem[];
  className: string;
  children: ReactNode;
  id?: string;
  menuId?: string;
  boxed?: boolean;
  hideOnPress?: boolean;
  tip?: boolean;
  tipText?: string;
  fromLeft?: boolean;
  gap?: number;
  note?: string | null;
  buttonAttrs?: DataAttrs;
  menuAttrs?: DataAttrs;
  menuClassName?: string;
  body?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [armed, setArmed] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const menu = useRef<HTMLUListElement | null>(null);
  const pressed = useRef(false);
  const [host, setHost] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const el = menu.current;
    if (!open || !el) return;
    const place = () => {
      const a = button.current?.getBoundingClientRect();
      if (!a) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const right = boxed || fromLeft ? a.left + w : a.right;
      el.style.left = `${Math.max(4, Math.min(right - w, document.documentElement.clientWidth - w - 4))}px`;
      el.style.top = `${a.bottom + gap + h <= document.documentElement.clientHeight - 4 ? a.bottom + gap : Math.max(4, a.top - gap - h)}px`;
    };
    place();
    el.querySelector<HTMLButtonElement>('button')?.focus();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && (menu.current?.contains(e.target) || button.current?.contains(e.target))) return;
      setOpen(false);
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [open, boxed, fromLeft, gap]);

  function walk(e: KeyboardEvent<HTMLUListElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      focusBack(button.current);
      return;
    }
    const ahead = e.key === 'ArrowDown' || (!!body && e.key === 'ArrowRight');
    const back = e.key === 'ArrowUp' || (!!body && e.key === 'ArrowLeft');
    if (!ahead && !back) return;
    e.preventDefault();
    const rows = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    const i = rows.indexOf(document.activeElement as HTMLButtonElement);
    rows[(i + (ahead ? 1 : -1) + rows.length) % rows.length]?.focus();
  }

  const holdsFocus = () => !!menu.current?.contains(document.activeElement);
  const giveBack = () => {
    if (holdsFocus()) button.current?.focus({ preventScroll: true });
  };

  function pickedInBody(e: MouseEvent<HTMLUListElement>) {
    if (!body || !(e.target instanceof Element) || !e.target.closest('[role="menuitem"]')) return;
    setOpen(false);
    giveBack();
  }

  if (items.length === 0 && !body) return null;
  return (
    <>
      <Tooltip content={note ?? (open || !tip ? null : (tipText ?? label))} open={!!note} hideOnPress={hideOnPress}>
        <button
          ref={button}
          id={id}
          type="button"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          {...buttonAttrs}
          onMouseDown={(e) => {
            pressed.current = e.button === 0 && holdsFocus();
          }}
          onClick={() => {
            pressed.current = false;
            if (open && document.activeElement !== button.current) button.current?.focus({ preventScroll: true });
            setHost(button.current?.closest<HTMLElement>('dialog:modal') ?? document.body);
            setArmed(null);
            setOpen((was) => !was);
          }}
          className={className}
        >
          {children}
        </button>
      </Tooltip>
      {open &&
        host &&
        createPortal(
          <ul
            ref={menu}
            id={menuId}
            role="menu"
            aria-label={label}
            aria-orientation={body ? 'horizontal' : undefined}
            {...menuAttrs}
            onKeyDown={walk}
            onMouseDown={(e) => e.preventDefault()}
            onClick={pickedInBody}
            onBlur={(e) => {
              if (pressed.current) {
                pressed.current = false;
                return;
              }
              const to = e.relatedTarget;
              if (!(to instanceof Node) || menu.current?.contains(to) || button.current === to) return;
              setOpen(false);
            }}
            className={cn(
              'fixed left-0 top-0 z-[70] flex min-w-32 flex-col overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary text-sm',
              boxed ? 'gap-1 p-1' : 'py-1 soft:px-1 bubble:px-1',
              menuClassName
            )}
          >
            {body}
            {items.map((item) => (
              <li key={item.key} role="none" className={item.divider ? 'mt-1 border-t border-primaryStroke pt-1' : undefined}>
                {item.heading && (
                  <span aria-hidden className="block px-3 pb-1 pt-1.5 font-code text-[11px] text-textTertiary">
                    {item.heading}
                  </span>
                )}
                <button
                  role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={item.checked}
                  type="button"
                  id={item.id}
                  data-pick={item.key}
                  data-armed={armed === item.key || undefined}
                  disabled={item.disabled}
                  onMouseDown={(e) => e.preventDefault()}
                  className={cn(
                    'flex w-full items-center gap-2 text-left focus-visible:outline-none max-md:min-h-11',
                    boxed
                      ? 'rounded-control border border-primaryStroke bg-background px-3 py-1.5 hover:border-primaryBlue hover:bg-backgroundTertiary focus-visible:border-primaryBlue'
                      : 'rounded-control px-3 py-1 hover:bg-primaryStroke/20 focus-visible:bg-primaryStroke/20',
                    item.disabled ? 'cursor-default text-textTertiary hover:bg-transparent' : item.danger ? 'text-decrease' : (item.tone ?? 'text-textPrimary')
                  )}
                  onClick={() => {
                    if (item.disabled) return
                    if (item.confirm && armed !== item.key) {
                      setArmed(item.key);
                      return;
                    }
                    setOpen(false);
                    item.onPick();
                    giveBack();
                  }}
                >
                  {item.icon}
                  {armed === item.key && item.confirm ? item.confirm : item.label}
                  {item.trail && <span className="ml-auto flex shrink-0 items-center gap-2 pl-4">{item.trail}</span>}
                </button>
              </li>
            ))}
          </ul>,
          host
        )}
    </>
  );
}
