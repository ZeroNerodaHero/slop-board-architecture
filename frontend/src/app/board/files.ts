import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

export type BoardKind = 'image' | 'video' | 'text' | 'pdf'

const MAX_BYTES: Record<BoardKind, number> = {
  image: 10 * 1024 * 1024,
  video: 25 * 1024 * 1024,
  pdf: 25 * 1024 * 1024,
  text: 64 * 1024
}

const MAX_VIDEO_MS = 2 * 60 * 1000
const MAX_PDF_PAGES = 50

export const PREVIEW_LINES = 8

const TOO_BIG: Record<BoardKind, string> = {
  image: 'picture too big. 10 mb at most',
  video: 'video too big. 25 mb at most',
  pdf: 'file too big. 25 mb at most',
  text: 'text too big. 64 kb at most'
}

const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

export const PICTURE_ACCEPT = PICTURE_TYPES.join(',')

export const VIDEO_ACCEPT = 'video/*'

export const DOC_ACCEPT = '.txt,text/plain,.pdf,application/pdf'

export const FILE_ACCEPT = `${VIDEO_ACCEPT},${DOC_ACCEPT}`

export const BOARD_ACCEPT = `${PICTURE_ACCEPT},${FILE_ACCEPT}`

const PICTURE = /\.(png|jpe?g|gif|webp)$/i
const CLIP = /\.(mp4|webm|mov|m4v)$/i

function kindOf(file: File): BoardKind | null {
  const name = file.name.toLowerCase()
  if (PICTURE_TYPES.includes(file.type) || (!file.type.startsWith('image/') && PICTURE.test(name))) return 'image'
  if (file.type.startsWith('video/') || CLIP.test(name)) return 'video'
  if (file.type === 'text/plain' || name.endsWith('.txt')) return 'text'
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf'
  return null
}

export function boardKind(file: File): BoardKind | null {
  return file.size > 0 ? kindOf(file) : null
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

async function pdfPages(file: File): Promise<number> {
  const lib = await pdfjs()
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), standardFontDataUrl: PDF_FONTS }).promise
  try {
    return doc.numPages
  } finally {
    await doc.destroy()
  }
}

function videoMs(file: File): Promise<number> {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.preload = 'metadata'
  return new Promise<number>((done) => {
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration * 1000 : 0)
    video.onerror = () => done(0)
    video.src = url
  }).finally(() => URL.revokeObjectURL(url))
}

export async function refusalOf(file: File, kind: BoardKind): Promise<string | null> {
  if (file.size > MAX_BYTES[kind]) return TOO_BIG[kind]
  if (kind === 'video' && (await videoMs(file)) > MAX_VIDEO_MS) return 'video too long. 2 minutes at most'
  if (kind === 'pdf' && (await pdfPages(file).catch(() => 0)) > MAX_PDF_PAGES) return 'pdf too long. 50 pages at most'
  return null
}

export async function readText(src: string): Promise<string | null> {
  const res = await fetch(src)
  if (!res.ok) return null
  const blob = await res.blob()
  return blob.slice(0, MAX_BYTES.text).text()
}
