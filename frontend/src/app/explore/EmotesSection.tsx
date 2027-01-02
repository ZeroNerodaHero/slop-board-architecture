import { RiAddLine, RiCloseLine, RiDeleteBinLine, RiPencilLine } from '@remixicon/react';
import { type MouseEvent, type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { closeFirst, type Fault, linesOf, LIST, listRead, NOTHING_TOLD, plusGone, pressed, spoken, tell, UPLOAD, uploadTurn } from '@/app/explore/emote-notices';
import { api, inTime, messageOf } from '@/infra/api';
import { cropNamedPicture } from '@/infra/atoms/crop-atoms';
import { presses } from '@/infra/atoms/group-presses';
import { EMOTE_COLUMNS, EMOTE_NAME, EMOTE_NAME_RULE, emoteRows, emoteSlots, emoteSrc, type GroupEmote, loadMyEmotes, MAX_EMOTES, rowsThatFit } from '@/infra/emotes';
import { EMOTE_PICTURE } from '@/infra/picture';
import { shouldIgnore } from '@/infra/save-shortcut';
import { UNREACHED } from '@/infra/unreached';
import { whyAlone } from '@/infra/unsaved';
import { FADE_MS, HOLD_MS, uploadError, useUpload } from '@/infra/upload';
import { TOOL } from '@/shared-components/about/tool';
import { Button } from '@/shared-components/Button';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { EmotePicture } from '@/shared-components/EmoteCard';
import { INPUT } from '@/shared-components/input';
import { type Run, useLateError } from '@/shared-components/late-error';
import { SHEET_CLOSE, SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet';
import { TextNotice } from '@/shared-components/NoticeDialog';
import { PlainPicture } from '@/shared-components/PlainPicture';
import { TIP_CARD, Tooltip } from '@/shared-components/Tooltip';
import { SAID_MS, UploadProgress } from '@/shared-components/UploadProgress';
import { useSaveShortcut } from '@/shared-components/useSaveShortcut';
import { cn } from '@/utils/cn';

export function cleanEmoteName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 32);
}

function nameFromFile(file: File): string {
  const name = cleanEmoteName(file.name.replace(/\.[^.]*$/, '')).replace(/^_+|_+$/g, '');
  return EMOTE_NAME.test(name) ? name : '';
}

function nameFault(name: string, taken: readonly GroupEmote[], self?: string): string | null {
  if (!EMOTE_NAME.test(name)) return `a name is ${EMOTE_NAME_RULE}`;
  if (taken.some((e) => e.name === name && e.id !== self)) return 'that name is taken in this group';
  return null;
}

const SLOT = 'flex aspect-square min-h-0 w-full items-center justify-center overflow-hidden rounded-card border';
const PRESS = 'transition-[border-color,color,transform] duration-100 active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-none';
const NAME_BAR =
  'absolute inset-x-0 bottom-0 flex h-6 items-center justify-center rounded-b-[inherit] border-t bg-backgroundTertiary px-1.5 text-[11px] font-semibold opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/tile:opacity-100 group-focus-visible/tile:opacity-100 [@media(hover:none)]:opacity-100 max-md:opacity-100 [clip-path:inset(-1px_-1px_-1px_max(-1px,(6rem_-_2.02px_-_100%)*99999))]';

const QUIET_MS = 100;
const EDGE = 1;
const GAP = 1;
const CROSS_REM = 1.75;

function outOfView(one: Element, inset = 0): boolean {
  const pane = (one.closest('[role="tabpanel"]') ?? document.documentElement).getBoundingClientRect();
  const { top, bottom } = one.getBoundingClientRect();
  return bottom - inset <= Math.max(pane.top, 0) || top + inset >= Math.min(pane.bottom, window.innerHeight);
}

function crossOutOfView(plus: Element): boolean {
  const cross = CROSS_REM * parseFloat(getComputedStyle(document.documentElement).fontSize);
  return outOfView(plus, (plus.getBoundingClientRect().height - cross) / 2);
}

