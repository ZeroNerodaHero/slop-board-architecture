import { useState } from 'react'

interface Arrivals {
  key: string
  known: Set<number> | null
  landed: Set<number>
}

export function useArrivals(ids: number[]): Set<number> {
  const key = ids.join(',')
  const [seen, setSeen] = useState<Arrivals>({ key: '', known: null, landed: new Set() })
  if (seen.key !== key) {
    const known = seen.known
    const landed = known ? new Set(ids.filter((id) => !known.has(id))) : new Set<number>()
    setSeen({ key, known: ids.length > 0 ? new Set([...(known ?? []), ...ids]) : null, landed })
  }
  return seen.landed
}
