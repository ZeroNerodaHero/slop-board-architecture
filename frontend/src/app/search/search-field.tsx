import { boardColor } from '@/app/board/data'
import type { Chip } from '@/app/search/search-state'
import { SEARCH_LETTERS } from '@/infra/site-search'
import { SearchBox } from '@/shared-components/SearchBox'

export function SearchField({ id, words, chip, onType, onDrop, onClose, className }: { id: string; words: string; chip: Chip | null; onType: (next: string) => void; onDrop?: () => void; onClose?: () => void; className: string }) {
  const name = chip && `/${chip.slug}/`
  return (
    <SearchBox
      id={id}
      label={name ? `search ${name}` : 'search'}
      value={words}
      onChange={onType}
      onClose={onClose}
      chip={chip && name ? { name, color: boardColor(chip.hue), onDrop } : undefined}
      maxLength={SEARCH_LETTERS}
      className={className}
    />
  )
}
