import {
  RiAlertLine,
  RiArrowRightLine,
  RiArrowUpLine,
  RiCheckLine,
  RiCloseLine,
  RiComputerLine,
  RiDeleteBinLine,
  RiDownloadLine,
  RiFileLine,
  RiFileTextLine,
  RiImageLine,
  RiMicLine,
  RiPauseFill,
  RiPlayFill,
  RiUpload2Line,
  RiUserLine,
  RiVideoOnLine
} from '@remixicon/react'
import { useAtomValue } from 'jotai'
import {
  createContext,
  forwardRef,
  useContext,
  type ChangeEvent,
  type ClipboardEvent,
  type Dispatch,
  type DragEvent,
  type FormEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { flushSync } from 'react-dom'
import { useNavigate } from 'react-router-dom'

import { boardKeys, takeOwn, takePost } from '@/app/board/data'
import { failureOf } from '@/app/board/failure'
import { BOARD_ACCEPT, boardKind, type BoardKind, DOC_ACCEPT, fileSize, PICTURE_ACCEPT, refusalOf, VIDEO_ACCEPT } from '@/app/board/files'
import { type BoxWords, dropDraft, dropSent, type DraftMedia, findDraft, landInBox, readDrafts, replyDraftId, resumeLater, resumeShown, resumeWaiting, type SavedDraft, saveDraft, sendStarts, sendTurns, type SentDraft, type SentFile, setDraftKey, setDraftMediaId, setDraftMediaSent, subscribeDrafts, subscribeSent, thumbOf, typedOn, typeInBox, unlessSent, unsentFiles, updateDraft, withoutLanded, wordsLeft } from '@/app/board/drafts'
import { DeleteDraftDialog, DraftsPane, KeepDraftDialog, TRASH } from '@/app/board/drafts-pane'
import { canLead, orderBody, withPrimary } from '@/app/board/attach-order'
import { boxShows, fileIsOut, type Flight, rowIsOut, takeOff, touchDown, voiceIsOut, voiceLeft, whileOut } from '@/app/board/in-flight'
import { dropClip, holdFiles, keepClip, keptClip, keptFile, releaseFiles } from '@/app/board/kept-files'
import { fitIn, leadsThread, noticeOf, ONE_CLIP, overFiles, previewRow, THREAD_IMAGES, threadFileError } from '@/app/board/new-thread'
import { MediaMenu } from '@/app/board/media-menu'
import { allChecked, type Check, FileRefused, leaveCheck, startCheck } from '@/app/board/picked-check'
import { isNsfwUpload, noteNsfw } from '@/app/board/nsfw-uploads'
import { NsfwMark } from '@/shared-components/NsfwCover'
import { PickedPlayer, PlayButton, ShotFace } from '@/app/board/picked-shot'
import { lookAt, lookedAt, shotOf, toLookAt } from '@/app/board/picked-video'
import { plainPost } from '@/app/board/post-format'
import { FormatButton } from '@/app/board/format-help'
import { PrimaryButton, TILE_HANDLE, useStrip } from '@/app/board/strip'
import { ThreadPreview } from '@/app/board/thread-preview'
import { dropUpload, finishUpload, forgetUploads, hasUpload, startUpload, subscribeUploads, UploadLeft, uploadMoved, uploadWord, wentUnanswered } from '@/app/board/upload-once'
import { uploadAudio, uploadFile, uploadImage } from '@/contracts/board-uploads'
import type { WriteBody } from '@/contracts/model'
import { openThread } from '@/contracts/open-thread'
import { postReply } from '@/contracts/post-reply'
import { chars, MAX_CHAT_CHARS } from '@/infra/atoms/chat-atoms'
import { ApiError } from '@/infra/api'
import { meAtom, reloadMe, sameAccount, sameViewerLater } from '@/infra/atoms/auth-atoms'
import { asAccountAt, chipWords, PostAsChanged, postAsChanged, type PostAsBody, readPostAs, type Shown, shownAt, shownOf, strand, subscribePostAs, togglePostAs } from '@/app/board/post-as'
import { chipClassName, type ChipSize } from '@/app/board/post-as-chip'
import { printOf, putBack, type Redo, redoOf, wordsOf } from '@/app/board/redo'
import { type KeptKey, letGoKeys, sendKeyOf, voiceId } from '@/app/board/send-key'
import { store } from '@/infra/store'
import { trimBlankLines } from '@/infra/code-text'
import { identityChanged, myAvatarVersionAtom } from '@/infra/atoms/profile-atoms'
import { queryClient } from '@/infra/query-client'
import type { ChatVideo } from '@/infra/chat-video'
import { MAX_CHAT_IMAGES, type PendingPicture } from '@/infra/chat-attach'
import { type AttachImages, AttachMenu, type AttachVoice } from '@/shared-components/AttachMenu'
import { AttachAdd, VoiceTiles } from '@/shared-components/AttachViews'
import { Button } from '@/shared-components/Button'
import { quoteWords } from '@/shared-components/ChatLine'
import { type CaretSource, type CaretTarget, ChatTextBox, type ComposerElement, isSendKey } from '@/shared-components/ChatTextBox'
import { ComposerSlot } from '@/shared-components/ComposerSlot'
import { Face } from '@/shared-components/Face'
import { isFileDrag } from '@/infra/file-drop'
import { errorCodeOf } from '@/infra/ip-ban'
import { COMPOSER_SLOT, FIELD_BUTTON, FIELD_BUTTON_SQUARE, FIELD_TAP, IN_PILL, INPUT, PILL } from '@/shared-components/input'
import { focusOnOpen, SHEET_CLOSE, SHEET_DIALOG, SheetGrab, useSheetBack } from '@/shared-components/MobileSheet'
import { clampWords, type ComposerFlash, READY } from '@/infra/composer-state'
import { voiceClock } from '@/infra/attach-menu'
import { isVpn, takeVpn, VPN_SHORT } from '@/infra/vpn'
import { BusySpinner, shake, SHAKE } from '@/shared-components/Motion'
import { DragHandle } from '@/shared-components/Reorderable'
import { Tooltip } from '@/shared-components/Tooltip'
import { useVoiceRecorder, type RecordedClip, type VoiceRecorder } from '@/shared-components/useVoiceRecorder'
import { useEscapeHold } from '@/shared-components/window-hold'
import { WaveBars } from '@/shared-components/ChatAudioPlayer'
import { barsOf, clockOf, soundStep } from '@/infra/chat-audio'
import { moveKeyed } from '@/infra/media-row'
import { shouldIgnore } from '@/infra/save-shortcut'
import { tilePressedTwice } from '@/infra/double-press'
import { HUMAN_GONE, HumanCheck, useHumanTokens } from '@/app/board/human'
import { signPieces } from '@/shared-components/direction-marks'
import { cn } from '@/utils/cn'
import { TAB, TAB_OFF, TAB_ON } from '@/utils/tabs'

const CHANGED = new PostAsChanged().message
const freshMe = () => void reloadMe().then(identityChanged)
const SEND = cn('h-8 w-8 shrink-0 px-0 py-0', FIELD_BUTTON, FIELD_BUTTON_SQUARE)
const BOX = '-m-1 flex min-h-0 flex-col rounded-card border bg-background p-[3px] bubble:m-0 bubble:p-1 bubble:max-md:p-[3px]'
const BOX_EDGE = 'border-primaryStroke focus-within:border-primaryBlue'
const IN_BOX = 'border-transparent bg-transparent focus:border-transparent'
const CARD = 'relative flex h-full w-[120px] shrink-0 flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary max-md:w-[104px]'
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

function useBoardDrop(take: TakeFiles | null, own = false) {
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
        if (own) e.stopPropagation()
        depth.current += 1
        setOver(true)
      },
      onDragOver: (e: DragEvent) => {
        overFiles(e, own)
      },
      onDragLeave: (e: DragEvent) => {
        if (!isFileDrag(e.dataTransfer)) return
        if (own) e.stopPropagation()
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
  file: File | { name: string }
  kind: BoardKind
  url: string
  id: string | null
  thumb?: string | null
  gone?: boolean
  print?: string
  sent?: SentFile
  plays?: boolean
  served?: boolean | 'gone'
}

export interface DraftPlace {
  id: string | null
  boardTitle: string
  slug?: string
  title?: string
}

const REDO = 're-add expired images'
const AUTOSAVE_MS = 600

const isFile = (file: Held['file']): file is File => file instanceof File

class NothingLeft extends Error {}

const uploadHeld = async (board: string, key: string, kind: BoardKind, file: File, again: boolean, gone: AbortSignal, token?: string) => {
  const made = await (kind === 'image' ? uploadImage(board, file, token, gone) : uploadFile(board, file, token, kind === 'video' && !again ? (part) => uploadMoved(key, part) : undefined, gone))
  if (made.cover) noteNsfw(made.id)
  return made.id
}

function heldOf(media: readonly DraftMedia[]): Held[] {
  return media.map((item) => {
    if (item.nsfw && item.id) noteNsfw(item.id)
    const file = keptFile(item.key)
    if (file) return { key: item.key, file, kind: item.kind, url: URL.createObjectURL(file), id: item.id, thumb: item.thumb }
    return { key: item.key, file: { name: item.name }, kind: item.kind, url: item.thumb ?? '', id: item.id, thumb: item.thumb, gone: !item.id, sent: item.sent }
  })
}

function mediaOf(files: readonly Held[]): DraftMedia[] {
  return files.map((item) => ({ key: item.key, kind: item.kind, name: item.file.name, thumb: item.thumb ?? null, id: item.gone ? null : item.id, ...(!item.gone && isNsfwUpload(item.id) && { nsfw: true }), ...(item.sent && !item.id && { sent: item.sent }) }))
}

interface Sign {
  own: string
  all: string
}

function ownOf(subject: string, text: string, files: readonly string[]): string {
  return JSON.stringify([subject, text, files])
}

function signOf(subject: string, text: string, files: readonly Held[]): Sign {
  return {
    own: ownOf(subject, text, files.map((item) => item.key)),
    all: JSON.stringify([subject, text, files.map((item) => [item.key, item.id, !!item.thumb, !!item.gone])])
  }
}

function storedAs(id: string, own: string): SavedDraft | null {
  const saved = findDraft(id)
  return saved && ownOf(saved.subject, saved.text, saved.media.map((item) => item.key)) === own ? saved : null
}

function refreshed(media: readonly DraftMedia[], files: readonly Held[]): DraftMedia[] {
  return media.map((item) => {
    const held = files.find((one) => one.key === item.key)
    return held ? { ...item, thumb: held.thumb ?? item.thumb, id: held.gone ? null : (held.id ?? item.id), ...(!held.gone && isNsfwUpload(held.id ?? item.id) && { nsfw: true }) } : item
  })
}

type Draft = Pick<WriteBody, 'text' | 'imageIds' | 'fileId' | 'audioId' | 'order'>

type TakeToken = () => Promise<string | undefined>

type Body = Draft & PostAsBody & Pick<WriteBody, 'turnstileToken'>

interface Pressed {
  as: Shown
  same: () => Promise<boolean>
}

type OnSend = (body: Body, key: string) => Promise<{ reload: Promise<unknown> } | null>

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

function PostAsChip({
  id,
  board,
  me,
  account,
  shown,
  stored,
  size
}: {
  id: string
  board: string
  me: unknown
  account: Account | null
  shown: Shown
  stored: boolean
  size: ChipSize
}) {
  const words = chipWords(me, shown)
  const [wide] = useState(stored)
  const [tapped, setTapped] = useState(false)
  const chip = (
    <Button
      id={id}
      size="sm"
      data-post-as={shown === null ? 'anon' : 'account'}
      aria-pressed={shown !== null}
      aria-label={words.label}
      disabled={!words.can}
      onClick={() => {
        setTapped(true)
        togglePostAs(board, me, shown)
      }}
      className={chipClassName(size, !words.can ? 'off' : shown === null ? 'anon' : 'account', wide && !tapped)}
    >
      {shown !== null && account ? (
        <Face name={account.name} version={account.avatar} className="h-5 w-5 shrink-0 rounded-avatar text-[9px]" />
      ) : (
        <RiUserLine aria-hidden size={16} className="shrink-0" />
      )}
      <span className="flex min-w-0">
        <span className="min-w-0 truncate">{signPieces(words.text)}</span>
        {words.you && <span className="shrink-0 whitespace-pre"> (you)</span>}
      </span>
    </Button>
  )
  if (size === 'thread') return chip
  return (
    <Tooltip content="post as" hideOnPress quiet>
      <span className={cn('flex shrink-0', !words.can && '*:pointer-events-none')}>{chip}</span>
    </Tooltip>
  )
}

type WordBox = HTMLElement & CaretSource & CaretTarget & { readonly value: string }

function useDraft({
  mode,
  board,
  box,
  seed,
  take,
  place,
  replyTo,
  subject = '',
  setSubject,
  images = MAX_CHAT_IMAGES,
  single = false,
  onStart,
  onSend
}: {
  mode: 'thread' | 'reply'
  board: string
  box: RefObject<WordBox | null>
  seed?: File | null
  take: TakeToken
  place?: DraftPlace | null
  replyTo?: number
  subject?: string
  setSubject?: Dispatch<SetStateAction<string>>
  images?: number
  single?: boolean
  onStart?: () => void
  onSend: OnSend
}) {
  const account = useAccount()
  const me = useAtomValue(meAtom)
  const stored = useSyncExternalStore(subscribePostAs, () => readPostAs(board), () => false)
  const shown = shownOf(me, stored)
  const boardDrop = useContext(BoardAttachContext)
  const [opened] = useState(() => (place?.id ? findDraft(place.id) : null))
  const [inBox, setInBox] = useState<BoxWords>({ typed: opened?.text ?? '', landed: [] })
  const text = useMemo(() => withoutLanded(inBox), [inBox])
  const setText = (next: SetStateAction<string>) => setInBox((prev) => (typeof next === 'string' ? typeInBox(prev, next) : { typed: next(withoutLanded(prev)), landed: [] }))
  const [start] = useState(() => {
    const held = heldOf(opened?.media ?? [])
    return { held, sign: signOf(opened?.subject ?? '', opened?.text ?? '', held) }
  })
  const [files, setFiles] = useState<Held[]>(start.held)
  const [draftId, setDraftId] = useState<string | null>(opened?.id ?? null)
  const [nextId, setNextId] = useState<string>(() => crypto.randomUUID())
  const [savedSign, setSavedSign] = useState(start.sign)
  const sending = useRef(false)
  const dropped = useRef(false)
  const [voice, setVoice] = useState<{ clip: RecordedClip; id: string } | null>(null)
  const [flash, setFlash] = useState<ComposerFlash | null>(null)
  const [busy, setBusy] = useState(false)
  const [opening, setOpening] = useState<{ key: string; video: ChatVideo } | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const filesRef = useRef(files)
  const redo = useRef<Redo | null>(redoOf(opened, start.held))
  const fail = (words: string | null) => setFlash(words ? { kind: 'error', words, at: Date.now() } : null)
  const leaveRef = useRef(() => {})
  useEffect(() => () => leaveRef.current(), [])
  const recorder = useVoiceRecorder((words) => fail(words))
  const voiceTaken = useRef(false)
  const seeded = useRef<File | null>(null)
  const here = useRef(true)
  const left = MAX_CHAT_CHARS - chars(trimBlankLines(text))

  useEffect(() => {
    filesRef.current = files
    holdFiles(filesRef, files)
  }, [files])

  useEffect(() => () => releaseFiles(filesRef), [])

  const latestClip = useRef(recorder.clip)
  const looseClip = useRef<RecordedClip | null>(null)
  const { discard: discardClip, restore: restoreClip } = recorder
  useLayoutEffect(() => {
    voiceTaken.current = recorder.phase !== 'idle'
    latestClip.current = recorder.clip
  })

  useLayoutEffect(() => {
    const clip = mode === 'thread' && opened ? keptClip(opened.id) : null
    if (clip) restoreClip(clip)
  }, [mode, opened, restoreClip])

  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

  const settle = useCallback(() => {
    const back = redo.current
    if (back && !sending.current) setFiles((prev) => putBack(prev, back))
  }, [])

  const placeId = mode === 'reply' ? place?.id : null
  const saveId = draftId ?? placeId ?? nextId
  const openId = useRef(saveId)
  useLayoutEffect(() => {
    openId.current = saveId
  }, [saveId])

  const checks = useRef(new Set<Check<Held>>())

  const hold = useCallback((held: Held[], clear: boolean): string | null => {
    if (held.length === 0) return null
    let words: string | null = null
    flushSync(() =>
      setFiles((prev) => {
        const fit = fitIn(prev, held, { images, single, voice: voiceTaken.current })
        words = fit.words
        for (const item of [...prev, ...held]) if (!fit.files.includes(item)) URL.revokeObjectURL(item.url)
        return fit.files
      })
    )
    if (words) setFlash({ kind: 'error', words, at: Date.now() })
    else if (clear) setFlash(null)
    settle()
    return words
  }, [images, single, settle])

  const land = useCallback((check: Check<Held>, held: Held[], clear: boolean) => {
    const inBox = here.current && (!check.waited || openId.current === check.id)
    if (check.left || !inBox) for (const item of held) URL.revokeObjectURL(item.url)
    if (check.left) return
    const over = inBox ? hold(held, clear) : null
    check.refused ??= over
    check.added = inBox ? held.filter((item) => filesRef.current.some((one) => one.file === item.file)) : held.map((item) => ({ ...item, url: '' }))
    if (!check.waited) checks.current.delete(check)
    check.end()
  }, [hold])

  const addFiles = useCallback(
    (list: File[]) => {
      const picked = list.flatMap((file) => {
        const kind = boardKind(file)
        return kind ? [{ file, kind }] : []
      })
      if (picked.length === 0) return
      const check = startCheck<Held>(openId.current, picked.map((item) => item.kind))
      checks.current.add(check)
      void Promise.all(
        picked.map(async ({ file, kind }): Promise<Held[]> => {
          const refused = await refusalOf(file, kind)
          if (check.left) return []
          if (refused) {
            check.refused = refused
            if (!check.waited || openId.current === check.id) setFlash({ kind: 'error', words: refused, at: Date.now() })
            return []
          }
          const print = redo.current || check.waited ? await printOf(file) : undefined
          return [{ key: crypto.randomUUID(), file, kind, url: URL.createObjectURL(file), id: null, print }]
        })
      ).then((lists) => {
        land(check, lists.flat(), mode === 'thread' && !check.refused)
        if (!place || !here.current) return
        for (const item of lists.flat())
          if (isFile(item.file))
            void thumbOf(item.file, item.kind).then((thumb) => {
              if (thumb) setFiles((prev) => prev.map((one) => (one.file === item.file ? { ...one, thumb } : one)))
            })
      })
    },
    [land, mode, place]
  )

  useEffect(() => {
    if (!seed || seeded.current === seed) return
    seeded.current = seed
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

  const looking = useRef(new Set<string>())
  useEffect(() => {
    for (const item of files) {
      const src = toLookAt(item)
      if (!src || looking.current.has(src)) continue
      looking.current.add(src)
      void lookAt(src, isFile(item.file) && item.url === src && !item.thumb).then((look) => {
        looking.current.delete(src)
        if (here.current) setFiles((prev) => prev.map((one) => (one.key === item.key ? lookedAt(one, src, look) : one)))
      })
    }
  }, [files])

  const play = useCallback((key: string) => {
    const item = filesRef.current.find((one) => one.key === key)
    const video = item && shotOf(item).play
    if (video) setOpening({ key, video })
  }, [])
  const stopPlaying = useCallback(() => setOpening(null), [])
  const playing = opening && files.some((item) => item.key === opening.key) ? opening.video : null

  const ready = !busy && (mode === 'thread' ? files.length > 0 : text.trim().length > 0 || files.length > 0 || !!recorder.clip)

  const sign = signOf(subject, text, files)
  const blankNow = !subject.trim() && !text.trim() && files.length === 0
  const saving = !!place && sign.all !== savedSign.all && !(blankNow && !draftId)
  const changed = sign.own !== savedSign.own
  const written = useRef({ id: saveId, own: sign.own })
  useLayoutEffect(() => {
    const was = written.current
    written.current = { id: saveId, own: sign.own }
    if (was.id !== saveId || was.own === sign.own) return
    letGoKeys(saveId)
    typedOn(saveId, text)
    boxShows(saveId, files.map((item) => item.key))
    const same = storedAs(saveId, sign.own)
    if (same) setDraftKey(same, undefined)
  }, [saveId, sign.own, text, files])

  const heldVoice = recorder.clip?.blob ?? null
  const shownVoice = useRef({ id: saveId, blob: heldVoice })
  useLayoutEffect(() => {
    const was = shownVoice.current
    shownVoice.current = { id: saveId, blob: heldVoice }
    if (was.id !== saveId || !was.blob || was.blob === heldVoice) return
    voiceLeft(saveId, was.blob)
    dropUpload(voiceId(was.blob))
  }, [saveId, heldVoice])

  const words = wordsOf(subject, text)
  useLayoutEffect(() => {
    if (redo.current?.words !== words) redo.current = null
  }, [words])

  const lift = (savedId: string, list: Held[]) => {
    if (typeof store.get(meAtom) !== 'string') return
    const saved = findDraft(savedId)
    for (const item of list) {
      if (item.id || item.gone || !isFile(item.file) || wentUnanswered(item.key)) continue
      if (saved?.media.find((one) => one.key === item.key)?.id) continue
      const file = item.file
      void startUpload(item.key, (again, gone) => uploadHeld(board, item.key, item.kind, file, !!again, gone))
        .then((made) => {
          setDraftMediaId(savedId, item.key, made)
          if (here.current) setFiles((prev) => prev.map((held) => (held.key === item.key && !held.id ? { ...held, id: made } : held)))
        })
        .catch(() => undefined)
    }
  }

  const write = (to: DraftPlace) => {
    const at = Date.now()
    const stored = changed ? null : findDraft(saveId)
    if (stored) updateDraft({ ...stored, media: refreshed(stored.media, files), at })
    else saveDraft({ id: saveId, mode, board, boardTitle: to.boardTitle, slug: to.slug, title: to.title, subject, text, media: mediaOf(files), at, sendKey: storedAs(saveId, sign.own)?.sendKey })
  }

  const commit = (why: 'idle' | 'leaving' | 'asked' | 'sending') => {
    if (!place || dropped.current || (sending.current && why !== 'leaving')) return
    if (sending.current && mode === 'thread' && (blankNow || (draftId && !saving))) return
    setSavedSign(sign)
    if (blankNow) {
      if (changed || !draftId) dropDraft(draftId ?? nextId)
      if (mode === 'thread') setDraftId(null)
      return
    }
    if (!changed && (why === 'idle' || why === 'leaving') && !findDraft(saveId)) return
    write(place)
    setDraftId(saveId)
    if (why !== 'sending') lift(saveId, files)
  }

  const parkClip = () => {
    if (mode !== 'thread') return
    const park = (clip: RecordedClip) => {
      if (findDraft(saveId)) keepClip(saveId, clip)
      else if (blankNow) looseClip.current = clip
    }
    if (latestClip.current) park(latestClip.current)
    else dropClip(saveId)
    recorder.handOff((clip) => {
      if (here.current && openId.current === saveId) recorder.restore(clip)
      else park(clip)
    })
  }

  const commitRef = useRef(commit)
  const goneRef = useRef(() => {})
  useLayoutEffect(() => {
    commitRef.current = commit
    goneRef.current = () => {
      if (saving && !(sending.current && storedAs(saveId, sign.own))) flushSync(() => commit('leaving'))
    }
    leaveRef.current = () => {
      commit('leaving')
      parkClip()
    }
  })

  useEffect(() => {
    if (!saving) return
    const timer = window.setTimeout(() => commitRef.current('idle'), AUTOSAVE_MS)
    return () => window.clearTimeout(timer)
  }, [saving, sign.all, busy])

  useEffect(() => {
    const gone = () => goneRef.current()
    const hidden = () => {
      if (document.visibilityState === 'hidden') gone()
    }
    window.addEventListener('pagehide', gone)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', gone)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [])

  const composing = useRef(false)
  const caret = useRef<{ start: number; end: number } | null>(null)
  useLayoutEffect(() => {
    const at = caret.current
    caret.current = null
    if (at) box.current?.setSelectionRange(at.start, at.end)
  }, [box, inBox])

  const inBoxNow = useRef(inBox)
  useLayoutEffect(() => {
    inBoxNow.current = inBox
  }, [inBox])

  const takeWords = useCallback((sent?: SentDraft) => {
    const left = (now: BoxWords) => (sent ? wordsLeft(withoutLanded(now), sent) : withoutLanded(now))
    const el = box.current
    const rest = el ? left({ ...inBoxNow.current, typed: el.value }) : ''
    if (el && rest && rest !== el.value && el.ownerDocument.activeElement === el) {
      const cut = el.value.length - rest.length
      caret.current = { start: Math.max(0, (el.selectionStart ?? 0) - cut), end: Math.max(0, (el.selectionEnd ?? 0) - cut) }
    }
    setInBox((prev) => ({ typed: left(prev), landed: [] }))
  }, [box])

  const composition = {
    onCompositionStart: () => {
      composing.current = true
    },
    onCompositionEnd: () => {
      composing.current = false
      window.setTimeout(() => {
        if (!composing.current && inBoxNow.current.landed.length > 0) takeWords()
      }, 0)
    }
  }

  const letGo = useCallback((sent: SentDraft) => {
    for (const item of filesRef.current) if (sent.files.has(item.key)) URL.revokeObjectURL(item.url)
    setFiles((prev) => unsentFiles(prev, sent))
    if (composing.current) setInBox((prev) => landInBox(prev, sent))
    else takeWords(sent)
    setSubject?.((prev) => unlessSent(prev, sent.subject))
    if (sent.voice && latestClip.current?.blob === sent.voice) discardClip()
  }, [takeWords, setSubject, discardClip])

  useEffect(
    () =>
      subscribeSent((sent) => {
        if (sent.id !== openId.current) return
        if (dropped.current) letGo(sent)
        else flushSync(() => letGo(sent))
      }),
    [letGo]
  )

  const load = (draft: SavedDraft | null) => {
    dropped.current = false
    if (draft ? draft.id !== saveId : !blankNow || findDraft(saveId)) {
      parkClip()
      const clip = draft ? keptClip(draft.id) : looseClip.current
      if (!draft) looseClip.current = null
      if (clip) recorder.restore(clip)
    }
    for (const item of filesRef.current) URL.revokeObjectURL(item.url)
    const held = heldOf(draft?.media ?? [])
    redo.current = redoOf(draft, held)
    setSavedSign(signOf(draft?.subject ?? '', draft?.text ?? '', held))
    setFiles(held)
    setInBox({ typed: draft?.text ?? '', landed: [] })
    setDraftId(draft?.id ?? null)
    setNextId(crypto.randomUUID())
    setFlash(null)
    setOpening(null)
  }

  const forget = () => {
    dropDraft(draftId ?? nextId)
    load(null)
    dropped.current = true
  }

  const tokenOf = async ({ same }: Pressed) => {
    const token = await take()
    if (!(await same())) throw new PostAsChanged()
    return token
  }

  const upload = async (item: Held, fresh: boolean, again: boolean, pressed: Pressed): Promise<string> => {
    if (item.id && !fresh) return item.id
    if (again && item.sent && !fresh) return item.sent.id
    const file = item.file
    if (!isFile(file)) throw new Error(REDO)
    const printing = printOf(file)
    const made = await finishUpload(item.key, async (again, gone) => uploadHeld(board, item.key, item.kind, file, !!again, gone, await tokenOf(pressed)))
    const print = await printing
    if (print) setDraftMediaSent(saveId, item.key, { id: made, print })
    setDraftMediaId(saveId, item.key, made)
    setFiles((prev) => prev.map((held) => (held.key === item.key ? { ...held, id: made } : held)))
    return made
  }

  const uploadClip = async (clip: RecordedClip, fresh: boolean, pressed: Pressed): Promise<string> => {
    if (voice?.clip === clip && !fresh) return voice.id
    const made = await finishUpload(voiceId(clip.blob), async (_, gone) => (await uploadAudio(clip.blob, clip.peaks, await tokenOf(pressed), gone)).id)
    setVoice({ clip, id: made })
    return made
  }

  const coming = () => [...checks.current].filter((check) => check.id === saveId)
  const leadComing = () => leadsThread(coming().flatMap((check) => check.kinds))

  const join = async (waits: readonly Check<Held>[], flight: Flight, pressed: Pressed, back: Redo | null): Promise<Held[]> => {
    const added = await allChecked(waits)
    if (!(await pressed.same()) || shownAt(board, store.get(meAtom)) !== pressed.as) throw new PostAsChanged()
    const joins = (item: Held) => added.some((one) => one.file === item.file)
    const open = here.current && openId.current === saveId
    if (open && back) flushSync(() => setFiles((prev) => putBack(prev, back)))
    const row = filesRef.current.filter((item) => flight.files.includes(item.key) || joins(item))
    const left = files.filter((item) => flight.files.includes(item.key))
    const fit = open ? { files: row, words: null } : fitIn(left, added, { images, single, voice: !!flight.voice })
    if (fit.words) throw new FileRefused(fit.words)
    const now = open || !back ? fit.files : putBack(fit.files, back)
    flight.files = now.map((item) => item.key)
    const saved = findDraft(saveId)
    if (!saved) return now
    holdFiles(flight, now)
    updateDraft({ ...saved, media: [...mediaOf(now), ...(open ? [] : saved.media.filter((item) => !flight.files.includes(item.key)))] })
    releaseFiles(flight)
    return now
  }

  const send = async (files: readonly Held[], clip: RecordedClip | null, fresh: boolean, pressed: Pressed, flight: Flight, keyNow: () => string, back: Redo | null) => {
    const again = keyNow() === back?.sendKey.key
    const ids = new Map<string, string>()
    const onScreen = () => {
      const left = flight.files.flatMap((key) => files.find((item) => item.key === key) ?? [])
      if (mode === 'thread' ? !leadsThread(left) : !text.trim() && left.length === 0 && !flight.voice) throw new NothingLeft()
      return left
    }
    for (;;) {
      const item = onScreen().find((one) => !ids.has(one.key))
      if (!item) break
      try {
        ids.set(item.key, await upload(item, fresh, again, pressed))
      } catch (err) {
        if (!(err instanceof UploadLeft)) throw err
        flight.files = flight.files.filter((key) => key !== item.key)
      }
    }
    const voiceAs = clip && flight.voice ? await uploadClip(clip, fresh, pressed).catch((err: unknown) => {
      if (!(err instanceof UploadLeft)) throw err
      flight.voice = null
      return undefined
    }) : undefined
    onScreen()
    const turnstileToken = await take()
    const as = await asAccountAt({ board, pressed: pressed.as, same: pressed.same, me: () => store.get(meAtom), onStale: freshMe })
    const made = onScreen().flatMap(({ key, kind }) => {
      const id = ids.get(key)
      return id ? [{ kind, id }] : []
    })
    const key = keyNow()
    return whileOut(flight, () => onSend({ text: text.trim(), ...orderBody(made), audioId: flight.voice ? voiceAs : undefined, turnstileToken, ...as }, key))
  }

  const publish = async (clip: RecordedClip | null) => {
    if (busy) return
    const fileError = mode === 'thread' ? threadFileError(files) : null
    if (fileError) {
      fail(fileError)
      return
    }
    const waits = coming()
    if (mode === 'thread' && !leadsThread(files) && !leadComing()) {
      fail('add image or video')
      return
    }
    if (mode === 'reply' && text.trim().length === 0 && files.length === 0 && waits.length === 0 && !clip) return
    if (files.some((item) => item.gone)) {
      fail(REDO)
      return
    }
    if (place && (saving || !findDraft(saveId))) {
      if (mode === 'thread') write(place)
      else commit('sending')
    }
    for (const check of waits) check.waited = true
    const back = redo.current
    setBusy(true)
    sending.current = true
    onStart?.()
    const pressed: Pressed = { as: shown, same: sameViewerLater() }
    const stays = sameAccount()
    const flight = takeOff(saveId, files.map((item) => item.key), clip?.blob ?? null)
    const keyOf = (stored?: KeptKey) => sendKeyOf({ draft: saveId, mode, board, slug: place?.slug, subject, text, files: flight.files, voice: flight.voice, replyTo, as: pressed.as }, stored)
    const firstKey = (row: readonly Held[]) => {
      const draft = storedAs(saveId, ownOf(subject, text, row.map((item) => item.key)))
      const first = keyOf(draft?.sendKey ?? back?.sendKey)
      if (draft) setDraftKey(draft, first.kept)
      return first
    }
    let row: readonly Held[] = files
    let out = waits.length > 0 ? null : firstKey(row)
    const waiting = crypto.randomUUID()
    sendStarts(out?.key ?? waiting, saveId, text)
    const keyNow = () => {
      const was = out?.key ?? waiting
      out = out ? keyOf(out.kept) : firstKey(row)
      sendTurns(was, out.key)
      const own = [row.map((item) => item.key), flight.files].map((keys) => ownOf(subject, text, keys))
      const saved = own.map((one) => storedAs(saveId, one)).find((one) => one !== null)
      if (saved) setDraftKey(own[0] === own[1] ? saved : { ...saved, media: flight.files.flatMap((key) => saved.media.find((item) => item.key === key) ?? []) }, out.kept)
      return out.key
    }
    try {
      if (waits.length > 0) row = await join(waits, flight, pressed, back)
      const remembered = row.some((item) => item.id || item.sent || hasUpload(item.key)) || (!!clip && voice?.clip === clip)
      const saved = await send(row, clip, false, pressed, flight, keyNow, back).catch(async (err: unknown) => {
        if (!remembered || !STALE_UPLOAD.has(errorCodeOf(err) ?? '')) throw err
        if (!(await pressed.same())) throw new PostAsChanged()
        const stale = new Set(flight.files)
        forgetUploads(clip ? [...stale, voiceId(clip.blob)] : [...stale])
        if (row.some((item) => stale.has(item.key) && !isFile(item.file))) {
          setFiles((prev) => prev.map((held) => (!stale.has(held.key) ? held : isFile(held.file) ? { ...held, id: null } : { ...held, id: null, gone: true })))
          throw new Error(REDO)
        }
        setFiles((prev) => prev.map((held) => (stale.has(held.key) ? { ...held, id: null } : held)))
        setVoice(null)
        return send(row, clip, true, pressed, flight, keyNow, back)
      })
      out?.sent()
      touchDown(flight, true)
      const gone: SentDraft = { id: saveId, key: out?.key ?? waiting, subject, text, files: new Set(row.map((item) => item.key)), voice: clip?.blob }
      if (clip && latestClip.current?.blob === clip.blob) {
        recorder.discard()
        latestClip.current = null
      }
      if (clip) dropClip(saveId, clip.blob)
      if (mode === 'thread') {
        if (here.current) commitRef.current('leaving')
        dropped.current = true
      }
      redo.current = null
      dropSent(gone)
      forgetUploads(clip ? [...gone.files, voiceId(clip.blob)] : [...gone.files])
      setSavedSign(signOf('', '', []))
      setVoice(null)
      setDraftId(null)
      fail(null)
      void saved?.reload.then((err) => {
        if (err && !sending.current) fail(failureOf(err))
      })
    } catch (err) {
      const changed = postAsChanged(err) || (err instanceof ApiError && !stays())
      if (changed && !(err instanceof PostAsChanged)) freshMe()
      if (openId.current !== saveId) return
      if (clip && flight.voice && here.current) recorder.restore(clip)
      if (err instanceof NothingLeft) {
        if (mode === 'thread' && !leadsThread(filesRef.current)) fail('add image or video')
      } else if (err instanceof FileRefused) {
        if (!here.current && mode === 'reply') strand(err.message, !!place?.id && !!findDraft(place.id))
      } else if (err instanceof Error && err.message === REDO) fail(REDO)
      else if (!here.current && mode === 'reply') strand(changed ? CHANGED : failureOf(err), !!place?.id && !!findDraft(place.id))
      else if (changed) fail(CHANGED)
      else if (mode === 'reply') fail(failureOf(err))
      else if (!isVpn(err)) fail(failureOf(err) ?? HUMAN_GONE.message)
    } finally {
      for (const check of waits) checks.current.delete(check)
      touchDown(flight, false)
      sending.current = false
      setBusy(false)
    }
  }

  const paste = (e: ClipboardEvent) => {
    const dropped = clipboardFiles(e.clipboardData)
    if (!dropped.some((file) => boardKind(file))) return
    e.preventDefault()
    addFiles(dropped)
  }

  const heldRecorder: VoiceRecorder = {
    ...recorder,
    cancel: () => {
      if (!voiceIsOut(saveId, recorder.clip?.blob)) recorder.cancel()
    },
    discard: () => {
      if (!voiceIsOut(saveId, recorder.clip?.blob)) recorder.discard()
    }
  }

  const clearFiles = () => {
    const gone = files.filter((item) => !fileIsOut(saveId, item.key))
    for (const item of gone) {
      URL.revokeObjectURL(item.url)
      dropUpload(item.key)
    }
    for (const check of coming()) {
      leaveCheck(check)
      if (!check.waited) checks.current.delete(check)
    }
    if (mode === 'thread') setFlash(null)
    setFiles((prev) => prev.filter((item) => fileIsOut(saveId, item.key)))
    heldRecorder.cancel()
  }

  const removeFile = (key: string) => {
    if (fileIsOut(saveId, key)) return
    dropUpload(key)
    for (const check of coming()) check.added = check.added.filter((item) => item.key !== key)
    if (mode === 'thread') setFlash(null)
    setFiles((prev) => {
      const gone = prev.find((item) => item.key === key)
      if (gone) URL.revokeObjectURL(gone.url)
      return prev.filter((item) => item.key !== key)
    })
    settle()
  }

  const makePrimary = (key: string) => {
    if (!rowIsOut(saveId)) setFiles((prev) => withPrimary(prev, key))
  }

  const moveFile = (key: string, to: number) => {
    if (!rowIsOut(saveId)) setFiles((prev) => moveKeyed(prev, key, to))
  }

  const pictures: PendingPicture[] = files.flatMap((item) => (isFile(item.file) ? [{ key: item.key, file: item.file, previewUrl: item.url, status: 'ready' as const }] : []))

  return {
    account,
    me,
    shown,
    stored,
    text,
    typed: inBox.typed,
    setText,
    composition,
    files,
    flash,
    setFlash,
    fail,
    busy,
    ready,
    recorder: heldRecorder,
    fileRef,
    pictures,
    left,
    publish,
    leadComing,
    addFiles,
    paste,
    removeFile,
    play,
    playing,
    stopPlaying,
    makePrimary,
    moveFile,
    clearFiles,
    blank: blankNow,
    draftId,
    unlistedId: draftId === nextId ? null : nextId,
    saving,
    saveNow: () => commit('asked'),
    saveBeforeLeaving: () => commit('leaving'),
    saveId,
    openId,
    load,
    forget,
    over: boardDrop?.over ?? false
  }
}

function BoardComposer({
  id,
  mode,
  board,
  seed,
  reply,
  quoteAt,
  take,
  onTray,
  onClearReply,
  place,
  onStart,
  onSend
}: {
  id: string
  mode: 'thread' | 'reply'
  board: string
  seed?: File | null
  reply?: ReplyTarget | null
  quoteAt?: { id: number; n: number } | null
  take: TakeToken
  onTray?: (open: boolean) => void
  onClearReply?: () => void
  place?: DraftPlace
  onStart?: () => void
  onSend: OnSend
}) {
  const textRef = useRef<ComposerElement | null>(null)
  const { account, me, shown, stored, typed, setText, composition, files, flash, setFlash, fail, ready, recorder, fileRef, pictures, left, publish, addFiles, paste, removeFile, play, playing, stopPlaying, makePrimary, moveFile, over } =
    useDraft({ mode, board, box: textRef, seed, take, place, replyTo: reply?.id, onStart, onSend })
  const images: AttachImages = {
    pictures,
    video: null,
    max: MAX_CHAT_IMAGES,
    input: fileRef,
    onRemovePicture: removeFile,
    onRetryPicture: () => undefined,
    onRemoveVideo: () => undefined,
    onRetryVideo: () => undefined
  }
  const voice: AttachVoice = {
    recorder,
    pending: null,
    onStart: () => recorder.start(),
    onSend: (clip) => void publish(clip),
    onRemove: () => undefined,
    onRetry: () => undefined
  }
  const trayOpen = files.length > 0 || recorder.phase !== 'idle'
  const strip = useStrip(files, moveFile)

  useLayoutEffect(() => {
    onTray?.(trayOpen)
  }, [onTray, trayOpen])

  useEffect(() => {
    if (!reply) return
    const box = textRef.current
    box?.scrollIntoView({ block: 'nearest' })
    box?.focus()
  }, [reply])

  const [quoted, setQuoted] = useState(quoteAt)
  const replyWords = useMemo(() => (reply ? plainPost(reply.text) : ''), [reply])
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

  const tray = trayOpen && (
    <div
      id={`${id}-tray`}
      data-tray=""
      {...strip.list}
      className="relative flex h-[136px] min-h-0 gap-2 overflow-x-auto overflow-y-hidden px-1 pb-2 pt-1 [scrollbar-width:thin] max-md:h-[120px]"
    >
      {strip.order.flatMap((key) => {
        const item = files.find((one) => one.key === key)
        if (!item) return []
        return (
          <div key={item.key} {...strip.tile(item.key)} data-attach-tile="" data-media={item.kind} data-primary={strip.primary === item.key || undefined} className={cn(CARD, strip.primary === item.key && 'border-primaryBlue', strip.look(item.key))}>
            <div className="relative min-h-0 flex-1 rounded-t-[inherit] bg-backgroundTertiary">
              {item.kind === 'image' && item.url ? (
                <img src={item.url} alt="" className={cn('h-full w-full object-cover', item.gone && 'opacity-40')} />
              ) : item.kind === 'video' ? (
                <PickedShot item={item} />
              ) : (
                <span aria-hidden className="flex h-full w-full items-center justify-center text-textSecondary">
                  <KindIcon kind={item.kind} />
                </span>
              )}
              {item.gone && item.kind !== 'video' && <GoneMark />}
              {!item.gone && isNsfwUpload(item.id) && <NsfwMark />}
              {canLead(item) && <PrimaryButton id={`${id}-primary-${item.key}`} name={strip.name(item.key)} primary={strip.primary === item.key} held={strip.held !== null} onPrimary={() => makePrimary(item.key)} />}
              {item.kind === 'video' && <PlayButton id={`${id}-play-${item.key}`} shot={shotOf(item)} onPlay={() => play(item.key)} />}
              {strip.movable && <DragHandle id={`${id}-drag-${item.key}`} {...strip.handle(item.key)} className={TILE_HANDLE} />}
              <Tooltip content="remove">
                <button
                  type="button"
                  aria-label="remove"
                  className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-control bg-background/85 text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
                  onClick={(e) => !tilePressedTwice(e.nativeEvent) && removeFile(item.key)}
                >
                  <RiCloseLine aria-hidden size={14} />
                </button>
              </Tooltip>
            </div>
            <span data-attach-name="" className="shrink-0 truncate px-2 text-xs leading-6 text-textSecondary">
              {item.file.name}
            </span>
          </div>
        )
      })}
      <VoiceTiles id={`${id}-attach`} voice={voice} className="h-full max-md:h-full" />
      <AttachAdd id={`${id}-attach`} images={images} over={over} className="aspect-square h-full w-auto max-md:h-full max-md:w-auto" />
      {strip.status}
    </div>
  )

  return (
    <div className={cn('relative', trayOpen && 'flex min-h-0 flex-col')} onPaste={paste}>
      {playing && <PickedPlayer video={playing} onClose={stopPlaying} />}
      {reply && (
        <div
          id="chat-replying"
          data-reply-to={reply.id}
          className="absolute inset-x-0 bottom-full mb-3 flex items-center gap-2 border-l-2 border-primaryBlue bg-backgroundTertiary py-0.5 pl-2 text-xs"
        >
          <span className="min-w-0 flex-1 truncate text-textSecondary">
            replying to <span className="font-semibold text-textPrimary">{reply.name}</span>
            <span className="text-textTertiary">: {quoteWords({ text: replyWords, images: reply.images, file: reply.file, audio: reply.audio })}</span>
          </span>
          <Tooltip content="cancel reply">
            <button
              id="chat-reply-cancel"
              type="button"
              aria-label="cancel reply"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-control text-textTertiary hover:text-textPrimary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue max-md:-my-2.5 max-md:h-11 max-md:w-11"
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
      <div className={cn(trayOpen && [BOX, flash?.kind === 'error' ? 'border-decrease' : BOX_EDGE])}>
        {tray}
        <ComposerSlot
          id={id}
          state={READY}
          flash={flash}
          onFlashClear={() => setFlash(null)}
          empty={!typed}
          count={left}
          countId={`${id}-left`}
          placeholder="comment"
          className={cn('flex items-end gap-2', trayOpen ? 'shrink-0 bubble:gap-1' : [PILL, 'bubble:has-[[data-composer][data-multi]]:rounded-card'])}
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
              <PostAsChip id={`${id}-as`} board={board} me={me} account={account} shown={shown} stored={stored} size="reply" />
              <AttachMenu
              id={`${id}-attach`}
              className={cn(COMPOSER_SLOT, IN_PILL, FIELD_BUTTON, FIELD_BUTTON_SQUARE)}
              boardFiles
              images={images}
              voice={voice}
              picked={trayOpen}
              error={null}
              onError={fail}
            />
            </>
          }
          field={(slot) => (
            <ChatTextBox
              ref={textRef}
              id={`${id}-text`}
              value={typed}
              emotes={false}
              holdRow
              placeholder={slot.placeholder}
              disabled={slot.disabled}
              aria-describedby={slot['aria-describedby']}
              aria-invalid={slot['aria-invalid']}
              data-shake={slot['data-shake']}
              aria-label="comment"
              autoComplete="off"
              onChange={(e) => setText(e.target.value)}
              {...composition}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && reply && !shouldIgnore(e.nativeEvent)) {
                  e.preventDefault()
                  e.stopPropagation()
                  onClearReply?.()
                  return
                }
                if (!isSendKey(e)) return
                e.preventDefault()
                if (ready) void publish(recorder.clip)
              }}
              className={cn(INPUT, 'min-h-8 min-w-0 flex-1 text-sm', IN_PILL, slot.className, trayOpen && IN_BOX)}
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
    </div>
  )
}

const LABEL = 'mb-1 flex h-4 items-center justify-between font-code text-[11px] text-textTertiary'
const FORMAT_BUTTON = 'h-[30px] py-0 text-xs font-normal text-textSecondary hover:text-textPrimary'
const MEDIA_AREA = 'relative flex h-[108px] shrink-0 items-center overflow-hidden rounded-card border bg-background px-2.5 max-md:px-1.5'
const MEDIA_TILE = 'relative h-[72px] shrink-0 rounded-card bg-backgroundTertiary max-md:h-16'
const MEDIA_THUMB = cn(MEDIA_TILE, 'w-[72px] border-2 border-transparent max-md:w-16')
const MEDIA_CHIP = cn(MEDIA_TILE, 'w-[148px] overflow-hidden border border-primaryStroke max-md:w-auto max-md:min-w-16 max-md:max-w-[142px] max-md:flex-1')
const MEDIA_LIFT = '-translate-y-2 scale-[1.06]'
const MEDIA_HANDLE = 'absolute bottom-0.5 left-0.5 h-[18px] w-[18px] bg-background/85 p-0 text-textPrimary after:absolute after:-inset-[4px] max-md:after:-bottom-[22px] max-md:after:-left-1 max-md:after:-right-1.5 max-md:after:-top-1 [&_svg]:h-3.5 [&_svg]:w-3.5'
const THUMB_REMOVE = 'max-md:after:-bottom-1 max-md:after:-left-1.5 max-md:after:-right-1 max-md:after:-top-[22px]'
const CHIP_REMOVE = 'max-md:after:-bottom-6 max-md:after:-left-6 max-md:after:-right-1 max-md:after:-top-1'
const RECORD_BUTTON = 'h-9 shrink-0 gap-1.5 px-3.5 py-0 text-[13px] font-normal max-md:h-11 max-md:px-3'
const VOICE_BARS = 24
const LIVE_BARS = 48

function TileRemove({ onRemove, className }: { onRemove: () => void; className?: string }) {
  return (
    <Tooltip content="remove">
      <button
        type="button"
        data-icon14=""
        aria-label="remove"
        onClick={(e) => !tilePressedTwice(e.nativeEvent) && onRemove()}
        className={cn(
          'absolute right-0.5 top-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-control border border-transparent bg-background/85 text-textPrimary after:absolute after:-inset-[5px] hover:bg-decrease hover:text-background focus-visible:border-primaryBlue focus-visible:outline-none',
          className
        )}
      >
        <RiCloseLine aria-hidden size={14} />
      </button>
    </Tooltip>
  )
}

function KindIcon({ kind }: { kind: BoardKind }) {
  if (kind === 'image') return <RiImageLine size={36} />
  if (kind === 'video') return <RiVideoOnLine size={36} />
  return kind === 'text' ? <RiFileTextLine size={36} /> : <RiFileLine size={36} />
}

function GoneMark() {
  return <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 py-0.5 text-center font-code text-[10px] leading-[normal] text-decrease">re-add</span>
}

export function NewThreadDialog({
  board,
  boardTitle,
  postMax,
  initialFile,
  onClose
}: {
  board: string
  boardTitle: string
  postMax: number
  initialFile: File | null
  onClose: () => void
}) {
  const navigate = useNavigate()
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const pressedBackdrop = useRef(false)
  const [resumeId] = useState(() => resumeWaiting(board))
  const allDrafts = useSyncExternalStore(subscribeDrafts, readDrafts, readDrafts)
  const [tab, setTab] = useState<'new' | 'drafts'>(() => (!initialFile && !resumeId && readDrafts().length > 0 ? 'drafts' : 'new'))
  const [pickedId, setPickedId] = useState<string | null>(() => readDrafts()[0]?.id ?? null)
  const [asking, setAsking] = useState<'leave' | SavedDraft | null>(null)
  const [stashed, setStashed] = useState(false)
  const [subject, setSubject] = useState(() => (resumeId ? findDraft(resumeId)?.subject : null) ?? '')
  const place = useMemo(() => ({ id: resumeId, boardTitle }), [resumeId, boardTitle])
  const [vpn, setVpn] = useState(false)
  const [tried, setTried] = useState(false)
  const [shakeAt, setShakeAt] = useState(0)
  const subjectRef = useRef<HTMLInputElement | null>(null)
  const me = useAtomValue(meAtom)
  const human = useHumanTokens('thread-turnstile', true, true)
  const textRef = useRef<HTMLTextAreaElement | null>(null)
  const draft = useDraft({
    mode: 'thread',
    board,
    box: textRef,
    seed: initialFile,
    take: human.take,
    place,
    subject,
    setSubject,
    images: THREAD_IMAGES,
    single: true,
    onSend: async (body, key) => {
      const same = sameAccount()
      const made = await openThread(board, { subject: subject.trim(), ...body }, key)
      if (made.post) takeOwn(board, made.thread.slug, made.thread.subject, made.post)
      void queryClient.invalidateQueries({ queryKey: boardKeys.threads(board) })
      void queryClient.invalidateQueries({ queryKey: boardKeys.boards })
      if (!dialogRef.current?.open) return null
      onClose()
      if (same()) navigate(`/board/${board}/${made.thread.slug}`)
      return null
    }
  })
  const drafts = allDrafts.filter((item) => item.id !== draft.unlistedId)
  const drop = useBoardDrop(draft.addFiles, true)

  useLayoutEffect(() => resumeShown(board), [board])

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    focusOnOpen(dialog, dialog.querySelector('#thread-subject') ? '#thread-subject' : '#thread-tab-drafts')
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [])

  const releaseVpn = useRef<(() => void) | null>(null)
  useEffect(() => () => releaseVpn.current?.(), [])

  useSheetBack(onClose)
  useEscapeHold(dialogRef, true)

  const close = () => dialogRef.current?.close()
  const onNew = tab === 'new'
  const leave = () => {
    if (!onNew || draft.blank || draft.busy) close()
    else setAsking('leave')
  }
  const stay = () => {
    setAsking(null)
    if (dialogRef.current) dialogRef.current.style.transform = ''
  }
  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    pressedBackdrop.current = e.target === e.currentTarget
  }
  const onClick = (e: MouseEvent<HTMLDialogElement>) => {
    if (pressedBackdrop.current && e.target === e.currentTarget) leave()
  }

  const picked = drafts.find((item) => item.id === pickedId) ?? null
  const showTab = (next: 'new' | 'drafts') => {
    if (next === 'drafts' && !picked) setPickedId(drafts.find((item) => item.id === draft.draftId)?.id ?? drafts[0]?.id ?? null)
    setTab(next)
  }
  const show = (saved: SavedDraft | null) => {
    draft.load(saved)
    setSubject(saved?.subject ?? '')
    setVpn(false)
  }
  const blank = () => {
    draft.saveBeforeLeaving()
    show(null)
    setTried(false)
    setTab('new')
  }
  const resume = (saved: SavedDraft) => {
    draft.saveBeforeLeaving()
    if (saved.mode === 'reply' && saved.slug) {
      onClose()
      navigate(`/board/${saved.board}/${saved.slug}`)
      return
    }
    if (saved.board !== board) {
      resumeLater(saved.board, saved.id)
      navigate(`/board/${saved.board}`)
      return
    }
    show(findDraft(saved.id) ?? saved)
    setTried(false)
    setTab('new')
  }
  const remove = (saved: SavedDraft) => {
    const at = drafts.findIndex((item) => item.id === saved.id)
    const next = drafts[at + 1] ?? drafts[at - 1] ?? null
    dropDraft(saved.id)
    if (saved.id === draft.draftId) {
      show(null)
    }
    if (saved.id === pickedId) setPickedId(next?.id ?? null)
  }
  const stash = () => {
    draft.saveNow()
    setStashed(true)
  }
  useEffect(() => {
    if (!stashed) return
    const timer = window.setTimeout(() => setStashed(false), 1300)
    return () => window.clearTimeout(timer)
  }, [stashed])

  const recorder = draft.recorder
  const postName = draft.shown
  const voiceOn = recorder.phase === 'recording' || recorder.phase === 'stopped'
  const fileError = threadFileError(draft.files)
  const hasLead = leadsThread(draft.files)
  const taking = recorder.phase === 'asking' || recorder.phase === 'recording'
  const noSubject = !subject.trim()
  const badSubject = tried && noSubject
  const badLead = tried && !hasLead
  const voiceTile = voiceOn ? voiceClock(recorder.elapsedMs).now : null
  const tiles = useMemo(() => previewRow(draft.files, voiceTile), [draft.files, voiceTile])
  const localOnly = typeof me !== 'string'
  const notice = noticeOf({
    vpn,
    failed: draft.flash ? clampWords(draft.flash.words) : null,
    subject,
    hasLead,
    recording: taking,
    tried,
    vpnWords: VPN_SHORT
  })

  useEffect(() => {
    if (!shakeAt) return
    for (const el of dialogRef.current?.querySelectorAll<HTMLElement>('[data-shake]') ?? []) shake(el)
  }, [shakeAt])

  const start = () => {
    if (draft.busy) return
    if (fileError) {
      draft.fail(fileError)
      setTried(true)
      setShakeAt(Date.now())
      return
    }
    const leads = hasLead || draft.leadComing()
    if (noSubject || !leads || taking) {
      setTried(true)
      setShakeAt(Date.now())
      if (noSubject) subjectRef.current?.focus()
      return
    }
    setTried(false)
    setVpn(false)
    draft.setFlash(null)
    releaseVpn.current?.()
    const sentId = draft.saveId
    const release = takeVpn(() => {
      if (draft.openId.current === sentId) setVpn(true)
    })
    releaseVpn.current = release
    void draft.publish(recorder.clip).finally(() => {
      release()
      if (releaseVpn.current === release) releaseVpn.current = null
    })
  }

  return (
    <dialog
      ref={dialogRef}
      id="new-thread-dialog"
      data-sheet=""
      aria-labelledby="new-thread-title"
      onPointerDown={onPointerDown}
      onClick={onClick}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        if (!asking && !human.check) leave()
      }}
      onClose={onClose}
      className={cn(
        'm-auto hidden max-h-[calc(100dvh-2rem)] w-[min(520px,calc(100vw-3rem))] flex-col overflow-y-auto border border-secondaryStroke bg-backgroundSecondary p-0 text-[13px] leading-[1.45] text-textPrimary backdrop:bg-black/60 open:flex md:rounded-panel lg:w-[min(1040px,calc(100vw-3rem))]',
        SHEET_DIALOG
      )}
    >
      <div className="relative flex min-h-0 flex-col rounded-[inherit] [html[data-keyboard]_&]:shrink-0" onPaste={draft.paste} {...drop.handlers}>
        <SheetGrab onDismiss={leave} />
        <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-primaryStroke pl-5 pr-3 max-md:h-[52px] max-md:pl-4 max-md:pr-1.5">
          <h2 id="new-thread-title" className="flex min-w-0 items-center gap-2.5 text-sm font-semibold leading-none">
            <span aria-hidden className="h-4 w-[3px] shrink-0 bg-primaryBlue" />
            new thread
            <span className="truncate font-code text-xs font-normal text-textTertiary">{onNew ? `/${boardTitle}/` : 'all boards'}</span>
            <span className={cn('shrink-0 rounded-control border border-secondaryStroke bg-background px-1.5 py-0.5 font-code text-[11px] font-normal leading-[normal] text-caution', !(onNew && draft.draftId) && 'invisible')}>
              draft
            </span>
          </h2>
          <Button id="new-thread-close" size="sm" data-icon14="" aria-label="close" onClick={leave} className={cn('h-9 w-9 shrink-0 p-0', SHEET_CLOSE)}>
            <RiCloseLine size={16} aria-hidden />
          </Button>
        </div>
        <div role="tablist" aria-label="new thread" className="flex h-11 shrink-0 items-end gap-1 border-b border-primaryStroke px-3 max-md:h-12">
          {(['new', 'drafts'] as const).map((name) => (
            <button
              key={name}
              id={`thread-tab-${name}`}
              type="button"
              role="tab"
              aria-selected={tab === name}
              onClick={() => showTab(name)}
              className={cn(
                TAB,
                'flex h-8 items-center gap-2 border-b py-0 font-code text-[13px] font-normal focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue max-md:h-11 bubble:mb-0 bubble:self-center',
                tab === name ? TAB_ON : TAB_OFF
              )}
            >
              {name}
              {name === 'drafts' && (
                <span className="rounded-control border border-secondaryStroke bg-backgroundTertiary px-1.5 font-code text-[11px] leading-[18px] text-textSecondary tabular-nums">{drafts.length}</span>
              )}
            </button>
          ))}
        </div>
        {!onNew && (
          <DraftsPane drafts={drafts} picked={picked} openId={draft.draftId} onPick={(saved) => setPickedId(saved.id)} onResume={resume} onDelete={setAsking} onBlank={blank} />
        )}
        <form
          className="flex min-h-0 flex-col [html[data-keyboard]_&]:shrink-0"
          onSubmit={(e: FormEvent) => {
            e.preventDefault()
          }}
        >
          <div className="min-h-0 overflow-y-auto overscroll-contain [html[data-keyboard]_&]:shrink-0 [html[data-keyboard]_&]:overflow-visible lg:grid lg:h-[460px] lg:grid-cols-2 lg:grid-rows-[minmax(0,1fr)] [&[hidden]]:hidden" role="tabpanel" aria-labelledby="thread-tab-new" hidden={!onNew}>
            <div className="flex min-w-0 flex-col gap-2.5 px-4 py-3.5 lg:min-h-0">
              <div>
                <div className={LABEL}>
                  <label htmlFor="thread-subject" className="text-textSecondary">
                    subject
                  </label>
                  <span className="tabular-nums">{subject.length}/80</span>
                </div>
                <input
                  ref={subjectRef}
                  id="thread-subject"
                  value={subject}
                  aria-invalid={badSubject || undefined}
                  data-shake={badSubject ? shakeAt : undefined}
                  maxLength={80}
                  autoComplete="off"
                  placeholder="subject"
                  onChange={(e) => {
                    setSubject(e.target.value)
                    draft.setFlash(null)
                  }}
                  className={cn(INPUT, 'py-2 text-[13px] leading-[1.45] hover:border-secondaryStroke', badSubject && ['border-decrease hover:border-decrease focus:border-decrease', SHAKE])}
                />
              </div>
              <div className="flex min-h-0 flex-col lg:flex-1">
                <div className={LABEL}>
                  <label htmlFor="thread-text" className="text-textSecondary">
                    post
                  </label>
                  <span className="tabular-nums">
                    {draft.typed.length}/{postMax}
                  </span>
                </div>
                <textarea
                  ref={textRef}
                  {...draft.composition}
                  id="thread-text"
                  value={draft.typed}
                  maxLength={postMax}
                  placeholder="post"
                  onChange={(e) => {
                    draft.setText(e.target.value)
                    draft.setFlash(null)
                  }}
                  className={cn(
                    INPUT,
                    'h-32 min-h-0 resize-none py-2 text-[13px] leading-normal hover:border-secondaryStroke bubble:rounded-card [scrollbar-gutter:stable] md:h-40 lg:h-auto lg:flex-1'
                  )}
                />
              </div>
              <ThreadMedia
                files={draft.files}
                recorder={recorder}
                voiceOn={voiceOn}
                over={drop.over}
                invalid={badLead}
                shakeAt={shakeAt}
                onAdd={draft.addFiles}
                onRemove={draft.removeFile}
                onPlay={draft.play}
                onPrimary={draft.makePrimary}
                onMove={draft.moveFile}
                onClear={draft.clearFiles}
                onRefuse={draft.fail}
                onCalm={() => draft.setFlash(null)}
              />
              <div className="flex h-[30px] items-center justify-between max-md:h-11">
                <div className="flex items-center">
                  <span aria-hidden className="mr-2 font-code text-[11px] text-textTertiary">post as</span>
                  <PostAsChip id="thread-as" board={board} me={draft.me} account={draft.account} shown={draft.shown} stored={draft.stored} size="thread" />
                </div>
                <FormatButton id="thread-format" className={FORMAT_BUTTON} />
              </div>
            </div>
            <ThreadPreview boardTitle={boardTitle} subject={subject} text={draft.text} tiles={tiles} name={postName} onPlay={draft.play} />
          </div>
          <div
            className={cn(
              'relative flex shrink-0 flex-col items-center gap-2 border-t border-primaryStroke px-4 py-3',
              localOnly && 'max-md:gap-1 max-md:pt-1',
              'lg:grid lg:h-14 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-3.5 lg:py-0'
            )}
          >
            <div id="thread-human-slot" aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
              {human.widget}
            </div>
            <div
              className={cn(
                'flex h-[30px] w-full min-w-0 items-center justify-center',
                !localOnly && 'max-lg:pointer-events-none max-lg:absolute max-lg:inset-x-0 max-lg:top-0 max-lg:h-6 max-lg:-translate-y-1/2 max-lg:px-4'
              )}
            >
              <div
                id="thread-notice"
                role="status"
                className={cn(
                  'inline-flex h-[30px] max-w-full items-center gap-2 rounded-control border bg-backgroundSecondary px-2.5 font-code text-xs',
                  !localOnly && 'max-lg:h-6',
                  notice?.tone === 'hint'
                    ? 'border-primaryStroke text-textTertiary'
                    : 'border-decrease/[0.45] bg-[linear-gradient(rgb(var(--decrease)/0.08),rgb(var(--decrease)/0.08))] text-decrease',
                  !notice && 'invisible',
                  !notice && 'absolute'
                )}
              >
                {notice?.tone === 'bad' && <RiAlertLine aria-hidden size={14} className="shrink-0" />}
                <span className="truncate">{notice?.words}</span>
              </div>
              <div
                id="thread-draft-status"
                className={cn(
                  'flex min-w-0 items-center justify-center gap-3.5 whitespace-nowrap font-code text-xs text-textTertiary',
                  !localOnly && 'max-lg:h-6 max-lg:rounded-control max-lg:border max-lg:border-primaryStroke max-lg:bg-backgroundSecondary max-lg:px-2.5 max-lg:empty:hidden',
                  notice && 'hidden'
                )}
              >
                {onNew && draft.saving && <span>saving...</span>}
                {onNew && !draft.saving && draft.draftId && <span className="text-increase">saved</span>}
                {localOnly && (
                  <span className="inline-flex items-center gap-1.5">
                    <RiComputerLine aria-hidden size={14} className="shrink-0" />
                    this device only
                  </span>
                )}
              </div>
            </div>
            <div className={cn('flex w-full items-center gap-2 lg:w-auto', onNew && 'hidden')}>
              <Tooltip content="delete draft">
                <Button id="thread-draft-delete" size="sm" data-icon14="" aria-label="delete draft" disabled={!picked} onClick={() => picked && setAsking(picked)} className={TRASH}>
                  <RiDeleteBinLine aria-hidden size={14} />
                </Button>
              </Tooltip>
              <Button id="thread-drafts-close" size="sm" onClick={close} className="h-[30px] flex-1 py-0 text-xs font-normal max-md:h-11 lg:flex-none">
                close
              </Button>
              <Button
                id="thread-resume"
                size="sm"
                variant="primary"
                disabled={!picked}
                onClick={() => picked && resume(picked)}
                className="h-[30px] min-w-[124px] flex-1 gap-1.5 py-0 text-xs max-md:h-11 lg:flex-none"
              >
                <RiArrowRightLine aria-hidden size={14} />
                {picked && picked.id === draft.draftId ? 'back to editing' : 'resume'}
              </Button>
            </div>
            <div className={cn('flex w-full items-center gap-2 lg:w-auto', !onNew && 'hidden')}>
              <Button id="thread-cancel" size="sm" onClick={leave} className="h-[30px] flex-1 py-0 text-xs font-normal lg:flex-none">
                cancel
              </Button>
              <Button id="thread-save" size="sm" disabled={draft.blank} onClick={stash} className="h-[30px] min-w-[92px] flex-1 gap-1.5 py-0 text-xs font-normal lg:flex-none">
                {stashed ? (
                  <>
                    <RiCheckLine aria-hidden size={14} />
                    saved
                  </>
                ) : (
                  'save draft'
                )}
              </Button>
              <Button
                id="thread-send"
                size="sm"
                variant="primary"
                disabled={draft.busy}
                aria-busy={draft.busy}
                onClick={start}
                className="h-[30px] flex-1 gap-1.5 py-0 text-xs disabled:cursor-wait disabled:opacity-100 lg:flex-none"
              >
                {draft.busy ? <BusySpinner size={14} /> : <RiArrowRightLine aria-hidden size={14} />}
                start thread
              </Button>
            </div>
          </div>
        </form>
        {asking === 'leave' && (
          <KeepDraftDialog
            subject={subject}
            onDiscard={() => {
              draft.forget()
              setAsking(null)
              close()
            }}
            onKeep={() => {
              draft.saveNow()
              setAsking(null)
              close()
            }}
            onStay={stay}
          />
        )}
        {draft.playing && <PickedPlayer video={draft.playing} onClose={draft.stopPlaying} />}
        <HumanCheck id="thread-human" human={human} />
        {asking && asking !== 'leave' && <DeleteDraftDialog draft={asking} onDelete={() => remove(asking)} onClose={() => setAsking(null)} />}
        {drop.over && (
          <div
            id="new-thread-drop"
            data-drop-target=""
            aria-hidden
            className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-[inherit] border-2 border-dashed border-primaryBlue bg-primaryBlue/[0.08] max-md:bottom-[calc(-1.25rem-env(safe-area-inset-bottom))]"
          >
            <span className="flex items-center gap-2 rounded-control bg-primaryBlue px-4 py-2.5 text-sm font-semibold text-background">
              <RiDownloadLine aria-hidden size={16} />
              drop to attach
            </span>
          </div>
        )}
      </div>
    </dialog>
  )
}

function PickedShot({ item, timed = false }: { item: Held; timed?: boolean }) {
  const busy = useSyncExternalStore(subscribeUploads, () => uploadWord(item.key))
  const shot = shotOf(item)
  return (
    <>
      <ShotFace shot={shot} mark="sm" busy={busy} className="h-full w-full" />
      {timed && !busy && shot.play && !shot.word && <ClipTime src={shot.play.id} />}
    </>
  )
}

function ClipTime({ src }: { src: string }) {
  const [ms, setMs] = useState(0)
  useEffect(() => {
    const video = document.createElement('video')
    video.muted = true
    video.preload = 'metadata'
    video.onloadedmetadata = () => setMs(Number.isFinite(video.duration) ? video.duration * 1000 : 0)
    video.src = src
    return () => {
      video.onloadedmetadata = null
      video.removeAttribute('src')
      video.load()
    }
  }, [src])
  if (ms <= 0) return null
  return <span className="pointer-events-none absolute bottom-0.5 right-[3px] rounded-control bg-background/80 px-[3px] font-code text-[10px] leading-[14px] tabular-nums">{clockOf(ms)}</span>
}

function VoiceChip({ clip, children }: { clip: RecordedClip; children: ReactNode }) {
  const el = useRef<HTMLAudioElement | null>(null)
  const [on, setOn] = useState(false)
  const [at, setAt] = useState(0)
  const bars = useMemo(() => barsOf(clip.peaks, VOICE_BARS), [clip.peaks])
  const lit = clip.durationMs > 0 ? Math.round(Math.min(1, at / clip.durationMs) * bars.length) : 0

  useEffect(() => {
    if (!on) return
    let timer = 0
    const tick = () => {
      setAt(Math.round((el.current?.currentTime ?? 0) * 1000))
      timer = window.setTimeout(tick, soundStep(clip.durationMs, bars.length))
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [on, clip.durationMs, bars.length])

  const toggle = () => {
    const audio = el.current
    if (!audio) return
    if (audio.paused) void audio.play().catch(() => setOn(false))
    else audio.pause()
  }

  return (
    <div id="thread-voice-clip" className={MEDIA_CHIP}>
      <audio
        ref={el}
        src={clip.url}
        preload="metadata"
        onPlay={() => setOn(true)}
        onPause={() => setOn(false)}
        onEnded={() => {
          setOn(false)
          setAt(0)
        }}
      />
      <WaveBars bars={bars} lit={lit} tall={22} className="absolute left-2 right-[26px] top-1.5 max-md:right-6" />
      <Tooltip content={on ? 'pause' : 'play'}>
        <Button
          id="thread-voice-play"
          variant="primary"
          data-icon14=""
          aria-label={on ? 'pause' : 'play'}
          onClick={toggle}
          className="absolute bottom-1 left-1.5 h-5 w-5 p-0 after:absolute after:-inset-1 max-md:after:-bottom-1 max-md:after:-left-1.5 max-md:after:-right-[18px] max-md:after:-top-5"
        >
          {on ? <RiPauseFill aria-hidden size={12} /> : <RiPlayFill aria-hidden size={12} />}
        </Button>
      </Tooltip>
      <span className="pointer-events-none absolute bottom-1 left-8 font-code text-[11px] leading-5 text-textSecondary tabular-nums">{clockOf(on || at > 0 ? at : clip.durationMs)}</span>
      {children}
    </div>
  )
}

function ThreadMedia({
  files,
  recorder,
  voiceOn,
  over,
  invalid: badLead,
  shakeAt,
  onAdd,
  onRemove,
  onPlay,
  onPrimary,
  onMove,
  onClear,
  onRefuse,
  onCalm
}: {
  files: readonly Held[]
  recorder: VoiceRecorder
  voiceOn: boolean
  over: boolean
  invalid: boolean
  shakeAt: number
  onAdd: TakeFiles
  onRemove: (key: string) => void
  onPlay: (key: string) => void
  onPrimary: (key: string) => void
  onMove: (key: string, to: number) => void
  onClear: () => void
  onRefuse: (words: string) => void
  onCalm: () => void
}) {
  const imageRef = useRef<HTMLInputElement | null>(null)
  const videoRef = useRef<HTMLInputElement | null>(null)
  const docRef = useRef<HTMLInputElement | null>(null)
  const [menu, setMenu] = useState(false)
  const strip = useStrip(files, onMove)
  const images = files.filter((item) => item.kind === 'image').length
  const doc = files.find((item) => item.kind !== 'image')
  const filled = files.length > 0 || voiceOn
  const fullImages = images >= THREAD_IMAGES
  const clipTaken = !!doc || recorder.phase !== 'idle'
  const full = fullImages && clipTaken
  const recording = recorder.phase === 'recording'
  const imageCount = `${images}/${THREAD_IMAGES}`
  const clipCount = `${clipTaken ? 1 : 0}/1`
  if (menu && (full || recording || over)) setMenu(false)

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = [...(e.target.files ?? [])]
    e.target.value = ''
    onAdd(picked)
  }
  const rows = [
    { id: 'thread-add-image', label: 'image', icon: <RiImageLine aria-hidden size={16} />, count: imageCount, off: fullImages, refusal: `${THREAD_IMAGES} pictures at most`, onPick: () => imageRef.current?.click() },
    { id: 'thread-add-video', label: 'video', icon: <RiVideoOnLine aria-hidden size={16} />, count: clipCount, off: clipTaken, refusal: ONE_CLIP, onPick: () => videoRef.current?.click() },
    { id: 'thread-add-file', label: 'file', icon: <RiFileLine aria-hidden size={16} />, count: clipCount, off: clipTaken, refusal: ONE_CLIP, onPick: () => docRef.current?.click() },
    { id: 'thread-voice', label: 'voice', icon: <RiMicLine aria-hidden size={16} />, count: clipCount, off: clipTaken, refusal: ONE_CLIP, onPick: () => recorder.start() }
  ]

  return (
    <div>
      <div className={LABEL}>
        <span className="text-textSecondary">media</span>
        {filled && !recording && (
          <Button
            id="thread-clear-media"
            size="sm"
            data-icon14=""
            aria-label="clear media"
            onClick={onClear}
            className="relative h-4 min-h-0 gap-1 border-transparent bg-transparent px-0.5 py-0 font-code text-[11px] font-normal text-textTertiary after:absolute after:-inset-y-1.5 after:-inset-x-1 hover:border-transparent hover:bg-transparent hover:text-decrease max-md:min-h-0 max-md:after:-inset-y-3.5"
          >
            <RiDeleteBinLine aria-hidden size={12} />
            clear
          </Button>
        )}
      </div>
      <input ref={imageRef} id="thread-image-file" type="file" accept={PICTURE_ACCEPT} multiple className="hidden" onChange={pick} />
      <input ref={videoRef} id="thread-video-file" type="file" accept={VIDEO_ACCEPT} className="hidden" onChange={pick} />
      <input ref={docRef} id="thread-doc-file" type="file" accept={DOC_ACCEPT} className="hidden" onChange={pick} />
      <div
        id="thread-tray"
        role="group"
        aria-label="media"
        aria-invalid={badLead || undefined}
        data-shake={badLead ? shakeAt : undefined}
        data-filled={filled || undefined}
        className={cn(MEDIA_AREA, filled && !menu ? 'border-primaryStroke' : 'border-dashed border-secondaryStroke', badLead && ['border-decrease', SHAKE])}
      >
        {recording ? (
          <div className="flex w-full items-center gap-2.5">
            <span aria-hidden className="h-2.5 w-2.5 shrink-0 bg-decrease" />
            <span className="min-w-9 shrink-0 font-code text-[13px] tabular-nums">{voiceClock(recorder.elapsedMs).now}</span>
            <WaveBars bars={barsOf(recorder.levels, LIVE_BARS)} lit={0} tall={36} className="[&>span]:bg-primaryBlue" />
            <Button id="thread-voice-stop" size="sm" variant="primary" aria-label="stop recording" onClick={() => recorder.stop()} className={RECORD_BUTTON}>
              stop
            </Button>
            <Button id="thread-voice-cancel" size="sm" onClick={() => recorder.cancel()} className={RECORD_BUTTON}>
              cancel
            </Button>
          </div>
        ) : (
          <>
            {!full && <MediaMenu id="thread-add-more" count={imageCount} lit={over} open={menu} onOpen={setMenu} rows={rows} onRefuse={onRefuse} />}
            <div {...strip.list} className={cn('flex h-full min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overflow-y-hidden [scrollbar-width:none] max-md:gap-1', !full && 'pl-1.5 max-md:pl-1')}>
              {strip.order.flatMap((key) => {
                const item = files.find((one) => one.key === key)
                if (!item) return []
                return canLead(item) ? (
                  <div
                    key={item.key}
                    {...strip.tile(item.key)}
                    data-media={item.kind}
                    data-primary={strip.primary === item.key || undefined}
                    className={cn(MEDIA_THUMB, strip.primary === item.key && 'border-primaryBlue', strip.look(item.key), strip.held === item.key && MEDIA_LIFT)}
                  >
                    <span className="absolute inset-0 overflow-hidden rounded-[inherit]">
                      {item.kind === 'image' && <img src={item.url} alt="" className={cn('h-full w-full object-cover', item.gone && 'opacity-40')} />}
                      {item.kind === 'video' && <PickedShot item={item} timed />}
                      {item.gone && item.kind === 'image' && <GoneMark />}
                      {!item.gone && isNsfwUpload(item.id) && <NsfwMark />}
                    </span>
                    <PrimaryButton id={`thread-primary-${item.key}`} name={strip.name(item.key)} primary={strip.primary === item.key} held={strip.held !== null} onPrimary={() => onPrimary(item.key)} />
                    {item.kind === 'video' && <PlayButton id={`thread-play-${item.key}`} shot={shotOf(item)} onPlay={() => onPlay(item.key)} />}
                    {strip.movable && <DragHandle id={`thread-drag-${item.key}`} {...strip.handle(item.key)} className={MEDIA_HANDLE} />}
                    <TileRemove onRemove={() => onRemove(item.key)} className={THUMB_REMOVE} />
                  </div>
                ) : (
                  <div key={item.key} {...strip.tile(item.key)} data-media={item.kind} className={cn(MEDIA_CHIP, 'flex flex-col justify-end pb-1.5 pl-[26px] pr-2', strip.look(item.key), strip.held === item.key && MEDIA_LIFT)}>
                    <RiFileLine aria-hidden size={16} className="absolute left-2 top-2 text-textSecondary" />
                    <Tooltip content={item.file.name}>
                      <span className="truncate text-xs leading-4">{item.file.name}</span>
                    </Tooltip>
                    <span className={cn('truncate font-code text-[11px] leading-[14px]', item.gone ? 'text-decrease' : 'text-textTertiary')}>
                      {item.gone ? 're-add' : isFile(item.file) ? fileSize(item.file.size) : item.kind}
                    </span>
                    {strip.movable && <DragHandle id={`thread-drag-${item.key}`} {...strip.handle(item.key)} className={MEDIA_HANDLE} />}
                    <TileRemove onRemove={() => onRemove(item.key)} className={CHIP_REMOVE} />
                  </div>
                )
              })}
              {voiceOn && recorder.clip && (
                <VoiceChip clip={recorder.clip}>
                  <TileRemove
                    onRemove={() => {
                      recorder.cancel()
                      onCalm()
                    }}
                    className={CHIP_REMOVE}
                  />
                </VoiceChip>
              )}
            </div>
          </>
        )}
        {strip.status}
      </div>
    </div>
  )
}

export function ReplyComposer({
  board,
  slug,
  title,
  reply,
  quoteAt,
  take,
  onTray,
  onClearReply,
  onStart,
  onSent
}: {
  board: string
  slug: string
  title: string
  reply: ReplyTarget | null
  quoteAt?: { id: number; n: number } | null
  take: TakeToken
  onTray: (open: boolean) => void
  onClearReply: () => void
  onStart: () => void
  onSent: (id: number) => Promise<unknown>
}) {
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  const place = useMemo(() => ({ id: replyDraftId(board, slug), boardTitle: board, slug, title }), [board, slug, title])
  return (
    <BoardComposer
      id="reply"
      mode="reply"
      board={board}
      reply={reply}
      quoteAt={quoteAt}
      take={take}
      onTray={onTray}
      onClearReply={onClearReply}
      place={place}
      onStart={onStart}
      onSend={async (body, key) => {
        const same = sameAccount()
        const made = await postReply(board, slug, { ...body, replyTo: reply?.id }, key)
        takePost(board, slug, made.post)
        takeOwn(board, slug, title, made.post, made)
        void queryClient.invalidateQueries({ queryKey: boardKeys.mine(board, slug) })
        return here.current && same() ? { reload: onSent(made.post.id) } : null
      }}
    />
  )
}
