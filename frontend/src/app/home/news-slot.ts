export type NewsSlot = 'loading' | 'failed' | 'empty' | 'list'

export function newsSlot({ loading, failed, count }: { loading: boolean; failed: boolean; count: number }): NewsSlot {
  if (failed) return 'failed'
  if (loading) return 'loading'
  return count === 0 ? 'empty' : 'list'
}
