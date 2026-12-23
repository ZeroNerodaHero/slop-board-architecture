import type { AfterLoss } from '@/app/home/picture-tries'

const GAPS_MS = [2_000, 4_000, 9_000]

export function mayTry(): boolean {
  return navigator.onLine && document.visibilityState === 'visible'
}

export function afterLoss(): AfterLoss {
  if (document.visibilityState !== 'visible') return 'stop'
  return navigator.onLine ? 'again' : 'next'
}

export function onPictureMoments(again: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const run = (gaps: readonly number[]) => {
    if (!mayTry()) return
    again()
    const [gap, ...later] = gaps
    if (gap !== undefined) timer = setTimeout(() => run(later), gap)
  }
  const moment = () => {
    clearTimeout(timer)
    run(GAPS_MS)
  }
  window.addEventListener('online', moment)
  document.addEventListener('visibilitychange', moment)
  return () => {
    clearTimeout(timer)
    window.removeEventListener('online', moment)
    document.removeEventListener('visibilitychange', moment)
  }
}
