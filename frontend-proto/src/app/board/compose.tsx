import { useAtomValue } from 'jotai'
import { useState, type ReactNode } from 'react'

import { meAtom } from '@/infra/atoms/auth-atoms'
import { Checkbox } from '@/shared-components/user-modal/parts'

export function useAuthor(): string | undefined {
  const me = useAtomValue(meAtom)
  return typeof me === 'string' ? me : undefined
}

export function useTrip() {
  const [on, setOn] = useState(false)
  const [secret, setSecret] = useState('')
  const tripcode = on && secret.trim() ? secret.trim() : undefined
  const field: ReactNode = (
    <div className="flex h-8 items-center gap-2">
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={on} onChange={(e) => setOn(e.target.checked)} />
        tripcode
      </label>
      <input
        type="password"
        value={secret}
        disabled={!on}
        placeholder="tripcode"
        aria-label="tripcode"
        onChange={(e) => setSecret(e.target.value)}
        className="h-8 w-28 rounded-control border border-primaryStroke bg-background px-2 text-sm outline-none focus-visible:border-primaryBlue disabled:opacity-40"
      />
    </div>
  )
  return { tripcode, field, clear: () => setSecret('') }
}
