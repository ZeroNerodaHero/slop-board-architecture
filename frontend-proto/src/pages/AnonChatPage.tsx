import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { Button } from '@/components/Button'
import { fieldClass, SourceChip } from '@/components/Marks'
import { getAnonChat } from '@/contracts/get-anon-chat'
import { postAnonMessage } from '@/contracts/post-anon-message'
import { postAnonReveal } from '@/contracts/post-anon-reveal'
import { ago } from '@/lib/time'
import { cn } from '@/lib/cn'
import { useWorld, VIEWER } from '@/mocks/world'

export function AnonChatPage() {
  const { id = '' } = useParams()
  const snap = useWorld()
  const chat = getAnonChat({ id }).chat
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  void snap
  if (!chat) {
    return (
      <div className="px-4 py-8">
        <p className="text-sm text-textSecondary">no such chat</p>
        <Link to="/inbox" className="mt-3 inline-flex rounded-control border border-primaryStroke px-3 py-1.5 text-sm focus-visible:border-primaryBlue focus-visible:outline-none">
          inbox
        </Link>
      </div>
    )
  }
  const them = chat.themRevealed && chat.themName ? chat.themName : chat.themAnon

  function send() {
    if (!text.trim()) {
      setBad(true)
      return
    }
    postAnonMessage({ id, text: text.trim() })
    setText('')
  }

  return (
    <div className="flex h-[calc(100dvh-var(--header-h))] min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-primaryStroke px-4 py-3">
        <Link to="/inbox" className="rounded-control border border-transparent px-2 py-1 text-sm text-textSecondary hover:border-primaryStroke focus-visible:border-primaryBlue focus-visible:outline-none">
          inbox
        </Link>
        <h1 className="min-w-0 truncate font-mono text-base font-semibold">{them}</h1>
        <SourceChip mocked />
        <span className="hidden text-xs text-textTertiary sm:inline">{chat.youRevealed ? 'name shown' : 'name hidden'}</span>
        <Button size="sm" className="ml-auto w-28" disabled={chat.youRevealed} onClick={() => postAnonReveal({ id })}>
          {chat.youRevealed ? 'revealed' : 'reveal me'}
        </Button>
      </header>
      <ol className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto flex max-w-[720px] flex-col gap-2">
          {chat.messages.map((message) => (
            <li key={message.id} className={cn('max-w-[80%] rounded-bubble border border-primaryStroke px-3 py-2 text-sm', message.from === 'you' ? 'ml-auto bg-ownBubble text-white' : 'bg-backgroundSecondary')}>
              <span className="mb-1 block text-xs opacity-80">{message.from === 'you' ? (chat.youRevealed ? VIEWER : 'you') : them}</span>
              <span className="whitespace-pre-wrap">{message.text}</span>
              <span className="mt-1 block text-xs opacity-70">{ago(message.at)}</span>
            </li>
          ))}
        </div>
      </ol>
      <form
        className="shrink-0 border-t border-primaryStroke p-3"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <div className="mx-auto flex max-w-[720px] gap-2">
          <label className="sr-only" htmlFor="anon-text">
            message
          </label>
          <textarea
            id="anon-text"
            value={text}
            rows={2}
            placeholder="message"
            aria-invalid={bad || undefined}
            onChange={(e) => {
              setText(e.target.value)
              setBad(false)
            }}
            className={fieldClass}
          />
          <Button type="submit" variant="primary" size="sm">
            send
          </Button>
        </div>
      </form>
    </div>
  )
}
