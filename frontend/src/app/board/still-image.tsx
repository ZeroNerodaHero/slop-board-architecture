import { useLayoutEffect, useRef, useState } from 'react'

import { drawKept, forgetPicture, isKept, keepPicture } from '@/infra/kept-pictures'

const LONGEST = 640

export function drawStill(img: HTMLImageElement, canvas: HTMLCanvasElement) {
  const scale = Math.min(1, LONGEST / Math.max(img.naturalWidth, img.naturalHeight, 1))
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  const pen = canvas.getContext('2d')
  if (!pen) return
  pen.imageSmoothingQuality = 'high'
  pen.drawImage(img, 0, 0, canvas.width, canvas.height)
}

export function StillImage({ src, eager, home, onLoad, onError }: { src: string; eager: boolean; home: boolean; onLoad: () => void; onError: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [kept] = useState(() => isKept(src))
  useLayoutEffect(() => {
    if (canvas.current && drawKept(src, canvas.current)) onLoad()
  }, [src])
  return (
    <span className="relative block h-full w-full">
      <img
        src={src}
        alt=""
        loading={eager || kept ? 'eager' : 'lazy'}
        decoding="async"
        onLoad={(e) => {
          if (canvas.current) drawStill(e.currentTarget, canvas.current)
          keepPicture(src, e.currentTarget, home ? 'home' : 'board')
          onLoad()
        }}
        onError={() => {
          forgetPicture(src)
          onError()
        }}
        className="invisible h-full w-full object-cover"
      />
      <canvas ref={canvas} data-still="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
    </span>
  )
}
