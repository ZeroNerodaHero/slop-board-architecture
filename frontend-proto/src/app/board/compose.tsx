import {
  RiCloseLine,
  RiCollapseDiagonalLine,
  RiExpandDiagonalLine,
  RiImageAddLine,
  RiKey2Line,
  RiRefreshLine
} from '@remixicon/react'
import { useAtomValue } from 'jotai'
import {
  type ClipboardEvent,
  type CSSProperties,
  type FormEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { useNavigate } from 'react-router-dom'

import { readPostImage } from '@/app/board/image'
import type { PostImage } from '@/contracts/model'
import { openThread } from '@/contracts/open-thread'
import { postReply } from '@/contracts/post-reply'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { imageFiles } from '@/infra/file-drop'
import { TOOL } from '@/shared-components/about/BlockTools'
import { Button } from '@/shared-components/Button'
import { DropTarget, useFileDrop } from '@/shared-components/FileDrop'
import { COMPOSER_SLOT, FIELD_BUTTON, FIELD_BUTTON_SQUARE, INPUT } from '@/shared-components/input'
import { focusOnOpen, SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet'
import { Tooltip } from '@/shared-components/Tooltip'
import { useTurnstile } from '@/shared-components/Turnstile'
import { cn } from '@/utils/cn'

const STAGE_ICON =
  'flex h-8 w-8 items-center justify-center rounded-control border border-white/15 bg-black/75 text-white transition-colors duration-100 hover:bg-black focus-visible:border-primaryBlue focus-visible:outline-none max-md:h-10 max-md:w-10'

export function useAuthor(): string | undefined {
  const me = useAtomValue(meAtom)
  return typeof me === 'string' ? me : undefined
}

export function pastedImage(data: DataTransfer | null): File | null {
  if (!data) return null
  const direct = imageFiles([...data.files])[0]
  if (direct) return direct
  for (const item of data.items) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) return file
    }
  }
  return null
}

export function imageBox(image: PostImage, maxW: number, maxH: number): CSSProperties {
  const w = Math.max(1, image.w || 320)
  const h = Math.max(1, image.h || 240)
  const ratio = w / h
  const width = Math.min(maxW, Math.round(maxH * ratio))
  return { width, maxWidth: '100%', aspectRatio: `${w} / ${h}` }
}

export function PostImageView({
  image,
  variant,
  expanded,
  onToggle
}: {
  image: PostImage
  variant: 'op' | 'reply'
  expanded: boolean
  onToggle: () => void
}) {
  const style = expanded ? imageBox(image, 960, 720) : variant === 'op' ? imageBox(image, 560, 380) : imageBox(image, 340, 240)
  return (
    <button
      type="button"
      aria-label={expanded ? 'collapse image' : 'expand image'}
      aria-expanded={expanded}
      onClick={onToggle}
      style={style}
      className={cn(
        'group/img relative mt-3 block max-w-full overflow-hidden rounded-card border border-primaryStroke bg-background text-left transition-colors duration-100 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none',
        expanded ? 'cursor-zoom-out' : 'cursor-zoom-in'
      )}
    >
      <img src={image.src} alt={image.alt} width={image.w} height={image.h} className="block h-full w-full object-contain" />
      <span
        aria-hidden
        className="pointer-events-none absolute bottom-2 right-2 flex items-center gap-1.5 rounded-control border border-white/10 bg-black/75 px-2 py-0.5 font-code text-[11px] tabular-nums text-white opacity-75 transition-opacity duration-150 group-hover/img:opacity-100 group-focus-visible/img:opacity-100"
      >
        {expanded ? <RiCollapseDiagonalLine size={12} /> : <RiExpandDiagonalLine size={12} />}
        {image.w}×{image.h}
      </span>
    </button>
  )
}

