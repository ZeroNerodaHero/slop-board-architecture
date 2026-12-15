import { RiChat3Line, RiImageLine } from '@remixicon/react'
import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'

import { BoardComposer } from '@/app/board/BoardComposer'
import { BoardLightbox } from '@/app/board/BoardLightbox'
import { useAuthor } from '@/app/board/compose'
import { readPostImage, revokePostImage } from '@/app/board/image'
import { BoardMenu, kept, useFilters } from '@/app/board/prefs'
import { useBoardVersion } from '@/app/board/store'
import { getThreads } from '@/contracts/get-threads'
import { BOARDS, type PostImage } from '@/contracts/model'
import { openThread } from '@/contracts/open-thread'
import { useIsMobile } from '@/infra/mobile'
import { pasteFiles } from '@/shared-components/ChatAttach'
import type { ComposerElement } from '@/shared-components/ChatTextBox'
import { DropTarget, useFileDrop } from '@/shared-components/FileDrop'
import { NoticeDialog } from '@/shared-components/NoticeDialog'
import { PageFrame } from '@/shared-components/PageFrame'
import { ScrollFades } from '@/shared-components/ScrollFade'
import { useTurnstile } from '@/shared-components/Turnstile'
import { cn } from '@/utils/cn'
import { ago } from '@/utils/since'

export function BoardPage() {
  const { board: slug = '' } = useParams()
  const navigate = useNavigate()
  const mobile = useIsMobile()
  const board = BOARDS.find((item) => item.slug === slug)
  useBoardVersion()
  const { filters } = useFilters()
  const author = useAuthor()
  const human = useTurnstile('thread-turnstile')
  const [image, setImage] = useState<PostImage | null>(null)
  const [preview, setPreview] = useState(false)
  const [badImage, setBadImage] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const inputRef = useRef<ComposerElement | null>(null)
  const catalogRef = useRef<HTMLDivElement | null>(null)
  const imageRef = useRef<PostImage | null>(null)

  useEffect(() => {
    imageRef.current = image
  }, [image])

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])

  const pickFile = (file: File) => {
    readPostImage(file).then(
      (next) => {
        revokePostImage(imageRef.current)
        setImage(next)
        inputRef.current?.focus()
      },
      () => setBadImage(true)
    )
  }

  const removeImage = () => {
    revokePostImage(image)
    setImage(null)
    setPreview(false)
  }

  const drop = useFileDrop((files) => {
    const file = files[0]
    if (file) pickFile(file)
  })

  if (!board) return <Navigate to="/" replace />

  const lists = getThreads(slug)
  const active = lists.active.filter((card) => kept(filters, slug, `${card.subject} ${card.excerpt}`))
  const archived = lists.archived.filter((card) => kept(filters, slug, card.subject))

  return (
    <PageFrame wide shell fit fill={mobile} bleed={mobile} title={`/${board.title}/`} titleId="board-title" aside={<BoardMenu />}>
      <div
        className="relative flex h-full min-h-0 flex-col pb-4 max-md:h-[calc(var(--vvh,100dvh)-var(--title-row,4rem)-var(--banner-h,0px))] max-md:pb-0"
        {...drop.handlers}
        onPaste={(e) =>
          pasteFiles(e, (files) => {
            const file = files[0]
            if (file) pickFile(file)
          })
        }
      >
        <div className="relative flex min-h-0 flex-1 flex-col [--chat-fade:var(--background)]">
          <div ref={catalogRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4 max-md:px-4 max-md:pt-3">
            {active.length === 0 ? (
              <p className="py-12 text-center text-sm text-textTertiary">no threads</p>
            ) : (
              <ul id="board-grid" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {active.map((card) => (
                  <li key={card.slug} className="min-w-0">
                    <Link
                      to={`/board/${slug}/${card.slug}`}
                      className="group flex h-full flex-col overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary transition-colors duration-150 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none bubble:border-transparent bubble:hover:border-primaryBlue bubble:focus-visible:border-primaryBlue"
                    >
                      <span className="relative block aspect-[16/10] w-full shrink-0 overflow-hidden bg-backgroundTertiary">
                        {card.thumb && (
                          <img
                            src={card.thumb}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                          />
                        )}
                      </span>
                      <span className="flex flex-1 flex-col p-3">
                        <span className="line-clamp-2 text-sm font-semibold leading-snug text-textPrimary">{card.subject}</span>
                        {card.excerpt && <span className="mt-1 line-clamp-2 text-xs leading-relaxed text-textSecondary">{card.excerpt}</span>}
                        <span className="mt-auto flex items-center gap-3 pt-2.5 text-xs tabular-nums text-textTertiary">
                          <span className="inline-flex items-center gap-1">
                            <RiChat3Line aria-hidden size={13} />
                            {card.replies}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <RiImageLine aria-hidden size={13} />
                            {card.images}
                          </span>
                          {card.sunk && <span className="font-semibold text-caution">sunk</span>}
                          <span className="ml-auto">{ago(new Date(card.bumpedAt).toISOString(), now)}</span>
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {archived.length > 0 && (
              <section className="mt-6">
                <h2 className="mb-2 text-xs font-semibold text-textTertiary">archive</h2>
                <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                  {archived.map((card) => (
                    <li key={card.slug} className="min-w-0">
                      <Link
                        to={`/board/${slug}/${card.slug}`}
                        className="flex items-center justify-between gap-3 rounded-card border border-primaryStroke bg-backgroundSecondary px-3 py-2.5 text-sm transition-colors duration-150 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none bubble:border-transparent bubble:hover:border-primaryBlue"
                      >
                        <span className="min-w-0 truncate font-semibold text-textSecondary">{card.subject}</span>
                        <span className="shrink-0 text-xs text-textTertiary">closed</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
          <ScrollFades target={catalogRef} />
        </div>
        <div className="mx-auto w-full max-w-3xl shrink-0 pt-2 max-md:max-w-none max-md:pt-0">
          <BoardComposer
            mode="thread"
            image={image}
            onPickFile={pickFile}
            onRemoveImage={removeImage}
            onPreviewImage={() => {
              if (image) setPreview(true)
            }}
            inputRef={inputRef}
            turnstile={human.widget}
            className={cn(
              'rounded-panel border border-primaryStroke bg-backgroundSecondary bubble:border-transparent',
              'max-md:rounded-none max-md:border-x-0 max-md:border-b-0 max-md:border-t max-md:border-primaryStroke max-md:bg-background'
            )}
            onSubmit={({ subject, text, tripcode }) => {
              if (!image) return
              const created = openThread({
                board: slug,
                subject: subject || image.alt || 'image',
                text,
                image,
                ...(author ? { author } : {}),
                ...(tripcode ? { tripcode } : {}),
                ...(human.token ? { turnstileToken: human.token } : {})
              }).slug
              human.spent()
              setImage(null)
              setPreview(false)
              navigate(`/board/${slug}/${created}`)
            }}
          />
        </div>
        <DropTarget id="board-drop" shown={drop.over} className="rounded-panel" />
      </div>
      {preview && image && <BoardLightbox items={[image]} at={0} onClose={() => setPreview(false)} />}
      {badImage && <NoticeDialog id="board-image-error" title="could not read image" onClose={() => setBadImage(false)} />}
    </PageFrame>
  )
}
