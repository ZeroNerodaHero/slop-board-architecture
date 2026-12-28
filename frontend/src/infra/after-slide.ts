const LOST_MS = 1000;

const slideOf = (panel: Element): Animation | undefined => panel.getAnimations().find((one) => (one as CSSTransition).transitionProperty === 'transform' && one.playState !== 'finished');

export function afterSlide(panel: Element, over: () => void): () => void {
  let lost: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const stop = () => {
    done = true;
    clearTimeout(lost);
  };
  const end = () => {
    if (done) return;
    stop();
    over();
  };
  const wait = () => {
    if (done) return;
    clearTimeout(lost);
    lost = setTimeout(end, LOST_MS);
  };
  const follow = () => {
    if (done) return;
    const slide = slideOf(panel);
    if (!slide) return end();
    wait();
    slide.ready.then(wait, () => undefined);
    slide.finished.then(end, follow);
  };
  follow();
  return stop;
}
