import { useAtomValue } from 'jotai';
import { type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';

import { letterAt } from '@/app/profile/letter-at';
import {
  BIO_MOST,
  keepMyBio,
  letGoOfMyBio,
  myNameAtom,
  profileBioAtom,
  profileBioDirtyAtom,
  profileForAtom,
  reopenMyBio,
  typeMyBio,
  undoMyBio
} from '@/infra/atoms/profile-atoms';
import { rootPx, textSizeAtom } from '@/infra/atoms/settings-atoms';
import { shouldIgnore } from '@/infra/save-shortcut';
import { store } from '@/infra/store';
import { tabHeld } from '@/infra/tab-key';
import { signPieces } from '@/shared-components/direction-marks';
import { putInOneLine, useBioField } from '@/shared-components/useBioField';
import { cn } from '@/utils/cn';

const NO_ZOOM_PX = 16;
const IOS = globalThis.CSS?.supports?.('-webkit-touch-callout', 'none') === true;

function fieldBox(phone: boolean): CSSProperties {
  const root = phone ? rootPx() : NO_ZOOM_PX;
  const line = (root * 18) / 16;
  const size = (root * 13) / 16;
  const font = phone || IOS ? Math.max(NO_ZOOM_PX, root) : size;
  const scale = size / font;
  const [above, below] = phone ? [root / 4, root / 2] : [0, 0];
  return {
    transform: scale === 1 ? undefined : `scale(${scale})`,
    left: 0,
    top: -above,
    width: `${100 / scale}%`,
    height: (above + line + below) / scale,
    paddingTop: above / scale,
    paddingBottom: below / scale,
    fontSize: font,
    lineHeight: `${line / scale}px`
  };
}

type Mode = 'rest' | 'reached' | 'editing';

export function OwnStatus({ saved, phone = false, low = false }: { saved: string; phone?: boolean; low?: boolean }) {
  const room = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const { waits, hold, press } = useBioField(field);
  const draft = useAtomValue(profileBioAtom);
  const unsaved = useAtomValue(profileBioDirtyAtom);
  useAtomValue(textSizeAtom);
  const [typedHere, setTypedHere] = useState(false);
  if (typedHere && !unsaved) setTypedHere(false);
  const [mode, setMode] = useState<Mode>('rest');
  const now = useRef<Mode>('rest');
  const byKeys = useRef(false);
  const tappedAt = useRef<number | null>(null);
  const editing = mode === 'editing';
  const words = typedHere && unsaved ? draft.trim() : saved;

  const turn = (next: Mode) => {
    now.current = next;
    setMode(next);
  };

  const start = () => {
    if (now.current === 'editing') return;
    turn('editing');
    reopenMyBio();
    hold();
  };

  const leave = (keep: boolean) => {
    turn('rest');
    if (!keep) undoMyBio();
    letGoOfMyBio();
    if (keep) keepMyBio(true);
    setTypedHere(store.get(profileBioDirtyAtom));
    if (field.current) field.current.scrollLeft = 0;
  };

  const end = (keep: boolean) => {
    leave(keep);
    if (byKeys.current) turn('reached');
    else field.current?.blur();
  };

  useEffect(
    () => () => {
      if (now.current !== 'editing') return;
      letGoOfMyBio();
      if (store.get(profileForAtom) === store.get(myNameAtom)) keepMyBio(true);
    },
    []
  );

  useEffect(() => {
    if (!editing) return;
    const lifted = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' && !room.current?.contains(e.target as Node)) field.current?.blur();
    };
    document.addEventListener('pointerup', lifted, true);
    return () => document.removeEventListener('pointerup', lifted, true);
  }, [editing]);

  const pointed = (e: ReactPointerEvent<HTMLTextAreaElement>) => {
    press();
    byKeys.current = false;
    tappedAt.current = e.pointerType === 'mouse' ? null : e.clientX;
    if (document.activeElement === field.current) start();
  };

  const focused = () => {
    if (now.current === 'editing') return hold();
    if (tabHeld()) byKeys.current = true;
    if (byKeys.current) return turn('reached');
    const x = tappedAt.current;
    tappedAt.current = null;
    if (x !== null && line.current) {
      const at = letterAt(line.current, x);
      field.current?.setSelectionRange(at, at);
    }
    start();
  };

  const blurred = () => {
    const away = document.activeElement !== field.current;
    if (now.current === 'editing') {
      if (away) leave(true);
      else keepMyBio(true);
    } else if (away) turn('rest');
  };

  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (shouldIgnore(e.nativeEvent) || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    if (now.current === 'editing') {
      e.preventDefault();
      e.stopPropagation();
      end(e.key === 'Enter');
    } else if (e.key === 'Enter') {
      e.preventDefault();
      field.current?.setSelectionRange(draft.length, draft.length);
      start();
    }
  };

  return (
    <div
      ref={room}
      data-in-bar
      className={cn(
        'relative min-w-0 rounded-control text-textSecondary',
        phone ? 'h-[1.125rem] shrink-0 text-[0.8125rem] leading-[1.125rem]' : 'h-[18px] flex-1',
        phone && low && '-mb-[1.125rem]',
        mode === 'reached' && 'outline outline-2 outline-offset-2 outline-primaryBlue'
      )}
    >
      <p ref={line} id="profile-line" dir="auto" aria-hidden className={cn('h-full truncate text-left', editing && 'invisible')}>
        {signPieces(words)}
      </p>
      <textarea
        ref={field}
        id="profile-status"
        rows={1}
        wrap="off"
        dir="auto"
        value={draft}
        onChange={(e) => {
          putInOneLine(e.target);
          typeMyBio(e.target.value);
        }}
        onPointerDown={pointed}
        onFocus={focused}
        onBlur={blurred}
        onClick={start}
        onKeyDown={keys}
        readOnly={mode === 'reached'}
        disabled={waits}
        aria-busy={waits || undefined}
        aria-label="status"
        placeholder="status"
        maxLength={BIO_MOST}
        autoComplete="off"
        enterKeyHint="done"
        style={fieldBox(phone)}
        className={cn(
          'absolute origin-top-left cursor-text resize-none overflow-hidden rounded-none bg-transparent p-0 text-left text-textSecondary outline-none placeholder:text-textTertiary disabled:cursor-default',
          !editing && 'opacity-0',
          !editing && !waits && !words && !draft && (mode === 'reached' ? 'opacity-100' : '[@media(hover:hover)]:hover:opacity-100')
        )}
      />
      {editing && <span id="profile-status-line" aria-hidden className="pointer-events-none absolute inset-x-0 -bottom-px h-px bg-primaryBlue" />}
    </div>
  );
}
