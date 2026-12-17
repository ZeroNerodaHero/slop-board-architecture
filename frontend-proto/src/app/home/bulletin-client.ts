import { composeBulletin, type BulletinLayout, type BulletinWindow } from '@/app/home/bulletin-service'

export type { BulletinItem, BulletinLayout, BulletinReply, BulletinWindow, Placement, SizeClass } from '@/app/home/bulletin-service'

export function fetchBulletinLayout(win: BulletinWindow): Promise<BulletinLayout> {
  return Promise.resolve(composeBulletin(win))
}
