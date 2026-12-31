import { RiAddLine, RiCloseLine, RiDeleteBinLine, RiPencilLine } from '@remixicon/react';
import { type MouseEvent, type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { useCut } from '@/app/profile/PhoneBio';
import { api, inTime, messageOf } from '@/infra/api';
import { cropNamedPicture } from '@/infra/atoms/crop-atoms';
import { presses } from '@/infra/atoms/group-presses';
import { EMOTE_COLUMNS, EMOTE_NAME, EMOTE_NAME_RULE, emoteRows, emoteSlots, emoteSrc, type GroupEmote, loadMyEmotes, MAX_EMOTES, rowsThatFit } from '@/infra/emotes';
import { EMOTE_PICTURE } from '@/infra/picture';
import { shouldIgnore } from '@/infra/save-shortcut';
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
  'absolute inset-x-0 bottom-0 flex h-6 items-center justify-center rounded-b-[inherit] border-t bg-backgroundTertiary px-1.5 text-[11px] font-semibold opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/tile:opacity-100 group-focus-visible/tile:opacity-100 [@media(hover:none)]:opacity-100 max-md:opacity-100';

function AddWhy({ words, row, rows, column }: { words: string; row: number; rows: number; column: number }) {
  const label = useRef<HTMLSpanElement>(null);
  const [line, setLine] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const cut = useCut(line, words) || open;
  const under = row >= rows;

  useEffect(() => {
    if (!open) return;
    label.current?.scrollIntoView({ block: 'nearest' });
    const away = (e: Event) => {
      if (!(e.target instanceof Node && label.current?.contains(e.target))) setOpen(false);
    };
    const close = () => setOpen(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <li
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-x-0 z-[1] hidden slim:flex [@media(hover:none)_and_(pointer:coarse)]:flex',
        'group-has-[[data-shown]]/grid:invisible',
        under ? 'top-full mt-px' : 'top-0',
        column < 2 ? 'justify-start' : column > 2 ? 'justify-end' : 'justify-center'
      )}
      style={{ gridColumn: '1 / -1', gridRow: Math.min(row + 1, rows) }}
    >
      <span
        ref={label}
        id="emote-add-why"
        onClick={() => setOpen(!open)}
        className={cn(TIP_CARD, 'min-w-0', cut && 'pointer-events-auto cursor-pointer', under && 'py-0')}
      >
        <span ref={setLine} className={cn('block', open ? '[overflow-wrap:anywhere]' : 'truncate')}>
          {words}
        </span>
      </span>
    </li>
  );
}

export function EmotesSection({ server, run }: { server: string; run: Run }) {
  const late = useLateError(run);
  const [emotes, setEmotes] = useState<GroupEmote[] | null>(null);
  const [max, setMax] = useState(MAX_EMOTES);
  const [manage, setManage] = useState(false);
  const [error, setError] = useState('');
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

  async function load() {
    try {
      const answer = await inTime(() => api.groupEmotes(server));
      setEmotes(answer.emotes);
      setMax(answer.max);
      setManage(answer.manage);
    } catch (err) {
      setError(messageOf(err));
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
        if (!gone) setError(messageOf(err));
      }
    );
    return () => {
      gone = true;
    };
  }, [server]);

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

  async function act(work: () => Promise<unknown>, doing: string, what: string) {
    const toldLate = late(doing, what);
    setError('');
    try {
      await work();
      await Promise.all([load(), loadMyEmotes()]);
    } catch (err) {
      if (!toldLate(err)) setError(messageOf(err));
    }
  }

  async function pick(file: File) {
    const list = emotes ?? [];
    setError('');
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
    const toldLate = late('added', 'emote');
    const sent = await up.run(picture, (onProgress) =>
      api.uploadEmote(server, picture, name, onProgress).catch((err: unknown) => {
        toldLate(uploadError(err));
        throw err;
      })
    );
    if (!sent) return;
    await new Promise((done) => setTimeout(done, HOLD_MS + FADE_MS));
    await act(async () => undefined, 'saved', 'emotes');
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
  const noticed = !hasAdd || viewed !== null;
  const failedWords = quiet === failedId ? failed?.error : '';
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
        {error}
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
                    setError('');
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
                  <span className="absolute inset-2 flex items-center justify-center">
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
                  previewClassName="object-contain p-2"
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
        {hasAdd && why && <AddWhy key={why} words={why} row={addRow} rows={rows} column={addColumn} />}
      </ul>
      {viewed && (
        <EmoteView
          emote={viewed}
          emotes={emotes ?? []}
          manage={manage}
          renaming={renaming?.id === viewed.id ? renaming.name : null}
          onRename={(name) => setRenaming(name === null ? null : { id: viewed.id, name })}
          onSave={(name) => {
            const fault = nameFault(name, emotes ?? [], viewed.id);
            if (fault) {
              setError(fault);
              return;
            }
            setRenaming(null);
            if (name !== viewed.name) void act(() => presses.renameEmote(server, viewed.id, name, viewed.name), 'saved', 'emote name');
          }}
          onDelete={() => setDeleting(viewed)}
          onClose={() => closeView(viewed.id)}
        />
      )}
      {noticed && <TextNotice id="emote-error-dialog" text={error} onClose={() => setError('')} />}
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
            void act(() => presses.deleteEmote(server, emote.id, emote.name), 'deleted', 'emote');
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
