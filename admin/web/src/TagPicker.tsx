import { RiCloseLine } from '@remixicon/react';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { cn } from './cn';
import { Tooltip } from './ui';

export const PRESET_TAGS = ['technical', 'infra', 'design', 'update', 'personal', 'announcement'];

const clean = (raw: string) =>
  raw
    .toLowerCase()
    .replace(/[^a-z0-9 -]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 32);

export function TagPicker({ tags, known, onChange }: { tags: string[]; known: string[]; onChange: (next: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();

  const q = clean(draft);
  const options = useMemo(() => {
    const all = [...new Set([...PRESET_TAGS, ...known])].filter((t) => !tags.includes(t));
    if (!q) return all;
    const rest = all.filter((t) => t !== q && t.includes(q));
    return tags.includes(q) ? rest : [q, ...rest];
  }, [q, known, tags]);

  const show = open && options.length > 0;
  const at = hi >= 0 ? hi : q && !tags.includes(q) ? 0 : -1;

  useLayoutEffect(() => {
    const el = list.current;
    const anchor = box.current;
    if (!el || !anchor) return;
    if (!show) {
      if (el.matches(':popover-open')) el.hidePopover();
      return;
    }
    if (!el.matches(':popover-open')) el.showPopover();
    const a = anchor.getBoundingClientRect();
    el.style.left = a.left + 'px';
    el.style.top = a.bottom + 4 + 'px';
    el.style.width = a.width + 'px';
  }, [show, options.length, tags.length]);

  const add = (tag: string) => {
    const t = clean(tag).replace(/^-|-$/g, '');
    if (t && !tags.includes(t)) onChange([...tags, t]);
    setDraft('');
    setHi(-1);
  };

  const remove = (tag: string) => onChange(tags.filter((t) => t !== tag));

  return (
    <div
      ref={box}
      className="relative flex min-h-10 min-w-[14rem] flex-1 flex-wrap items-center gap-1.5 rounded-control border border-primaryStroke bg-backgroundSecondary px-2 py-1 text-sm focus-within:border-primaryBlue"
    >
      {tags.map((t) => (
        <span key={t} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-control border border-primaryStroke bg-backgroundTertiary pl-2 pr-1 text-xs text-textPrimary">
          {t}
          <Tooltip content={'remove ' + t}>
            <button
              type="button"
              aria-label={'remove ' + t}
              onClick={() => remove(t)}
              className="inline-flex h-5 w-5 items-center justify-center rounded-control text-textSecondary hover:text-textPrimary"
            >
              <RiCloseLine aria-hidden size={14} />
            </button>
          </Tooltip>
        </span>
      ))}
      <input
        value={draft}
        role="combobox"
        aria-expanded={show}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label="tags"
        placeholder="tags"
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onChange={(e) => {
          setDraft(e.target.value.toLowerCase());
          setOpen(true);
          setHi(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setHi(Math.min(at + 1, options.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setHi(Math.max(at - 1, 0));
          } else if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            const pick = at >= 0 ? options[at] : undefined;
            if (pick) add(pick);
          } else if (e.key === 'Backspace' && draft === '' && tags.length > 0) {
            remove(tags[tags.length - 1]!);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="h-7 min-w-[5rem] flex-1 bg-transparent px-1 text-sm text-textPrimary placeholder:text-textTertiary focus-visible:outline-none"
      />
      <ul
        ref={list}
        id={listId}
        role="listbox"
        popover="manual"
        className="m-0 max-h-56 flex-col overflow-auto rounded-control border border-secondaryStroke bg-backgroundSecondary p-1 [&:popover-open]:flex"
      >
        {options.map((t, i) => (
          <li key={t} role="option" aria-selected={i === at}>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add(t)}
              onMouseEnter={() => setHi(i)}
              className={cn(
                'flex w-full items-center justify-between rounded-control px-2 py-1.5 text-left text-sm',
                i === at ? 'bg-backgroundTertiary text-textPrimary' : 'text-textSecondary'
              )}
            >
              {t}
              {!PRESET_TAGS.includes(t) && !known.includes(t) && <span className="text-xs text-textTertiary">new</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
