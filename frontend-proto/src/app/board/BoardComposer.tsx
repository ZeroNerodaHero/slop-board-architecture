import { RiArrowUpLine, RiCloseLine, RiImageAddLine, RiRefreshLine } from '@remixicon/react'
import { type ReactNode, type RefObject, useRef, useState } from 'react'

import { TripcodeControl } from '@/app/board/compose'
import type { PostImage } from '@/contracts/model'
import { keepFocus } from '@/infra/keyboard'
import { Button } from '@/shared-components/Button'
import { pasteFiles, PICTURE_ACCEPT } from '@/shared-components/ChatAttach'
import { ChatTextBox, type ComposerElement, isSendKey } from '@/shared-components/ChatTextBox'
import { COMPOSER_SLOT, FIELD_BUTTON, FIELD_BUTTON_SQUARE, FIELD_TAP, IN_PILL, INPUT, PILL } from '@/shared-components/input'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

export interface DockedQuote {
  id: number
  text: string
}

interface BoardComposerProps {
  mode: 'thread' | 'reply'
  quotes?: DockedQuote[]
  onRemoveQuote?: (id: number) => void
  onPopQuote?: () => void
  image: PostImage | null
  onPickFile: (file: File) => void
  onRemoveImage: () => void
  onPreviewImage?: () => void
  onSubmit: (payload: { subject: string; text: string; tripcode?: string }) => void
  inputRef?: RefObject<ComposerElement | null>
  turnstile?: ReactNode
  className?: string
}

const SEND_SQUARE = cn('h-8 w-8 shrink-0 px-0 py-0 text-sm tabular-nums max-md:text-[length:max(1rem,16px)]', FIELD_BUTTON, FIELD_BUTTON_SQUARE)

