import { RiArrowGoBackLine, RiArrowGoForwardLine, RiCloseLine, RiDeleteBinLine, RiDeviceLine, RiEyeLine, RiMore2Fill, RiZoomInLine, RiZoomOutLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';
import {
  type ChangeEvent,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { createPortal, flushSync } from 'react-dom';

import {
  ADD_KINDS,
  type AboutBlock,
  type AboutPage,
  BLOCKS_MAX,
  type BlockKind,
  type FileKind,
  GRID_PRESETS,
  type GridPreset,
  type Rect,
  biggest,
  blockPx,
  blockWord,
  cellAtPoint,
  cellPx,
  colsOf,
  editRows,
  firstEmpty,
  fits,
  fitsIn,
  freeAreas,
  freeRun,
  freeSpot,
  fileSrc,
  gapFor,
  isVideo,
  mostSide,
  gridded,
  hMax,
  type Occupancy,
  newId,
  occupancy,
  occupant,
  readingOrder,
  rectOf,
  starterBlock,
  startRows,
  unitPx,
  rowsToFill,
  rowWithin,
  sideOf,
  solidRows,
  spanned,
  wireBlock,
  without
} from '@/infra/about-blocks';
import { type AboutDesk, CHANGED_SINCE, type DeskWatch, draftMoved, type Unfinished } from '@/infra/about-desk';
import { asSaved, clips, drawnOf, growsHereOnly, NONE_TALLER, onlyMoves, regridded, sameLayout, sameTaller, savedHeight, split, type Taller } from '@/infra/about-fit';
import { finish, type FinishWord, finishWord, NOT_LOADED, NOT_PUBLISHED, NOT_SAVED, notPublished, notSaved, TOO_LONG, TOO_LONG_WHY } from '@/infra/about-finish';
import { EMPTY_PRESETS, PRESET_NOT_CLEARED, PRESET_NOT_SAVED, type PresetSlots, presetSnap } from '@/infra/about-presets';
import { api } from '@/infra/api';
import { carriesMedia, isFileDrag, isVideoFile, mediaFiles } from '@/infra/file-drop';
import { lastLogin } from '@/infra/login-mark';
import { MOBILE_QUERY } from '@/infra/mobile';
import { onFontArrives } from '@/infra/font-arrivals';
import { isHeic } from '@/infra/heic';
import { cropPicture, cropWanted } from '@/infra/atoms/crop-atoms';
import { rootPx, shapeAtom, textSizeAtom } from '@/infra/atoms/settings-atoms';
import { SLOW_CONTAINER_UNIT } from '@/infra/container-unit';
import { KNOWS_POPOVER } from '@/infra/popover';
import { ABOUT_PICTURE_MAX, fitPicture, type PictureSpec } from '@/infra/picture';
import { UPLOAD_FAILED, uploadBusy, useUploads } from '@/infra/upload';
import { Button, buttonClassName } from '@/shared-components/Button';
import { MenuButton, type MenuItem } from '@/shared-components/MenuButton';
import { ConfirmDialog } from '@/shared-components/ConfirmDialog';
import { NoticeDialog, TextNotice } from '@/shared-components/NoticeDialog';
import { TIP_CARD, Tooltip } from '@/shared-components/Tooltip';
import { pageIsCovered, windowOpen } from '@/shared-components/useLooseEscape';
import { cn } from '@/utils/cn';

import { GridFrame, PHONE_AT, useWidth } from './AboutGrid';
import { useAboutBar } from './AboutBar';
import { AboutPreview } from './AboutPreview';
import { AboutSettings } from './AboutSettings';
import { BlockActions } from './BlockActions';
import { BlockDock } from './BlockDock';
import { BlockModal } from './BlockModal';
import { caretToEnd } from './text-room';
import { PHONE_SEG_TOOL, SEG_TOOL, TOOL } from './tool';
import { useSteadyWidth } from './useBarShift';
import { useScreenRoom } from './useScreenRoom';
import { TYPING, useFocusAcross } from './useFocusAcross';
import { usePressGuard } from './usePressGuard';
import { useUnreadSheet } from './useUnreadSheet';
import { WholeLine } from './WholeLine';
import { BlockView, type PageMeta } from './BlockView';
import { type CellHandlers, EditorCell } from './EditorCell';
import { Refit } from './cut-words';
import { DESIGN_WIDTH } from './drawing-cost';
import { editorLimits } from './editor-room';
import { markLines } from './link-lines';
import { settleWords } from './narrow-words.ts';
import { tapOpens, whileHeld } from './gesture';
import { SplitPublish, splitSide } from './PresetParts';
import { keepFingers } from './two-fingers';
import { buzz, CellCursor, CellPicker, Dots, drawFoot, drawHoverKnock, drawKnock, Footprint, geoOf, HoverMark, MarkerLayer } from './GridParts';

type Moving = { id: string; rect: Rect; bad: boolean; keys: boolean };
type Press = { id: string; x: number; y: number; pointer: number; live: boolean; end: (commit: boolean) => void };
const ENDS = ['pointerup', 'pointercancel', 'pointerdown'] as const;
type Pick = { col: number; row: number; rect: Rect | null };
type Paint = { rect: Rect; bad: boolean };

const NO_GRAB = 'input, textarea, select, button, a, [contenteditable], [role=slider], [role=toolbar]';
const LONG_PRESS = 300;
const FREE_HOLD = 400;
const SHAKE = 8;
const FIRST_KIND = ADD_KINDS[0] ?? 'text';
const EDGE_WAIT = 200;
const EDGE_STEP = 18;
const CROP_LONG = 1600;
const NO_GRAB_SOLE = 'input, textarea, select, button, a, [role=slider], [role=toolbar]';
const TOUCH_CELL = 28;
const PAGE_SIDES_REM = 2;
const COALESCE_MS = 1000;
const FULL = `${BLOCKS_MAX} blocks at most`;
const FULL_MS = 3000;
const LOOK_MS = 250;
const OVER_PAGE = 'dialog[open]:not(#about-preview-modal), [data-drawer-open], [role="menu"], #friend-chat, #notifications-panel';
const STRIP = 'whitespace-nowrap px-1 font-code text-[0.6875rem] leading-none text-decrease';
const STRIP_OPENS =
  "relative cursor-pointer before:absolute before:-inset-x-3 before:-bottom-[2px] before:-top-[8px] after:absolute after:left-[calc(100%-0.25rem+0.4em)] after:top-0 after:content-['›']";
const WHY = `pointer-events-none absolute whitespace-nowrap ${TIP_CARD} py-0`;
const RING_ROOM = 8;
const EDGE = 64;
const CELL = '[data-block] > [role=button]';
type Newer = 'alone' | 'yours kept' | null;
const ARROWS: Record<string, [number, number]> = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] };

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function firstCell(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`#about-canvas ${CELL}`) ?? document.querySelector<HTMLElement>('#about-canvas [data-cell]');
}

type Mark = { key: string; at: number } | null;

function marked(key: string | undefined): Mark {
  return key === undefined ? null : { key, at: Date.now() };
}

function sameStep(last: Mark, now: Mark): boolean {
  return last !== null && now !== null && last.key === now.key && now.at - last.at < COALESCE_MS;
}

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const y = getComputedStyle(at).overflowY;
    if ((y === 'auto' || y === 'scroll') && at.scrollHeight > at.clientHeight) return at;
  }
  return null;
}

function edgeSpeed(y: number, top: number, bottom: number): number {
  if (y < top + EDGE) return -Math.min(EDGE, top + EDGE - y) / EDGE;
  if (y > bottom - EDGE) return Math.min(EDGE, y - (bottom - EDGE)) / EDGE;
  return 0;
}

