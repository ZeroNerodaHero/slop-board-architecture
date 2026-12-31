import { readSeenFilters, writeSeenFilters } from '@/contracts/board-filters'
import { onAccountLeft, onNobody } from '@/infra/atoms/auth-atoms'

const forget = () => {
  if (readSeenFilters()?.me) writeSeenFilters({ me: null, words: [] })
}

onAccountLeft(forget)
onNobody(forget)