export function BoardComposer({
  mode,
  quotes = [],
  onRemoveQuote,
  onPopQuote,
  image,
  onPickFile,
  onRemoveImage,
  onPreviewImage,
  onSubmit,
  inputRef,
  turnstile,
  className
}: BoardComposerProps) {
  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')
  const [tripcode, setTripcode] = useState('')
  const [shakeImage, setShakeImage] = useState(0)
  const localRef = useRef<ComposerElement | null>(null)
  const textRef = inputRef ?? localRef
  const fileRef = useRef<HTMLInputElement | null>(null)

  const isThread = mode === 'thread'
  const canSend = isThread ? Boolean(image) : Boolean(text.trim() || image)
  const prefix = isThread ? 'thread' : 'reply'

  const triggerSubmit = () => {
    if (isThread && !image) {
      setShakeImage((n) => n + 1)
      return
    }
    if (!canSend) return
    onSubmit({
      subject: subject.trim(),
      text: text.trim(),
      ...(tripcode.trim() ? { tripcode: tripcode.trim() } : {})
    })
    setSubject('')
    setText('')
    setTripcode('')
  }

  const browse = () => fileRef.current?.click()

  const takeFile = (files: FileList | File[] | null) => {
    const file = files?.[0]
    if (fileRef.current) fileRef.current.value = ''
    if (!file) return
    onPickFile(file)
    setShakeImage(0)
  }

  const tray = (quotes.length > 0 || image) && (
    <div className="mb-2 flex flex-col gap-1.5">
      {quotes.length > 0 && (
        <div id="composer-quotes" className="flex flex-wrap gap-1.5">
          {quotes.map((q) => (
            <span
              key={q.id}
              data-quote-chip={q.id}
              className="inline-flex max-w-full items-center gap-1.5 rounded-control border border-primaryBlue/35 bg-primaryBlue/10 px-2 py-0.5 text-xs"
            >
              <span className="shrink-0 font-code font-semibold text-primaryBlue">&gt;&gt;{q.id}</span>
              {q.text && <span className="min-w-0 max-w-[200px] truncate text-textSecondary">{q.text}</span>}
              {onRemoveQuote && (
                <Tooltip content="remove quote">
                  <button
                    type="button"
                    aria-label={`remove quote ${q.id}`}
                    onClick={() => {
                      onRemoveQuote(q.id)
                      textRef.current?.focus()
                    }}
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-control border border-transparent text-textTertiary hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none"
                  >
                    <RiCloseLine aria-hidden size={13} />
                  </button>
                </Tooltip>
              )}
            </span>
          ))}
        </div>
      )}
      {image && (
        <div
          id={`${prefix}-image-chip`}
          className="inline-flex w-fit max-w-full items-center gap-2.5 rounded-card border border-primaryStroke bg-background p-1.5 pr-2"
        >
          <button
            type="button"
            aria-label="preview image"
            onClick={onPreviewImage}
            className="relative h-12 w-16 shrink-0 overflow-hidden rounded-card border border-primaryStroke bg-backgroundTertiary focus-visible:border-primaryBlue focus-visible:outline-none"
          >
            <img src={image.src} alt={image.alt} width={image.w} height={image.h} className="h-full w-full object-cover" />
          </button>
          <span className="min-w-0 flex-1">
            <span className="block max-w-[160px] truncate text-xs font-semibold text-textPrimary">{image.alt || 'image'}</span>
            <span className="block font-code text-[11px] tabular-nums text-textTertiary">
              {image.w} × {image.h}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-0.5">
            <Tooltip content="replace image">
              <button
                type="button"
                id={`${prefix}-image-replace`}
                aria-label="replace image"
                onClick={browse}
                className="flex h-7 w-7 items-center justify-center rounded-control border border-transparent text-textSecondary transition-colors duration-100 hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none max-md:h-9 max-md:w-9"
              >
                <RiRefreshLine aria-hidden size={15} />
              </button>
            </Tooltip>
            <Tooltip content="remove image">
              <button
                type="button"
                id={`${prefix}-image-remove`}
                aria-label="remove image"
                onClick={onRemoveImage}
                className="flex h-7 w-7 items-center justify-center rounded-control border border-transparent text-textSecondary transition-colors duration-100 hover:bg-backgroundTertiary hover:text-decrease focus-visible:border-primaryBlue focus-visible:outline-none max-md:h-9 max-md:w-9"
              >
                <RiCloseLine aria-hidden size={15} />
              </button>
            </Tooltip>
          </span>
        </div>
      )}
    </div>
  )

  const fileInput = (
    <input
      ref={fileRef}
      id={`${prefix}-image-file`}
      type="file"
      accept={PICTURE_ACCEPT}
      className="hidden"
      onChange={(e) => takeFile(e.target.files)}
    />
  )

  const sendButton = (
    <Tooltip content={isThread ? (image ? 'post thread' : 'image required') : 'reply'}>
      <Button
        id={`${prefix}-submit`}
        type="submit"
        variant="primary"
        aria-label={isThread ? 'post thread' : 'reply'}
        disabled={!canSend}
        onPointerDown={keepFocus}
        className={SEND_SQUARE}
      >
        <RiArrowUpLine aria-hidden size={18} />
      </Button>
    </Tooltip>
  )

  return (
    <footer
      data-dock=""
      onPaste={(e) => pasteFiles(e, (files) => takeFile(files))}
      className={cn(
        'shrink-0 border-t border-primaryStroke bg-backgroundSecondary px-3 py-2.5 bubble:border-transparent max-md:bg-background max-md:px-3 max-md:pb-[max(0.5rem,calc(env(safe-area-inset-bottom)-var(--kbh,0px)))]',
        className
      )}
    >
      <form
        className="relative mx-auto w-full"
        onSubmit={(e) => {
          e.preventDefault()
          triggerSubmit()
        }}
      >
        {fileInput}
        {turnstile}
        {tray}
        {isThread ? (
          <div className="rounded-card border border-primaryStroke bg-background transition-colors duration-100 focus-within:border-primaryBlue">
            <div className="relative border-b border-primaryStroke/70">
              <label htmlFor="thread-subject" className="sr-only">
                subject
              </label>
              <input
                id="thread-subject"
                value={subject}
                placeholder="subject"
                autoComplete="off"
                onChange={(e) => setSubject(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    textRef.current?.focus()
                  }
                }}
                className="h-9 w-full bg-transparent px-3 text-sm font-semibold text-textPrimary placeholder:font-normal placeholder:text-textTertiary focus:outline-none max-md:h-10"
              />
            </div>
            <div className="relative flex items-end gap-1.5 p-1.5">
              <button
                key={shakeImage}
                type="button"
                id="thread-image-pick"
                aria-label="add image"
                onClick={browse}
                className={cn(
                  'inline-flex h-8 w-[4.75rem] shrink-0 items-center justify-center gap-1.5 rounded-control border text-xs font-semibold transition-colors duration-100 focus-visible:border-primaryBlue focus-visible:outline-none max-md:h-10',
                  shakeImage > 0 && !image
                    ? 'border-decrease bg-decrease/10 text-decrease motion-safe:animate-shake'
                    : image
                      ? 'border-primaryStroke bg-backgroundSecondary text-textSecondary hover:border-secondaryStroke hover:text-textPrimary'
                      : 'border-primaryBlue/60 bg-primaryBlue/10 text-primaryBlue hover:border-primaryBlue hover:bg-primaryBlue/15'
                )}
              >
                <RiImageAddLine aria-hidden size={15} />
                <span>image</span>
              </button>
              <label className={cn('relative flex min-w-0 flex-1', FIELD_TAP)}>
                <span className="sr-only">text</span>
                <ChatTextBox
                  ref={textRef}
                  id="thread-text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (!isSendKey(e)) return
                    e.preventDefault()
                    triggerSubmit()
                  }}
                  placeholder="text"
                  aria-label="text"
                  emoteGroup={null}
                  className="min-h-8 w-full min-w-0 flex-1 rounded-control border border-transparent bg-transparent px-2 py-[calc(3px+0.125em)] text-sm leading-[1.25] text-textPrimary max-md:min-h-10"
                />
              </label>
              <TripcodeControl id="thread-tripcode" value={tripcode} onChange={setTripcode} />
              {sendButton}
            </div>
          </div>
        ) : (
          <div className={cn('relative flex items-end gap-2', PILL, 'bubble:has-[[data-composer][data-multi]]:rounded-card')}>
            <button
              type="button"
              id="reply-image-pick"
              aria-label="add image"
              onClick={browse}
              className={cn(COMPOSER_SLOT, IN_PILL, FIELD_BUTTON, FIELD_BUTTON_SQUARE, image && 'text-primaryBlue')}
            >
              <RiImageAddLine aria-hidden size={18} />
            </button>
            <label className={cn('relative flex min-w-0 flex-1', FIELD_TAP)}>
              <span className="sr-only">reply</span>
              <ChatTextBox
                ref={textRef}
                id="reply-text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && quotes.length > 0) {
                    e.preventDefault()
                    e.stopPropagation()
                    onPopQuote?.()
                    return
                  }
                  if (!isSendKey(e)) return
                  e.preventDefault()
                  triggerSubmit()
                }}
                placeholder="reply"
                aria-label="reply"
                emoteGroup={null}
                className={cn(INPUT, 'min-h-8 min-w-0 flex-1 text-sm', IN_PILL)}
              />
            </label>
            <TripcodeControl id="reply-tripcode" value={tripcode} onChange={setTripcode} />
            {sendButton}
          </div>
        )}
      </form>
    </footer>
  )
}