function useTightRoom(under: boolean) {
  const text = useRef<HTMLSpanElement | null>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const words = text.current;
    const grid = words?.closest('ul');
    const pane = words?.closest('[role="tabpanel"]');
    if (!under || !words || !grid || !pane) return;
    const measure = () => {
      const below = pane.getBoundingClientRect().top + pane.clientTop + pane.clientHeight - pane.scrollTop - grid.getBoundingClientRect().bottom;
      const left = Math.max(parseFloat(getComputedStyle(pane).paddingBottom), below);
      const tall = words.getBoundingClientRect().height;
      const oneLine = tall < parseFloat(getComputedStyle(words).lineHeight) * 1.5;
      const padding = parseFloat(getComputedStyle(document.documentElement).fontSize) / 2;
      setRoom(oneLine && tall + 2 * EDGE <= left && tall + padding + 2 * EDGE + GAP > left ? left : 0);
    };
    const watch = new ResizeObserver(measure);
    for (const one of [words, grid, pane]) watch.observe(one);
    measure();
    return () => watch.disconnect();
  }, [under]);
  return { text, room: under ? room : 0 };
}

function AddWhy({ words, row, rows, column }: { words: string; row: number; rows: number; column: number }) {
  const under = row >= rows;
  const { text, room } = useTightRoom(under);
  return (
    <li
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-x-0 z-[1] hidden slim:flex [@media(hover:none)_and_(pointer:coarse)]:flex',
        'group-has-[[data-shown]]/grid:invisible',
        under ? 'top-full' : 'top-0',
        room > 0 ? 'items-center' : under && 'mt-px',
        column < 2 ? 'justify-start' : column > 2 ? 'justify-end' : 'justify-center'
      )}
      style={{ gridColumn: '1 / -1', gridRow: Math.min(row + 1, rows), ...(room > 0 && { height: room }) }}
    >
      <span id="emote-add-why" className={cn(TIP_CARD, 'min-w-0', room > 0 && 'py-0')}>
        <span ref={text} className="block [overflow-wrap:anywhere]">
          {words}
        </span>
      </span>
    </li>
  );
}

const plain = (about: string, words: string): Fault => ({ about, line: words, notice: words, unseen: false });

const goneEmotes = new Set<string>();

