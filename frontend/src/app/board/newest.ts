interface Mark {
  whole: number | null
  told: number | null
  framed: number
  missed: number
  tried: boolean
  asks: number
}

const marks = new Map<string, Mark>()

function markOf(key: string): Mark {
  let mark = marks.get(key)
  if (!mark) {
    mark = { whole: null, told: null, framed: 0, missed: 0, tried: false, asks: 0 }
    marks.set(key, mark)
  }
  return mark
}

function wanted(mark: Mark): number | null {
  return mark.told === null ? null : Math.max(mark.told, mark.missed)
}

function whole(mark: Mark): boolean {
  const need = wanted(mark)
  return need !== null && mark.whole !== null && mark.whole >= need
}

export function newLink() {
  for (const mark of marks.values()) {
    if (whole(mark)) mark.whole = Math.max(mark.whole ?? 0, mark.framed)
    Object.assign(mark, { told: null, framed: 0, missed: 0, tried: false })
  }
}

export function newestIs(key: string, id: number) {
  const mark = markOf(key)
  if (whole(mark)) return
  mark.told = id
  mark.tried = false
}

export function framed(key: string, id: number, shown: boolean) {
  const mark = markOf(key)
  if (shown) mark.framed = Math.max(mark.framed, id)
  else mark.missed = Math.max(mark.missed, id)
}

export function asking(key: string): (upTo: number | null) => void {
  const mark = markOf(key)
  const ask = ++mark.asks
  return (upTo) => {
    if (mark.asks === ask) mark.whole = upTo
  }
}

export function newestKnown(key: string): number {
  return wanted(markOf(key)) ?? 0
}

export function takeGap(key: string): boolean {
  const mark = markOf(key)
  if (mark.whole === null || wanted(mark) === null || whole(mark) || mark.tried) return false
  mark.tried = true
  return true
}
