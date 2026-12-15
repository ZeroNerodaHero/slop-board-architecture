import { RiCloseLine } from '@remixicon/react'
import { type ReactNode, useEffect, useRef } from 'react'

import { Button, type ButtonVariant } from '@/components/Button'
import { cn } from '@/lib/cn'

export function ConfirmDialog({
  id,
  title,
  message,
  children,
  yes,
  no = 'cancel',
  alone = false,
  yesVariant = 'primary',
  onYes,
  onNo
}: {
  id: string
  title: string
  message?: string
  children?: ReactNode
  yes: string
  no?: string | null
  alone?: boolean
  yesVariant?: ButtonVariant
  onYes: () => void
  onNo: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const yesRef = useRef(onYes)
  const noRef = useRef(onNo)
  yesRef.current = onYes
  noRef.current = onNo

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    const onCancel = (e: Event) => {
      e.preventDefault()
      noRef.current()
    }
    dialog.addEventListener('cancel', onCancel)
    return () => {
      dialog.removeEventListener('cancel', onCancel)
      if (dialog.open) dialog.close()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      id={id}
      data-sheet=""
      aria-labelledby={`${id}-title`}
      className="w-[min(28rem,calc(100%-2rem))] rounded-panel border border-primaryStroke bg-background text-textPrimary open:flex open:flex-col max-md:rounded-b-none max-md:rounded-t-panel"
    >
      <header className="flex items-center gap-3 border-b border-primaryStroke px-4 py-3">
        <h2 id={`${id}-title`} className="min-w-0 border-l-4 border-primaryBlue pl-3 text-lg font-semibold">
          {title}
        </h2>
        <button
          type="button"
          aria-label="close"
          onClick={() => noRef.current()}
          className="ml-auto inline-flex h-10 w-10 items-center justify-center rounded-control border border-transparent text-textSecondary hover:border-primaryStroke hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none"
        >
          <RiCloseLine aria-hidden size={18} />
        </button>
      </header>
      <div className={cn('flex flex-col items-center justify-center gap-4 px-5 py-8 text-center max-md:justify-end', '[&>:is(input,textarea,form,fieldset,label,ul,ol,div)]:self-stretch [&>:is(input,textarea,ul,ol)]:text-left')}>
        {message && <p className="text-sm text-textSecondary">{message}</p>}
        {children}
      </div>
      <footer className="flex items-center justify-end gap-2 border-t border-primaryStroke px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {!alone && no && (
          <Button size="sm" onClick={() => noRef.current()}>
            {no}
          </Button>
        )}
        <Button size="sm" variant={yesVariant} onClick={() => yesRef.current()}>
          {yes}
        </Button>
      </footer>
    </dialog>
  )
}
