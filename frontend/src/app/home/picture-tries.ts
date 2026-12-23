export type Tries = {
  round: number
  broken: ReadonlySet<string>
  drawn: string | null
  spent: boolean
  redone: ReadonlyMap<string, number>
}

export type Layer = { src: string; key: string }

const TRIES = 8
const NONE: ReadonlySet<string> = new Set()

export function firstTries(round: number): Tries {
  return { round, broken: NONE, drawn: null, spent: false, redone: new Map() }
}

export function pictureLayers(tries: Tries, srcs: readonly string[]): { layers: Layer[]; spare: boolean } {
  const next = srcs.slice(0, TRIES).find((src) => src === tries.drawn || !tries.broken.has(src))
  const drawn = tries.drawn !== null && srcs.includes(tries.drawn) ? tries.drawn : undefined
  const shown = [...new Set([drawn, next])].filter((src) => src !== undefined)
  return {
    layers: shown.map((src) => ({ src, key: `${tries.redone.get(src) ?? 0} ${src}` })),
    spare: drawn === undefined && (next === undefined || tries.spent)
  }
}

export function pictureLost(tries: Tries, src: string, since: number): Tries {
  const drawn = tries.drawn === src ? null : tries.drawn
  if (since < tries.round) return { ...tries, drawn, redone: new Map(tries.redone).set(src, tries.round) }
  return { ...tries, drawn, broken: new Set(tries.broken).add(src) }
}

export function pictureDrawn(tries: Tries, src: string): Tries {
  return { ...tries, drawn: src }
}

export function triedAgain(tries: Tries, srcs: readonly string[], round: number): Tries {
  return { ...tries, round, broken: NONE, spent: pictureLayers(tries, srcs).spare }
}
