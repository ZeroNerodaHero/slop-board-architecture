import { RiArrowUpLine, RiCloseLine, RiUpload2Line, RiUserLine } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import {
  createContext,
  forwardRef,
  useContext,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { useNavigate } from 'react-router-dom'

import { boardKeys, takePost } from '@/app/board/data'
import { failureOf } from '@/app/board/failure'
import { BOARD_ACCEPT, boardKind, type BoardKind, refusalOf } from '@/app/board/files'
import { uploadAudio, uploadFile, uploadImage } from '@/contracts/board-uploads'
import type { WriteBody } from '@/contracts/model'
import { openThread } from '@/contracts/open-thread'
import { postReply } from '@/contracts/post-reply'
import { chars, MAX_CHAT_CHARS } from '@/infra/atoms/chat-atoms'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { trimBlankLines } from '@/infra/code-text'
import { myAvatarVersionAtom } from '@/infra/atoms/profile-atoms'
import { queryClient } from '@/infra/query-client'
import { MAX_CHAT_IMAGES, type PendingPicture } from '@/infra/chat-attach'
import { AttachMenu } from '@/shared-components/AttachMenu'
import { AttachTile } from '@/shared-components/AttachViews'
import { Button } from '@/shared-components/Button'
import { quoteWords } from '@/shared-components/ChatLine'
import { ChatTextBox, type ComposerElement, fitComposer, isSendKey } from '@/shared-components/ChatTextBox'
import { ComposerSlot } from '@/shared-components/ComposerSlot'
import { Face } from '@/shared-components/Face'
import { isFileDrag } from '@/infra/file-drop'
import { errorCodeOf } from '@/infra/ip-ban'
import { COMPOSER_SLOT, FIELD_BUTTON, FIELD_BUTTON_SQUARE, FIELD_TAP, IN_PILL, INPUT, PILL } from '@/shared-components/input'
import { ICON_BUTTON } from '@/shared-components/Collapsible'
import { focusOnOpen, SHEET_CLOSE, SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet'
import { type ComposerFlash, READY } from '@/infra/composer-state'
import { Tooltip } from '@/shared-components/Tooltip'
import { useVoiceRecorder, type RecordedClip } from '@/shared-components/useVoiceRecorder'
import { useHumanTokens } from '@/app/board/human'
import { cn } from '@/utils/cn'

const SEND = cn('h-8 w-8 shrink-0 px-0 py-0', FIELD_BUTTON, FIELD_BUTTON_SQUARE)
const STALE_UPLOAD = new Set(['image', 'audio', 'file'].flatMap((kind) => [`${kind}_missing`, `${kind}_used`, `${kind}_not_yours`]))

type TakeFiles = (files: File[]) => void
type BoardDropApi = { bind: (take: TakeFiles) => () => void; over: boolean }
const BoardAttachContext = createContext<BoardDropApi | null>(null)

function clipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return []
  const listed = [...data.files]
  if (listed.length > 0) return listed
  return [...data.items].flatMap((item) => {
    if (item.kind !== 'file') return []
    const file = item.getAsFile()
    return file ? [file] : []
  })
}

function useBoardDrop(take: TakeFiles | null) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const latest = useRef(take)
  useLayoutEffect(() => {
    latest.current = take
  })
  useEffect(() => {
    if (!over) return
    const reset = () => {
      depth.current = 0
      setOver(false)
    }
    window.addEventListener('drop', reset)
    window.addEventListener('dragend', reset)
    return () => {
      window.removeEventListener('drop', reset)
      window.removeEventListener('dragend', reset)
    }
  }, [over])
  if (!take) return { over: false, handlers: {} }
  return {
    over,
    handlers: {
      onDragEnter: (e: DragEvent) => {
        if (!isFileDrag(e.dataTransfer)) return
        e.preventDefault()
        depth.current += 1
        setOver(true)
      },
      onDragOver: (e: DragEvent) => {
        if (!isFileDrag(e.dataTransfer)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
      },
      onDragLeave: (e: DragEvent) => {
        if (!isFileDrag(e.dataTransfer)) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      },
      onDrop: (e: DragEvent) => {
        if (!isFileDrag(e.dataTransfer)) return
        depth.current = 0
        setOver(false)
        e.preventDefault()
        e.stopPropagation()
        const files = [...e.dataTransfer.files]
        if (files.length > 0) latest.current?.(files)
      }
    }
  }
}

export const BoardDropZone = forwardRef(function BoardDropZone(
  { id, className, off, children }: { id: string; className?: string; off?: boolean; children: ReactNode },
  ref: Ref<HTMLDivElement>
) {
  const take = useRef<TakeFiles>(() => {})
  const bind = useCallback((fn: TakeFiles) => {
    take.current = fn
    return () => {
      if (take.current === fn) take.current = () => {}
    }
  }, [])
  const drop = useBoardDrop(off ? null : (files) => take.current(files))
  return (
    <BoardAttachContext.Provider value={{ bind, over: drop.over }}>
      <div ref={ref} className={cn('relative', className)} {...drop.handlers}>
        {children}
        {drop.over && (
          <div
            id={id}
            data-drop-target=""
            aria-hidden
            className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[inherit] border-2 border-dashed border-primaryBlue bg-background/70"
          >
            <RiUpload2Line aria-hidden size={28} className="text-primaryBlue" />
          </div>
        )}
      </div>
    </BoardAttachContext.Provider>
  )
})

interface Held {
  key: string
  file: File
  kind: BoardKind
  url: string
  id: string | null
}

type Draft = Pick<WriteBody, 'text' | 'imageIds' | 'fileId' | 'audioId' | 'asAccount'>

type TakeToken = () => Promise<string | undefined>

interface Account {
  name: string
  avatar: number | null
}

export interface ReplyTarget {
  id: number
  name: string
  text: string
  images: number
  file: boolean
  audio: boolean
}

function useAccount(): Account | null {
  const me = useAtomValue(meAtom)
  const avatar = useAtomValue(myAvatarVersionAtom)
  if (typeof me !== 'string') return null
  return { name: me, avatar }
}

const POST_AS = 'board.postAs.'

function readPostAs(board: string): boolean {
  try {
    return localStorage.getItem(POST_AS + board) === 'account'
  } catch {
    return false
  }
}

function writePostAs(board: string, account: boolean) {
  try {
    localStorage.setItem(POST_AS + board, account ? 'account' : 'anon')
  } catch {
    return
  }
}

function PostAs({
  id,
  board,
  account,
  on,
  setOn
}: {
  id: string
  board: string
  account: Account | null
  on: boolean
  setOn: (next: boolean) => void
}) {
  if (!account) return null
  const tip = on ? `post as ${account.name}` : 'post as anon'
  return (
    <Tooltip content={tip}>
      <button
        id={id}
        type="button"
        aria-pressed={on}
        aria-label={tip}
        onClick={() => {
          const next = !on
          setOn(next)
          writePostAs(board, next)
        }}
        className={cn(COMPOSER_SLOT, IN_PILL, FIELD_BUTTON, FIELD_BUTTON_SQUARE, 'rounded-avatar')}
      >
        {on ? (
          <Face name={account.name} version={account.avatar} className="h-5 w-5 rounded-avatar text-[9px]" />
        ) : (
          <RiUserLine aria-hidden size={18} className="text-decrease" />
        )}
      </button>
    </Tooltip>
  )
}

function BoardComposer({
  id,
  mode,
  board,
  seed,
  reply,
  quoteAt,
  take,
  onClearReply,
  onSend
}: {
  id: string
  mode: 'thread' | 'reply'
  board: string
  seed?: File | null
  reply?: ReplyTarget | null
  quoteAt?: { id: number; n: number } | null
  take: TakeToken
  onClearReply?: () => void
  onSend: (draft: Draft) => Promise<unknown>
}) {
  const account = useAccount()
  const boardDrop = useContext(BoardAttachContext)
  const [asAccount, setAsAccount] = useState(() => readPostAs(board))
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Held[]>([])
  const [voice, setVoice] = useState<{ clip: RecordedClip; id: string } | null>(null)
  const [flash, setFlash] = useState<ComposerFlash | null>(null)
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const textRef = useRef<ComposerElement | null>(null)
  const filesRef = useRef(files)
  const fail = (words: string | null) => setFlash(words ? { kind: 'error', words, at: Date.now() } : null)
  const recorder = useVoiceRecorder((words) => fail(words))
  const seeded = useRef(false)
  const left = MAX_CHAT_CHARS - chars(trimBlankLines(text))

  useEffect(() => {
    filesRef.current = files
  }, [files])

  const hold = useCallback((held: Held[]) => {
    if (held.length === 0) return
    setFiles((prev) => {
      const doc = held.findLast((item) => item.kind !== 'image')
      const kept = doc ? prev.filter((item) => item.kind === 'image') : prev
      const room = Math.max(0, MAX_CHAT_IMAGES - kept.filter((item) => item.kind === 'image').length)
      const pictures = held.filter((item) => item.kind === 'image')
      const fits = [...pictures.slice(0, room), ...(doc ? [doc] : [])]
      for (const item of [...prev, ...held]) if (!kept.includes(item) && !fits.includes(item)) URL.revokeObjectURL(item.url)
      if (pictures.length > room) setFlash({ kind: 'error', words: `${MAX_CHAT_IMAGES} pictures at most`, at: Date.now() })
      return [...kept, ...fits]
    })
  }, [])

  const addFiles = useCallback(
    (list: File[]) => {
      void Promise.all(
        list.map(async (file): Promise<Held[]> => {
          const kind = boardKind(file)
          if (!kind) return []
          const refused = await refusalOf(file, kind)
          if (refused) {
            setFlash({ kind: 'error', words: refused, at: Date.now() })
            return []
          }
          return [{ key: crypto.randomUUID(), file, kind, url: URL.createObjectURL(file), id: null }]
        })
      ).then((lists) => hold(lists.flat()))
    },
    [hold]
  )

  useEffect(() => {
    if (seeded.current || !seed) return
    seeded.current = true
    addFiles([seed])
  }, [seed, addFiles])

  const bind = boardDrop?.bind
  useEffect(() => {
    if (!bind) return
    return bind(addFiles)
  }, [bind, addFiles])

  useEffect(
    () => () => {
      for (const item of filesRef.current) URL.revokeObjectURL(item.url)
    },
    []
  )

  useEffect(() => {
    if (!reply) return
    const box = textRef.current
    box?.scrollIntoView({ block: 'nearest' })
    box?.focus()
  }, [reply])

  const [quoted, setQuoted] = useState(quoteAt)
  if (quoted !== quoteAt) {
    setQuoted(quoteAt)
    if (quoteAt) {
      const line = `>>${quoteAt.id}`
      setText((prev) => (prev.split('\n').includes(line) ? prev : prev ? `${line}\n${prev}` : `${line}\n`))
    }
  }

  useEffect(() => {
    if (quoteAt) textRef.current?.focus()
  }, [quoteAt])

  const ready = !busy && (mode === 'thread' ? files.length > 0 : text.trim().length > 0 || files.length > 0 || !!recorder.clip)

  const upload = async (item: Held, fresh: boolean): Promise<string> => {
    if (item.id && !fresh) return item.id
    const { id: made } = item.kind === 'image' ? await uploadImage(item.file, await take()) : await uploadFile(item.file, await take())
    setFiles((prev) => prev.map((held) => (held.key === item.key ? { ...held, id: made } : held)))
    return made
  }

  const uploadClip = async (clip: RecordedClip, fresh: boolean): Promise<string> => {
    if (voice?.clip === clip && !fresh) return voice.id
    const { id: made } = await uploadAudio(clip.blob, clip.peaks, await take())
    setVoice({ clip, id: made })
    return made
  }

  const send = async (clip: RecordedClip | null, fresh: boolean) => {
    const imageIds: string[] = []
    let fileId: string | undefined
    for (const item of files) {
      const made = await upload(item, fresh)
      if (item.kind === 'image') imageIds.push(made)
      else fileId = made
    }
    const audioId = clip ? await uploadClip(clip, fresh) : undefined
    return onSend({ text: text.trim(), imageIds, fileId, audioId, asAccount: !!account && asAccount })
  }

  const publish = async (clip: RecordedClip | null) => {
    if (busy) return
    if (mode === 'thread' && !files.some((item) => item.kind === 'image')) {
      fail('add image')
      return
    }
    if (mode === 'reply' && text.trim().length === 0 && files.length === 0 && !clip) return
    setBusy(true)
    const remembered = files.some((item) => item.id) || (!!clip && voice?.clip === clip)
    try {
      const later = await send(clip, false).catch((err: unknown) => {
        if (!remembered || !STALE_UPLOAD.has(errorCodeOf(err) ?? '')) throw err
        setFiles((prev) => prev.map((held) => ({ ...held, id: null })))
        setVoice(null)
        return send(clip, true)
      })
      if (clip) recorder.discard()
      for (const item of files) URL.revokeObjectURL(item.url)
      setFiles([])
      setVoice(null)
      setText('')
      fail(later ? failureOf(later) : null)
    } catch (err) {
      fail(failureOf(err))
    } finally {
      setBusy(false)
    }
  }

  const paste = (e: ClipboardEvent) => {
    const dropped = clipboardFiles(e.clipboardData)
    if (!dropped.some((file) => boardKind(file))) return
    e.preventDefault()
    addFiles(dropped)
  }

  const removeFile = (key: string) => {
    setFiles((prev) => {
      const gone = prev.find((item) => item.key === key)
      if (gone) URL.revokeObjectURL(gone.url)
      return prev.filter((item) => item.key !== key)
    })
  }

  const pictures: PendingPicture[] = files.map((item) => ({ key: item.key, file: item.file, previewUrl: item.url, status: 'ready' }))

  return (
    <div className="relative" onPaste={paste}>
      {reply && (
        <div
          id="chat-replying"
          data-reply-to={reply.id}
          className="mb-1.5 flex items-center gap-2 border-l-2 border-primaryBlue bg-backgroundTertiary py-0.5 pl-2 text-xs"
        >
          <span className="min-w-0 flex-1 truncate text-textSecondary">
            replying to <span className="font-semibold text-textPrimary">{reply.name}</span>
            <span className="text-textTertiary">: {quoteWords({ text: reply.text, images: reply.images, file: reply.file, audio: reply.audio })}</span>
          </span>
          <Tooltip content="cancel reply">
            <button
              id="chat-reply-cancel"
              type="button"
              aria-label="cancel reply"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-control text-textTertiary hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue max-md:h-11 max-md:w-11"
              onClick={() => {
                onClearReply?.()
                textRef.current?.focus()
              }}
            >
              <RiCloseLine aria-hidden size={14} />
            </button>
          </Tooltip>
        </div>
      )}
      {files.length > 0 && (
        <div className="mb-2 flex gap-2 overflow-x-auto">
          {files.map((item) => (
            <AttachTile key={item.key}>
              {item.kind === 'image' ? (
                <img src={item.url} alt="" className="h-full w-full object-cover" />
              ) : item.kind === 'video' ? (
                <video src={item.url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
              ) : (
                <span className="flex h-full w-full items-center justify-center px-1 text-center text-xs text-textSecondary">{item.file.name}</span>
              )}
              <Tooltip content="remove">
                <button
                  type="button"
                  aria-label="remove"
                  className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-control bg-background/85 text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
                  onClick={() => removeFile(item.key)}
                >
                  <RiCloseLine aria-hidden size={14} />
                </button>
              </Tooltip>
            </AttachTile>
          ))}
        </div>
      )}
      <ComposerSlot
        id={id}
        state={READY}
        flash={flash}
        onFlashClear={() => setFlash(null)}
        empty={!text}
        count={left}
        countId={`${id}-left`}
        placeholder="comment"
        className={cn('flex items-end gap-2', PILL, 'bubble:has-[[data-composer][data-multi]]:rounded-card')}
        slotClassName={cn(COMPOSER_SLOT, IN_PILL, FIELD_BUTTON, FIELD_BUTTON_SQUARE)}
        sendClassName={SEND}
        actionClassName={SEND}
        fieldClassName={FIELD_TAP}
        lead={
          <input
            ref={fileRef}
            id={`${id}-image-file`}
            type="file"
            accept={BOARD_ACCEPT}
            multiple
            className="hidden"
            onChange={(e) => {
              const picked = [...(e.target.files ?? [])]
              e.target.value = ''
              addFiles(picked)
            }}
          />
        }
        attach={
          <>
            <PostAs id={`${id}-as`} board={board} account={account} on={asAccount} setOn={setAsAccount} />
            <AttachMenu
            id={`${id}-attach`}
            className={cn(COMPOSER_SLOT, IN_PILL, FIELD_BUTTON, FIELD_BUTTON_SQUARE)}
            boardFiles
            images={{
              pictures,
              video: null,
              max: MAX_CHAT_IMAGES,
              input: fileRef,
              onRemovePicture: removeFile,
              onRetryPicture: () => undefined,
              onRemoveVideo: () => undefined,
              onRetryVideo: () => undefined
            }}
            voice={{
              recorder,
              pending: null,
              onStart: () => recorder.start(),
              onSend: (clip) => void publish(clip),
              onRemove: () => undefined,
              onRetry: () => undefined
            }}
            composer={textRef}
            over={boardDrop?.over ?? false}
            error={null}
            onError={fail}
          />
          </>
        }
        field={(slot) => (
          <ChatTextBox
            ref={textRef}
            id={`${id}-text`}
            value={text}
            placeholder={slot.placeholder}
            disabled={slot.disabled}
            aria-describedby={slot['aria-describedby']}
            aria-invalid={slot['aria-invalid']}
            data-shake={slot['data-shake']}
            aria-label="comment"
            autoComplete="off"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && reply) {
                e.preventDefault()
                e.stopPropagation()
                onClearReply?.()
                return
              }
              if (!isSendKey(e)) return
              e.preventDefault()
              if (ready) void publish(recorder.clip)
            }}
            className={cn(INPUT, 'min-h-8 min-w-0 flex-1 text-sm', IN_PILL, slot.className)}
          />
        )}
        send={
          <Tooltip content="send">
            <Button id={`${id}-send`} variant="primary" aria-label="send" disabled={!ready} onClick={() => void publish(recorder.clip)} className={SEND}>
              <RiArrowUpLine aria-hidden size={18} />
            </Button>
          </Tooltip>
        }
      />
    </div>
  )
}

