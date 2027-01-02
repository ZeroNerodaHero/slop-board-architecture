import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { isNewsPath } from '@/app/home/news-slug'
import { stepsToHome } from '@/infra/back-trail'
import { loadNewsWindow } from '@/infra/prefetch'
import { lazyPart } from '@/shared-components/lazy-part'
import { WhenUsed } from '@/shared-components/WhenUsed'

const NewsWindow = lazyPart(
  () => loadNewsWindow().then((m) => ({ default: m.NewsWindow })),
  ({ onClose }) => onClose()
)

export const bringNewsWindow = () => void NewsWindow.load().catch(() => undefined)

export function NewsWhenOpen() {
  const { key, pathname } = useLocation()
  const navigate = useNavigate()
  const open = isNewsPath(pathname)
  const close = useCallback(() => {
    if (!isNewsPath(window.location.pathname)) return
    const steps = stepsToHome(key)
    if (steps === null) void navigate('/', { replace: true })
    else void navigate(-steps)
  }, [key, navigate])
  return (
    <WhenUsed on={open}>
      <NewsWindow open={open} onClose={close} />
    </WhenUsed>
  )
}
