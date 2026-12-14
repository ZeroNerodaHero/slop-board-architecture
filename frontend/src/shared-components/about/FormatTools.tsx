import { RiBold, RiCheckLine, RiItalic, RiLinkM, RiLinkUnlinkM, RiListUnordered, RiStrikethrough } from '@remixicon/react';
import { type ReactNode, type RefObject, useEffect, useState } from 'react';

import { SIZE_LEVELS, SIZE_WORDS, sizeLevel, type TextSize } from '@/infra/about-blocks';
import { INPUT } from '@/shared-components/input';
import { Stepper } from '@/shared-components/Stepper';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

import {
  applyLink,
  currentLink,
  dropLink,
  type Kit,
  linkOf,
  NO_TOOLS,
  restoreRange,
  runTool,
  saveRange,
  SIZE_EVENT,
  selectionSize,
  shortcut,
  type Tool,
  toolState,
  type ToolState
} from './format';

type Mark = Exclude<Tool, 'link'>;

const TOOL_ICON: Record<Mark, ReactNode> = {
  bold: <RiBold size={14} aria-hidden />,
  italic: <RiItalic size={14} aria-hidden />,
  strike: <RiStrikethrough size={14} aria-hidden />,
  list: <RiListUnordered size={14} aria-hidden />
};
const TOOL_KEY: Record<Mark, string> = { bold: shortcut('b'), italic: shortcut('i'), strike: shortcut('x', true), list: '' };
const KIT_TOOLS: Record<Kit, readonly Mark[]> = { full: ['bold', 'italic', 'list'], marks: ['bold', 'italic', 'strike'] };

export const TOOL_BUTTON =
  'flex shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textSecondary transition-[color,background-color,border-color,transform] duration-100 hover:border-primaryBlue hover:text-textPrimary active:scale-[0.97] motion-reduce:active:scale-100';
const ON = 'border-primaryBlue bg-primaryBlue/10 text-primaryBlue';

const keep = (e: { preventDefault: () => void }) => e.preventDefault();

export interface LinkEdit {
  linking: boolean;
  value: string;
  bad: boolean;
  open: () => void;
  close: () => void;
  save: () => void;
  unlink: () => void;
  type: (v: string) => void;
}

export function useLinkEdit(onChange: () => void): LinkEdit {
  const [range, setRange] = useState<Range | null>(null);
  const [linking, setLinking] = useState(false);
  const [value, setValue] = useState('');
  const [bad, setBad] = useState(false);
  return {
    linking,
    value,
    bad,
    open: () => {
      setRange(saveRange());
      setValue(currentLink());
      setBad(false);
      setLinking(true);
    },
    close: () => {
      setLinking(false);
      restoreRange(range);
    },
    save: () => {
      const url = linkOf(value);
      if (!url) {
        setBad(true);
        return;
      }
      setLinking(false);
      applyLink(range, url);
      onChange();
    },
    unlink: () => {
      setLinking(false);
      dropLink(range);
      onChange();
    },
    type: (v) => {
      setValue(v);
      setBad(false);
    }
  };
}

export function FormatTools({
  state,
  big,
  link,
  onChange,
  kit = 'full',
  ready,
  prefix = 'about-format',
  buttonClass
}: {
  state: ToolState;
  big: boolean;
  link: LinkEdit;
  onChange: () => void;
  kit?: Kit;
  ready?: () => void;
  prefix?: string;
  buttonClass?: string;
}) {
  const size = buttonClass ?? (big ? 'size-11' : 'size-7');
  const { linking, value, bad, open, save } = link;
  if (linking) {
    return (
      <div className="flex items-center gap-0.5">
        <input
          id="about-format-link"
          autoFocus
          aria-label="link"
          aria-invalid={bad || undefined}
          value={value}
          placeholder="link"
          inputMode="url"
          onChange={(e) => link.type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              save();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              link.close();
            }
          }}
          className={cn(INPUT, 'w-[180px] py-1 text-sm', big ? 'h-11' : 'h-7', bad && 'border-decrease focus:border-decrease')}
        />
        <Tooltip content="save link">
          <button id="about-format-link-save" type="button" aria-label="save link" onPointerDown={keep} onClick={save} className={cn(TOOL_BUTTON, size)}>
            <RiCheckLine size={14} aria-hidden />
          </button>
        </Tooltip>
        <Tooltip content="unlink">
          <button id="about-format-unlink" type="button" aria-label="unlink" onPointerDown={keep} onClick={link.unlink} className={cn(TOOL_BUTTON, size)}>
            <RiLinkUnlinkM size={14} aria-hidden />
          </button>
        </Tooltip>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-0.5">
      {KIT_TOOLS[kit].map((tool) => (
        <Tooltip key={tool} content={TOOL_KEY[tool] ? `${tool} ${TOOL_KEY[tool]}` : tool}>
          <button
            id={`${prefix}-${tool}`}
            type="button"
            aria-label={tool}
            aria-pressed={state[tool]}
            onPointerDown={keep}
            onClick={() => {
              ready?.();
              runTool(tool);
              onChange();
            }}
            className={cn(TOOL_BUTTON, size, state[tool] && ON)}
          >
            {TOOL_ICON[tool]}
          </button>
        </Tooltip>
      ))}
      {kit === 'full' && (
        <Tooltip content={`link ${shortcut('k')}`}>
          <button
            id="about-format-link-open"
            type="button"
            aria-label="link"
            aria-pressed={state.link}
            onPointerDown={keep}
            onClick={() => {
              ready?.();
              open();
            }}
            className={cn(TOOL_BUTTON, size, state.link && ON)}
          >
            <RiLinkM size={14} aria-hidden />
          </button>
        </Tooltip>
      )}
    </div>
  );
}

