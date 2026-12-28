export type Tries = {
  broken: ReadonlySet<string>
  passed: ReadonlySet<string>
  drawn: string | null
  loading: readonly string[]
  spent: boolean
  stopped: boolean
  redone: ReadonlyMap<string, number>
}

export type Layer = { src: string; key: string }

const TRIES = 8
const NONE: ReadonlySet<string> = new Set()

export function firstTries(spent = false): Tries {
  return { broken: NONE, passed: NONE, drawn: null, loading: [], spent, stopped: false, redone: new Map() }
}

function newerThanDrawn(tries: Tries, srcs: readonly string[]): readonly string[] {
  const drawnAt = tries.drawn === null ? -1 : srcs.indexOf(tries.drawn)
  return drawnAt < 0 ? srcs : srcs.slice(0, drawnAt)
}

export function pictureLayers(tries: Tries, srcs: readonly string[]): { layers: Layer[]; spare: boolean } {
  const drawnAt = tries.drawn === null ? -1 : srcs.indexOf(tries.drawn)
  const newer = newerThanDrawn(tries, srcs)
  const next = tries.stopped && picturesWaited(tries, srcs).length > 0 ? undefined : newer.slice(0, TRIES).find((src) => !tries.broken.has(src))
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

export function picturesWaited(tries: Tries, srcs: readonly string[]): string[] {
  const newer = newerThanDrawn(tries, srcs).slice(0, TRIES)
  const tried = newer.findIndex((src) => !tries.broken.has(src))
  const lost = tried < 0 ? newer : newer.slice(0, tried)
  const first = lost.findIndex((src) => !tries.passed.has(src))
  return first < 0 ? [...lost] : lost.slice(0, first + 1)
}

export function pictureLost(tries: Tries, srcs: readonly string[], src: string, hidden: boolean): Tries {
  const drawn = tries.drawn === src ? null : tries.drawn
  const redone = new Map(tries.redone).set(src, (tries.redone.get(src) ?? 0) + 1)
  const lost = { ...tries, drawn, redone, broken: new Set(tries.broken).add(src) }
  return hidden ? { ...lost, loading: stillLoading(tries, srcs), stopped: true } : { ...lost, stopped: false }
}

export function pictureDrawn(tries: Tries, src: string): Tries {
  return { ...tries, drawn: src }
}

function goOn(tries: Tries, srcs: readonly string[]): Tries {
  return { ...tries, loading: stillLoading(tries, srcs), spent: pictureLayers(tries, srcs).spare, stopped: false }
}

export function pictureBack(tries: Tries, srcs: readonly string[], src: string): Tries {
  const without = (all: ReadonlySet<string>) => new Set([...all].filter((one) => one !== src))
  return { ...goOn(tries, srcs), broken: without(tries.broken), passed: without(tries.passed) }
}

export function picturePassed(tries: Tries, srcs: readonly string[], src: string): Tries {
  return { ...goOn(tries, srcs), passed: new Set(tries.passed).add(src) }
}
