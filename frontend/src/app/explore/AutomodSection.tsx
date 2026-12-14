import { RiDeleteBinLine } from '@remixicon/react';
import { useEffect, useRef, useState } from 'react';

import { api, type GroupAutomodSettings, type GroupBannedWord, messageOf } from '@/infra/api';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { INPUT } from '@/shared-components/input';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { Segmented } from '@/shared-components/Segmented';
import { Stepper } from '@/shared-components/Stepper';
import { Switch } from '@/shared-components/Switch';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

export const AUTOMOD_WORD_CAP = 64;

const LENGTHS = [
  { value: '60', label: '1m' },
  { value: '600', label: '10m' },
  { value: '3600', label: '1h' },
  { value: '86400', label: '1d' }
] as const;

type Length = (typeof LENGTHS)[number]['value'];

const ROW = 'grid grid-cols-1 gap-1.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center';
const KEY = 'text-sm font-semibold text-textSecondary';
const SWITCH_TAP = 'max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-2.5';
const REMOVE =
  'flex h-7 w-7 shrink-0 items-center justify-center rounded-control border border-transparent text-textTertiary transition-colors enabled:hover:border-decrease enabled:hover:text-decrease focus-visible:border-primaryBlue focus-visible:outline-none enabled:active:scale-[0.97] motion-reduce:active:scale-100 disabled:cursor-not-allowed max-md:h-10 max-md:w-10';

export function warnsWords(n: number): string {
  return n === 0 ? 'off' : String(n);
}

export function lengthOf(seconds: number): Length | null {
  return LENGTHS.find((item) => Number(item.value) === seconds)?.value ?? null;
}

