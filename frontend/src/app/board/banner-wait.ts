export const PICTURES_WAIT_MS = 4000
const LOOK_MS = 100

function scrollerOf(box: Element): Element | null {
  let up = box.parentElement
  while (up && !/auto|scroll/.test(getComputedStyle(up).overflowY)) up = up.parentElement
  return up
}

export function inSight(box: Element): boolean {
  const { top, bottom, width } = box.getBoundingClientRect()
  const pane = scrollerOf(box)?.getBoundingClientRect()
  return width > 0 && bottom > Math.max(0, pane?.top ?? 0) && top < Math.min(innerHeight, pane?.bottom ?? innerHeight)
}

function onScreen(el: Element): boolean {
  const { top, bottom, left, right } = el.getBoundingClientRect()
  return right > left && bottom > 0 && top < innerHeight && right > 0 && left < innerWidth
}

function picturesLoading(): boolean {
  return Array.from(document.images).some((img) => !img.complete && onScreen(img)) || Array.from(document.querySelectorAll('[aria-busy="true"]')).some(onScreen)
}

export function afterPictures(box: Element, ask: () => void): () => void {
  const pane = scrollerOf(box)
  let top = pane?.scrollTop ?? 0
  const look = () => {
    if (!picturesLoading()) go()
  }
  const onScroll = () => {
    const now = pane?.scrollTop ?? 0
    if (now < top) go()
    top = now
  }
  const onWheel = (e: Event) => {
    if ((e as WheelEvent).deltaY < 0) go()
  }
  const looks = setInterval(look, LOOK_MS)
  const limit = setTimeout(() => go(), PICTURES_WAIT_MS)
  document.addEventListener('load', look, true)
  document.addEventListener('error', look, true)
  pane?.addEventListener('scroll', onScroll, { passive: true })
  pane?.addEventListener('wheel', onWheel, { passive: true })
  const stop = () => {
    clearInterval(looks)
    clearTimeout(limit)
    document.removeEventListener('load', look, true)
    document.removeEventListener('error', look, true)
    pane?.removeEventListener('scroll', onScroll)
    pane?.removeEventListener('wheel', onWheel)
  }
  const go = () => {
    stop()
    ask()
  }
  return stop
}
