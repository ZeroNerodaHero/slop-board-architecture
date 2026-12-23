import { useRef } from 'react'

const LONGEST = 640

function draw(img: HTMLImageElement, canvas: HTMLCanvasElement) {
  const scale = Math.min(1, LONGEST / Math.max(img.naturalWidth, img.naturalHeight, 1))
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
  const pen = canvas.getContext('2d')
  if (!pen) return
  pen.imageSmoothingQuality = 'high'
  pen.drawImage(img, 0, 0, canvas.width, canvas.height)
}

export function StillImage({ src, eager, onLoad, onError }: { src: string; eager: boolean; onLoad: () => void; onError: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  return (
    <span className="relative block h-full w-full">
      <img
        src={src}
        alt=""
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        onLoad={(e) => {
          if (canvas.current) draw(e.currentTarget, canvas.current)
          onLoad()
        }}
        onError={onError}
        className="invisible h-full w-full object-cover"
      />
      <canvas ref={canvas} data-still="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
    </span>
  )
}
