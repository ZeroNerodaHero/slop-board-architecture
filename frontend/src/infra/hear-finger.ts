export interface FingerHands {
  begin: (e: TouchEvent) => void;
  move: (e: TouchEvent) => void;
  end: (e: TouchEvent) => void;
  cancel: (e: TouchEvent) => void;
}

export function hearFinger(el: HTMLElement, { begin, move, end, cancel }: FingerHands, { passive = true } = {}): () => void {
  let touched: AbortController | null = null;
  const letGo = () => touched?.abort();
  const last = (act: (e: TouchEvent) => void) => (e: TouchEvent) => {
    letGo();
    act(e);
  };
  const lift = last(end);
  const lose = last(cancel);
  const stay = (on: EventTarget | null) => {
    touched = new AbortController();
    const { signal } = touched;
    const alone = (act: (e: TouchEvent) => void) => (e: Event) => {
      if (!e.composedPath().includes(el)) act(e as TouchEvent);
    };
    on?.addEventListener('touchmove', alone(move), { passive: false, signal });
    on?.addEventListener('touchend', alone(lift), { signal });
    on?.addEventListener('touchcancel', alone(lose), { signal });
  };
  const start = (e: TouchEvent) => {
    letGo();
    if (e.touches.length === 1) stay(e.target);
    begin(e);
  };

  el.addEventListener('touchstart', start, { passive });
  el.addEventListener('touchmove', move, { passive: false });
  el.addEventListener('touchend', lift);
  el.addEventListener('touchcancel', lose);
  return () => {
    letGo();
    el.removeEventListener('touchstart', start);
    el.removeEventListener('touchmove', move);
    el.removeEventListener('touchend', lift);
    el.removeEventListener('touchcancel', lose);
  };
}
