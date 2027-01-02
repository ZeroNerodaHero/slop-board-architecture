import { RiAddLine, RiChatOffLine, RiCloseLine, RiDeleteBinLine, RiErrorWarningLine, RiFileCopyLine, RiSearchLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import { useEffect, useRef, useState } from 'react';

import { listedTwin, listPhase, WORD_CAP, withFirst } from '@/app/explore/mod-lists';
import { turnKey, useBox } from '@/app/explore/useKeptField';
import { clearOnEscape, ListBox, Marked, ModField, usePaged, useSlashFocus } from '@/app/explore/ModLists';
import { api, ApiError, type AutomodMode, type GroupAutomodSettings, type GroupBannedWord, leftUnwritten, messageOf, refusedForSure, statusOf, type WordsPage } from '@/infra/api';
import { meAtom, sameAccount, untilViewerSure, viewerSure } from '@/infra/atoms/auth-atoms';
import { presses } from '@/infra/atoms/group-presses';
import { SAVE_WAIT_MS, whyNotSaved } from '@/infra/atoms/notification-atoms';
import { inTurn, type Pressed, pressedNow, type Turn } from '@/infra/in-turn';
import { Unknown } from '@/infra/press';
import { isWriterChanged } from '@/infra/page-account';
import { store } from '@/infra/store';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { DisabledGroup } from '@/shared-components/group-disabled';
import { type Run, useLateError } from '@/shared-components/late-error';
import { NoticeDialog, TextNotice } from '@/shared-components/NoticeDialog';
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

const MODES: readonly { value: AutomodMode; label: string }[] = [
  { value: 'censor', label: 'censor' },
  { value: 'block', label: 'block' }
];

const ROW = 'grid grid-cols-1 gap-1.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center';
const KEY = 'text-sm font-semibold text-textSecondary';
const SWITCH_TAP = 'max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-2.5 slim:after:-inset-y-[13px]';
const CHIP = 'inline-flex h-7 max-w-full items-center gap-1.5 rounded-control border border-primaryStroke bg-backgroundSecondary pl-2.5 text-[13px] font-medium';
const CHIP_X =
  'flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-r-control border-l border-primaryStroke text-textTertiary transition-colors slim:relative slim:after:absolute slim:after:-inset-x-[3px] slim:after:-inset-y-[7px] enabled:hover:text-decrease focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue disabled:cursor-not-allowed';

export function warnsWords(n: number): string {
  return n === 0 ? 'off' : String(n);
}

export function lengthOf(seconds: number): Length | null {
  return LENGTHS.find((item) => Number(item.value) === seconds)?.value ?? null;
}

interface Saves {
  server: string;
  me: string | null | undefined;
  kept: GroupAutomodSettings | null;
  waiting: Partial<GroupAutomodSettings>;
  unsure: Partial<GroupAutomodSettings>;
  presses: Record<string, Pressed>;
  out: Turn<unknown> | null;
  show: ((settings: GroupAutomodSettings, why: string, failed: string[], cause: unknown) => void) | null;
}

const SWITCHES: Record<keyof GroupAutomodSettings, string> = {
  enabled: 'filter',
  mode: 'filter mode',
  warns_before_timeout: 'warns before timeout',
  window_minutes: 'window minutes',
  timeout_seconds: 'timeout length',
  warns_before_ban: 'warns before ban'
};

const running = new Set<Saves>();

function notYetSent(waiting: Partial<GroupAutomodSettings>, sent: Partial<GroupAutomodSettings>): Partial<GroupAutomodSettings> {
  return Object.fromEntries(Object.entries(waiting).filter(([key, value]) => sent[key as keyof GroupAutomodSettings] !== value));
}

function shownFor(kept: GroupAutomodSettings, sent: Partial<GroupAutomodSettings>): Partial<GroupAutomodSettings> {
  return Object.fromEntries(Object.keys(sent).map((key) => [key, kept[key as keyof GroupAutomodSettings]]));
}

async function send(mine: Saves, turn: Turn<unknown>) {
  if (!viewerSure()) await untilViewerSure();
  if (turn.cut.aborted) return;
  if (store.get(meAtom) !== mine.me) {
    running.delete(mine);
    return;
  }
  const { kept, waiting: sent } = mine;
  if (!kept || Object.keys(sent).length === 0) return;
  turn.leaving?.cut();
  mine.out = turn;
  const part = { ...mine.unsure, ...sent };
  const parts = Object.fromEntries(Object.entries(mine.presses).filter(([key]) => key in sent));
  let why = '';
  let cause: unknown;
  try {
    const now = await api.saveGroupAutomod(mine.server, part, { ...kept, ...part }, turn, parts, SAVE_WAIT_MS);
    if (mine.out !== turn) return;
    mine.kept = now;
    mine.unsure = {};
    mine.waiting = notYetSent(mine.waiting, sent);
  } catch (err) {
    if (mine.out !== turn) return;
    if (!refusedForSure(err)) mine.unsure = { ...mine.unsure, ...shownFor(kept, sent) };
    if (mine.waiting !== sent) return;
    mine.waiting = {};
    why = whyNotSaved(err);
    cause = err;
  }
  if (Object.keys(mine.waiting).length > 0) return;
  running.delete(mine);
  if (store.get(meAtom) === mine.me) mine.show?.(mine.kept ?? kept, why, Object.keys(sent), cause);
}

const wordKey = (w: GroupBannedWord) => w.normalized;

export function AutomodSection({ server, run }: { server: string; run: Run }) {
  const late = useLateError(run);
  const me = useAtomValue(meAtom);
  const [settings, setSettings] = useState<GroupAutomodSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [tried, setTried] = useState<string>();
  const [already, setAlready] = useState('');
  const [full, setFull] = useState(false);
  const [draft, draftNow, setDraft] = useBox('');
  const [again, setAgain] = useState(0);
  const [adding, setAdding] = useState<string | null>(null);
  const sending = useRef<string | null>(null);
  const [removing, setRemoving] = useState<GroupBannedWord | null>(null);
  const [busy, setBusy] = useState(false);
  const [dropped, setDropped] = useState<{ page: WordsPage | null; key: string } | null>(null);
  const saves = useRef<Saves | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const words = usePaged<GroupBannedWord, WordsPage>((ask) => api.bannedWords(server, ask), draft, wordKey, `${server} ${again}`);
  useSlashFocus(() => field.current);

  useEffect(() => {
    let live = true;
    const mine: Saves = [...running].find((s) => s.server === server && s.me === me) ?? { server, me, kept: null, waiting: {}, unsure: {}, presses: {}, out: null, show: null };
    saves.current = mine;
    mine.show = (got, why) => {
      setSettings(got);
      if (why) setError(why);
    };
    const known = mine.kept ? Promise.resolve(mine.kept) : api.groupAutomod(server);
    known.then(
      (got) => {
        if (!live) return;
        mine.kept ??= got;
        setSettings({ ...mine.kept, ...mine.waiting });
      },
      () => live && setFailed(true)
    );
    return () => {
      live = false;
      const toldLate = new Map(Object.entries(SWITCHES).map(([key, name]) => [key, late(undefined, 'filter', { press: name, thing: name, asks: `save ${name}`, isPress: false })]));
      mine.show = (_, why, failed, cause) => {
        if (why) for (const key of failed) toldLate.get(key)?.(why, cause);
      };
    };
  }, [server, me]);

  function change(part: Partial<GroupAutomodSettings>) {
    const mine = saves.current;
    if (!mine?.kept) return;
    const pressed = pressedNow();
    mine.waiting = { ...mine.waiting, ...part };
    for (const key of Object.keys(part)) mine.presses[key] = pressed;
    setSettings({ ...mine.kept, ...mine.waiting });
    running.add(mine);
    void inTurn(turnKey(server, 'filter'), (_, turn) => send(mine, turn), false, { by: mine, pressed });
  }

  const term = draft.trim();
  const settled = words.items !== null && words.asked === term;
  const duplicate = settled && listedTwin(words.items ?? [], words.last, dropped?.page === words.last ? dropped.key : null);
  const phase = listPhase(words.items, words.failed);

  function add() {
    const word = draft.trim();
    if (!word || sending.current === word || !settings?.enabled) return;
    if (duplicate) {
      setAlready(word);
      return;
    }
    if (words.count !== null && words.count >= WORD_CAP) {
      setFull(true);
      return;
    }
    const toldLate = late('added', 'filter word', { press: `add filter word ${word.toLowerCase()}`, thing: `filter word ${word}`, asks: `add filter word ${word}` });
    const same = sameAccount();
    sending.current = word;
    void inTurn(
      turnKey(server, 'word'),
      async (_, turn) => {
        if (same()) turn.leaving?.cut();
        setAdding(word);
        try {
          if (!same()) return;
          const made = await api.addBannedWord(server, word, turn);
          if (draftNow.current !== draft) return setAgain((n) => n + 1);
          words.putFull((list) => withFirst(list, made, wordKey));
          setDraft('');
        } catch (err) {
          if (turn.cut.aborted) return;
          const listed = statusOf(err) === 409 && !leftUnwritten(err) && !isWriterChanged(err instanceof ApiError && err.data);
          if (listed && turn.leaving) {
            if (draftNow.current === draft) setDraft('');
            return setAgain((n) => n + 1);
          }
          if (toldLate(err)) return;
          if (listed) setAlready(word);
          else if (statusOf(err) === 400 && messageOf(err).endsWith('words at most')) setFull(true);
          else setError(messageOf(err));
        } finally {
          if (!turn.cut.aborted) {
            if (sending.current === word) sending.current = null;
            setAdding(null);
          }
        }
      },
      true
    );
  }

  async function remove(item: GroupBannedWord) {
    const toldLate = late('removed', 'filter word', { press: `remove filter word ${item.normalized}`, thing: `filter word ${item.word}`, asks: `remove filter word ${item.word}` });
    setBusy(true);
    try {
      await presses.removeWord(server, item.normalized);
      words.put((list) => list.filter((w) => w.normalized !== item.normalized));
      setDropped({ page: words.last, key: item.normalized });
    } catch (err) {
      if (!toldLate(err)) {
        setError(messageOf(err));
        setTried(err instanceof Unknown ? `remove filter word ${item.word}` : undefined);
      }
    } finally {
      setBusy(false);
      setRemoving((now) => (now?.normalized === item.normalized ? null : now));
    }
  }

  if (settings === null) {
    return <p className="text-textTertiary">{failed ? "couldn't load the filter." : 'loading…'}</p>;
  }

  const on = settings.enabled;
  const censoring = settings.mode === 'censor';
  const escalates = on && !censoring;
  const list = words.items ?? [];
  const searched = words.asked !== '';

  return (
    <div id="group-automod" className="flex flex-col gap-4">
      <div className={ROW}>
        <span className={KEY}>enabled</span>
        <Switch id="automod-enabled" label="filter on" checked={on} onChange={(enabled) => change({ enabled })} className={SWITCH_TAP} />
      </div>
      <div
        id="automod-settings"
        data-locked={!on || undefined}
        data-group-disabled={!on || undefined}
        aria-disabled={!on || undefined}
        className={cn('flex flex-col gap-4 transition-opacity duration-150', on ? 'opacity-100' : 'opacity-40')}
      >
        <DisabledGroup off={!on}>
          <div className={ROW}>
            <span className={KEY}>mode</span>
            <Segmented
              id="automod-mode"
              label="filter mode"
              options={MODES}
              value={settings.mode}
              onChange={(mode) => change({ mode })}
              disabled={!on}
              className="w-56 max-md:h-10 max-sm:w-full"
            />
          </div>
          <div
            id="automod-escalation"
            data-locked={(on && censoring) || undefined}
            aria-disabled={(on && censoring) || undefined}
            className={cn('flex flex-col gap-4 transition-opacity duration-150', on && censoring ? 'opacity-40' : 'opacity-100')}
          >
            <DisabledGroup off={!escalates}>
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
                  disabled={!escalates}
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
                  disabled={!escalates}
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
                  disabled={!escalates}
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
                  disabled={!escalates}
                  className="max-sm:w-full"
                />
              </div>
            </DisabledGroup>
          </div>
          <div className="flex flex-col gap-2.5 border-t border-primaryStroke pt-4">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
            >
              <ModField
                ref={field}
                id="automod-word"
                label="ban a word"
                search
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={clearOnEscape(draft, () => setDraft(''))}
                placeholder="word"
                maxLength={AUTOMOD_WORD_CAP}
                disabled={!on}
                className="flex-1"
              />
              <Button
                id="automod-word-add"
                type="submit"
                size="sm"
                variant="outline"
                disabled={!on || !term || adding === term}
                className="h-7 w-20 shrink-0 gap-1.5 py-0 max-md:h-11 slim:h-10"
              >
                <RiAddLine aria-hidden size={16} className="shrink-0" />
                add
              </Button>
            </form>
            <ListBox
              id="automod-words"
              label="banned words"
              count={words.count === null ? '—' : `${words.count}/${WORD_CAP}`}
              kind="chips"
              loading={phase === 'loading'}
              plain
              empty={
                phase === 'failed'
                  ? { icon: <RiErrorWarningLine aria-hidden size={22} />, text: "couldn't load" }
                  : phase === 'empty'
                    ? searched
                      ? { icon: <RiSearchLine aria-hidden size={22} />, text: 'no matches' }
                      : { icon: <RiChatOffLine aria-hidden size={22} />, text: 'no banned words' }
                    : null
              }
              query={words.asked}
              more={words.more}
              hasMore={words.hasMore}
              onMore={words.loadMore}
            >
              {list.map((item) => (
                <li key={item.normalized} data-banned-word={item.normalized} className={CHIP}>
                  <span className="min-w-0 truncate">
                    <Marked text={item.word} at={item.match} on={searched} />
                  </span>
                  <Tooltip content="remove">
                    <button
                      id={`automod-remove-${item.normalized}`}
                      type="button"
                      aria-label={`remove ${item.word}`}
                      onClick={() => setRemoving(item)}
                      onKeyDown={(e) => {
                        if (e.key !== 'Delete' && e.key !== 'Backspace') return;
                        e.preventDefault();
                        setRemoving(item);
                      }}
                      disabled={!on}
                      className={CHIP_X}
                    >
                      <RiCloseLine aria-hidden size={14} />
                    </button>
                  </Tooltip>
                </li>
              ))}
            </ListBox>
          </div>
        </DisabledGroup>
      </div>
      {removing && (
        <ConfirmDialog
          id="automod-remove-confirm"
          title="remove this word?"
          heroIcon={RiDeleteBinLine}
          heroDanger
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
      {already && <NoticeDialog id="automod-already-dialog" title="already on the list" message={`“${already}”`} icon={RiFileCopyLine} onClose={() => setAlready('')} />}
      {full && (
        <NoticeDialog
          id="automod-full-dialog"
          title="word list is full"
          message={`${WORD_CAP} words max, remove one first`}
          icon={RiErrorWarningLine}
          onClose={() => setFull(false)}
        />
      )}
      <TextNotice id="automod-error-dialog" text={error} lead={tried} onClose={() => (setError(''), setTried(undefined))} />
    </div>
  );
}