export function AutomodSection({ server }: { server: string }) {
  const [settings, setSettings] = useState<GroupAutomodSettings | null>(null);
  const [words, setWords] = useState<GroupBannedWord[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<GroupBannedWord | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef<GroupAutomodSettings | null>(null);
  const saves = useRef(0);

  useEffect(() => {
    let live = true;
    api.groupAutomod(server).then(
      ({ words: list, ...rest }) => {
        if (!live) return;
        latest.current = rest;
        setSettings(rest);
        setWords(list);
      },
      () => live && setFailed(true)
    );
    return () => {
      live = false;
    };
  }, [server]);

  function change(part: Partial<GroupAutomodSettings>) {
    const before = latest.current;
    if (!before) return;
    const next = { ...before, ...part };
    latest.current = next;
    setSettings(next);
    const seq = ++saves.current;
    api.putGroupAutomod(server, next).catch((err: unknown) => {
      if (seq !== saves.current) return;
      latest.current = before;
      setSettings(before);
      setError(messageOf(err));
    });
  }

  async function add() {
    const word = draft.trim();
    if (!word || adding || !latest.current?.enabled) return;
    setAdding(true);
    try {
      const made = await api.addBannedWord(server, word, true);
      setWords((list) => [...(list ?? []), made]);
      setDraft('');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setAdding(false);
    }
  }

  function setWhole(item: GroupBannedWord, whole: boolean) {
    const flip = (to: boolean) => setWords((list) => (list ?? []).map((w) => (w.normalized === item.normalized ? { ...w, whole_word: to } : w)));
    flip(whole);
    api.setBannedWordWhole(server, item.normalized, whole).catch((err: unknown) => {
      flip(!whole);
      setError(messageOf(err));
    });
  }

  async function remove(item: GroupBannedWord) {
    setBusy(true);
    try {
      await api.removeBannedWord(server, item.normalized);
      setWords((list) => (list ?? []).filter((w) => w.normalized !== item.normalized));
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  if (settings === null || words === null) {
    return <p className="text-textTertiary">{failed ? "couldn't load the filter." : 'loading…'}</p>;
  }

  const on = settings.enabled;

  return (
    <div id="group-automod" className="flex flex-col gap-4">
      <div className={ROW}>
        <span className={KEY}>enabled</span>
        <Switch id="automod-enabled" label="filter on" checked={on} onChange={(enabled) => change({ enabled })} className={SWITCH_TAP} />
      </div>
      <div
        id="automod-settings"
        data-locked={!on || undefined}
        aria-disabled={!on || undefined}
        className={cn('flex flex-col gap-4 transition-opacity duration-150', on ? 'opacity-100' : 'opacity-40')}
      >
        <div className={ROW}>
          <span className={KEY}>warns before timeout</span>
          <Stepper
            id="automod-warns"
            word="warns before timeout"
            value={settings.warns_before_timeout}
            min={0}
            max={20}
            show={warnsWords}
            onChange={(n) => change({ warns_before_timeout: n })}
            disabled={!on}
            className="max-sm:w-full"
          />
        </div>
        <div className={ROW}>
          <span className={KEY}>window (minutes)</span>
          <Stepper
            id="automod-window"
            word="window minutes"
            value={settings.window_minutes}
            min={1}
            max={1440}
            onChange={(n) => change({ window_minutes: n })}
            disabled={!on}
            className="max-sm:w-full"
          />
        </div>
        <div className={ROW}>
          <span className={KEY}>timeout length</span>
          <Segmented
            id="automod-length"
            label="timeout length"
            options={LENGTHS}
            value={lengthOf(settings.timeout_seconds)}
            onChange={(value) => change({ timeout_seconds: Number(value) })}
            disabled={!on}
            className="w-56 max-md:h-10 max-sm:w-full"
          />
        </div>
        <div className={ROW}>
          <span className={KEY}>warns before ban</span>
          <Stepper
            id="automod-ban"
            word="warns before ban"
            value={settings.warns_before_ban}
            min={0}
            max={50}
            show={warnsWords}
            onChange={(n) => change({ warns_before_ban: n })}
            disabled={!on}
            className="max-sm:w-full"
          />
        </div>
        <div className="flex flex-col gap-2 border-t border-primaryStroke pt-4">
          <form
            className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <label htmlFor="automod-word" className="sr-only">
              ban a word
            </label>
            <input
              id="automod-word"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="word"
              maxLength={AUTOMOD_WORD_CAP}
              autoComplete="off"
              spellCheck={false}
              disabled={!on}
              className={cn(INPUT, 'disabled:cursor-not-allowed')}
            />
            <Button id="automod-word-add" type="submit" size="sm" variant="outline" disabled={!on || !draft.trim() || adding} className="max-sm:w-full">
              add
            </Button>
          </form>
          {words.length === 0 ? (
            <p id="automod-words-empty" className="text-textTertiary">
              no banned words yet.
            </p>
          ) : (
            <ul id="automod-words" className="flex flex-col gap-1">
              {words.map((item) => (
                <li
                  key={item.normalized}
                  data-banned-word={item.normalized}
                  className="flex items-center gap-3 rounded-card border border-primaryStroke px-2 py-1.5 max-md:min-h-12"
                >
                  <span className="min-w-0 flex-1 break-words font-semibold">{item.word}</span>
                  <Tooltip content="whole word only">
                    <Switch
                      id={`automod-whole-${item.normalized}`}
                      label="whole word only"
                      checked={item.whole_word}
                      onChange={(whole) => setWhole(item, whole)}
                      disabled={!on}
                      className={SWITCH_TAP}
                    />
                  </Tooltip>
                  <Tooltip content="remove">
                    <button
                      id={`automod-remove-${item.normalized}`}
                      type="button"
                      aria-label="remove"
                      onClick={() => setRemoving(item)}
                      disabled={!on}
                      className={REMOVE}
                    >
                      <RiDeleteBinLine aria-hidden size={16} />
                    </button>
                  </Tooltip>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {removing && (
        <ConfirmDialog
          id="automod-remove-confirm"
          title="remove this word?"
          message={removing.word}
          yes="remove"
          yesVariant="danger"
          closable
          stayOpen
          busy={busy}
          onYes={() => void remove(removing)}
          onNo={() => setRemoving(null)}
        />
      )}
      <TextNotice id="automod-error-dialog" text={error} onClose={() => setError('')} />
    </div>
  );
}
