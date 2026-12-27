import { type Favorite } from '@/infra/favorites'
import { placeOf } from '@/infra/my-threads'

export interface Taken {
  order: string[]
  threads: ReadonlyMap<string, Favorite>
  ended: ReadonlySet<string>
}

export interface Slot<T> {
  place: string
  thread: T | null
}

export const NONE_TAKEN: Taken = { order: [], threads: new Map(), ended: new Set() }

export function slotsOf<T extends Favorite>(threads: T[], { order, threads: taken, ended }: Taken): Slot<T | Favorite>[] {
  if (taken.size === 0) return threads.map((thread) => ({ place: placeOf(thread), thread }))
  const now = new Map(threads.map((thread) => [placeOf(thread), thread]))
  const fresh = threads.filter((thread) => !order.includes(placeOf(thread))).map((thread) => ({ place: placeOf(thread), thread }))
  const rest = order.flatMap((place): Slot<T | Favorite>[] => {
    const thread = now.get(place)
    const was = taken.get(place)
    if (thread) return [{ place, thread: was ? { ...thread, unread: Math.max(thread.unread, was.unread) } : thread }]
    if (!was) return []
    return [{ place, thread: ended.has(place) ? null : was }]
  })
  return [...fresh, ...rest]
}

export function take(was: Taken, slots: Slot<Favorite>[], place: string): Taken {
  const thread = slots.find((slot) => slot.place === place)?.thread
  if (!thread) return was
  const ended = new Set(was.ended)
  ended.delete(place)
  return { order: slots.map((slot) => slot.place), threads: new Map(was.threads).set(place, thread), ended }
}

export function end(was: Taken, place: string): Taken {
  return was.threads.has(place) ? { ...was, ended: new Set(was.ended).add(place) } : was
}