export function NewThreadDialog({ board, initialFile, onClose }: { board: string; initialFile: File | null; onClose: () => void }) {
  const navigate = useNavigate()
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const pressedBackdrop = useRef(false)
  const [subject, setSubject] = useState('')
  const [shown, setShown] = useState(false)
  const human = useHumanTokens('thread-turnstile', true)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    setShown(true)
    focusOnOpen(dialog, '#thread-subject')
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])

  useLayoutEffect(() => {
    if (!shown) return
    const el = dialogRef.current?.querySelector<HTMLElement>('#thread-text')
    if (el) fitComposer(el, true)
  }, [shown])

  useSheetBack(onClose)

  const close = () => dialogRef.current?.close()
  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget
  }
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressedBackdrop.current && e.target === e.currentTarget) close()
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
      className={cn(
        'm-auto hidden max-h-[calc(100dvh-2rem)] w-[min(520px,calc(100vw-3rem))] flex-col overflow-y-auto border border-primaryStroke bg-backgroundSecondary p-5 text-base text-textPrimary backdrop:bg-black/60 open:flex md:rounded-panel',
        SHEET_DIALOG
      )}
    >
      <SheetGrab onDismiss={close} />
      <div className="flex items-center justify-between gap-3">
        <h2 id="new-thread-title" className="border-l-4 border-primaryBlue pl-3 text-lg font-semibold leading-tight">
          new thread
        </h2>
        <button id="new-thread-close" type="button" aria-label="close" onClick={close} className={cn(ICON_BUTTON, SHEET_CLOSE, 'shrink-0')}>
          <RiCloseLine size={14} aria-hidden />
        </button>
      </div>
      <BoardDropZone id="new-thread-drop" className="mt-4">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
        }}
      >
        <label className="sr-only" htmlFor="thread-subject">
          subject
        </label>
        <input
          id="thread-subject"
          value={subject}
          placeholder="subject"
          onChange={(e) => setSubject(e.target.value)}
          className={cn(INPUT, 'text-sm font-semibold')}
        />
        {human.widget}
        {shown && (
        <BoardComposer
          id="thread"
          mode="thread"
          board={board}
          seed={initialFile}
          take={human.take}
          onSend={async (draft) => {
            const made = await openThread(board, { subject: subject.trim() || 'image', ...draft, turnstileToken: await human.take() })
            void queryClient.invalidateQueries({ queryKey: boardKeys.threads(board) })
            void queryClient.invalidateQueries({ queryKey: boardKeys.boards })
            onClose()
            navigate(`/board/${board}/${made.thread.slug}`)
          }}
        />
        )}
      </form>
      </BoardDropZone>
    </dialog>
  )
}

export function ReplyComposer({
  board,
  slug,
  reply,
  quoteAt,
  take,
  onClearReply,
  onSent
}: {
  board: string
  slug: string
  reply: ReplyTarget | null
  quoteAt?: { id: number; n: number } | null
  take: TakeToken
  onClearReply: () => void
  onSent: () => Promise<unknown>
}) {
  return (
    <BoardComposer
      id="reply"
      mode="reply"
      board={board}
      reply={reply}
      quoteAt={quoteAt}
      take={take}
      onClearReply={onClearReply}
      onSend={async (draft) => {
        const made = await postReply(board, slug, { ...draft, replyTo: reply?.id, turnstileToken: await take() })
        takePost(board, slug, made.post)
        void queryClient.invalidateQueries({ queryKey: boardKeys.mine(board, slug) })
        return onSent()
      }}
    />
  )
}
