import { useState } from 'react'

import { lineClass, parseLine, renderInline } from '@/app/board/post-format'
import { PostLink } from '@/app/board/quotes'
import { Button } from '@/shared-components/Button'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { cn } from '@/utils/cn'

export const FORMAT_ROWS = ['*italic*', '**bold**', '[link](https://example.com)', '# header', '>greentext']

const link = (href: string, label: string, key: string, host: string | null) => <PostLink key={key} href={href} label={label} host={host} />

export function FormatDialog({ id, onClose }: { id: string; onClose: () => void }) {
  return (
    <ConfirmDialog id={id} title="format" closable alone yes="ok" onYes={onClose} onNo={onClose}>
      <table className="w-full text-left max-md:table-fixed">
        <tbody>
          {FORMAT_ROWS.map((row) => {
            const line = parseLine(row)
            return (
              <tr key={row}>
                <td className="py-1.5 pr-4 align-baseline font-code text-xs text-textSecondary max-md:w-3/5 max-md:[overflow-wrap:anywhere]">{row}</td>
                <td className={cn('py-1.5 align-baseline text-sm leading-relaxed text-textPrimary', lineClass(line))}>
                  {renderInline(line.parts, { link })}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </ConfirmDialog>
  )
}

export function FormatButton({ id, className }: { id: string; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button id={id} size="sm" variant="secondary" aria-haspopup="dialog" onClick={() => setOpen(true)} className={className}>
        ?format
      </Button>
      {open && <FormatDialog id={`${id}-dialog`} onClose={() => setOpen(false)} />}
    </>
  )
}
