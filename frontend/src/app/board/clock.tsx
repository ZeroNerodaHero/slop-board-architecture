import { useEffect, useState } from 'react'

import { ago } from '@/utils/since'

export function useNow(stepMs = 30000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), stepMs)
    return () => window.clearInterval(id)
  }, [stepMs])
  return now
}

export function Ago({ at, className }: { at: string | number | Date; className?: string }) {
  const now = useNow()
  const iso = new Date(at).toISOString()
  return (
    <time dateTime={iso} className={className}>
      {ago(iso, now)}
    </time>
  )
}
