import { RiCheckLine, RiCloseLine, RiDownloadLine, RiFileCopyLine } from '@remixicon/react'
import { type ReactNode, useEffect, useReducer, useRef, useState } from 'react'

import { FileGone, fileSize, paintPdfDoc, readText } from '@/app/board/files'
import { Failed } from '@/app/home/phone-lists'
import type { PostFile } from '@/contracts/model'
import { copyInside } from '@/infra/copy-text'
import { MediaGoneNote } from '@/shared-components/MediaGoneNote'
import { SHEET_DIALOG } from '@/shared-components/MobileSheet'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const ICON =
  'flex h-7 w-7 items-center justify-center rounded-control border border-transparent text-textSecondary outline-none hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none'

type Miss = 'removed' | 'failed'

const missOf = (err: unknown): Miss => (err instanceof FileGone ? 'removed' : 'failed')

interface Read {
  text: string
  miss: Miss | null
}

const WAITING: Read = { text: '', miss: null }

function useText(src: string): Read & { again: () => void } {
  const [read, setRead] = useState(WAITING)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    let dead = false
    readText(src)
      .then(
        (text): Read => ({ text, miss: null }),
        (err: unknown): Read => ({ text: '', miss: missOf(err) })
      )
      .then((next) => {
        if (!dead) setRead(next)
      })
    return () => {
      dead = true
    }
  }, [src, turn])
  const again = () => {
    setRead(WAITING)
    setTurn(turn + 1)
  }
  return { ...read, again }
}

function Missing({ miss, again }: { miss: Miss; again: () => void }) {
  if (miss === 'removed') return <MediaGoneNote why="removed" className="m-0 self-center px-4 py-3 text-sm" />
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center">
      <Failed id="file-failed" words="could not load" retry={again} />
    </div>
  )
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
  const [copied, setCopied] = useState<boolean | null>(null)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return (
    <Tooltip content={copied === false ? 'could not copy' : 'copy'} open={copied === false}>
      <button
        type="button"
        aria-label="copy"
        className={ICON}
        onClick={(e) => {
          void copyInside(text, e.currentTarget.closest('dialog')).then((ok) => {
            setCopied(ok)
            window.clearTimeout(timer.current)
            timer.current = window.setTimeout(() => setCopied(null), 1200)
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
  const { text, miss, again } = useText(file.src)
  const lines = text.split('\n')
  return (
    <FileDialog title={file.name} onClose={onClose}>
      <div className="mb-2 flex justify-end gap-1">
        {!miss && <Copy text={text} />}
        <Download src={file.src} name={file.name} />
      </div>
      {miss ? (
        <Missing miss={miss} again={again} />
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
  const [miss, setMiss] = useState<Miss | null>(null)
  const [turn, again] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const host = ref.current
    if (!host) return
    let dead = false
    host.replaceChildren()
    setMiss(null)
    paintPdfDoc(src, host).catch((err: unknown) => {
      if (dead) return
      host.replaceChildren()
      setMiss(missOf(err))
    })
    return () => {
      dead = true
      host.replaceChildren()
    }
  }, [src, turn])
  return (
    <>
      {miss && <Missing miss={miss} again={again} />}
      <div ref={ref} className={cn('min-h-0 flex-1 overflow-y-auto', miss === 'failed' && 'hidden')} />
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
