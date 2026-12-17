const pending = new Set<number>()
let rev = 0
const listeners = new Set<() => void>()

function emit() {
  rev += 1
  listeners.forEach((fn) => fn())
}

export function sendFriendRequest(body: { postId: number }): { ok: true } {
  pending.add(body.postId)
  emit()
  return { ok: true }
}

export function friendRequestPending(postId: number): boolean {
  return pending.has(postId)
}

export function friendRequestVersion(): number {
  return rev
}

export function subscribeFriendRequests(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
