import { RiCheckLine, RiCloseLine, RiDownloadLine, RiFileCopyLine, RiFullscreenLine } from '@remixicon/react'
import { type ReactNode, useEffect, useRef, useState } from 'react'

import { BOARD_FILE_LIMITS, fileSize, paintPdf, paintPdfDoc, readText } from '@/app/board/files'
import type { PostFile } from '@/contracts/model'
import { SHEET_DIALOG } from '@/shared-components/MobileSheet'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const ICON =
  'flex h-7 w-7 items-center justify-center rounded-control border border-transparent text-textSecondary outline-none hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none'

function useText(src: string): string {
  const [text, setText] = useState('')
  useEffect(() => {
    let dead = false
    readText(src).then((next) => {
      if (!dead) setText(next)
    })
    return () => {
      dead = true
    }
  }, [src])
  return text
}

function Download({ src, name }: { src: string; name: string }) {
  return (
    <Tooltip content="download">
      <a href={src} download={name} aria-label="download" className={ICON}>
        <RiDownloadLine aria-hidden size={14} />
      </a>
    </Tooltip>
  )
}

function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Tooltip content="copy">
      <button
        type="button"
        aria-label="copy"
        className={ICON}
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true)
            window.setTimeout(() => setCopied(false), 1200)
          })
        }}
      >
        {copied ? <RiCheckLine aria-hidden size={14} /> : <RiFileCopyLine aria-hidden size={14} />}
      </button>
    </Tooltip>
  )
}

function OpenButton({ onOpen }: { onOpen: () => void }) {
  return (
    <Tooltip content="fullscreen">
      <button type="button" aria-label="fullscreen" className={ICON} onClick={onOpen}>
        <RiFullscreenLine aria-hidden size={14} />
      </button>
    </Tooltip>
  )
}

function FileDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement | null>(null)
  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      className={cn(
        'm-auto hidden h-[100dvh] max-h-[100dvh] w-[min(880px,100vw)] flex-col overflow-hidden border border-primaryStroke bg-backgroundSecondary p-4 text-textPrimary backdrop:bg-black/60 open:flex',
        SHEET_DIALOG
      )}
    >
      <div className="mb-3 flex shrink-0 items-center gap-2">
        <p className="min-w-0 flex-1 truncate font-code text-xs text-textSecondary">{title}</p>
        <Tooltip content="close">
          <button type="button" aria-label="close" className={ICON} onClick={() => ref.current?.close()}>
            <RiCloseLine aria-hidden size={14} />
          </button>
        </Tooltip>
      </div>
      {children}
    </dialog>
  )
}

function TextCard({ file }: { file: PostFile }) {
  const text = useText(file.src)
  const [open, setOpen] = useState(false)
  const lines = text.split('\n')
  const preview = lines.slice(0, BOARD_FILE_LIMITS.previewLines)
  const clipped = lines.length > preview.length
  return (
    <div className="mb-2 max-w-[65ch] overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary">
      <div className="flex items-baseline gap-2 px-3 pt-2">
        <span className="min-w-0 flex-1 truncate text-sm">{file.name}</span>
        <span className="shrink-0 font-code text-xs text-textTertiary">{fileSize(file.size)}</span>
      </div>
      <div className="relative mx-3 mt-2 h-40 overflow-hidden font-code text-xs leading-5 text-textPrimary">
        {preview.map((line, i) => (
          <span key={i} className="block whitespace-pre">
            {line || ' '}
          </span>
        ))}
        {clipped && <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-backgroundSecondary" />}
      </div>
      <div className="flex justify-end gap-1 px-2 py-1.5">
        <OpenButton onOpen={() => setOpen(true)} />
        <Download src={file.src} name={file.name} />
      </div>
      {open && (
        <FileDialog title={file.name} onClose={() => setOpen(false)}>
          <div className="mb-2 flex justify-end gap-1">
            <Copy text={text} />
            <Download src={file.src} name={file.name} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto font-code text-xs leading-5">
            {lines.map((line, i) => (
              <div key={i} className="flex">
                <span className="w-10 shrink-0 select-none pr-3 text-right text-textTertiary">{i + 1}</span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap">{line || ' '}</span>
              </div>
            ))}
          </div>
        </FileDialog>
      )}
    </div>
  )
}

function PdfThumb({ src }: { src: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let dead = false
    setReady(false)
    paintPdf(src, 1, canvas, 192)
      .then(() => {
        if (!dead) setReady(true)
      })
      .catch(() => undefined)
    return () => {
      dead = true
    }
  }, [src])
  return (
    <>
      {!ready && <span aria-hidden className="absolute inset-0 animate-pulse bg-backgroundTertiary motion-reduce:animate-none" />}
      <canvas ref={ref} className={cn('block h-full w-full bg-white object-contain', !ready && 'invisible')} />
    </>
  )
}

function PdfPages({ src }: { src: string }) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const host = ref.current
    if (!host) return
    let dead = false
    host.replaceChildren()
    paintPdfDoc(src, host).catch(() => {
      if (!dead) host.replaceChildren()
    })
    return () => {
      dead = true
      host.replaceChildren()
    }
  }, [src])
  return <div ref={ref} className="min-h-0 flex-1 overflow-y-auto" />
}

function PdfCard({ file }: { file: PostFile }) {
  const [open, setOpen] = useState(false)
  const pages = file.pages ?? 0
  return (
    <div className="mb-2 flex max-w-[65ch] gap-3 overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary p-2">
      <div className="relative aspect-[3/4] w-32 shrink-0 overflow-hidden rounded-card border border-primaryStroke bg-white">
        <PdfThumb src={file.src} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm">{file.name}</span>
        <span className="mt-1 font-code text-xs text-textTertiary">
          {pages > 0 ? `${pages} ${pages === 1 ? 'page' : 'pages'}` : 'pdf'}
          <span className="px-1.5">·</span>
          {fileSize(file.size)}
        </span>
        <div className="mt-auto flex justify-end gap-1">
          <OpenButton onOpen={() => setOpen(true)} />
          <Download src={file.src} name={file.name} />
        </div>
      </div>
      {open && (
        <FileDialog title={file.name} onClose={() => setOpen(false)}>
          <div className="mb-2 flex justify-end">
            <Download src={file.src} name={file.name} />
          </div>
          <PdfPages src={file.src} />
        </FileDialog>
      )}
    </div>
  )
}

function VideoCard({ file }: { file: PostFile }) {
  return (
    <div className="mb-2 aspect-video w-full max-w-sm overflow-hidden rounded-card border border-primaryStroke bg-background">
      <video src={file.src} poster={file.poster} controls playsInline preload="metadata" className="h-full w-full" />
    </div>
  )
}

export function BoardFiles({ files }: { files: PostFile[] }) {
  if (files.length === 0) return null
  return (
    <div className="mt-2">
      {files.map((file) =>
        file.kind === 'video' ? (
          <VideoCard key={file.src} file={file} />
        ) : file.kind === 'pdf' ? (
          <PdfCard key={file.src} file={file} />
        ) : (
          <TextCard key={file.src} file={file} />
        )
      )}
    </div>
  )
}
