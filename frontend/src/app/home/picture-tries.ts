export type Tries = {
  round: number
  broken: ReadonlySet<string>
  drawn: string | null
  loading: readonly string[]
  spent: boolean
  stopped: boolean
  redone: ReadonlyMap<string, number>
}

export type AfterLoss = 'again' | 'next' | 'stop'

export type Layer = { src: string; key: string }

const TRIES = 8
const NONE: ReadonlySet<string> = new Set()

export function firstTries(round: number, spent = false): Tries {
  return { round, broken: NONE, drawn: null, loading: [], spent, stopped: false, redone: new Map() }
}

export function pictureLayers(tries: Tries, srcs: readonly string[]): { layers: Layer[]; spare: boolean } {
  const drawnAt = tries.drawn === null ? -1 : srcs.indexOf(tries.drawn)
  const newer = drawnAt < 0 ? srcs : srcs.slice(0, drawnAt)
  const next = tries.stopped ? undefined : newer.slice(0, TRIES).find((src) => !tries.broken.has(src))
  const asked = newer.filter((src) => src === next || (tries.loading.includes(src) && !tries.broken.has(src)))
  const shown = [...asked, ...srcs.slice(drawnAt, drawnAt < 0 ? 0 : drawnAt + 1)].reverse()
  return {
    layers: shown.map((src) => ({ src, key: `${tries.redone.get(src) ?? 0} ${src}` })),
    spare: drawnAt < 0 && (asked.length === 0 || tries.spent)
  }
}

function stillLoading(tries: Tries, srcs: readonly string[]): string[] {
  return pictureLayers(tries, srcs)
    .layers.map(({ src }) => src)
    .filter((src) => src !== tries.drawn)
}

export function pictureLost(tries: Tries, srcs: readonly string[], src: string, since: number, then: AfterLoss): Tries {
  const drawn = tries.drawn === src ? null : tries.drawn
  const redone = new Map(tries.redone).set(src, (tries.redone.get(src) ?? 0) + 1)
  if (then === 'again' && since < tries.round) return { ...tries, drawn, redone }
  const broken = new Set(tries.broken).add(src)
  if (then === 'stop') return { ...tries, drawn, redone, broken, loading: stillLoading(tries, srcs), stopped: true }
  return { ...tries, drawn, redone, broken }
}

export function pictureDrawn(tries: Tries, src: string): Tries {
  return { ...tries, drawn: src }
}

export function triedAgain(tries: Tries, srcs: readonly string[], round: number): Tries {
  return { ...tries, round, broken: NONE, loading: stillLoading(tries, srcs), spent: pictureLayers(tries, srcs).spare, stopped: false }
}