export function useTrip(idPrefix: string) {
  const [open, setOpen] = useState(false)
  const [secret, setSecret] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const tripcode = secret.trim() || undefined

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  const control: ReactNode = (
    <div className="flex min-w-0 items-center gap-1.5">
      <Tooltip content="tripcode">
        <button
          id={`${idPrefix}-trip-toggle`}
          type="button"
          aria-label="tripcode"
          aria-pressed={open || !!tripcode}
          onClick={() => setOpen((was) => !was)}
          className={cn(COMPOSER_SLOT, FIELD_BUTTON, FIELD_BUTTON_SQUARE, (open || !!tripcode) && 'border-primaryBlue text-primaryBlue')}
        >
          <RiKey2Line aria-hidden size={16} />
        </button>
      </Tooltip>
      {open && (
        <div className="relative flex items-center">
          <input
            ref={inputRef}
            id={`${idPrefix}-trip`}
            type="password"
            value={secret}
            placeholder="tripcode"
            aria-label="tripcode"
            autoComplete="off"
            onChange={(e) => setSecret(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return
              e.stopPropagation()
              setOpen(false)
            }}
            className={cn(INPUT, 'h-8 w-36 pr-7 text-sm max-md:h-10 max-md:w-32')}
          />
          {secret && (
            <Tooltip content="clear">
              <button
                type="button"
                aria-label="clear tripcode"
                onClick={() => setSecret('')}
                className="absolute right-1.5 flex h-5 w-5 items-center justify-center rounded-control text-textTertiary transition-colors duration-100 hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
              >
                <RiCloseLine aria-hidden size={13} />
              </button>
            </Tooltip>
          )}
        </div>
      )}
    </div>
  )

  return {
    tripcode,
    control,
    clear: () => {
      setSecret('')
      setOpen(false)
    }
  }
}

