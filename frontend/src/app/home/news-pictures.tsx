import { useState } from 'react'

import { shapeOf } from '@/app/home/gallery-boxes'
import { NewsGallery } from '@/app/home/news-gallery'
import type { SiteNewsPicture } from '@/contracts/get-site-news'
import type { MediaItem } from '@/infra/media-gallery'
import { thumbSrc } from '@/infra/thumb'
import { MediaBox } from '@/shared-components/MediaBox'
import { MediaView } from '@/shared-components/MediaView'

const PRESS =
  "absolute inset-0 cursor-pointer after:pointer-events-none after:absolute after:inset-0 after:z-[1] after:rounded-card after:border after:border-transparent after:content-[''] hover:after:border-primaryStroke focus-visible:outline-none focus-visible:after:border-primaryBlue"

const itemOf = (picture: SiteNewsPicture): MediaItem => ({ kind: 'picture', id: picture.id, ratio: shapeOf(picture) })

export function NewsPictures({ pictures, className }: { pictures: readonly SiteNewsPicture[]; className?: string }) {
  const [open, setOpen] = useState<string | null>(null)
  const at = pictures.findIndex((one) => one.id === open)
  const place = (i: number) => (pictures.length > 1 ? ` ${i + 1} of ${pictures.length}` : '')
  return (
    <>
      <NewsGallery pictures={pictures} className={className}>
        {(picture, i) => (
          <button type="button" aria-label={`open image${place(i)}`} aria-haspopup="dialog" onClick={() => setOpen(picture.id)} className={PRESS}>
            <MediaBox src={thumbSrc(picture.src, 816)} fit="contain" className="absolute inset-0" />
          </button>
        )}
      </NewsGallery>
      {at >= 0 && (
        <MediaView
          items={pictures.map(itemOf)}
          at={at}
          loop={false}
          thumbs
          onStep={(by) => setOpen(pictures[at + by]?.id ?? open)}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}