export function AboutEditor({
  name,
  desk,
  meta,
  onClose
}: {
  name: string;
  desk: AboutDesk;
  meta: PageMeta;
  onClose: (live: AboutPage | null, draft: boolean) => void;
}) {
  const [cols, setCols] = useState(desk.latestCols.current);
  const [saved, setSaved] = useState<AboutBlock[]>(desk.latest.current);
  const [taller, setTaller] = useState<Taller>(NONE_TALLER);
  const blocks = useMemo(() => drawnOf(saved, cols, taller), [saved, cols, taller]);
  const [sel, setSel] = useState<string | null>(() => readingOrder(desk.latest.current)[0]?.id ?? null);
  const [zoom, setZoom] = useState(false);
  const zoomRef = useRef(1);
  const [preview, setPreview] = useState(false);
  const bar = useAboutBar();
  const keepNotice = bar?.compact === true;
  const [changed, setChanged] = useState(desk.changed);
  const [cut, setCut] = useState(desk.cut);
  const [publishing, setPublishing] = useState(desk.finishing);
  const [finishes, setFinishes] = useState(false);
  const [status, setStatus] = useState('');
  const [refusal, setRefusal] = useState(() => desk.unsent());
  const [heard, setHeard] = useState(0);
  const full = useRef(0);
  useEffect(() => () => window.clearTimeout(full.current), []);
  const uploads = useUploads();
  const cellUpload = (id: string) => [uploads.states[`${id}:file`], uploads.states[`${id}:bg`]].find(uploadBusy) ?? null;
  const [unsaved, setUnsaved] = useState(desk.unsaved);
  const [sending, setSending] = useState(desk.sending);
  const [refused, setRefused] = useState(desk.why);
  const [read, setRead] = useState('');
  const [shut, setShut] = useState('');
  const [trying, setTrying] = useState(false);
  const [free, setFree] = useState(false);
  const finger = usePressGuard();
  const { setFailed: failedPress, free: freePress } = finger;
  const heardOut = keepNotice && refusal !== '' && refusal === shut;
  const [asking, setAsking] = useState<number | null>(null);
  const failed = useRef(desk.unsaved);
  const differed = useRef(desk.changed);
  const wish = useRef<{ desk: AboutDesk; login: string } | null>(null);
  const [unread, setUnread] = useState('');
  const [newer, setNewer] = useState<Newer>(desk.tells ? 'yours kept' : null);
  const typing = useRef<HTMLElement | null>(null);
  const [wiping, setWiping] = useState<number | null>(null);
  const [resizing, setResizing] = useState(false);
  const [steps, setSteps] = useState({ back: desk.past.length, ahead: desk.future.length });
  const [presets, setPresets] = useState<PresetSlots>(EMPTY_PRESETS);
  const [presetError, setPresetError] = useState('');
  const { latest, latestCols } = desk;
  const mine = useRef(new Set<string>());
  const [refit, setRefit] = useState(0);
  const textSize = useAtomValue(textSizeAtom);
  const refitNow = useCallback(() => setRefit((n) => n + 1), []);
  const fitWidth = useRef(0);
  const drawing = useRef({ saved, cols, taller, blocks });
  useLayoutEffect(() => {
    drawing.current = { saved, cols, taller, blocks };
  }, [saved, cols, taller, blocks]);
  const drawn = (): AboutBlock[] => {
    const last = drawing.current;
    return last.saved === latest.current && last.cols === latestCols.current ? last.blocks : drawnOf(latest.current, latestCols.current, last.taller);
  };
  const lastKey = useRef<Mark>(null);
  const switches = useRef(0);
  const focusTo = useRef<string | null>(null);
  const reveal = useRef<string | null>(null);
  const saveNow = useRef(false);
  const placed = useRef<DeskWatch['place'] | null>(null);
  const leaves = useRef<(typed: boolean) => void>(() => undefined);
  const replaced = useRef<() => void>(() => undefined);
  const inBlock = useRef(false);
  const unfinished = useRef<(press: Unfinished) => void>(() => undefined);
  const closed = useRef(onClose);
  const busy = useRef<() => boolean>(() => false);
  const pictureFor = useRef<string | null>(null);
  const pictureInput = useRef<HTMLInputElement | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [lifted, setLifted] = useState<{ block: AboutBlock; w: number; h: number } | null>(null);
  const liftAt = useRef({ x: 0, y: 0, dx: 0, dy: 0 });
  const liftEl = useRef<HTMLDivElement | null>(null);
  const published = useRef<AboutPage | null>(null);
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null);
  const setGrid = useCallback((el: HTMLDivElement | null) => {
    gridRef.current = el;
    setGridEl(el);
  }, []);
  const width = useSteadyWidth(frame);
  const gridWidth = useWidth(gridEl);
  const screen = useScreenRoom(gridEl);
  const svgRef = useRef<HTMLDivElement | null>(null);
  const footRef = useRef<HTMLDivElement | null>(null);
  const hoverRef = useRef<HTMLDivElement | null>(null);
  const cursorRef = useRef<HTMLButtonElement | null>(null);
  const occCache = useRef<{ list: AboutBlock[]; cols: number; occ: Occupancy } | null>(null);
  const [cursorOn, setCursorOn] = useState(false);
  const keptPcols = desk.pcols;
  const [moving, setMovingState] = useState<Moving | null>(null);
  const movingRef = useRef<Moving | null>(null);
  const setMoving = useCallback((m: Moving | null) => {
    movingRef.current = m;
    setMovingState(m);
  }, []);
  const press = useRef<Press | null>(null);
  const sizing = useRef<(() => void) | null>(null);
  const late = useRef(false);
  const letGo = () => {
    sizing.current?.();
    press.current?.end(false);
    if (movingRef.current) setMoving(null);
  };
  const laid = useRef({ blocks: latest.current, cols: latestCols.current });
  const relaid = () => {
    const was = laid.current;
    laid.current = { blocks: latest.current, cols: latestCols.current };
    if (was.cols === latestCols.current && sameLayout(was.blocks, latest.current)) return;
    sizing.current?.();
    if (press.current?.live) press.current.end(false);
    const carried = movingRef.current;
    const own = (list: AboutBlock[]) => list.filter((b) => b.id === carried?.id);
    if (carried && !sameLayout(own(was.blocks), own(latest.current))) setMoving(null);
  };
  const byKey = () => {
    if (press.current || sizing.current) letGo();
  };
  useEffect(() => () => press.current?.end(false), []);
  const stray = useRef(Number.NEGATIVE_INFINITY);
  const stripDown = useRef({ x: 0, y: 0 });
  const dragged = useRef(Number.NEGATIVE_INFINITY);
  const [modal, setModal] = useState<string | null>(null);
  const modalCell = useCallback(() => (modal ? (gridRef.current?.querySelector<HTMLElement>(`[data-block="${CSS.escape(modal)}"]`) ?? null) : null), [modal]);
  const [pick, setPick] = useState<Pick | null>(null);
  const [pickKind, setPickKind] = useState<BlockKind | null>(null);
  const [paint, setPaint] = useState<Paint | null>(null);
  const painting = useRef<(() => void) | null>(null);
  const tookPress = useRef(false);
  useLayoutEffect(() => () => painting.current?.(), [keepNotice]);
  const [turned, setTurned] = useState(keepNotice);
  if (turned !== keepNotice) {
    setTurned(keepNotice);
    setStatus('');
    setPick(null);
  }
  const [home, setHome] = useState<string | null>(null);
  const [say, setSay] = useState('');
  const [pill, setPill] = useState<{ id: string; on: boolean } | null>(null);
  const pillTimer = useRef<number | null>(null);
  const [landed, setLanded] = useState<string | null>(null);
  const [born, setBorn] = useState<string | null>(null);
  const occOf = (list: AboutBlock[] = drawn(), at: number = latestCols.current): Occupancy => {
    const c = occCache.current;
    if (c && c.list === list && c.cols === at) return c.occ;
    const occ = occupancy(list, at);
    occCache.current = { list, cols: at, occ };
    return occ;
  };

  const flush = async (again = false) => {
    if (!(await desk.flush(again))) throw new Error(NOT_SAVED);
  };

  useEffect(() => {
    if (dropOn === null) return;
    const reset = () => setDropOn(null);
    window.addEventListener('drop', reset);
    window.addEventListener('dragend', reset);
    return () => {
      window.removeEventListener('drop', reset);
      window.removeEventListener('dragend', reset);
    };
  }, [dropOn]);

  const unreadFull = (s: string) => (s === FULL && latest.current.length >= BLOCKS_MAX && (keepNotice || full.current !== 0) ? s : '');

  useLayoutEffect(
    () =>
      desk.open({
        changed: () => {
          relaid();
          setSaved(desk.latest.current);
          setCols(desk.latestCols.current);
          setSteps({ back: desk.past.length, ahead: desk.future.length });
          setChanged(desk.changed);
          setCut(desk.cut);
          setUnsaved(desk.unsaved);
          setRefused(desk.why);
          if (!desk.unsaved) setRead('');
          if (desk.unsaved && !failed.current) setStatus(unreadFull);
          else if (latest.current.length < BLOCKS_MAX) setStatus((s) => (s === FULL ? '' : s));
          failed.current = desk.unsaved;
          if (differed.current && !desk.changed) setRefusal('');
          differed.current = desk.changed;
          if (wish.current?.desk === desk && !desk.unsaved && !desk.sending && !desk.finishing) {
            wish.current = null;
            if (desk.changed) setRefusal((why) => why || NOT_PUBLISHED);
            if (keepNotice) freePress();
          }
          setSending(desk.sending || desk.holdsBack());
          setPublishing(desk.finishing);
        },
        saved: () => {
          setStatus((s) => (keepNotice && s !== NOT_SAVED ? s : unreadFull(s)));
        },
        place: (id, part) => placed.current?.(id, part),
        stopped: (why) => {
          const unsent = why.startsWith(NOT_PUBLISHED);
          setRefusal(unsent ? why : '');
          setShut('');
          setStatus((s) => (!unsent ? why : keepNotice ? unreadFull(s) : ''));
        },
        landed: (page) => {
          published.current = page;
          setRefusal('');
        },
        letGo: (typed) => leaves.current(typed),
        replaced: () => replaced.current(),
        writing: () => inBlock.current,
        unfinished: (press) => unfinished.current(press),
        closed: (live, left) => closed.current(live, left),
        busy: () => busy.current()
      }),
    [desk, keepNotice, freePress]
  );
  useLayoutEffect(() => failedPress(unsaved), [failedPress, unsaved]);
  useEffect(() => desk.forgetUnsent(), [desk]);

  const apply = (next: AboutBlock[], nextCols = latestCols.current) => {
    const now = saveNow.current;
    saveNow.current = false;
    if (desk.unsaved) setStatus('');
    desk.edit(next, nextCols, now);
  };

  const record = (key?: string) => {
    const mark = marked(key);
    desk.remember(!sameStep(lastKey.current, mark));
    lastKey.current = mark;
  };

  const touch = (fn: (list: AboutBlock[]) => AboutBlock[], key?: string) => {
    const prev = latest.current;
    const next = fn(prev);
    if (next === prev) return;
    record(key);
    apply(next);
  };

  const keepSel = (list: AboutBlock[]) => {
    const kept = (id: string | null) => (list.some((b) => b.id === id) ? id : null);
    setSel((s) => kept(s) ?? list[0]?.id ?? null);
    setModal(kept);
  };
  const step = (way: 'undo' | 'redo') => {
    letGo();
    const next = desk.step(way);
    if (!next) return;
    mine.current.clear();
    lastKey.current = null;
    apply(next.blocks, next.cols);
    keepSel(next.blocks);
  };
  useLayoutEffect(() => {
    closed.current = onClose;
    busy.current = () => [modal, pick, paint, press.current, movingRef.current, sizing.current].some((held) => held !== null);
    unfinished.current = ({ login, moved }) => {
      if (desk.unsaved || desk.sending) {
        wish.current = { desk, login };
        if (keepNotice) finger.countNext();
      } else if (!moved) {
        setStatus('');
        setRefusal(NOT_PUBLISHED);
        if (keepNotice) freePress();
      }
    };
    leaves.current = (typed) => {
      letGo();
      const at = document.activeElement;
      typing.current = at instanceof HTMLElement && at.isContentEditable && at.closest('#about-block-modal') ? at : null;
      if (typed) typing.current?.blur();
    };
    replaced.current = () => {
      setAsking(null);
      setWiping(null);
      mine.current.clear();
      lastKey.current = null;
      keepSel(latest.current);
      setStatus((s) => (s === NOT_SAVED ? '' : s));
      if (desk.tells) setNewer('yours kept');
      if (wish.current === null) return;
      wish.current = null;
      setRefusal(desk.tells ? NOT_PUBLISHED : notPublished(new Error(CHANGED_SINCE)));
      if (keepNotice) freePress();
    };
  });
  useLayoutEffect(() => {
    const el = typing.current;
    typing.current = null;
    if (!el?.isConnected) return;
    el.focus({ preventScroll: true });
    caretToEnd(el);
  }, [saved]);
  const undo = () => step('undo');
  const redo = () => step('redo');
  const history = useRef({ undo, redo });
  useLayoutEffect(() => {
    history.current = { undo, redo };
  });
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k !== 'z' && k !== 'y') return;
      if (e.target instanceof Element && e.target.closest(TYPING)) return;
      e.preventDefault();
      if (k === 'y' || e.shiftKey) history.current.redo();
      else history.current.undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const grid = gridRef.current;
    const want = focusTo.current;
    focusTo.current = null;
    if (want !== null) {
      const el =
        want === ''
          ? grid?.querySelector<HTMLElement>('[data-cell]')
          : grid?.querySelector<HTMLElement>(`[data-block="${CSS.escape(want)}"] > [role=button]`);
      el?.focus();
    }
    const shown = reveal.current;
    reveal.current = null;
    if (shown !== null) grid?.querySelector(`[data-block="${CSS.escape(shown)}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  const small = width > 0 && width < PHONE_AT;
  const scaled = small;
  const { land, give } = useFocusAcross(bar, scaled, frame, (spot) => {
    const at = (where: string) => document.querySelector<HTMLElement>(`#about-canvas ${where}`);
    return (spot ? at(spot) : null) ?? (sel === null ? null : at(`[data-block="${CSS.escape(sel)}"] > [role=button]`)) ?? firstCell();
  });
  const opened = useRef(false);
  const again = useRef(false);
  useEffect(
    () => () => {
      again.current ||= opened.current;
      opened.current = false;
    },
    [keepNotice]
  );
  useEffect(() => {
    if (width === 0 || opened.current) return;
    opened.current = true;
    if (again.current) give.current();
    else land(firstCell());
  }, [width]);

  const patch = (id: string, part: Partial<AboutBlock>) => {
    if (!onlyMoves(part)) mine.current.add(id);
    const was = latest.current.find((b) => b.id === id);
    const shown = drawn().find((b) => b.id === id)?.h;
    const asked = part.h ?? (part.w === undefined ? undefined : shown);
    const h = was && shown !== undefined && asked !== undefined ? savedHeight(was, shown, asked) : asked;
    const all = h === undefined ? part : { ...part, h };
    if (h !== undefined) setTaller((now) => asSaved(now, id));
    if (was && growsHereOnly(was) && Object.entries(all).every(([key, value]) => was[key as keyof AboutBlock] === value)) {
      refitNow();
      return;
    }
    touch((list) => list.map((b) => (b.id === id ? { ...b, ...all, html: undefined } : b)), `patch:${id}:${Object.keys(part).sort().join()}`);
  };
  const settle = (b: AboutBlock, to: Rect) => {
    if (to.w !== b.w || to.h !== b.h) patch(b.id, rectOf(to));
    else if (to.col !== b.col || to.row !== b.row) patch(b.id, { col: to.col, row: to.row });
  };
  useLayoutEffect(() => {
    placed.current = patch;
  });

  const isFull = () => {
    if (latest.current.length < BLOCKS_MAX) return false;
    setStatus(FULL);
    window.clearTimeout(full.current);
    full.current = window.setTimeout(() => {
      full.current = 0;
      if (!keepNotice) setStatus((s) => (s === FULL ? '' : s));
    }, FULL_MS);
    return true;
  };
  const addAt = (kind: BlockKind, rect: Rect): AboutBlock | null => {
    if (isFull()) return null;
    if (!fits(drawn(), rect, latestCols.current)) return null;
    const block = { ...starterBlock(kind, latestCols.current), ...rectOf(rect) };
    mine.current.add(block.id);
    touch((list) => [...list, block]);
    setSel(block.id);
    setBorn(block.id);
    reveal.current = block.id;
    return block;
  };
  const copy = (id: string) => {
    const src = blocks.find((b) => b.id === id);
    if (!src || isFull()) return;
    const spot = freeSpot(blocks, src.w, src.h, cols, src.row);
    if (!fits(blocks, spot, cols)) return;
    const h = saved.find((b) => b.id === id)?.h ?? src.h;
    const twin = { ...src, ...spot, h, id: newId() };
    touch((list) => [...list, twin]);
    setSel(twin.id);
    setBorn(twin.id);
    reveal.current = twin.id;
  };
  const remove = (id: string) => {
    letGo();
    const order = readingOrder(blocks);
    const at = order.findIndex((b) => b.id === id);
    const next = order[at + 1]?.id ?? order[at - 1]?.id ?? null;
    touch((list) => without(list, id));
    setSel(next);
    focusTo.current = next ?? '';
  };
  const trash = (id: string) => {
    letGo();
    touch((list) => without(list, id));
    setSel(null);
    focusTo.current = '';
  };
  const dropUploads = () => {
    desk.dropUploads();
    Object.keys(uploads.states).forEach(uploads.clear);
  };
  const discard = async (wanted: () => boolean) => {
    const { turns } = desk;
    setUnread('');
    const now = await desk.readLive(true).catch(() => null);
    if (!wanted()) return false;
    if (desk.turns !== turns) return true;
    if (!now) {
      setUnread(NOT_LOADED);
      return false;
    }
    if (desk.givesWayTo(now)) {
      setNewer((kind) => kind ?? 'alone');
      return true;
    }
    letGo();
    dropUploads();
    mine.current.clear();
    const { page } = now;
    published.current = page;
    const back = gridded(page.blocks, page.cols).map((b) => ({ ...b }));
    record();
    if (desk.unsaved) setStatus('');
    setRefusal('');
    wish.current = null;
    desk.edit(back, colsOf(page.cols), true, now);
    keepSel(back);
    return true;
  };
  const keep = () => {
    setUnread('');
    setAsking(null);
  };
  const pickDensity = (p: GridPreset) => {
    const to = GRID_PRESETS[p];
    const from = latestCols.current;
    if (to === from) return;
    letGo();
    switches.current += 1;
    record(`density:${switches.current}`);
    apply(regridded(latest.current, from, to), to);
    if (sel) reveal.current = sel;
  };
  const removeAll = () => {
    if (latest.current.length === 0) return;
    letGo();
    saveNow.current = true;
    record();
    apply([]);
    setSel(null);
  };
  const loadPreset = (i: number) => {
    const slot = presets[i];
    if (!slot) return;
    letGo();
    const next = presetSnap(slot);
    dropUploads();
    mine.current.clear();
    saveNow.current = true;
    record();
    apply(next.blocks, next.cols);
    keepSel(next.blocks);
  };
  const savePreset = (i: number) => {
    const blocks = latest.current.map(wireBlock);
    const { current } = latestCols;
    desk
      .asOwner(() => api.saveAboutPreset(name, i + 1, blocks, current, keptPcols))
      .then(setPresets)
      .catch(() => setPresetError(PRESET_NOT_SAVED));
  };
  const clearPreset = (i: number) => {
    desk
      .asOwner(() => api.clearAboutPreset(name, i + 1))
      .then(setPresets)
      .catch(() => setPresetError(PRESET_NOT_CLEARED));
  };
  useEffect(() => {
    let on = true;
    api
      .aboutPresets(name)
      .then((slots) => {
        if (on) setPresets(slots);
      })
      .catch(() => undefined);
    return () => {
      on = false;
    };
  }, [name]);
  const inUse = () => busy.current() || pageIsCovered() || !!document.querySelector('dialog[open], [role="menu"]') || !!document.activeElement?.matches(TYPING);
  const waiting = useRef<() => boolean>(() => false);
  useLayoutEffect(() => {
    waiting.current = () => busy.current() || !!document.querySelector(OVER_PAGE) || !!document.activeElement?.matches(TYPING);
  });
  const showBlamed = () => {
    const id = desk.blamed;
    const cell = id !== null && latest.current.some((b) => b.id === id) && cells().find((el) => el.parentElement?.dataset.block === id)?.parentElement;
    if (!cell || inUse()) return;
    flushSync(() => setSel(id));
    const strip = document.querySelector('#about-too-long, #about-not-published, #about-not-saved')?.parentElement?.offsetHeight ?? 0;
    cell.style.scrollMarginBlock = `${RING_ROOM + strip}px ${RING_ROOM + (document.getElementById('about-block-dock')?.offsetHeight ?? 0)}px`;
    cell.scrollIntoView({ block: 'nearest' });
    cell.style.scrollMarginBlock = '';
  };
  const retry = () => {
    if (desk.finishing) return;
    if (wish.current?.desk === desk && wish.current.login === lastLogin()) {
      void done('publish', true);
      return;
    }
    if (sending) return;
    setStatus('');
    setRead('');
    setTrying(true);
    void flush()
      .catch(showBlamed)
      .finally(() => setTrying(false));
  };

  const word = finishWord(changed);
  const pressedOn = useRef<{ word: FinishWord; keys: boolean } | null>(null);
  const heldOn = useRef<FinishWord | null>(null);
  const done = async (meant: FinishWord, again = false) => {
    if (desk.finishing || (unsaved && !again)) return;
    const goes = meant === 'publish' && desk.changed;
    const login = lastLogin();
    const { turns } = desk;
    wish.current = null;
    if (!heardOut) setRefusal('');
    if (again) {
      setStatus('');
      setRead('');
    }
    setTrying(true);
    desk.finish(goes);
    setFinishes(again);
    let moved = false;
    const out = await finish({
      meant,
      again,
      uploads: () =>
        desk.settled().catch(() => {
          throw new Error(UPLOAD_FAILED);
        }),
      flush: async (asked) => {
        if (desk.unsaved && !again) throw new Error(NOT_SAVED);
        await flush(asked);
      },
      changed: () => desk.changed,
      publish: async () => {
        const page = await desk
          .goLive((screen, turn, timeoutMs) => api.publishAbout(name, screen.blocks.map(wireBlock), screen.cols, keptPcols, turn, timeoutMs))
          .catch((err) => {
            moved = draftMoved(err);
            throw err;
          });
        published.current = page;
        return page;
      },
      live: published.current
    });
    if (out.close) {
      setTrying(false);
      desk.close(out.live, out.draft === true || desk.waits());
      return;
    }
    if (desk.turns !== turns) {
      setTrying(false);
      desk.stop(!goes ? '' : desk.tells ? NOT_PUBLISHED : notPublished(new Error(CHANGED_SINCE)));
      return;
    }
    const status = goes && desk.barred ? notPublished(desk.barred) : out.status;
    desk.stop(status, goes && (status === NOT_SAVED || moved) ? { login, moved } : undefined);
    if (again && status === NOT_SAVED) showBlamed();
    setTrying(false);
  };
  const carryFile = (kind: FileKind, id: string, file: File) =>
    desk.carry(id, async (carry, dropped) => {
      const video = kind === 'video';
      const preview = video || (await isHeic(file)) ? null : file;
      if (dropped()) return null;
      const saved = await uploads.run(`${id}:file`, preview, (onProgress) =>
        carry(async (seen) =>
{
          const fitted = video ? file : await fitPicture(file, ABOUT_PICTURE_MAX);
          return desk.asOwner(() =>
            api.saveAboutFile(name, kind, fitted, (sent) => {
              seen();
              onProgress(sent);
            })
          );
        })
      );
      return saved && { file: saved.id, video };
    });
  const pickPicture = (id: string) => {
    setSel(id);
    pictureFor.current = id;
    pictureInput.current?.click();
  };
  const placePicture = (id: string, file: File) => carryFile('image', id, file);
  const placeVideo = (id: string, file: File) => carryFile('video', id, file);
  const placeMedia = (id: string, file: File) => (isVideoFile(file) ? placeVideo(id, file) : placePicture(id, file));
  const onPicture = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const id = pictureFor.current;
    pictureFor.current = null;
    if (!file || id === null) return;
    if (isVideoFile(file)) await placeVideo(id, file);
    else await cropAndPlace(id, file);
  };
  const cropSpec = (b: AboutBlock): PictureSpec => {
    const at = latestCols.current;
    const aspect = (unitPx(at) * b.w - gapFor(at)) / (unitPx(at) * b.h - gapFor(at));
    const size =
      aspect >= 1
        ? { width: CROP_LONG, height: Math.max(1, Math.round(CROP_LONG / aspect)) }
        : { width: Math.max(1, Math.round(CROP_LONG * aspect)), height: CROP_LONG };
    return { title: 'this picture', size, qualities: [0.9, 0.8, 0.7], max: ABOUT_PICTURE_MAX, animates: true };
  };
  const cropAndPlace = async (id: string, file: File) => {
    const b = latest.current.find((x) => x.id === id);
    if (!b) return;
    const cut = await cropPicture(file, cropSpec(b));
    if (!cut) return;
    await placePicture(id, cut instanceof File ? cut : new File([cut], 'picture', { type: cut.type }));
  };
  const changePicture = async (id: string) => {
    const b = latest.current.find((x) => x.id === id);
    if (!b) return;
    setSel(id);
    if (b.file === 0 || isVideo(b)) {
      pickPicture(id);
      return;
    }
    const wanted = cropWanted();
    try {
      const res = await fetch(fileSrc(name, b.file));
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      if (!wanted()) return;
      await cropAndPlace(id, new File([blob], 'picture', { type: blob.type }));
    } catch {
      pickPicture(id);
    }
  };
  const pictureAt = (target: EventTarget | null) =>
    target instanceof Element ? (target.closest<HTMLElement>('[data-block][data-kind="image"]')?.dataset.block ?? null) : null;
  const pictureDrop = {
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      const id = carriesMedia(e.dataTransfer) ? pictureAt(e.target) : null;
      e.dataTransfer.dropEffect = id ? 'copy' : 'none';
      setDropOn(id);
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDropOn(null);
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      setDropOn(null);
      const id = pictureAt(e.target);
      const [file] = mediaFiles([...e.dataTransfer.files]);
      if (!id || !file) return;
      setSel(id);
      void placeMedia(id, file);
    }
  };

  const scale = !scaled ? 1 : zoom ? Math.max(1, TOUCH_CELL / cellPx(DESIGN_WIDTH, cols)) : width > 0 ? Math.min(1, width / DESIGN_WIDTH) : 1;
  useLayoutEffect(() => {
    zoomRef.current = scale;
  }, [scale]);

  useEffect(() => {
    if (!landed) return;
    const t = window.setTimeout(() => setLanded(null), 200);
    return () => window.clearTimeout(t);
  }, [landed]);
  useEffect(() => {
    if (!born) return;
    const t = window.setTimeout(() => setBorn(null), 250);
    return () => window.clearTimeout(t);
  }, [born]);
  useEffect(
    () => () => {
      if (pillTimer.current !== null) window.clearTimeout(pillTimer.current);
    },
    []
  );

  const pitchOf = (width: number) => {
    const at = latestCols.current;
    return cellPx(width, at) + gapFor(at);
  };
  const pitch = () => {
    const g = gridRef.current;
    const s = zoomRef.current;
    return g ? pitchOf(g.getBoundingClientRect().width / s) * s : unitPx(latestCols.current);
  };
  const cellAt = (x: number, y: number) => {
    const g = gridRef.current?.getBoundingClientRect();
    if (!g) return null;
    const at = latestCols.current;
    const s = zoomRef.current;
    return cellAtPoint((x - g.left) / s, (y - g.top) / s, pitchOf(g.width / s), at, rowsRef.current);
  };

  const drawnWidth = scaled ? DESIGN_WIDTH : gridWidth;
  const gapSeen = gapFor(cols) * scale;
  const pitchSeen = cellPx(drawnWidth, cols) * scale + gapSeen;
  const fillNow = drawnWidth > 0 ? rowsToFill(screen.room, pitchSeen, gapSeen) : 0;
  const hintHeight = Math.max(1, Math.round((screen.seen + gapSeen) / 2 / pitchSeen)) * pitchSeen * 2 - gapSeen;
  const still = Boolean(moving || paint || pick || resizing || lifted || modal);
  const [filled, setFilled] = useState({ cols, rows: fillNow });
  if (filled.cols !== cols || (!still && filled.rows !== fillNow)) setFilled({ cols, rows: fillNow });
  const fill = filled.rows;
  const rows = editRows(blocks, cols, fill);
  const fills = fill >= rows && !(scaled && blocks.length > 0);
  const rowsRef = useRef(rows);
  const base = solidRows(blocks, fill);
  const pickRect = pick ? (pick.rect ?? freeRun(blocks, pick.col, pick.row, cols, pickKind ? startRows(pickKind, cols) : 1)) : null;
  const foot = moving ? { rect: moving.rect, bad: moving.bad } : paint ? paint : pickRect ? { rect: pickRect, bad: false } : null;
  const skip = moving && !moving.keys ? moving.id : undefined;
  const occ = useMemo(() => occupancy(blocks, cols), [blocks, cols]);
  const areas = useMemo(() => (scaled ? freeAreas(occ, rows) : []), [occ, rows, scaled]);
  const limits = useMemo(() => editorLimits(blocks, cols, scaled), [blocks, cols, scaled]);
  useLayoutEffect(() => {
    occCache.current = { list: blocks, cols, occ };
  }, [blocks, cols, occ]);
  const homeAt = (() => {
    const [c = 0, r = 0] = (home ?? '').split(':').map(Number);
    if (c >= 1 && c <= cols && r >= 1 && r <= rows && occupant(occ, c, r, skip) === null) return { col: c, row: r };
    return firstEmpty(occ, rows, skip);
  })();
  const geo = geoOf(scaled && gridWidth > 0 ? DESIGN_WIDTH : gridWidth, cols, rows);
  const geoRef = useRef(geo);
  useLayoutEffect(() => {
    rowsRef.current = rows;
    geoRef.current = geo;
  });

  const focusAt = (col: number, row: number) => {
    const g = gridRef.current;
    if (!g || col < 1 || col > cols || row < 1 || row > rows) return;
    const id = occupant(occOf(), col, row);
    if (id) {
      g.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"] > [role=button]`)?.focus();
      return;
    }
    flushSync(() => setHome(`${col}:${row}`));
    cursorRef.current?.focus();
  };
  const stepFrom = (r: Rect, key: string): boolean => {
    const d = ARROWS[key];
    if (!d) return false;
    const [dx, dy] = d;
    focusAt(dx > 0 ? r.col + r.w : dx < 0 ? r.col - 1 : r.col, dy > 0 ? r.row + r.h : dy < 0 ? r.row - 1 : r.row);
    return true;
  };

  const openPick = (col: number, row: number, rect: Rect | null) => {
    if (isFull()) return;
    setSel(null);
    setPickKind(null);
    setPick({ col, row, rect });
  };
  const closePick = (back: boolean) => {
    const p = pick;
    setPick(null);
    setPickKind(null);
    if (back && p) focusAt(p.col, p.row);
  };
  const choose = (kind: BlockKind) => {
    const p = pick;
    if (!p) return;
    setPick(null);
    setPickKind(null);
    if (isFull()) return;
    const rect = p.rect ?? freeRun(drawn(), p.col, p.row, latestCols.current, startRows(kind, latestCols.current));
    if (!rect) return;
    const block = addAt(kind, rect);
    if (block) focusTo.current = block.id;
    if (block && kind === 'image') pickPicture(block.id);
  };

  const onCellDown = (e: PointerEvent<HTMLElement>, col: number, row: number) => {
    if (press.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const pointer = e.pointerId;
    const touchy = e.pointerType === 'touch';
    let rect: Rect = { col, row, w: 1, h: 1 };
    let painted = false;
    const onMove = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointer || touchy) return;
      const at = cellAt(ev.clientX, ev.clientY);
      if (!at || (!painted && at.col === col && at.row === row)) return;
      const now = latestCols.current;
      const next = { col: Math.min(at.col, col), row: Math.min(at.row, row), w: Math.abs(at.col - col) + 1, h: Math.min(hMax(now), Math.abs(at.row - row) + 1) };
      if (painted && next.col === rect.col && next.row === rect.row && next.w === rect.w && next.h === rect.h) return;
      painted = true;
      rect = next;
      setPaint({ rect, bad: !fitsIn(occOf(), rect) });
    };
    const off = () => {
      painting.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      setPaint(null);
    };
    const done = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      off();
      if (ev.type !== 'pointerup') return;
      if (!painted) openPick(col, row, null);
      else if (fitsIn(occOf(), rect)) openPick(rect.col, rect.row, rect);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
    painting.current = off;
  };
  const pageScroll = () => {
    const fit = gridRef.current?.closest<HTMLElement>('#about-fit') ?? null;
    const page = fit && scrollerOf(fit);
    const box = page?.getBoundingClientRect();
    return {
      at: () => page?.scrollTop ?? window.scrollY,
      top: Math.max(0, box?.top ?? 0),
      bottom: Math.min(window.innerHeight, box?.bottom ?? window.innerHeight),
      by: (dx: number, dy: number) => {
        if (dx !== 0) fit?.scrollBy({ left: dx, behavior: 'instant' });
        if (dy !== 0) (page ?? window).scrollBy({ top: dy, behavior: 'instant' });
      }
    };
  };
  const onDotDown = (e: PointerEvent<HTMLElement>, col: number, row: number) => {
    if (press.current || !e.isPrimary) return;
    painting.current?.();
    tookPress.current = false;
    const pointer = e.pointerId;
    const from = { x: e.clientX, y: e.clientY };
    const pressedAt = e.timeStamp;
    let at = from;
    let rect: Rect | null = null;
    let frame = 0;
    const reach = () => {
      const to = cellAt(at.x, at.y);
      if (!to) return;
      const next = spanned({ col, row }, to, hMax(latestCols.current));
      if (rect && next.col === rect.col && next.row === rect.row && next.w === rect.w && next.h === rect.h) return;
      rect = next;
      buzz();
      setPaint({ rect, bad: !fitsIn(occOf(), rect) });
    };
    const followEdge = () => {
      const page = pageScroll();
      const outward = (speed: number, moved: number) => (speed * moved > 0 && Math.abs(moved) > SHAKE ? speed * EDGE_STEP : 0);
      let since: number | null = null;
      const tick = (now: number) => {
        frame = window.requestAnimationFrame(tick);
        const dy = outward(edgeSpeed(at.y, page.top, page.bottom), at.y - from.y);
        const dx = zoom ? outward(edgeSpeed(at.x, 0, window.innerWidth), at.x - from.x) : 0;
        if (dx === 0 && dy === 0) {
          since = null;
          return;
        }
        since ??= now;
        if (now - since < EDGE_WAIT) return;
        page.by(dx, dy);
        reach();
      };
      frame = window.requestAnimationFrame(tick);
    };
    const moveTo = (ev: globalThis.PointerEvent) => {
      at = { x: ev.clientX, y: ev.clientY };
      if (!rect && Math.hypot(at.x - from.x, at.y - from.y) <= SHAKE) return;
      window.clearTimeout(hold);
      reach();
    };
    const light = () => {
      const run = freeRun(drawn(), col, row, latestCols.current, startRows(FIRST_KIND, latestCols.current));
      if (!run) return;
      setPaint({ rect: run, bad: false });
      buzz();
    };
    const hold = window.setTimeout(light, FREE_HOLD);
    const onMove = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      moveTo(ev);
      if (rect && frame === 0) followEdge();
    };
    const onTouch = (ev: TouchEvent) => {
      if (ev.touches.length === 1 && ev.cancelable) ev.preventDefault();
    };
    const noMenu = (ev: Event) => ev.preventDefault();
    const off = () => {
      painting.current = null;
      tookPress.current = true;
      window.clearTimeout(hold);
      window.cancelAnimationFrame(frame);
      letsGo();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
      window.removeEventListener('touchmove', onTouch);
      window.removeEventListener('contextmenu', noMenu);
      setPaint(null);
    };
    const done = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      if (ev.type === 'pointerup') moveTo(ev);
      off();
      stray.current = ev.timeStamp;
      if (ev.type !== 'pointerup') return;
      if (rect) {
        if (fitsIn(occOf(), rect)) openPick(rect.col, rect.row, rect);
      } else if (ev.timeStamp - pressedAt >= FREE_HOLD) {
        openPick(col, row, null);
        setPickKind(FIRST_KIND);
      } else {
        tookPress.current = false;
        setSel(null);
      }
    };
    const letsGo = whileHeld(pointer, off);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', done);
    window.addEventListener('pointercancel', done);
    window.addEventListener('touchmove', onTouch, { passive: false });
    window.addEventListener('contextmenu', noMenu);
    painting.current = off;
  };
  const onCellKey = (e: KeyboardEvent<HTMLButtonElement>, col: number, row: number) => {
    if (stepFrom({ col, row, w: 1, h: 1 }, e.key)) {
      e.preventDefault();
      return;
    }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    openPick(col, row, null);
  };

  const hoverAt = useRef<{ x: number; y: number; target: EventTarget | null } | null>(null);
  const hoverFrame = useRef(0);
  const hoverOff = useRef(true);
  const hideHover = () => {
    hoverAt.current = null;
    const el = hoverRef.current;
    if (el && el.dataset.on !== undefined) delete el.dataset.on;
    const g = gridRef.current;
    if (g && g.style.cursor) g.style.cursor = '';
    drawHoverKnock(svgRef.current, null, geoRef.current);
  };
  const drawHover = () => {
    hoverFrame.current = 0;
    const at = hoverAt.current;
    const g = gridRef.current;
    const el = hoverRef.current;
    if (!at || !g || !el) return;
    if (hoverOff.current || press.current || (at.target instanceof Element && at.target.closest('[data-block], #about-cell-actions'))) {
      hideHover();
      return;
    }
    const box = g.getBoundingClientRect();
    const s = zoomRef.current;
    const x = (at.x - box.left) / s;
    const y = (at.y - box.top) / s;
    const geo = geoRef.current;
    if (x < 0 || y < 0 || x >= box.width / s || y >= box.height / s) {
      hideHover();
      return;
    }
    const cell = cellAtPoint(x, y, geo.pitch, geo.cols, geo.rows);
    if (occupant(occOf(), cell.col, cell.row) !== null) {
      hideHover();
      return;
    }
    el.style.transform = `translate(${(cell.col - 1) * geo.pitch}px, ${(cell.row - 1) * geo.pitch}px)`;
    if (el.dataset.on === undefined) el.dataset.on = '';
    el.dataset.cell = `${cell.col}:${cell.row}`;
    g.style.cursor = 'pointer';
    drawHoverKnock(svgRef.current, cell, geo);
  };
  const onGridMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    hoverAt.current = { x: e.clientX, y: e.clientY, target: e.target };
    if (!hoverFrame.current) hoverFrame.current = window.requestAnimationFrame(drawHover);
  };
  const onGridLeave = () => {
    if (hoverFrame.current) window.cancelAnimationFrame(hoverFrame.current);
    hoverFrame.current = 0;
    hideHover();
  };
  const freeAt = (x: number, y: number) => {
    const at = cellAt(x, y);
    return at && at.row <= rowsRef.current && occupant(occOf(), at.col, at.row) === null ? at : null;
  };
  const strayAt = (e: PointerEvent<HTMLElement>) => (scaled && e.pointerType === 'touch' ? freeAt(e.clientX, e.clientY) : null);
  const tapAt = (x: number, y: number, at: number) => {
    if (!scaled || !freeAt(x, y)) return;
    stray.current = at;
    setSel(null);
  };
  const onGridDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.target instanceof Element && e.target.closest('#about-cell-actions')) return;
    const onBlock = e.target instanceof Element && e.target.closest('[data-block]') !== null;
    if (onBlock && (!(e.target instanceof Element) || e.target.closest(NO_GRAB) || !strayAt(e))) return;
    if (onBlock) stray.current = e.timeStamp;
    const at = cellAt(e.clientX, e.clientY);
    if (!at || at.row > rowsRef.current || occupant(occOf(), at.col, at.row) !== null) return;
    if (e.pointerType === 'touch') stray.current = e.timeStamp;
    if (e.pointerType === 'mouse') {
      e.preventDefault();
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== e.currentTarget && e.currentTarget.contains(active)) active.blur();
    }
    if (scaled && e.pointerType === 'touch') onDotDown(e, at.col, at.row);
    else onCellDown(e, at.col, at.row);
  };
  const byHand = useRef({ page: pageScroll, zoomed: zoom });
  useLayoutEffect(() => {
    byHand.current = { page: pageScroll, zoomed: zoom };
  });
  const holdDots = useCallback(
    (el: HTMLElement | null) =>
      el
        ? keepFingers(el, {
            scroll: (dx, dy) => byHand.current.page().by(dx, dy),
            top: () => byHand.current.page().at(),
            zoomed: () => byHand.current.zoomed,
            endsPress: () => tookPress.current
          })
        : undefined,
    []
  );
  useEffect(
    () => () => {
      if (hoverFrame.current) window.cancelAnimationFrame(hoverFrame.current);
    },
    []
  );
  const offNow = Boolean(moving || paint || resizing || pick || lifted);
  useLayoutEffect(() => {
    hoverOff.current = offNow;
    if (offNow) hideHover();
  }, [offNow]);

  const showPill = (id: string, on: boolean) => {
    if (pillTimer.current !== null) window.clearTimeout(pillTimer.current);
    pillTimer.current = null;
    setPill({ id, on });
    if (!on) pillTimer.current = window.setTimeout(() => setPill(null), 250);
  };

  const gripKey = (e: KeyboardEvent<HTMLElement>, b: AboutBlock) => {
    const cur = movingRef.current;
    const m = cur && cur.keys && cur.id === b.id ? cur : null;
    if (!m) byKey();
    if (e.key === ' ' || e.key === 'Enter' || e.key === 'm') {
      e.preventDefault();
      e.stopPropagation();
      if (!m) {
        setMoving({ id: b.id, rect: rectOf(b), bad: false, keys: true });
        setSay(`picked up ${blockWord(b)}, column ${b.col} row ${b.row}`);
        return;
      }
      if (!fitsIn(occOf(), m.rect, b.id)) {
        setSay("can't drop here");
        return;
      }
      settle(b, m.rect);
      setMoving(null);
      setSay('dropped');
      return;
    }
    if (e.key === 'Escape' && m) {
      e.preventDefault();
      e.stopPropagation();
      setMoving(null);
      setSay('move cancelled');
      return;
    }
    const d = ARROWS[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const [dx, dy] = d;
    const from = m ? m.rect : rectOf(b);
    const next = e.shiftKey
      ? { ...from, w: clamp(from.w + dx, 1, cols - from.col + 1), h: clamp(from.h + dy, 1, Math.min(hMax(cols), rows - from.row + 1)) }
      : { ...from, col: clamp(from.col + dx, 1, cols - from.w + 1), row: rowWithin(from.row + dy, from.h, rows) };
    const word = e.shiftKey ? `${next.w}×${next.h}` : `column ${next.col} row ${next.row}`;
    if (m) {
      setMoving({ ...m, rect: next, bad: !fitsIn(occOf(), next, b.id) });
      setSay(word);
      return;
    }
    if (!fitsIn(occOf(), next, b.id)) {
      setSay("can't drop here");
      return;
    }
    if (e.shiftKey && next.w === b.w && next.h === b.h) {
      setSay(word);
      return;
    }
    patch(b.id, e.shiftKey ? { w: next.w, h: next.h } : { col: next.col, row: next.row });
    if (e.shiftKey) showPill(b.id, false);
    setSay(word);
  };
  const gripBlur = (b: AboutBlock) => {
    const m = movingRef.current;
    if (!m || !m.keys || m.id !== b.id) return;
    setMoving(null);
    if (!fitsIn(occOf(), m.rect, b.id)) {
      setSay('move cancelled');
      return;
    }
    settle(b, m.rect);
    setSay('dropped');
  };

  const afterStop = (pointer: number) => {
    const onNext = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      if (ev.type !== 'pointerdown') dragged.current = ev.timeStamp;
      for (const type of ENDS) window.removeEventListener(type, onNext, true);
    };
    for (const type of ENDS) window.addEventListener(type, onNext, true);
  };

  const startMove = (e: PointerEvent<HTMLElement>, id: string) => {
    if (press.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (strayAt(e)) return;
    stray.current = Number.NEGATIVE_INFINITY;
    const sole = scaled && e.pointerType === 'touch' && id === sel;
    if (e.target instanceof Element && e.target.closest(sole ? NO_GRAB_SOLE : NO_GRAB)) return;
    const grid = gridRef.current;
    if (!grid) return;
    const held = e.pointerType === 'touch' && !sole;
    const slow = e.pointerType !== 'touch';
    let timer: number | null = null;
    let frame = 0;
    let up = false;
    const pressedAt = e.timeStamp;
    const longEnough = (at: number) => at - pressedAt >= LONG_PRESS;
    const footAt = (): Moving | null => {
      const b = drawn().find((x) => x.id === id);
      if (!b) return null;
      const g = grid.getBoundingClientRect();
      const s = zoomRef.current;
      const pt = pitchOf(g.width / s) * s;
      const at = latestCols.current;
      const a = liftAt.current;
      const rect = {
        col: clamp(Math.round((a.x - a.dx - g.left) / pt) + 1, 1, at - b.w + 1),
        row: rowWithin(Math.round((a.y - a.dy - g.top) / pt) + 1, b.h, rowsRef.current),
        w: b.w,
        h: b.h
      };
      return { id, rect, bad: !fitsIn(occOf(), rect, id), keys: false };
    };
    const follow = () => {
      const m = footAt();
      const cur = movingRef.current;
      if (!m) return;
      if (!cur) {
        setMoving(m);
        return;
      }
      if (cur.rect.col === m.rect.col && cur.rect.row === m.rect.row && cur.bad === m.bad) return;
      if (scaled && (cur.rect.col !== m.rect.col || cur.rect.row !== m.rect.row)) buzz();
      movingRef.current = m;
      drawFoot(svgRef.current, footRef.current, geoRef.current, m);
    };
    const lift = () => {
      if (press.current !== p) return;
      const carried = movingRef.current;
      const other = carried?.keys && carried.id !== id ? drawn().find((b) => b.id === carried.id) : undefined;
      if (other) gripBlur(other);
      p.live = true;
      try {
        grid.setPointerCapture(p.pointer);
      } catch {
        return;
      }
      const block = drawn().find((b) => b.id === id);
      const cell = grid.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"]`);
      if (block && cell) {
        const r = cell.getBoundingClientRect();
        liftAt.current = { x: p.x, y: p.y, dx: p.x - r.left, dy: p.y - r.top };
        setLifted({ block, w: r.width, h: r.height });
      }
      setSel(id);
      follow();
      const scroller = scrollerOf(grid);
      const tick = () => {
        if (press.current !== p || !p.live) return;
        const box = scroller?.getBoundingClientRect();
        const speed = edgeSpeed(liftAt.current.y, Math.max(0, box?.top ?? 0), Math.min(window.innerHeight, box?.bottom ?? window.innerHeight));
        if (speed !== 0) {
          if (scroller) scroller.scrollBy(0, speed * EDGE_STEP);
          else window.scrollBy(0, speed * EDGE_STEP);
          follow();
        }
        frame = window.requestAnimationFrame(tick);
      };
      frame = window.requestAnimationFrame(tick);
    };
    const onMove = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== p.pointer) return;
      if (!p.live) {
        const far = Math.hypot(ev.clientX - p.x, ev.clientY - p.y);
        if (held) {
          if (far <= 8) return;
          if (!longEnough(ev.timeStamp)) {
            end(false, true);
            return;
          }
          if (timer !== null) window.clearTimeout(timer);
          timer = null;
          lift();
          if (!p.live) return;
        } else {
          if (far < 4) return;
          if (timer !== null) window.clearTimeout(timer);
          timer = null;
          lift();
        }
      }
      liftAt.current = { ...liftAt.current, x: ev.clientX, y: ev.clientY };
      place();
      follow();
    };
    const onUp = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== p.pointer) return;
      up = true;
      if (p.live) dragged.current = ev.timeStamp;
      end(p.live && ev.type === 'pointerup');
    };
    const onTouch = (ev: TouchEvent) => {
      if (sole && ev.touches.length > 1) {
        end(false);
        return;
      }
      if (p.live || (held && longEnough(ev.timeStamp)) || sole) ev.preventDefault();
    };
    const end = (commit: boolean, tap = up) => {
      if (press.current !== p) return;
      press.current = null;
      off();
      if (!tap) afterStop(p.pointer);
      if (timer !== null) window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
      setLifted(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('touchmove', onTouch);
      if (grid.hasPointerCapture(p.pointer)) grid.releasePointerCapture(p.pointer);
      const m = movingRef.current;
      setMoving(null);
      if (late.current) refitNow();
      if (!p.live || !m) return;
      if (!commit) {
        setSay('move cancelled');
        return;
      }
      if (m.bad) {
        setSay("can't drop here");
        return;
      }
      const b = latest.current.find((x) => x.id === id);
      if (b && (b.col !== m.rect.col || b.row !== m.rect.row)) {
        touch((list) => list.map((x) => (x.id === id ? { ...x, col: m.rect.col, row: m.rect.row } : x)));
        setLanded(id);
      }
      setSay('dropped');
    };
    const p: Press = { id, x: e.clientX, y: e.clientY, pointer: e.pointerId, live: false, end };
    press.current = p;
    const off = whileHeld(p.pointer, () => end(false));
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('touchmove', onTouch, { passive: false });
    if (held || slow) timer = window.setTimeout(lift, LONG_PRESS);
  };

  const place = () => {
    const el = liftEl.current;
    if (!el) return;
    const a = liftAt.current;
    el.style.transform = `translate(${a.x - a.dx}px, ${a.y - a.dy}px)`;
  };
  const liftRef = (el: HTMLDivElement | null) => {
    liftEl.current = el;
    if (!el) return;
    if (KNOWS_POPOVER && !el.matches(':popover-open')) {
      try {
        el.showPopover();
      } catch {
        return;
      }
    }
    place();
  };

  useLayoutEffect(() => {
    const m = movingRef.current;
    if (m && !m.keys) drawFoot(svgRef.current, footRef.current, geo, m);
  });

  useLayoutEffect(() => {
    const m = movingRef.current;
    if (!m?.keys) return;
    const bad = !fitsIn(occ, m.rect, m.id);
    if (bad !== m.bad) setMoving({ ...m, bad });
  }, [occ, setMoving]);

  useLayoutEffect(() => {
    if (!movingRef.current?.keys) return;
    setMoving(null);
    setSay('move cancelled');
  }, [width, setMoving]);

  useLayoutEffect(() => {
    late.current = Boolean(press.current);
    if (width === 0 || resizing || movingRef.current || press.current) return;
    const g = gridRef.current;
    if (!g) return;
    const trueWidth = g.getBoundingClientRect().width;
    fitWidth.current = gridWidth;
    const pt = pitchOf(trueWidth / zoomRef.current);
    const gap = gapFor(latestCols.current);
    const list = latest.current;
    const boxes = drawn().flatMap((shown, i) => {
      const b = list[i] ?? shown;
      if (b.kind === 'image') return [];
      const el = g.querySelector<HTMLElement>(`[data-block="${CSS.escape(b.id)}"] [data-fit]`);
      return el ? [{ b, el, held: shown.h > b.h }] : [];
    });
    const size = (el: HTMLElement, h: number) => {
      el.style.height = `${h * pt - gap}px`;
    };
    if (boxes.some(({ b }) => clips(b))) g.dataset.fitting = '';
    g.querySelectorAll<HTMLElement>('[data-link-words]').forEach(markLines);
    settleWords();
    for (const { b, el, held } of boxes) if (held) size(el, b.h);
    const need = new Map<string, number>();
    for (let left = boxes; left.length > 0; ) {
      const grew = left.flatMap((box) => {
        const { b, el } = box;
        const over = el.scrollHeight - el.clientHeight;
        if (over <= 1) return [];
        const now = need.get(b.id) ?? b.h;
        const h = Math.min(biggest(list, b, latestCols.current).h, now + Math.ceil(over / pt));
        return h > now ? [{ box, h }] : [];
      });
      for (const { box, h } of grew) {
        need.set(box.b.id, h);
        size(box.el, h);
      }
      left = grew.map(({ box }) => box);
    }
    for (const { el } of boxes) el.style.height = '';
    delete g.dataset.fitting;
    const fit = split(need, new Set(list.filter((b) => mine.current.has(b.id) && !growsHereOnly(b)).map((b) => b.id)));
    mine.current.clear();
    setTaller((was) => (sameTaller(was, fit.drawn) ? was : fit.drawn));
    if (fit.saved.size > 0) apply(list.map((b) => (fit.saved.has(b.id) ? { ...b, h: fit.saved.get(b.id) ?? b.h } : b)));
    if (Math.abs(trueWidth - gridWidth) < 0.5) return;
    const again = window.requestAnimationFrame(() => {
      if (Math.abs(g.getBoundingClientRect().width - trueWidth) >= 0.5) refitNow();
    });
    return () => window.cancelAnimationFrame(again);
  }, [saved, cols, width, textSize, resizing, moving, refit]);
  useLayoutEffect(() => {
    if (gridWidth === 0 || getComputedStyle(document.documentElement).overflowY === 'hidden') return;
    if (Math.abs(fitWidth.current - gridWidth) >= 0.5) refitNow();
  }, [gridWidth, refitNow]);
  useEffect(() => onFontArrives(refitNow), [refitNow]);

  const cellOf = (id: string) => gridRef.current?.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"] > [role=button]`);

  const cells = () => [...(gridRef.current?.querySelectorAll<HTMLElement>(CELL) ?? [])];
  const focusBy = (from: HTMLElement, by: number) => {
    const all = cells();
    all[all.indexOf(from) + by]?.focus();
  };
  const openModal = (id: string) => {
    letGo();
    setSel(id);
    setModal(id);
  };
  const closeModal = () => {
    const id = modal;
    setModal(null);
    if (id) cellOf(id)?.focus({ preventScroll: true });
  };

  const cellKey = (e: KeyboardEvent<HTMLDivElement>, b: AboutBlock, on: boolean) => {
    if (e.target !== e.currentTarget) return;
    const step = ARROWS[e.key];
    const cur = movingRef.current;
    const picked = cur !== null && cur.keys && cur.id === b.id;
    if (e.key === 'Escape' && on && !picked && !windowOpen()) {
      e.preventDefault();
      setSel(null);
      return;
    }
    if (picked || e.key === 'm' || (step && e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey)) {
      gripKey(e, b);
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !modal && !pick) {
      e.preventDefault();
      remove(b.id);
      return;
    }
    if (step && e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      nudge(b, step);
      return;
    }
    if (stepFrom(b, e.key)) {
      e.preventDefault();
      return;
    }
    const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (by) {
      e.preventDefault();
      focusBy(e.currentTarget, by);
      return;
    }
    if (e.key !== 'e' && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    openModal(b.id);
  };
  const nudge = (b: AboutBlock, [dx, dy]: [number, number]) => {
    byKey();
    const next = { ...rectOf(b), col: clamp(b.col + dx, 1, cols - b.w + 1), row: rowWithin(b.row + dy, b.h, rows) };
    if ((next.col === b.col && next.row === b.row) || !fitsIn(occOf(), next, b.id)) {
      setSay("can't drop here");
      return;
    }
    patch(b.id, { col: next.col, row: next.row });
    setSay(`column ${next.col} row ${next.row}`);
  };
  const cellClick = (e: MouseEvent<HTMLDivElement>, b: AboutBlock) => {
    if (!tapOpens(e.timeStamp, dragged.current, stray.current, scaled)) return;
    openModal(b.id);
  };
  const sizeTo = (id: string, r: Rect) => {
    const el = gridRef.current?.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"]`);
    if (!el) return;
    el.style.gridColumn = `${r.col} / span ${r.w}`;
    el.style.gridRow = `${r.row} / span ${r.h}`;
    const tag = el.querySelector('#about-size-pill');
    if (tag) tag.textContent = `${r.w}×${r.h}`;
    drawKnock(svgRef.current, id, r, geoRef.current);
  };
  const sizeFits = (id: string, r: Rect) => fitsIn(occOf(), r, id);
  const sizeHeld = (id: string, stop: (() => void) | null) => {
    if (stop && movingRef.current?.id === id) {
      setMoving(null);
      setSay('move cancelled');
    }
    sizing.current = stop;
    setResizing(stop !== null);
    showPill(id, stop !== null);
  };
  const handlers: CellHandlers = {
    startMove,
    contextMenu: (e: MouseEvent<HTMLDivElement>) => {
      if (press.current) e.preventDefault();
    },
    click: cellClick,
    keyDown: cellKey,
    gripBlur,
    patch,
    remove,
    duplicate: copy,
    pitch,
    sizeTo,
    sizeFits,
    sizeHeld,
    tapAt
  };
  const latestHandlers = useRef<CellHandlers | null>(null);
  useLayoutEffect(() => {
    latestHandlers.current = handlers;
  });
  const [h] = useState<CellHandlers>(() => {
    const at = () => latestHandlers.current as CellHandlers;
    return {
      startMove: (...a) => at().startMove(...a),
      contextMenu: (...a) => at().contextMenu(...a),
      click: (...a) => at().click(...a),
      keyDown: (...a) => at().keyDown(...a),
      gripBlur: (...a) => at().gripBlur(...a),
      patch: (...a) => at().patch(...a),
      remove: (...a) => at().remove(...a),
      duplicate: (...a) => at().duplicate(...a),
      pitch: () => at().pitch(),
      sizeTo: (...a) => at().sizeTo(...a),
      sizeFits: (...a) => at().sizeFits(...a),
      sizeHeld: (...a) => at().sizeHeld(...a),
      tapAt: (...a) => at().tapAt(...a)
    };
  });

  const canvasPx = scaled ? DESIGN_WIDTH : gridWidth;
  const blockCells = blocks.map((b) => {
    const keyMove = moving?.id === b.id && moving.keys;
    const ghost = moving?.id === b.id && !moving.keys;
    const on = b.id === sel && !ghost;
    const tools = on;
    const room = tools ? biggest(blocks, b, cols) : null;
    return (
      <EditorCell
        key={b.id}
        b={b}
        name={name}
        meta={meta}
        cols={cols}
        rows={rows}
        on={on}
        ghost={ghost}
        keyMove={keyMove}
        tools={tools}
        roomW={room?.w ?? 0}
        roomH={room?.h ?? 0}
        landed={landed === b.id}
        born={born === b.id}
        dropOn={dropOn === b.id}
        busy={cellUpload(b.id)}
        pill={pill?.id === b.id ? pill.on : null}
        docked={scaled}
        side={sideOf(b, blockPx(canvasPx, cols, b.w))}
        limits={limits}
        h={h}
      />
    );
  });
  const blockNodes = <Refit.Provider value={refitNow}>{blockCells}</Refit.Provider>;
  const selBlock = scaled ? blocks.find((b) => b.id === sel) : undefined;
  const actBlock = scaled || resizing || lifted || (moving?.id === sel && !moving.keys) ? undefined : blocks.find((b) => b.id === sel);
  const actions = actBlock && (
    <BlockActions
      b={actBlock}
      blocks={blocks}
      cols={cols}
      rows={rows}
      cell={cellPx(gridWidth, cols)}
      onDuplicate={() => h.duplicate(actBlock.id)}
      onRemove={() => trash(actBlock.id)}
    />
  );
  const dock = selBlock && !moving && !lifted && !pick && !modal && (
    <BlockDock b={selBlock} onDuplicate={() => h.duplicate(selBlock.id)} onRemove={() => trash(selBlock.id)} />
  );
  const modalBlock = modal ? blocks.find((b) => b.id === modal) : undefined;
  const blockOpen = modalBlock !== undefined;
  useLayoutEffect(() => {
    inBlock.current = blockOpen;
    if (!blockOpen) desk.wordsEnd();
  }, [blockOpen, desk]);
  const modalRoom = modalBlock ? biggest(blocks, modalBlock, cols) : null;
  const modalNode = modalBlock && (
    <BlockModal
      b={modalBlock}
      name={name}
      meta={meta}
      small={small}
      cell={modalCell}
      size={modalRoom && modalRoom.w > 0 && modalRoom.h > 0 ? { w: modalBlock.w, h: modalBlock.h, maxW: modalRoom.w, maxH: modalRoom.h } : undefined}
      onPatch={(part) => patch(modalBlock.id, part)}
      onPicture={() => void changePicture(modalBlock.id)}
      onDuplicate={() => {
        setModal(null);
        copy(modalBlock.id);
      }}
      onRemove={() => {
        setModal(null);
        remove(modalBlock.id);
      }}
      onClose={closeModal}
    />
  );

  const quietCells = Boolean(moving || paint || resizing);
  const marks = gridWidth > 0 && (
    <>
      <MarkerLayer
        g={geo}
        base={base}
        blocks={blocks}
        skip={skip}
        hole={cursorOn && homeAt && !quietCells ? { ...homeAt, w: 1, h: 1 } : null}
        foot={foot}
        svgRef={svgRef}
      />
      <HoverMark g={geo} markRef={hoverRef} />
      {scaled && <Dots g={geo} areas={areas} hold={holdDots} />}
    </>
  );
  const cursor = homeAt && (
    <CellCursor
      col={homeAt.col}
      row={homeAt.row}
      quiet={quietCells}
      docked={scaled}
      cursorRef={cursorRef}
      onPress={() => openPick(homeAt.col, homeAt.row, null)}
      onKeyDown={(e) => onCellKey(e, homeAt.col, homeAt.row)}
      onFocus={() => {
        setHome(`${homeAt.col}:${homeAt.row}`);
        setCursorOn(cursorRef.current?.matches(':focus-visible') === true);
      }}
      onBlur={() => setCursorOn(false)}
    />
  );

  const shape = useAtomValue(shapeAtom);
  const canvasProps = { id: 'about-canvas' };

  const leastWidth = cols * TOUCH_CELL + (cols - 1) * gapFor(cols);
  const touchMin = { '--grid-min': `${leastWidth}px` } as CSSProperties;
  const opensSmall = SLOW_CONTAINER_UNIT && width === 0 && window.innerWidth < PHONE_AT;
  const openWidth = opensSmall ? Math.max(leastWidth, document.documentElement.getBoundingClientRect().width - PAGE_SIDES_REM * rootPx()) : undefined;

  const grid = (
    <GridFrame
      rows={rows}
      cols={cols}
      width={scaled ? DESIGN_WIDTH : openWidth}
      fixed
      gridRef={setGrid}
      role="group"
      aria-label="page grid"
      {...canvasProps}
      onPointerDown={onGridDown}
      onPointerMove={onGridMove}
      onPointerLeave={onGridLeave}
      className={cn('relative', moving && !moving.keys && 'cursor-grabbing [&_*]:cursor-grabbing')}
    >
      {marks}
      {cursor}
      {blockNodes}
      {actions}
      {foot && <Footprint rect={foot.rect} bad={foot.bad} rows={rows} footRef={footRef} />}
    </GridFrame>
  );

  const canvas = (
    <div className="relative" {...pictureDrop}>
      {scaled ? (
        <div id="about-fit" data-zoom={zoom || undefined} className={cn(zoom && '-mx-4 overflow-x-auto overscroll-x-contain px-4', zoom && !fills && '-mb-3 pb-3')}>
          <div style={{ width: DESIGN_WIDTH * scale, height: (rows * cellPx(DESIGN_WIDTH, cols) + (rows - 1) * gapFor(cols)) * scale }}>
            <div style={{ width: DESIGN_WIDTH, transform: `scale(${scale})`, '--about-unzoom': 1 / scale } as CSSProperties} className="origin-top-left">
              {grid}
            </div>
          </div>
        </div>
      ) : (
        <div
          className={cn(
            '[@media(pointer:coarse)]:-mx-4 [@media(pointer:coarse)]:overflow-x-auto [@media(pointer:coarse)]:overscroll-x-contain [@media(pointer:coarse)]:px-4',
            !fills && '[@media(pointer:coarse)]:-mb-3 [@media(pointer:coarse)]:pb-3'
          )}
        >
          <div style={touchMin} className="[@media(pointer:coarse)]:min-w-[var(--grid-min)]">
            {grid}
          </div>
        </div>
      )}
      {scaled && blocks.length === 0 && !foot && (
        <p id="about-first-tap" style={{ height: hintHeight }} className="pointer-events-none absolute inset-x-0 top-0 flex max-h-full items-center justify-center">
          <span className="rounded-control bg-background px-2 py-1.5 text-[13px] text-textSecondary">drag or hold to add</span>
        </p>
      )}
      <span role="status" aria-live="polite" className="sr-only">
        {say}
      </span>
      {pick && (
        <CellPicker anchor={() => document.getElementById('about-footprint')} frame={() => gridRef.current} onPick={choose} onHover={setPickKind} onClose={closePick} />
      )}
    </div>
  );

  const publishWord = publishing ? 'publishing…' : word;
  const compact = bar?.compact === true;
  const inBar = bar !== null && !compact;
  const tight = useAtomValue(textSizeAtom) > 100 && inBar;
  const tool = !bar ? TOOL : compact ? PHONE_SEG_TOOL : cn(SEG_TOOL, tight && 'max-[960px]:w-[36px]');
  const segLine = inBar && <span aria-hidden className="w-px shrink-0 self-stretch bg-secondaryStroke" />;
  const act = 'px-2.5 py-1 text-xs';
  const zoomWord = zoom ? 'fit to screen' : 'zoom in';
  const tools = (
    <>
      <AboutSettings
        cols={cols}
        tool={bar ? tool : undefined}
        onDensity={pickDensity}
        presets={presets}
        onLoadPreset={loadPreset}
        onSavePreset={savePreset}
        onClearPreset={clearPreset}
        name={name}
        meta={meta}
      />
      {segLine}
      <Tooltip content="remove all blocks">
        <button
          id="about-remove-all"
          type="button"
          aria-label="remove all blocks"
          aria-haspopup="dialog"
          disabled={blocks.length === 0}
          onClick={() => setWiping(desk.turns)}
          className={cn(tool, 'rounded-control enabled:hover:border-decrease enabled:hover:text-decrease active:scale-[0.97] motion-reduce:active:scale-100')}
        >
          <RiDeleteBinLine size={14} aria-hidden />
        </button>
      </Tooltip>
      {segLine}
      <div className={compact ? 'contents' : cn('flex shrink-0', inBar ? 'gap-0' : 'gap-1')}>
        <Tooltip content="undo">
          <button id="about-undo" type="button" aria-label="undo" aria-keyshortcuts="Control+Z Meta+Z" disabled={steps.back === 0} onClick={undo} className={tool}>
            <RiArrowGoBackLine size={14} aria-hidden />
          </button>
        </Tooltip>
        <Tooltip content="redo">
          <button
            id="about-redo"
            type="button"
            aria-label="redo"
            aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z"
            disabled={steps.ahead === 0}
            onClick={redo}
            className={tool}
          >
            <RiArrowGoForwardLine size={14} aria-hidden />
          </button>
        </Tooltip>
        {scaled && !compact && (
          <Tooltip content={zoomWord}>
            <button
              id="about-zoom"
              type="button"
              aria-label={zoomWord}
              aria-pressed={zoom}
              onClick={() => setZoom((z) => !z)}
              className={cn(tool, zoom && 'border-primaryBlue text-primaryBlue')}
            >
              {zoom ? <RiZoomOutLine size={14} aria-hidden /> : <RiZoomInLine size={14} aria-hidden />}
            </button>
          </Tooltip>
        )}
      </div>
    </>
  );
  const failing = unsaved && !(publishing && finishes);
  const retrying = bar !== null && failing;
  const off = !unsaved && !publishing && finger.held;
  const told = (status !== NOT_SAVED && status) || refusal || status;
  const unpublished = told !== '' && told === refusal;
  const stuck = unsaved && !unpublished && told !== FULL;
  const why = stuck ? refused : '';
  const unheard = compact && why !== '' && why !== read && !sending && !trying && newer === null;
  const wordOnly = compact && refusal !== '' && (refusal === NOT_PUBLISHED || heardOut || modalBlock !== undefined);
  const toldBefore = compact && (unpublished ? heardOut && refusal !== NOT_PUBLISHED : why !== '' && why === read);
  const sheetSays = unheard && free ? notSaved(why) : !compact || newer !== null || told === NOT_SAVED || (told === refusal && wordOnly) ? '' : told;
  const stripSays = wordOnly ? NOT_PUBLISHED : compact && why !== '' && sheetSays === '' ? NOT_SAVED : '';
  useEffect(() => {
    if (!unheard) return;
    const look = () => {
      if (!waiting.current()) setFree(true);
    };
    look();
    const timer = window.setInterval(look, LOOK_MS);
    return () => {
      window.clearInterval(timer);
      setFree(false);
    };
  }, [unheard]);
  const keepsReason = useUnreadSheet('about-status-notice', compact, sheetSays !== '');
  const keepsNewer = useUnreadSheet('about-newer-draft', true, newer !== null);
  const keepsPreset = useUnreadSheet('about-preset-error', true, presetError !== '');
  const sayNow = stuck ? notSaved(compact && !sheetSays ? '' : why) : toldBefore ? NOT_PUBLISHED : told || (cut ? TOO_LONG : changed ? 'draft' : '');
  const retryButton = unsaved && (
    <Button id="about-retry-save" size="sm" className={act} onClick={retry}>
      retry
    </Button>
  );
  const previewButton = (
    <Button
      id="about-preview"
      size="sm"
      className={inBar ? cn('h-9 w-24 shrink-0 gap-1.5 px-0 py-0 text-[13px] font-medium', tight && 'max-[960px]:w-[68px] max-[960px]:[&>svg]:hidden') : act}
      aria-haspopup="dialog"
      aria-expanded={preview}
      onClick={() => setPreview(true)}
    >
      {inBar && <RiEyeLine size={18} aria-hidden />}
      preview
    </Button>
  );
  const discardButton = changed && (
    <Button id="about-discard" size="sm" variant="outline-danger" className={act} disabled={publishing} onClick={() => setAsking(desk.turns)}>
      discard
    </Button>
  );
  const doneButton = (
    <SplitPublish
      id="about-save-preset"
      slots={presets}
      onSave={savePreset}
      name={name}
      meta={meta}
      caret={compact ? 'w-[34px] bubble:w-[34px] max-[359px]:w-[30px] max-[359px]:bubble:w-[30px]' : inBar ? cn('w-7 bubble:w-8', tight && 'max-[960px]:w-[28px] max-[960px]:bubble:w-[32px]') : undefined}
      className={
        bar
          ? cn(
              compact ? 'h-11 rounded-control' : 'h-9 rounded-control',
              (changed || unsaved) && 'outline outline-2 outline-offset-2 outline-caution has-[:focus-visible]:outline-offset-4',
              compact && (retrying ? 'outline-decrease' : sending && 'outline-caution/50')
            )
          : undefined
      }
      items={
        inBar && changed && !publishing
          ? [{ key: 'discard', id: 'about-discard', label: 'discard draft', danger: true, divider: true, onPick: () => setAsking(desk.turns) }]
          : undefined
      }
    >
      <button
        id={retrying ? 'about-retry-save' : 'about-done'}
        type="button"
        className={splitSide(
          buttonClassName(
            'primary',
            compact ? 'h-11 w-[68px] shrink-0 whitespace-nowrap px-0 py-0 text-[13px] font-medium max-[359px]:w-[60px]' : inBar ? cn('h-9 w-[5.25rem] shrink-0 whitespace-nowrap px-0 py-0 text-[13px] font-medium', tight && 'max-[960px]:w-[80px]') : act,
            'sm'
          ),
          'l'
        ).concat(off ? ' cursor-default opacity-50' : '')}
        aria-disabled={off || undefined}
        aria-label={compact && retrying ? 'draft not saved, retry' : compact && publishing ? 'publishing…' : undefined}
        disabled={publishing || (unsaved && !bar)}
        aria-busy={publishing}
        {...finger.on}
        onPointerDownCapture={() => {
          pressedOn.current = { word, keys: false };
        }}
        onKeyDownCapture={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          if (e.repeat) {
            if (e.key === 'Enter' && heldOn.current === 'done') e.preventDefault();
            return;
          }
          heldOn.current = word;
          pressedOn.current = { word, keys: true };
        }}
        onBlurCapture={() => {
          pressedOn.current = null;
        }}
        onClick={(e) => {
          const began = pressedOn.current?.keys === (e.detail === 0) ? pressedOn.current : null;
          const meant = began?.word ?? word;
          pressedOn.current = null;
          const means = finger.take(e, bar ? e.detail : 1);
          if (means === 'retry') retry();
          else if (means === 'go') void done(meant);
        }}
      >
        {retrying ? 'retry' : compact ? word : publishWord}
      </button>
    </SplitPublish>
  );
  const moreItems: MenuItem[] = [
    { key: 'preview', id: 'about-preview', label: 'preview', icon: <RiEyeLine size={18} aria-hidden />, onPick: () => setPreview(true) },
    {
      key: 'zoom',
      id: 'about-zoom',
      label: 'zoom',
      icon: zoom ? <RiZoomOutLine size={18} aria-hidden /> : <RiZoomInLine size={18} aria-hidden />,
      trail: <span className="font-code text-xs text-textTertiary">{Math.round(scale * 100)}%</span>,
      disabled: !scaled,
      onPick: () => setZoom((z) => !z)
    },
    {
      key: 'discard',
      id: 'about-discard',
      label: 'discard',
      icon: <RiCloseLine size={18} aria-hidden />,
      danger: true,
      divider: true,
      disabled: !changed || publishing,
      onPick: () => setAsking(desk.turns)
    }
  ];
  const long = sayNow === TOO_LONG;
  const longLabel = `${TOO_LONG}: ${TOO_LONG_WHY}`;
  const draftChip = (
    <span id="about-draft" role="status" className={cn('flex min-w-0 shrink-0 items-center gap-1.5 text-xs font-medium text-textTertiary', !sayNow && 'invisible')} aria-label={long ? longLabel : undefined}>
      {(sayNow === 'draft' || !sayNow) && <span aria-hidden className="size-2 shrink-0 rounded-control bg-amber-400" />}
      <span className="max-w-40 truncate">{sayNow || 'draft'}</span>
    </span>
  );
  const quiet = sayNow === 'draft' || !sayNow;
  const saves = quiet || (stuck && sending);
  const apart = tight || shape === 'bubble';
  const lead = unpublished ? NOT_PUBLISHED : NOT_SAVED;
  const reason = apart && (unpublished || why) ? sayNow.slice(lead.length) : '';
  const barLine = (
    <span className={long ? 'relative flex shrink-0' : 'contents'}>
      {(saves || long) && sending && (
        <span aria-hidden className={cn('shrink-0 font-code text-[11px] text-textTertiary', long && 'pointer-events-none absolute left-0 top-0')}>
          saving…
        </span>
      )}
      <Tooltip content={saves ? null : long ? TOO_LONG_WHY : sayNow} className={unpublished || why ? 'max-w-xs whitespace-normal [overflow-wrap:anywhere]' : undefined}>
        <span id="about-draft" role="status" className={saves ? 'sr-only' : cn('min-w-0 truncate font-code text-[11px] text-decrease', long && sending && 'opacity-0', long || (stuck && !why) ? 'shrink-0' : cn('grow basis-[92.5px]', reason && tight ? 'min-[961px]:flex min-[961px]:h-[1lh] min-[961px]:flex-wrap' : undefined), !tight && sayNow === NOT_PUBLISHED && 'max-[779px]:bubble:tracking-[-0.4px]')} aria-label={long ? longLabel : undefined}>
          {reason ? (
            <>
              <span className="shrink-0">{lead}</span>
              <span className="min-w-0 grow basis-[2ch] truncate">{reason}</span>
            </>
          ) : (
            sayNow
          )}
        </span>
      </Tooltip>
    </span>
  );
  const barNote = (
    <WholeLine id="about-draft-whole" text={saves || long ? '' : sayNow} before={bar?.start} className={long ? 'flex shrink-0' : 'contents'}>
      {barLine}
      {long && (
        <span id="about-too-long-why" aria-hidden className={cn(WHY, 'z-10 mt-[1.1875rem] hidden [@media(hover:none)_and_(pointer:coarse)]:block')}>
          {TOO_LONG_WHY}
        </span>
      )}
    </WholeLine>
  );
  const stripId = wordOnly ? 'about-not-published' : stripSays ? 'about-not-saved' : 'about-too-long';
  const pressStrip = (e: MouseEvent<HTMLButtonElement>) => {
    if (e.detail !== 0 && !tapOpens(e.timeStamp, dragged.current, stray.current, scaled)) return;
    const { x, y } = stripDown.current;
    if (e.detail !== 0 && y > e.currentTarget.getBoundingClientRect().bottom + 2) {
      const under = document.elementFromPoint(x, y);
      if (under?.closest('[id^="about-resize-"]')) return;
      const block = under?.closest<HTMLElement>('[data-block]')?.dataset.block;
      if (block) {
        openModal(block);
        return;
      }
      if (freeAt(x, y)) {
        tapAt(x, y, e.timeStamp);
        return;
      }
    }
    if (unpublished) setShut('');
    else setRead('');
  };
  const phoneNote = (
    <div className="absolute inset-x-0 top-full -mt-px flex justify-end border-b border-primaryStroke bg-backgroundSecondary px-4 pb-px pt-px">
      {!stripSays && (
        <span id="about-too-long-why" aria-hidden className={cn(WHY, 'bottom-0 right-20')}>
          {TOO_LONG_WHY}
        </span>
      )}
      {toldBefore && stripSays ? (
        <button
          id={stripId}
          type="button"
          aria-label={`${stripSays}, show why`}
          onPointerDown={(e) => {
            stripDown.current = { x: e.clientX, y: e.clientY };
          }}
          onClick={pressStrip}
          className={cn(STRIP, STRIP_OPENS)}
        >
          {stripSays}
        </button>
      ) : (
        <span id={stripId} aria-hidden className={STRIP}>
          {stripSays || TOO_LONG}
        </span>
      )}
    </div>
  );
  const barStart = (
    <div role="group" aria-label="about tools" className={cn('flex items-stretch rounded-control border border-secondaryStroke bg-background', compact ? 'h-full w-full' : 'h-[38px]')}>
      {tools}
      {compact && (
        <MenuButton id="about-more" menuId="about-more-menu" label="more" items={moreItems} menuClassName="min-w-48" className={tool}>
          <RiMore2Fill size={18} aria-hidden />
        </MenuButton>
      )}
    </div>
  );
  const barEnd = compact ? (
    <>
      <span id="about-draft" role="status" className="sr-only" aria-live={sheetSays || unheard ? 'off' : undefined}>
        {long ? longLabel : sayNow}
      </span>
      {doneButton}
    </>
  ) : (
    <>
      {previewButton}
      {doneButton}
    </>
  );

  return (
    <div ref={setFrame} id="about-editor" data-fills={fills || undefined} className={cn('flex flex-col gap-3', scaled && !fills && 'pb-16')}>
      {bar ? (
        <>
          {bar.start && createPortal(barStart, bar.start)}
          {bar.end && createPortal(barEnd, bar.end)}
          {inBar && bar.note && createPortal(barNote, bar.note)}
          {(stripSays || (compact && cut)) && bar.note && createPortal(phoneNote, bar.note)}
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {tools}
          {draftChip}
          <span aria-hidden className="ml-auto" />
          {retryButton}
          {previewButton}
          {discardButton}
          {doneButton}
        </div>
      )}
      {canvas}
      {preview && (
        <AboutPreview
          name={name}
          blocks={saved}
          cols={cols}
          meta={meta}
          changed={changed}
          busy={publishing || unsaved}
          held={finger.held}
          failed={failing}
          note={unpublished ? (compact && refusal !== NOT_PUBLISHED ? '' : told) : unsaved && !sending ? (compact ? NOT_SAVED : notSaved(why)) : ''}
          sending={unsaved && sending && !unpublished}
          publishWord={publishWord}
          presets={presets}
          onSavePreset={savePreset}
          onDiscard={() => setAsking(desk.turns)}
          press={finger.on}
          onPublish={(e) => {
            const means = finger.take(e, 1);
            if (means === 'retry') retry();
            else if (means === 'go') void done(word);
          }}
          onClose={() => setPreview(false)}
        />
      )}
      {lifted && (
        <div
          ref={liftRef}
          popover="manual"
          aria-hidden
          id="about-lifted"
          style={{ width: lifted.w, height: lifted.h, '--most-side': `${mostSide(lifted.w / scale)}px` } as CSSProperties}
          className="pointer-events-none fixed inset-auto left-0 top-0 m-0 overflow-hidden rounded-card border border-primaryBlue bg-background p-0 opacity-60 will-change-transform"
        >
          {scale === 1 ? (
            <BlockView b={lifted.block} name={name} meta={meta} edit />
          ) : (
            <div style={{ width: lifted.w / scale, height: lifted.h / scale, transform: `scale(${scale})` }} className="origin-top-left">
              <BlockView b={lifted.block} name={name} meta={meta} edit />
            </div>
          )}
        </div>
      )}
      {!preview && !sheetSays && asking === null && wiping === null && !presetError && !newer && dock}
      {modalNode}
      {asking !== null && (
        <ConfirmDialog
          id="about-discard-confirm"
          title="discard changes?"
          heroIcon={RiDeleteBinLine}
          heroDanger
          yes="discard"
          no="keep"
          waits={async (wanted) => desk.turns !== asking || discard(wanted)}
          error={unread}
          onYes={() => setAsking(null)}
          onNo={keep}
        />
      )}
      {wiping !== null && (
        <ConfirmDialog
          id="about-remove-all-confirm"
          title="remove all blocks?"
          heroIcon={RiDeleteBinLine}
          heroDanger
          yes="remove all"
          no="cancel"
          onYes={() => {
            setWiping(null);
            if (desk.turns === wiping) removeAll();
          }}
          onNo={() => setWiping(null)}
        />
      )}
      {compact && (
        <TextNotice
          id="about-status-notice"
          key={heard}
          text={sheetSays}
          keeps={keepsReason}
          onClose={() => {
            if (!window.matchMedia(MOBILE_QUERY).matches) return;
            setHeard((n) => n + 1);
            if (unheard) {
              setRead(why);
              return;
            }
            setStatus('');
            if (told === refusal) setShut(refusal);
          }}
        />
      )}
      {newer && (
        <NoticeDialog
          id="about-newer-draft"
          icon={RiDeviceLine}
          title="newer draft saved elsewhere"
          message={newer === 'yours kept' ? 'undo brings yours back' : undefined}
          keeps={keepsNewer}
          onClose={() => {
            desk.told();
            setNewer(null);
          }}
        />
      )}
      {presetError && <NoticeDialog id="about-preset-error" title={presetError} keeps={keepsPreset} onClose={() => setPresetError('')} />}
      <input ref={pictureInput} id="about-picture-file" type="file" accept="image/*,video/mp4,video/webm" className="hidden" onChange={(e) => void onPicture(e)} />
    </div>
  );
}
