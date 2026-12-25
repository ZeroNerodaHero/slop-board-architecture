import type { BoardKind } from '@/app/board/files'

export interface Check<T> {
  id: string
  kinds: readonly { kind: BoardKind }[]
  added: T[]
  refused: string | null
  waited: boolean
  left: boolean
  done: Promise<void>
  end: () => void
}

export class FileRefused extends Error {}

export function startCheck<T>(id: string, kinds: readonly BoardKind[]): Check<T> {
  let end = () => {}
  const done = new Promise<void>((resolve) => {
    end = resolve
  })
  return { id, kinds: kinds.map((kind) => ({ kind })), added: [], refused: null, waited: false, left: false, done, end }
}

export function leaveCheck<T>(check: Check<T>) {
  Object.assign(check, { left: true, added: [], refused: null })
  check.end()
}

export async function allChecked<T>(checks: readonly Check<T>[]): Promise<T[]> {
  await Promise.all(
    checks.map(async (check) => {
      await check.done
      if (check.refused) throw new FileRefused(check.refused)
    })
  )
  return checks.flatMap((check) => check.added)
}