const idle = () => undefined;

function richIn(root: HTMLElement | null): HTMLElement | null {
  const node = window.getSelection()?.anchorNode ?? null;
  const el = node instanceof Element ? node : (node?.parentElement ?? null);
  const rich = el?.closest<HTMLElement>('[data-rich]') ?? null;
  return rich && root?.contains(rich) ? rich : null;
}

function richEnd(root: HTMLElement | null): HTMLElement | null {
  const rich = root?.querySelector<HTMLElement>('[data-rich][contenteditable]');
  if (!rich) return null;
  rich.focus({ preventScroll: true });
  const r = document.createRange();
  r.selectNodeContents(rich);
  r.collapse(false);
  const s = window.getSelection();
  s?.removeAllRanges();
  s?.addRange(r);
  return rich;
}

export function FormatRow({ root, big }: { root: RefObject<HTMLElement | null>; big: boolean }) {
  const [state, setState] = useState<ToolState>(NO_TOOLS);
  const link = useLinkEdit(idle);
  useEffect(() => {
    const on = () => setState(richIn(root.current) ? toolState() : NO_TOOLS);
    document.addEventListener('selectionchange', on);
    return () => document.removeEventListener('selectionchange', on);
  }, [root]);
  const ready = () => {
    if (!richIn(root.current)) richEnd(root.current);
  };
  return (
    <div id="about-modal-format" role="toolbar" aria-label="format" className="flex items-center">
      <FormatTools state={state} big={big} link={link} onChange={idle} ready={ready} />
    </div>
  );
}

const MARK_BUTTON = 'size-7 max-md:size-11';
const SIZE_KEYS: [string, string] = [shortcut(',', true), shortcut('.', true)];

export function MarkRow({ root }: { root: RefObject<HTMLElement | null> }) {
  const [state, setState] = useState<ToolState>(NO_TOOLS);
  const [size, setSize] = useState<TextSize | null>(null);
  const link = useLinkEdit(idle);
  useEffect(() => {
    const on = () => {
      const rich = richIn(root.current);
      setState(rich ? toolState() : NO_TOOLS);
      setSize(rich ? selectionSize(rich) : null);
    };
    document.addEventListener('selectionchange', on);
    return () => document.removeEventListener('selectionchange', on);
  }, [root]);
  const ready = () => {
    const rich = richIn(root.current);
    if (!rich) return richEnd(root.current);
    if (document.activeElement !== rich) restoreRange(saveRange());
    return rich;
  };
  const sizeTo = (level: number) => {
    const rich = richIn(root.current) ?? richEnd(root.current);
    if (!rich) return;
    rich.dispatchEvent(new CustomEvent(SIZE_EVENT, { detail: level }));
    setSize(selectionSize(rich));
  };
  return (
    <div id="about-set-format" role="toolbar" aria-label="format" onPointerDown={keep} className="flex flex-wrap items-center gap-1.5">
      <FormatTools state={state} big={false} link={link} onChange={idle} kit="marks" ready={ready} prefix="about-set-format" buttonClass={MARK_BUTTON} />
      <Stepper
        id="about-set-format-size"
        word="text size"
        value={sizeLevel(size)}
        min={0}
        max={SIZE_LEVELS.length - 1}
        show={(n) => SIZE_WORDS[n] ?? ''}
        keys={SIZE_KEYS}
        onChange={sizeTo}
        className="max-md:h-11"
      />
    </div>
  );
}