export function EmotesSection({ server, run }: { server: string; run: Run }) {
  const late = useLateError(run);
  const [emotes, setEmotes] = useState<GroupEmote[] | null>(null);
  const [max, setMax] = useState(MAX_EMOTES);
  const [manage, setManage] = useState(false);
  const [told, setTold] = useState(NOTHING_TOLD);
  const hushed = told.plus?.hushed === true;
  const placeless = useRef(false);
  const reads = useRef({ asked: 0, shown: 0 });
  const listed = useRef<GroupEmote[]>([]);
  const picks = useRef(0);
  const up = useUpload();
  const uploading = up.state !== null && up.state.phase !== 'done';
  const failed = up.state?.phase === 'fail' ? up.state : null;
  const failedId = failed?.id ?? null;
  const [quiet, setQuiet] = useState<number | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<GroupEmote | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const gridRef = useRef<HTMLUListElement | null>(null);
  const [fit, setFit] = useState(0);

  function plusHidden() {
    const plus = gridRef.current?.querySelector('#emote-add');
    return Boolean(plus && outOfView(plus));
  }

  const fails = (fault: Fault) => setTold((now) => tell(now, fault, placeless.current));

  async function load(quietly = false): Promise<boolean> {
    const turn = (reads.current.asked += 1);
    try {
      const answer = await inTime(() => api.groupEmotes(server));
      if (turn < reads.current.shown) return false;
      reads.current.shown = turn;
      setEmotes(answer.emotes);
      setMax(answer.max);
      setManage(answer.manage);
      setTold((now) => listRead(now, quietly));
      return answer.emotes.length >= answer.max;
    } catch (err) {
      if (quietly) return false;
      const words = messageOf(err);
      fails({ about: LIST, line: words, notice: `emotes: ${words}`, unseen: plusHidden() });
      return false;
    }
  }

  useEffect(() => {
    let gone = false;
    api.groupEmotes(server).then(
      (answer) => {
        if (gone) return;
        setEmotes(answer.emotes);
        setMax(answer.max);
        setManage(answer.manage);
      },
      (err) => {
        if (!gone) fails(plain('tab', messageOf(err)));
      }
    );
    return () => {
      gone = true;
    };
  }, [server]);

  useEffect(() => {
    if (!hushed) return;
    const soon = setTimeout(() => setTold(spoken), QUIET_MS);
    return () => clearTimeout(soon);
  }, [hushed]);

  useEffect(() => {
    if (failedId === null) return;
    const said = setTimeout(() => setQuiet(failedId), SAID_MS);
    return () => clearTimeout(said);
  }, [failedId]);

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const panel = grid.closest<HTMLElement>('[role="tabpanel"]') ?? grid.parentElement;
    if (!panel) return;
    const measure = () => {
      const bottom = panel.getBoundingClientRect().top + panel.clientTop + panel.clientHeight - parseFloat(getComputedStyle(panel).paddingBottom);
      const top = grid.getBoundingClientRect().top + panel.scrollTop;
      setFit(rowsThatFit(bottom - top, grid.clientWidth, parseFloat(getComputedStyle(grid).rowGap || '0')));
    };
    const watch = new ResizeObserver(measure);
    watch.observe(panel);
    watch.observe(grid);
    return () => watch.disconnect();
  }, []);

  function rowGone(emote: string) {
    goneEmotes.add(emote);
    for (const doing of ['saved', 'deleted']) void run(null, undefined, undefined, undefined, { press: `${doing} ${emote}` });
  }

  useEffect(() => {
    for (const { id } of listed.current) if (!emotes?.some((emote) => emote.id === id)) rowGone(id);
    for (const { id } of emotes ?? []) goneEmotes.delete(id);
    listed.current = emotes ?? [];
  }, [emotes]);

  async function act(emote: string, work: () => Promise<unknown>, doing: string, what: string, tries: string, named: string) {
    const toldLate = late(doing, what, { press: `${doing} ${emote}`, named });
    setTold((now) => pressed(now, emote));
    try {
      await work();
      if (doing === 'deleted') rowGone(emote);
      await Promise.all([load(), loadMyEmotes()]);
    } catch (err) {
      if (goneEmotes.has(emote) || toldLate(err)) return;
      const line = messageOf(err);
      fails({ about: emote, line, notice: `${tries}: ${whyAlone(err)}`, unseen: plusHidden() });
    }
  }

  async function pick(file: File) {
    const list = emotes ?? [];
    setTold(uploadTurn);
    picks.current += 1;
    const chosen: { picture?: Blob; name?: string } = {};
    const cut = await cropNamedPicture(file, EMOTE_PICTURE, {
      initial: nameFromFile(file),
      clean: cleanEmoteName,
      fault: (name) => nameFault(name, list),
      save: async (picture, name) => {
        chosen.picture = picture;
        chosen.name = name;
      }
    });
    const { picture, name } = chosen;
    if (!cut || !picture || !name) return;
    const toldLate = late('added', 'emote', { press: `upload emote ${name}`, named: `emote ${name} not added`, asks: `upload emote ${name}` });
    const sent = await up.run(picture, (onProgress) =>
      api.uploadEmote(server, picture, name, onProgress).catch((err: unknown) => {
        const why = uploadError(err);
        if (!toldLate(why, err)) notUploaded(name, why);
        throw err;
      })
    );
    if (!sent) return;
    await new Promise((done) => setTimeout(done, HOLD_MS + FADE_MS));
    setTold(uploadTurn);
    await Promise.all([load(), loadMyEmotes()]);
  }

  function notUploaded(name: string, why: string) {
    const picked = picks.current;
    const plus = gridRef.current?.querySelector('#emote-add');
    const unseenCross = !plus || crossOutOfView(plus);
    const say = () => {
      up.clear();
      fails({ about: UPLOAD, line: '', notice: `upload emote ${name}: ${why}`, unseen: true });
    };
    if (unseenCross) say();
    if (why !== UNREACHED) return;
    void load(true).then((full) => {
      if (full && !unseenCross && picked === picks.current) say();
    });
  }

  function closeNotice() {
    const hidden = placeless.current || plusHidden();
    setTold((now) => closeFirst(now, hidden));
  }

  function closeView(id: string) {
    setViewing(null);
    setRenaming(null);
    gridRef.current?.querySelector<HTMLElement>(`[data-emote-id="${CSS.escape(id)}"]`)?.focus();
  }

  const canAdd = manage && emotes !== null;
  const rows = emoteRows(emotes?.length ?? 0, max, canAdd, fit);
  const slots = emoteSlots(emotes ?? [], max, canAdd, rows);
  const viewed = emotes?.find((e) => e.id === viewing) ?? null;
  const hasAdd = slots.some((slot) => slot.kind === 'add');
  const add = emotes?.length ?? 0;
  const addRow = Math.floor(add / EMOTE_COLUMNS) + 1;
  const addColumn = add % EMOTE_COLUMNS;
  const noPlace = !hasAdd || viewed !== null;
  if (noPlace && told.plus) setTold(plusGone(told));
  const lines = linesOf(told);
  const noticed = noPlace || lines.length > 0;
  const [front] = told.notices;
  useLayoutEffect(() => {
    placeless.current = noPlace;
  });
  const failedWords = quiet === failedId ? failed?.error : '';
  const error = (told.plus ?? lines[lines.length - 1])?.line ?? '';
  const why = uploading && !failed ? '' : error || failedWords;

  return (
    <section id="manage-emotes" className="flex flex-col gap-3">
      <input
        ref={fileRef}
        id="emote-file"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void pick(file);
        }}
      />
      <p id="emote-error" aria-live={noticed ? undefined : 'polite'} className="sr-only">
        {hushed ? '' : error}
      </p>
      <ul ref={gridRef} id="emote-grid" aria-label="emotes" aria-busy={emotes === null || uploading} className="group/grid relative grid w-full grid-cols-5 gap-2.5">
        {slots.map((slot, i) => {
          if (slot.kind === 'emote') {
            const emote = slot.emote;
            const on = emote.id === viewing;
            return (
              <li key={emote.id} className="min-w-0">
                <button
                  type="button"
                  data-emote-slot="emote"
                  data-emote={emote.name}
                  data-emote-id={emote.id}
                  aria-label={`:${emote.name}:`}
                  aria-pressed={on}
                  aria-haspopup="dialog"
                  onClick={() => {
                    setTold((now) => ({ ...now, plus: null }));
                    setRenaming(null);
                    setViewing(emote.id);
                  }}
                  className={cn(
                    SLOT,
                    PRESS,
                    'group/tile relative bg-backgroundSecondary hover:border-primaryBlue focus-visible:border-primaryBlue',
                    on ? 'border-primaryBlue' : 'border-primaryStroke'
                  )}
                >
                  <span className="absolute inset-[min(0.5rem,(100%_+_2.02px)/12)] flex items-center justify-center">
                    <PlainPicture src={emoteSrc(emote.id)} forAnyone={false} draggable={false} loading="lazy" decoding="async" className="h-auto max-h-full w-auto max-w-full rounded-emote" />
                  </span>
                  <span
                    aria-hidden
                    data-emote-name={emote.name}
                    className={cn(
                      NAME_BAR,
                      on
                        ? 'border-primaryBlue text-textPrimary opacity-100'
                        : 'border-primaryStroke text-textSecondary group-hover/tile:border-primaryBlue group-hover/tile:text-textPrimary group-focus-visible/tile:border-primaryBlue group-focus-visible/tile:text-textPrimary'
                    )}
                  >
                    <span className="min-w-0 truncate">:{emote.name}:</span>
                  </span>
                </button>
              </li>
            );
          }
          if (slot.kind === 'add') {
            return (
              <li key="add" className="min-w-0">
                <UploadProgress
                  kind="ring"
                  round="card"
                  thin
                  state={up.state}
                  onRetry={() => fileRef.current?.click()}
                  previewClassName="inset-[var(--edge)] h-[-webkit-fill-available] max-h-[calc(100%_-_2*var(--edge)_+_0.04px)] w-[-webkit-fill-available] max-w-[calc(100%_-_2*var(--edge)_+_0.04px)] rounded-emote [--edge:calc(1px_+_min(0.5rem,(100%_+_0.02px)/12))]"
                  className="w-full"
                >
                  <Tooltip content={uploading ? null : error || 'add emote'} className={cn(error && 'text-decrease')}>
                    <button
                      type="button"
                      id="emote-add"
                      data-emote-slot={uploading ? 'uploading' : 'add'}
                      aria-label={uploading ? 'uploading the emote' : error ? `add emote: ${error}` : 'add emote'}
                      aria-disabled={uploading}
                      onClick={() => {
                        if (!uploading) fileRef.current?.click();
                      }}
                      className={cn(
                        SLOT,
                        PRESS,
                        error
                          ? 'border-decrease text-decrease'
                          : uploading
                            ? 'border-primaryStroke text-textTertiary'
                            : 'border-primaryStroke text-textTertiary hover:border-primaryBlue hover:text-primaryBlue focus-visible:border-primaryBlue focus-visible:text-primaryBlue'
                      )}
                    >
                      <RiAddLine aria-hidden size={22} />
                    </button>
                  </Tooltip>
                </UploadProgress>
              </li>
            );
          }
          return (
            <li key={`empty-${i}`} aria-hidden data-emote-slot="empty" className="min-w-0">
              <span className={cn(SLOT, 'border-primaryStroke/50')} />
            </li>
          );
        })}
        {hasAdd && why && !lines.some((one) => one.unseen) && <AddWhy key={why} words={why} row={addRow} rows={rows} column={addColumn} />}
      </ul>
      {viewed && (
        <EmoteView
          emote={viewed}
          emotes={emotes ?? []}
          manage={manage}
          renaming={renaming?.id === viewed.id ? renaming.name : null}
          onRename={(name) => setRenaming(name === null ? null : { id: viewed.id, name })}
          onSave={(name) => {
            const wrong = nameFault(name, emotes ?? [], viewed.id);
            if (wrong) {
              fails(plain(viewed.id, wrong));
              return;
            }
            setRenaming(null);
            if (name !== viewed.name) void act(viewed.id, () => presses.renameEmote(server, viewed.id, name, viewed.name), 'saved', 'emote name', `rename emote ${viewed.name}`, `emote ${viewed.name} not renamed`);
          }}
          onDelete={() => setDeleting(viewed)}
          onClose={() => closeView(viewed.id)}
        />
      )}
      {front && front.about !== UPLOAD && <TextNotice id="emote-error-dialog" key={front.id} text={front.notice} short={front.about === LIST} onClose={closeNotice} />}
      {front?.about === UPLOAD && <TextNotice id="emote-upload-error-dialog" key={front.id} text={front.notice} onClose={closeNotice} />}
      {deleting && (
        <ConfirmDialog
          id="emote-delete-confirm"
          title={`delete :${deleting.name}:?`}
          heroIcon={RiDeleteBinLine}
          heroDanger
          message="old lines show :name:, reactions go."
          yes="delete"
          onYes={() => {
            const emote = deleting;
            setDeleting(null);
            setViewing(null);
            setRenaming(null);
            void act(emote.id, () => presses.deleteEmote(server, emote.id, emote.name), 'deleted', 'emote', `delete emote ${emote.name}`, `emote ${emote.name} not deleted`);
          }}
          onNo={() => setDeleting(null)}
        />
      )}
    </section>
  );
}

