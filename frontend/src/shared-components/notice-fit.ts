import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

const LEAST_ROOM = 8;
const px = (size: string) => parseFloat(size) || 0;

function fit(dialog: HTMLElement, id: string) {
  const room = dialog.querySelector<HTMLElement>(`#${CSS.escape(id)}-icon`);
  const block = room?.parentElement;
  const sign = room?.querySelector('svg');
  const heading = dialog.querySelector<HTMLElement>(`#${CSS.escape(id)}-title`);
  if (!room || !block || !sign || !heading) return;
  for (const part of [block, room, sign]) part.removeAttribute('style');
  const over = () => dialog.scrollHeight - dialog.clientHeight;
  if (!(over() > 1)) return;
  const least = px(getComputedStyle(block).minHeight);
  if (least > 0) block.style.minHeight = `${Math.max(0, least - over())}px`;
  const above = px(getComputedStyle(room).paddingTop);
  if (over() > 0 && above > LEAST_ROOM) room.style.paddingBlock = `${Math.max(LEAST_ROOM, above - over() / 2)}px`;
  const tall = px(getComputedStyle(sign).height);
  const line = px(getComputedStyle(heading).lineHeight);
  if (over() <= 0 || tall <= line) return;
  const size = `${Math.max(line, tall - over())}px`;
  sign.style.width = size;
  sign.style.height = size;
}

export function useNoticeFit(ref: RefObject<HTMLDialogElement | null>, id: string, words?: string): ((dialog: HTMLDialogElement) => void) | undefined {
  const on = words !== undefined;
  const fitted = useRef(words);
  useLayoutEffect(() => {
    if (fitted.current === words) return;
    fitted.current = words;
    if (on && ref.current?.open) fit(ref.current, id);
  }, [ref, id, on, words]);
  useEffect(() => {
    if (!on) return;
    let frame = 0;
    const measure = () => {
      const dialog = ref.current;
      if (dialog?.style.transform) frame = requestAnimationFrame(measure);
      else if (dialog?.open) fit(dialog, id);
    };
    const resized = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    window.addEventListener('resize', resized);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resized);
    };
  }, [ref, id, on]);
  if (!on) return undefined;
  return (dialog) => {
    const toTop = () => {
      dialog.scrollTop = 0;
    };
    fit(dialog, id);
    toTop();
    requestAnimationFrame(toTop);
    setTimeout(toTop);
  };
}
