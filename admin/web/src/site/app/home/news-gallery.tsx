import type { ReactNode } from 'react'

import { galleryBoxes, type Shape } from '@/app/home/gallery-boxes'
import { cn } from '@/utils/cn'

export const GALLERY = 'flex flex-wrap items-start gap-[var(--gallery-gap)] [--gallery-gap:6px]'
export const TALL = '[--gallery-tall:40rem] max-md:[--gallery-tall:30rem]'
export const PICTURE =
  "relative block overflow-hidden rounded-card bg-backgroundTertiary after:pointer-events-none after:absolute after:inset-0 after:rounded-card after:border after:border-secondaryStroke after:content-['']"

interface Props<T extends Shape> {
  pictures: readonly T[]
  className?: string
  children: (picture: T, at: number) => ReactNode
}

export function NewsGallery<T extends Shape & { id: string }>({ pictures, className, children }: Props<T>) {
  if (pictures.length === 0) return null
  const boxes = galleryBoxes(pictures)
  return (
    <span data-news-pictures={pictures.length} className={cn(GALLERY, TALL, className)}>
      {pictures.map((picture, i) => (
        <span key={picture.id} style={boxes[i]} className={PICTURE}>
          {children(picture, i)}
        </span>
      ))}
    </span>
  )
}