function EmoteView({
  emote,
  emotes,
  manage,
  renaming,
  onRename,
  onSave,
  onDelete,
  onClose
}: {
  emote: GroupEmote;
  emotes: readonly GroupEmote[];
  manage: boolean;
  renaming: string | null;
  onRename: (name: string | null) => void;
  onSave: (name: string) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedBackdrop = useRef(false);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });
  const editing = renaming !== null;
  const bad = editing && nameFault(renaming, emotes, emote.id) !== null;
  const saveRef = useSaveShortcut({
    dirty: editing && renaming !== emote.name,
    enabled: editing,
    press: false,
    save: () => (renaming !== null ? onSave(renaming) : undefined)
  });

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    dialog.focus();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  const close = () => dialogRef.current?.close();
  useSheetBack(close);

  return (
    <dialog
      ref={dialogRef}
      id="emote-view"
      data-sheet=""
      data-emote={emote.name}
      aria-label={`:${emote.name}:`}
      tabIndex={-1}
      onPointerDown={(e: PointerEvent<HTMLDialogElement>) => {
        pressedBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e: MouseEvent<HTMLDialogElement>) => {
        if (pressedBackdrop.current && e.target === e.currentTarget) close();
      }}
      onCancel={(e) => e.stopPropagation()}
      onClose={(e) => {
        e.stopPropagation();
        onCloseRef.current();
      }}
      className={cn(
        'm-auto w-[340px] max-w-[calc(100vw-3rem)] flex-col items-center gap-3 border border-primaryStroke bg-backgroundSecondary p-6 text-center text-base text-textPrimary outline-none backdrop:bg-black/60 open:flex md:rounded-panel',
        SHEET_DIALOG,
        'max-md:h-[min(600px,90dvh)]'
      )}
    >
      <SheetGrab onDismiss={close} className="self-stretch" />
      <button
        id="emote-view-close"
        type="button"
        aria-label="close"
        onClick={close}
        className={cn(TOOL, 'absolute right-3.5 top-3.5 outline-none focus-visible:border-primaryBlue focus-visible:text-textPrimary', SHEET_CLOSE)}
      >
        <RiCloseLine size={14} aria-hidden />
      </button>
      <div className="flex items-center justify-center max-md:min-h-0 max-md:flex-1 max-md:py-8">
        <span id="emote-view-picture" className="flex h-64 w-64 shrink-0 items-center justify-center overflow-hidden rounded-card bg-backgroundTertiary">
          <EmotePicture key={emote.id} id={emote.id} />
        </span>
      </div>
      <div className="flex w-full flex-col items-center gap-3">
        <div id="emote-view-name" className="grid min-h-9 w-full place-items-center max-md:min-h-11">
          <span
            id="emote-view-code"
            aria-hidden={editing || undefined}
            className={cn('line-clamp-2 text-lg font-semibold leading-7 [grid-area:1/1] [overflow-wrap:anywhere]', editing && 'invisible')}
          >
            :{emote.name}:
          </span>
          {editing && (
            <form
              id="emote-rename-form"
              className="flex w-full items-center gap-2 [grid-area:1/1]"
              onSubmit={(e) => {
                e.preventDefault();
                onSave(renaming);
              }}
            >
              <label htmlFor={`emote-rename-${emote.id}`} className="sr-only">
                new name for :{emote.name}:
              </label>
              <input
                id={`emote-rename-${emote.id}`}
                value={renaming}
                onChange={(e) => onRename(cleanEmoteName(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && !shouldIgnore(e.nativeEvent)) {
                    e.preventDefault();
                    e.stopPropagation();
                    onRename(null);
                  }
                }}
                placeholder="name"
                maxLength={32}
                autoComplete="off"
                spellCheck={false}
                autoFocus
                aria-invalid={bad || undefined}
                className={cn(INPUT, 'h-9 min-w-0 flex-1 max-md:h-11', bad && 'border-decrease focus:border-decrease')}
              />
              <Button ref={saveRef} id="emote-rename-save" type="submit" size="sm" variant="outline" className="h-9 max-md:h-11">
                save
              </Button>
              <Button id="emote-rename-cancel" size="sm" className="h-9 max-md:h-11" onClick={() => onRename(null)}>
                cancel
              </Button>
            </form>
          )}
        </div>
        <span id="emote-view-by" className="text-xs text-textTertiary">
          {emote.by ? `by ${emote.by}` : 'by a gone account'}
        </span>
        {manage && (
          <div className="flex items-center justify-center gap-3">
            <Button id="emote-view-rename" size="sm" className="gap-1.5" data-emote-rename={emote.name} disabled={editing} onClick={() => onRename(emote.name)}>
              <RiPencilLine aria-hidden size={14} />
              rename
            </Button>
            <Button id="emote-view-delete" size="sm" variant="outline-danger" className="gap-1.5" data-emote-delete={emote.name} onClick={onDelete}>
              <RiDeleteBinLine aria-hidden size={14} />
              delete
            </Button>
          </div>
        )}
      </div>
    </dialog>
  );
}
