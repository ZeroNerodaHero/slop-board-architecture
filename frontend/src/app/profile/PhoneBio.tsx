import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { onFontArrives } from '@/infra/font-arrivals';
import { useSheetBack } from '@/shared-components/MobileSheet';
import { signPieces } from '@/shared-components/direction-marks';
import { useStackedWindow } from '@/shared-components/useStackedWindow';

const GAP = 6;
const EDGE = 12;
const INSET = 17;

function isCut(line: HTMLElement): boolean {
  if (line.scrollWidth > line.clientWidth) return true;
  const words = document.createRange();
  words.selectNodeContents(line);
  return words.getBoundingClientRect().width > line.getBoundingClientRect().width + 0.05;
}

export function useCut(line: HTMLElement | null, text: string | undefined): boolean {
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    if (!line) return;
    const measure = () => setCut(isCut(line));
    measure();
    const sized = new ResizeObserver(measure);
    sized.observe(line);
    const stopFonts = onFontArrives(measure);
    return () => {
      sized.disconnect();
      stopFonts();
    };
  }, [line, text]);
  return line !== null && cut;
}

function BioPanel({ name, bio, opener, onClose }: { name: string; bio: string; opener: HTMLElement | null; onClose: () => void }) {
  const root = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  useStackedWindow(root, 'profile-bio');
  useSheetBack(onClose, true, 'profile-bio');

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || !opener) return;
    const place = () => {
      const bar = (opener.closest('header') ?? opener).getBoundingClientRect();
      const top = Math.max(EDGE, bar.bottom + GAP);
      const left = Math.min(opener.getBoundingClientRect().left - INSET, document.documentElement.clientWidth - el.offsetWidth - EDGE);
      el.style.top = `${top}px`;
      el.style.left = `${Math.max(EDGE, left)}px`;
      el.style.maxHeight = `calc(100dvh - ${top + EDGE}px - env(safe-area-inset-bottom))`;
    };
    place();
    el.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      const at = document.activeElement;
      if (!at || at === document.body || el.contains(at)) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape' && e.key !== 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
  };

  return createPortal(
    <div ref={root} id="profile-bio-layer" className="fixed inset-0" onKeyDown={keys}>
      <div id="profile-bio-outside" aria-hidden onMouseDown={(e) => e.preventDefault()} onClick={onClose} className="absolute inset-0" />
      <div
        ref={panel}
        id="profile-bio"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-bio-name"
        aria-describedby="profile-bio-text"
        tabIndex={-1}
        className="absolute w-[min(25rem,calc(100vw-24px))] overflow-y-auto overscroll-contain rounded-panel border border-secondaryStroke bg-backgroundSecondary p-4 text-left focus:outline-none"
      >
        <p id="profile-bio-name" className="text-base font-semibold text-textPrimary [overflow-wrap:anywhere]">
          {name}
        </p>
        <p id="profile-bio-text" dir="auto" className="mt-1 text-sm text-textSecondary [overflow-wrap:anywhere]">
          {signPieces(bio)}
        </p>
      </div>
    </div>,
    document.body
  );
}

export function BioReader({ name, bio }: { name: string; bio: string }) {
  const [open, setOpen] = useState(false);
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  return (
    <>
      <button
        ref={setOpener}
        id="profile-bio-open"
        type="button"
        aria-label="read the whole bio"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="absolute -inset-y-1 inset-x-0 rounded-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
      />
      {open && <BioPanel name={name} bio={bio} opener={opener} onClose={() => setOpen(false)} />}
    </>
  );
}