export function NewThreadDialog({
  board,
  initialImage,
  onClose
}: {
  board: string
  initialImage: PostImage | null
  onClose: () => void
}) {
  const navigate = useNavigate()
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const pressedBackdrop = useRef(false)
  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')
  const [image, setImage] = useState<PostImage | null>(() => initialImage)
  const [bad, setBad] = useState(false)
  const author = useAuthor()
  const trip = useTrip('thread')
  const human = useTurnstile('thread-turnstile')

  const loadFile = (file: File) => {
    readPostImage(file).then(
      (next) => {
        setImage(next)
        setBad(false)
      },
      () => setBad(true)
    )
  }

  const drop = useFileDrop((files) => {
    const first = imageFiles(files)[0]
    if (first) loadFile(first)
  })

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    focusOnOpen(dialog, initialImage ? '#thread-subject' : '#thread-image-pick')
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [initialImage])

  useSheetBack(onClose)

  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget
  }
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressedBackdrop.current && e.target === e.currentTarget) onClose()
  }

  const handlePaste = (e: ClipboardEvent) => {
    const file = pastedImage(e.clipboardData)
    if (!file) return
    e.preventDefault()
    loadFile(file)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!image) {
      setBad(true)
      return
    }
    const slug = openThread({
      board,
      subject: subject.trim() || image.alt || 'image',
      text: text.trim(),
      image,
      ...(author ? { author } : {}),
      ...(trip.tripcode ? { tripcode: trip.tripcode } : {}),
      ...(human.token ? { turnstile_token: human.token } : {})
    }).slug
    human.spent()
    onClose()
    navigate(`/board/${board}/${slug}`)
  }

  return (
    <dialog
      ref={dialogRef}
      id="new-thread-dialog"
      data-sheet=""
      aria-labelledby="new-thread-title"
      onPointerDown={onPointerDown}
      onClick={onClick}
      onClose={onClose}
      onPaste={handlePaste}
      {...drop.handlers}
      className={cn(
        'm-auto max-h-[calc(100dvh-2rem)] w-[min(520px,calc(100vw-3rem))] overflow-y-auto md:rounded-panel border border-primaryStroke bg-backgroundSecondary p-5 text-base text-textPrimary backdrop:bg-black/60',
        SHEET_DIALOG
      )}
    >
      <SheetGrab onDismiss={onClose} />
      <div className="flex items-center justify-between gap-3">
        <h2 id="new-thread-title" className="border-l-4 border-primaryBlue pl-3 text-xl font-semibold leading-tight">
          new thread
        </h2>
        <button id="new-thread-close" type="button" aria-label="close" onClick={onClose} className={cn(TOOL, 'shrink-0')}>
          <RiCloseLine size={14} aria-hidden />
        </button>
      </div>
      <form onSubmit={submit} className="relative mt-4 flex flex-col gap-3">
        <div className="relative">
          <input
            ref={fileRef}
            id="thread-image-file"
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) loadFile(file)
            }}
          />
          {image ? (
            <div
              id="thread-image-preview"
              className={cn(
                'relative flex h-52 w-full items-center justify-center overflow-hidden rounded-card border bg-background max-md:h-44',
                drop.over ? 'border-primaryBlue' : 'border-primaryStroke'
              )}
            >
              <img src={image.src} alt={image.alt} width={image.w} height={image.h} className="h-full w-full object-contain" />
              <span className="pointer-events-none absolute bottom-2 left-2 rounded-control border border-white/10 bg-black/75 px-2 py-0.5 font-code text-[11px] tabular-nums text-white">
                {image.w}×{image.h}
              </span>
              <div className="absolute right-2 top-2 flex items-center gap-1.5">
                <Tooltip content="replace">
                  <button
                    id="thread-image-replace"
                    type="button"
                    aria-label="replace image"
                    onClick={() => fileRef.current?.click()}
                    className={STAGE_ICON}
                  >
                    <RiRefreshLine aria-hidden size={15} />
                  </button>
                </Tooltip>
                <Tooltip content="remove">
                  <button
                    id="thread-image-remove"
                    type="button"
                    aria-label="remove image"
                    onClick={() => setImage(null)}
                    className={STAGE_ICON}
                  >
                    <RiCloseLine aria-hidden size={15} />
                  </button>
                </Tooltip>
              </div>
            </div>
          ) : (
            <button
              id="thread-image-pick"
              type="button"
              aria-invalid={bad || undefined}
              onClick={() => fileRef.current?.click()}
              className={cn(
                'flex h-52 w-full flex-col items-center justify-center gap-2 rounded-card border border-dashed bg-background text-sm font-semibold transition-colors duration-100 focus-visible:border-primaryBlue focus-visible:outline-none max-md:h-44',
                drop.over
                  ? 'border-primaryBlue bg-primaryBlue/10 text-primaryBlue'
                  : 'border-secondaryStroke text-textSecondary hover:border-primaryBlue hover:text-textPrimary',
                bad && 'border-decrease motion-safe:animate-shake'
              )}
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary">
                <RiImageAddLine aria-hidden size={20} />
              </span>
              <span>{drop.over ? 'drop image' : 'add image'}</span>
              <span className="text-xs font-normal text-textTertiary">drop, paste, or pick</span>
            </button>
          )}
        </div>
        <div className="relative rounded-card border border-primaryStroke bg-background transition-colors duration-100 focus-within:border-primaryBlue">
          <label className="sr-only" htmlFor="thread-subject">
            subject
          </label>
          <input
            id="thread-subject"
            value={subject}
            placeholder="subject"
            onChange={(e) => setSubject(e.target.value)}
            className="w-full rounded-t-card border-b border-primaryStroke bg-transparent px-3 py-2 text-sm font-semibold text-textPrimary placeholder:font-normal placeholder:text-textTertiary focus:border-b-primaryStroke focus:outline-none"
          />
          <label className="sr-only" htmlFor="thread-text">
            text
          </label>
          <textarea
            id="thread-text"
            value={text}
            rows={3}
            placeholder="text"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && image) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
            className="block w-full resize-none rounded-b-card border border-transparent bg-transparent px-3 py-2 text-sm leading-relaxed text-textPrimary placeholder:text-textTertiary focus:border-transparent focus:outline-none"
          />
        </div>
        {human.widget}
        <div className="flex items-center gap-2 pt-1">
          {trip.control}
          <Button id="thread-submit" type="submit" variant="primary" size="sm" disabled={!image} className="ml-auto">
            post
          </Button>
        </div>
      </form>
    </dialog>
  )
}

