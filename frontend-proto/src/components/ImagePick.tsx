import { useRef } from 'react'

import { Button } from '@/components/Button'
import { fieldClass } from '@/components/Marks'
import { shrinkImage } from '@/lib/text'
import type { PostImage } from '@/contracts/model'

export function ImagePick({
  id,
  image,
  bad,
  onImage,
  onBad
}: {
  id: string
  image: PostImage | null
  bad: boolean
  onImage: (image: PostImage | null) => void
  onBad: (bad: boolean) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="relative flex items-center gap-2">
      <input
        ref={input}
        id={id}
        type="file"
        accept="image/*"
        className="sr-only"
        aria-label="image"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          void shrinkImage(file).then((src) => {
            if (!src) {
              onBad(true)
              return
            }
            onBad(false)
            onImage({ src, alt: 'post image' })
          })
        }}
      />
      <Button size="sm" aria-invalid={bad || undefined} onClick={() => input.current?.click()}>
        image
      </Button>
      <span className="relative h-12 w-16 shrink-0 overflow-hidden rounded-card border border-primaryStroke bg-background">
        {image && <img src={image.src} alt={image.alt} className="h-full w-full object-cover" />}
      </span>
      <Button size="sm" className={image ? '' : 'invisible'} disabled={!image} onClick={() => onImage(null)}>
        remove
      </Button>
    </div>
  )
}

export function TripField({ id, on, secret, setOn, setSecret }: { id: string; on: boolean; secret: string; setOn: (on: boolean) => void; setSecret: (secret: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <Button size="sm" aria-pressed={on} variant={on ? 'outline' : 'secondary'} onClick={() => setOn(!on)}>
        tripcode
      </Button>
      <input
        id={id}
        value={secret}
        disabled={!on}
        placeholder="secret"
        aria-label="tripcode"
        onChange={(e) => setSecret(e.target.value)}
        className={fieldClass}
      />
    </div>
  )
}
