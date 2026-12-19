import { RiCheckLine, RiCloseLine, RiDownloadLine, RiFileCopyLine } from '@remixicon/react'
import { type ReactNode, useEffect, useRef, useState } from 'react'

import { fileSize, paintPdfDoc, readText } from '@/app/board/files'
import type { PostFile } from '@/contracts/model'
import { MediaGoneNote } from '@/shared-components/MediaGoneNote'
import { SHEET_DIALOG } from '@/shared-components/MobileSheet'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const ICON =
  'flex h-7 w-7 items-center justify-center rounded-control border border-transparent text-textSecondary outline-none hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none'

function useText(src: string): string | null {
  const [text, setText] = useState<string | null>('')
  useEffect(() => {
    let dead = false
    readText(src)
      .catch(() => null)
      .then((next) => {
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
      <a href={`${src}?download=1`} download={name} aria-label="download" className={ICON}>
        <RiDownloadLine aria-hidden size={14} />
      </a>
    </Tooltip>
  )
}

function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return (
    <Tooltip content="copy">
      <button
        type="button"
        aria-label="copy"
        className={ICON}
        onClick={() => {
          void navigator.clipboard.writeText(text).then(() => {
            setCopied(true)
            window.clearTimeout(timer.current)
            timer.current = window.setTimeout(() => setCopied(false), 1200)
          })
        }}
      >
        {copied ? <RiCheckLine aria-hidden size={14} /> : <RiFileCopyLine aria-hidden size={14} />}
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
        <button type="button" aria-label="close" className={ICON} onClick={() => ref.current?.close()}>
          <RiCloseLine aria-hidden size={14} />
        </button>
      </div>
      {children}
    </dialog>
  )
}

function TextView({ file, onClose }: { file: PostFile; onClose: () => void }) {
  const text = useText(file.src)
  const lines = (text ?? '').split('\n')
  return (
    <FileDialog title={file.name} onClose={onClose}>
      <div className="mb-2 flex justify-end gap-1">
        {text !== null && <Copy text={text} />}
        <Download src={file.src} name={file.name} />
      </div>
      {text === null ? (
        <MediaGoneNote why="removed" className="m-0 self-center px-4 py-3 text-sm" />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto font-code text-xs leading-5">
          {lines.map((line, i) => (
            <div key={i} className="flex">
              <span className="w-10 shrink-0 select-none pr-3 text-right text-textTertiary">{i + 1}</span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap">{line || ' '}</span>
            </div>
          ))}
        </div>
      )}
    </FileDialog>
  )
}

function PdfPages({ src }: { src: string }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [gone, setGone] = useState(false)
  useEffect(() => {
    const host = ref.current
    if (!host) return
    let dead = false
    host.replaceChildren()
    setGone(false)
    paintPdfDoc(src, host).catch(() => {
      if (dead) return
      host.replaceChildren()
      setGone(true)
    })
    return () => {
      dead = true
      host.replaceChildren()
    }
  }, [src])
  return (
    <>
      {gone && <MediaGoneNote why="removed" className="m-0 self-center px-4 py-3 text-sm" />}
      <div ref={ref} className="min-h-0 flex-1 overflow-y-auto" />
    </>
  )
}

export function fileMeta(file: PostFile): string {
  const pages = file.pages ?? 0
  if (file.kind === 'pdf' && pages > 0) return `${pages} ${pages === 1 ? 'page' : 'pages'} · ${fileSize(file.size)}`
  return `${file.kind} · ${fileSize(file.size)}`
}

export function FileView({ file, onClose }: { file: PostFile; onClose: () => void }) {
  if (file.kind === 'text') return <TextView file={file} onClose={onClose} />
  return (
    <FileDialog title={file.name} onClose={onClose}>
      <div className="mb-2 flex justify-end">
        <Download src={file.src} name={file.name} />
      </div>
      <PdfPages src={file.src} />
    </FileDialog>
  )
}
