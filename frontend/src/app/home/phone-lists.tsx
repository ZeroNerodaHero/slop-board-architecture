import { Button } from '@/shared-components/Button'

export function Failed({ id, words, retry }: { id: string; words: string; retry: () => void }) {
  return (
    <div id={id} aria-live="polite" className="flex h-72 flex-col items-center justify-center gap-3 text-center">
      <p className="text-textSecondary">{words}</p>
      <Button size="sm" onClick={retry}>
        try again
      </Button>
    </div>
  )
}
