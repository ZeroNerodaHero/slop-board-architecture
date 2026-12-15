import type { PostImage } from '@/contracts/model'

export function readPostImage(file: File): Promise<PostImage> {
  return new Promise((resolve, reject) => {
    const src = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => resolve({ src, alt: file.name.replace(/\.[^.]+$/, ''), w: img.naturalWidth, h: img.naturalHeight })
    img.onerror = () => {
      URL.revokeObjectURL(src)
      reject(new Error('image'))
    }
    img.src = src
  })
}

export function releaseImage(image: PostImage | null) {
  if (image?.src.startsWith('blob:')) URL.revokeObjectURL(image.src)
}
