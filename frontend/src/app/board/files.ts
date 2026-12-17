import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

export const BOARD_FILE_LIMITS = {
  maxBytes: 25 * 1024 * 1024,
  textBytes: 64 * 1024,
  previewLines: 8
} as const

export const BOARD_ACCEPT = 'image/*,video/*,.txt,text/plain,.pdf,application/pdf'

export type BoardKind = 'image' | 'video' | 'text' | 'pdf'

const PICTURE = /\.(png|jpe?g|gif|webp|avif|heic|heif)$/i
const CLIP = /\.(mp4|webm|mov|m4v)$/i

export function boardKind(file: File): BoardKind | null {
  if (file.size <= 0 || file.size > BOARD_FILE_LIMITS.maxBytes) return null
  const name = file.name.toLowerCase()
  if (file.type.startsWith('image/') || PICTURE.test(name)) return 'image'
  if (file.type.startsWith('video/') || CLIP.test(name)) return 'video'
  if (file.type === 'text/plain' || name.endsWith('.txt')) return 'text'
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf'
  return null
}

export function boardFiles(files: readonly File[]): File[] {
  return files.filter((file) => boardKind(file) !== null)
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} b`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} kb`
  const mb = bytes / (1024 * 1024)
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} mb`
}

let workerReady = false

async function pdfjs() {
  const lib = await import('pdfjs-dist')
  if (!workerReady) {
    lib.GlobalWorkerOptions.workerSrc = workerUrl
    workerReady = true
  }
  return lib
}

const PDF_FONTS = '/pdfjs-fonts/'

function openPdf(lib: typeof import('pdfjs-dist'), src: string) {
  return lib.getDocument({ url: src, standardFontDataUrl: PDF_FONTS }).promise
}

export async function pdfPages(src: string): Promise<number> {
  const lib = await pdfjs()
  const doc = await openPdf(lib, src)
  const pages = doc.numPages
  await doc.destroy()
  return pages
}

export async function paintPdf(src: string, pageNo: number, canvas: HTMLCanvasElement, width: number): Promise<void> {
  const lib = await pdfjs()
  const doc = await openPdf(lib, src)
  try {
    const page = await doc.getPage(pageNo)
    const base = page.getViewport({ scale: 1 })
    const view = page.getViewport({ scale: Math.max(0.2, width / base.width) })
    canvas.width = Math.ceil(view.width)
    canvas.height = Math.ceil(view.height)
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    await page.render({ canvas, viewport: view }).promise
  } finally {
    await doc.destroy()
  }
}

export async function paintPdfDoc(src: string, host: HTMLElement): Promise<number> {
  const lib = await pdfjs()
  const doc = await openPdf(lib, src)
  try {
    const width = Math.max(240, host.clientWidth - 16)
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n)
      const canvas = document.createElement('canvas')
      canvas.className = 'mx-auto mb-3 block max-w-full bg-background'
      const base = page.getViewport({ scale: 1 })
      const view = page.getViewport({ scale: Math.min(2, width / base.width) })
      canvas.width = Math.ceil(view.width)
      canvas.height = Math.ceil(view.height)
      host.appendChild(canvas)
      await page.render({ canvas, viewport: view }).promise
    }
    return doc.numPages
  } finally {
    await doc.destroy()
  }
}

export async function readText(src: string): Promise<string> {
  const res = await fetch(src)
  if (!res.ok) return ''
  const blob = await res.blob()
  return blob.slice(0, BOARD_FILE_LIMITS.textBytes).text()
}

export async function videoFrame(src: string): Promise<{ poster: string; w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    video.preload = 'auto'
    video.muted = true
    video.playsInline = true
    video.src = src
    const fail = () => reject(new Error('video'))
    video.onerror = fail
    const paint = () => {
      const w = video.videoWidth || 16
      const h = video.videoHeight || 9
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      canvas.getContext('2d')?.drawImage(video, 0, 0, w, h)
      resolve({ poster: canvas.toDataURL('image/jpeg', 0.8), w, h })
    }
    video.onloadeddata = () => {
      const seek = Math.min(0.1, (video.duration || 0) / 2)
      if (seek > 0) {
        video.onseeked = paint
        video.currentTime = seek
        return
      }
      paint()
    }
  })
}
