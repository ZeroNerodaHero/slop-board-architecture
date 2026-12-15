import { RiCloseLine, RiFilter3Line } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

import { allows, getFilters, putFilters, subscribeFilters, type BoardFilters } from '@/contracts/board-filters';
import { getWatch, putWatch, subscribeWatch, type WatchList } from '@/contracts/board-watch';
import { meAtom } from '@/infra/atoms/auth-atoms';
import { Button, buttonClassName } from '@/shared-components/Button';
import { MenuButton } from '@/shared-components/MenuButton';
import { INPUT } from '@/shared-components/input';
import { cn } from '@/utils/cn';

const EMPTY_WATCH: WatchList = { threads: [] };
const EMPTY_FILTERS: BoardFilters = { hidden_boards: [], words: [] };

function authorOf(me: string | null | undefined): string | null {
  return typeof me === 'string' ? me : null;
}

export function useWatchList() {
  const author = authorOf(useAtomValue(meAtom));
  const list = useSyncExternalStore(
    subscribeWatch,
    () => getWatch(author),
    () => EMPTY_WATCH
  );
  return { author, list };
}

export function useFilters() {
  const author = authorOf(useAtomValue(meAtom));
  const filters = useSyncExternalStore(
    subscribeFilters,
    () => getFilters(author),
    () => EMPTY_FILTERS
  );
  return { author, filters };
}

export function WatchButton({ board, slug }: { board: string; slug: string }) {
  const { author, list } = useWatchList();
  const on = list.threads.some((item) => item.board === board && item.slug === slug);
  return (
    <Button
      size="sm"
      className="w-24"
      aria-pressed={on}
      onClick={() => {
        const threads = on ? list.threads.filter((item) => item.board !== board || item.slug !== slug) : [...list.threads, { board, slug }];
        putWatch(author, { threads });
      }}
    >
      {on ? 'watching' : 'watch'}
    </Button>
  );
}

const WORD_ROW =
  'flex w-full items-center gap-2 rounded-control px-3 py-1 text-left text-sm text-textPrimary hover:bg-primaryStroke/20 focus-visible:bg-primaryStroke/20 focus-visible:outline-none max-md:min-h-11';

function HideField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const ref = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => ref.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <input
      ref={ref}
      id="board-hide-word"
      value={value}
      placeholder="word"
      aria-label="hide word"
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') e.stopPropagation();
      }}
      onChange={(e) => onChange(e.target.value)}
      className={cn(INPUT, 'h-9 min-w-0 flex-1')}
    />
  );
}

export function HideWords() {
  const { author, filters } = useFilters();
  const [word, setWord] = useState('');
  const on = filters.words.length > 0;
  function add(next: string) {
    const clean = next.trim().toLowerCase();
    setWord('');
    if (!clean || filters.words.includes(clean)) return;
    putFilters(author, { ...filters, words: [...filters.words, clean] });
  }
  return (
    <MenuButton
      id="board-hide"
      menuId="board-hide-menu"
      label="hide words"
      items={[]}
      className={buttonClassName('secondary', cn('w-10 p-0 max-md:w-11', on && 'border-primaryBlue text-primaryBlue'), 'sm')}
      menuClassName="w-64 max-h-80 overflow-y-auto p-1"
      body={
        <>
          <li role="none" className="p-1">
            <form
              className="flex items-center gap-2"
              onMouseDown={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                add(word);
              }}
            >
              <HideField value={word} onChange={setWord} />
              <Button type="submit" size="sm" disabled={!word.trim()}>
                hide
              </Button>
            </form>
          </li>
          {filters.words.map((item) => (
            <li key={item} role="none">
              <button
                type="button"
                role="menuitem"
                aria-label={`remove ${item}`}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  putFilters(author, { ...filters, words: filters.words.filter((kept) => kept !== item) });
                }}
                className={WORD_ROW}
              >
                <span className="min-w-0 flex-1 truncate">{item}</span>
                <RiCloseLine aria-hidden size={14} className="shrink-0 text-textTertiary" />
              </button>
            </li>
          ))}
        </>
      }
    >
      <RiFilter3Line aria-hidden size={18} />
    </MenuButton>
  );
}

export function kept(filters: BoardFilters, board: string, text: string): boolean {
  return allows(filters, board, text);
}
