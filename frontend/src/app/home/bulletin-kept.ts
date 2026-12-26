import { useLayoutEffect, useState } from 'react'

import type { BulletinItem } from '@/app/home/bulletin-service'

export interface KeptBulletin {
  held: BulletinItem[] | null
  newest: number
}

let seed: number | null = null
let kept: KeptBulletin = { held: null, newest: 0 }

export const bulletinSeed = (): number => (seed ??= Math.floor(Math.random() * 2 ** 32) >>> 0)

export const newestThread = (items: readonly BulletinItem[]): number => items.reduce((newest, item) => Math.max(newest, item.at), 0)

export function useKeptBulletin() {
  const [now, set] = useState(kept)
  useLayoutEffect(() => {
    kept = now
  }, [now])
  return [now, set] as const
}
