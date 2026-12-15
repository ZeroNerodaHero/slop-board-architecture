import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'

import { Button } from '@/components/Button'
import { fieldClass, SourceChip, Verified } from '@/components/Marks'
import { getDms } from '@/contracts/get-dms'
import { postDm } from '@/contracts/post-dm'
import { ago } from '@/lib/time'
import { cn } from '@/lib/cn'
import { useWorld } from '@/mocks/world'

export function DmsPage() {
  const { name } = useParams()
  const snap = useWorld()
  const threads = getDms().threads
  const current = threads.find((thread) => thread.name === name) ?? null
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  void snap

  function send() {
    if (!current || current.erased || !text.trim()) {
      if (current && !current.erased) setBad(true)
      return
    }
    postDm({ name: current.name, text: text.trim() })
    setText('')
  }

  return (
    <div className="flex h-[calc(100dvh-var(--header-h))] min-h-0 flex-col md:grid md:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="flex max-h-48 shrink-0 flex-col border-b border-primaryStroke md:max-h-none md:border-b-0 md:border-r">
        <header className="flex items-center gap-2 px-3 py-3">
          <h1 className="text-sm font-semibold">messages</h1>
          <SourceChip mocked />
        </header>
        <ul className="min-h-0 flex-1 overflow-y-auto px-2">
          {threads.map((thread) => (
            <li key={thread.name}>
              <Link
                to={`/dms/${thread.name}`}
                className={cn(
                  'flex items-center gap-2 rounded-control border px-2 py-2 text-sm',
                  thread.name === name ? 'border-primaryBlue text-primaryBlue' : 'border-transparent hover:border-primaryStroke',
                  'focus-visible:border-primaryBlue focus-visible:outline-none',
                  thread.erased && 'text-decrease'
                )}
              >
                <span className="truncate">{thread.name}</span>
                {thread.erased ? <Verified erased /> : thread.verified ? <Verified /> : null}
              </Link>
            </li>
          ))}
        </ul>
      </aside>
      <section className="flex min-h-0 flex-1 flex-col">
        {!current && <p className="p-6 text-sm text-textTertiary">pick a message</p>}
        {current && (
          <>
            <header className={cn('flex items-center gap-2 border-b border-primaryStroke px-4 py-3', current.erased && 'text-decrease')}>
              <h2 className="font-semibold">{current.name}</h2>
              {current.erased ? <Verified erased /> : current.verified ? <Verified /> : null}
            </header>
            <ol className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              {current.messages.map((message) => (
                <li key={message.id} className={cn('mb-2 max-w-[80%] rounded-bubble border border-primaryStroke px-3 py-2 text-sm', message.from === 'you' ? 'ml-auto bg-ownBubble text-white' : 'bg-backgroundSecondary')}>
                  <span className="whitespace-pre-wrap">{message.text}</span>
                  <span className="mt-1 block text-xs opacity-70">{ago(message.at)}</span>
                </li>
              ))}
            </ol>
            <div className="min-h-[92px] shrink-0 border-t border-primaryStroke p-3">
              {current.erased ? (
                <p className="flex h-full min-h-[68px] items-center justify-center text-sm font-semibold text-decrease">identity erased</p>
              ) : (
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    send()
                  }}
                >
                  <label className="sr-only" htmlFor="dm-text">
                    message
                  </label>
                  <textarea
                    id="dm-text"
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
                  <Button type="submit" size="sm" variant="primary">
                    send
                  </Button>
                </form>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
