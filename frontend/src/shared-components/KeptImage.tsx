import { useLayoutEffect, useRef, useState } from 'react'

import { drawKept, forgetPicture, isKept, keepPicture } from '@/infra/kept-pictures'
import { cn } from '@/utils/cn'

export function KeptImage({
  src,
  srcSet,
  sizes,
  eager = false,
  home = false,
  className,
  onLoad,
  onError
}: {
  src: string
  srcSet?: string
  sizes?: string
  eager?: boolean
  home?: boolean
  className?: string
  onLoad?: () => void
  onError?: (img: HTMLImageElement) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [cover, setCover] = useState(() => ({ src, on: isKept(src) }))
  if (cover.src !== src) setCover({ src, on: isKept(src) })
  useLayoutEffect(() => {
    if (cover.on && canvas.current) drawKept(cover.src, canvas.current)
  }, [cover])
  const uncover = () => setCover((was) => (was.src === src && was.on ? { src, on: false } : was))
  const over = /\babsolute\b/.test(className ?? '')
  return (
    <span className={cn('relative block h-full w-full', over && 'absolute inset-0')}>
      <img
        src={src}
        srcSet={srcSet}
        sizes={sizes}
        alt=""
        loading={eager || cover.on ? 'eager' : 'lazy'}
        decoding="async"
        onLoad={(e) => {
          keepPicture(src, e.currentTarget, home ? 'home' : 'board')
          if (cover.on) e.currentTarget.decode().then(uncover, uncover)
          onLoad?.()
        }}
        onError={(e) => {
          forgetPicture(src)
          uncover()
          onError?.(e.currentTarget)
        }}
        className={cn('h-full w-full object-cover', className)}
      />
      {cover.on && <canvas ref={canvas} data-kept="" aria-hidden className={cn('absolute inset-0 h-full w-full object-cover', className)} />}
    </span>
  )
}