export function ReplyComposer({
  board,
  slug,
  quoteRef
}: {
  board: string
  slug: string
  quoteRef: { current: ((id: number) => void) | null }
}) {
  const [text, setText] = useState('')
  const [image, setImage] = useState<PostImage | null>(null)
  const [bad, setBad] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const textRef = useRef<HTMLTextAreaElement | null>(null)
  const author = useAuthor()
  const trip = useTrip('reply')
  const canSend = text.trim().length > 0 || image !== null

  useLayoutEffect(() => {
    quoteRef.current = (id: number) => {
      const tag = `>>${id}\n`
      setText((prev) => (prev.endsWith('\n') || prev.length === 0 ? `${prev}${tag}` : `${prev}\n${tag}`))
      textRef.current?.focus()
    }
    return () => {
      quoteRef.current = null
    }
  }, [quoteRef])

  const loadFile = (file: File) => {
    readPostImage(file).then(
      (next) => {
        setImage(next)
        setBad(false)
      },
      () => setBad(true)
    )
  }

  const drop = useFileDrop((files) => {
    const first = imageFiles(files)[0]
    if (first) loadFile(first)
  })

  const handlePaste = (e: ClipboardEvent) => {
    const file = pastedImage(e.clipboardData)
    if (!file) return
    e.preventDefault()
    loadFile(file)
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!canSend) {
      setBad(true)
      return
    }
    postReply({
      board,
      slug,
      text: text.trim(),
      image,
      ...(author ? { author } : {}),
      ...(trip.tripcode ? { tripcode: trip.tripcode } : {})
    })
    setText('')
    setImage(null)
    setBad(false)
    trip.clear()
  }

  return (
    <form
      id="reply-composer"
      onSubmit={submit}
      onPaste={handlePaste}
      {...drop.handlers}
      className={cn(
        'relative mt-5 rounded-panel border bg-backgroundSecondary p-3 transition-colors duration-100 max-md:p-2.5',
        drop.over ? 'border-primaryBlue' : 'border-primaryStroke'
      )}
    >
      {image && (
        <div id="reply-image-preview" className="mb-2.5 flex items-center gap-3 rounded-card border border-primaryStroke bg-background p-2">
          <div
            style={imageBox(image, 128, 76)}
            className="relative shrink-0 overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary"
          >
            <img src={image.src} alt={image.alt} width={image.w} height={image.h} className="block h-full w-full object-contain" />
          </div>
          <div className="min-w-0 flex-1 text-xs text-textSecondary">
            <p className="truncate font-semibold text-textPrimary">{image.alt || 'image'}</p>
            <p className="mt-0.5 font-code tabular-nums text-textTertiary">
              {image.w}×{image.h}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Tooltip content="replace">
              <button
                id="reply-image-replace"
                type="button"
                aria-label="replace image"
                onClick={() => fileRef.current?.click()}
                className={cn(COMPOSER_SLOT, FIELD_BUTTON, FIELD_BUTTON_SQUARE)}
              >
                <RiRefreshLine aria-hidden size={15} />
              </button>
            </Tooltip>
            <Tooltip content="remove">
              <button
                id="reply-image-remove"
                type="button"
                aria-label="remove image"
                onClick={() => setImage(null)}
                className={cn(COMPOSER_SLOT, FIELD_BUTTON, FIELD_BUTTON_SQUARE)}
              >
                <RiCloseLine aria-hidden size={15} />
              </button>
            </Tooltip>
          </div>
        </div>
      )}
      <div className="relative">
        <label className="sr-only" htmlFor="reply-text">
          reply
        </label>
        <textarea
          ref={textRef}
          id="reply-text"
          value={text}
          rows={2}
          placeholder="reply"
          aria-invalid={bad || undefined}
          onChange={(e) => {
            setText(e.target.value)
            setBad(false)
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canSend) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }}
          className={cn(
            INPUT,
            'block min-h-[4.25rem] resize-y rounded-card px-3 py-2 text-sm leading-relaxed aria-invalid:border-decrease aria-invalid:animate-shake'
          )}
        />
      </div>
      <div className="relative mt-2.5 flex items-center gap-2">
        <input
          ref={fileRef}
          id="reply-image-file"
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) loadFile(file)
          }}
        />
        <Tooltip content={image ? 'replace image' : 'add image'}>
          <button
            id="reply-image-pick"
            type="button"
            aria-label={image ? 'replace image' : 'add image'}
            onClick={() => fileRef.current?.click()}
            className={cn(COMPOSER_SLOT, FIELD_BUTTON, FIELD_BUTTON_SQUARE, image && 'border-primaryBlue text-primaryBlue')}
          >
            <RiImageAddLine aria-hidden size={16} />
          </button>
        </Tooltip>
        {trip.control}
        <Button id="reply-submit" type="submit" variant="primary" size="sm" disabled={!canSend} className="ml-auto">
          reply
        </Button>
      </div>
      <DropTarget id="reply-drop" shown={drop.over} />
    </form>
  )
}
