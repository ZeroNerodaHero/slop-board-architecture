import { Link, useNavigate } from 'react-router-dom'

import { Button } from '@/components/Button'
import { SourceChip } from '@/components/Marks'
import { getAnonChats } from '@/contracts/get-anon-chats'
import { getAnonRequests } from '@/contracts/get-anon-requests'
import { postAnonAccept } from '@/contracts/post-anon-accept'
import { postAnonIgnore } from '@/contracts/post-anon-ignore'
import { ago } from '@/lib/time'
import { useWorld } from '@/mocks/world'

export function InboxPage() {
  const snap = useWorld()
  const navigate = useNavigate()
  const pending = getAnonRequests().requests.filter((request) => request.incoming && request.status === 'pending')
  const chats = getAnonChats().chats
  void snap

  return (
    <div className="md:h-full md:overflow-y-auto">
      <div id="inbox" className="mx-auto flex w-full max-w-[760px] flex-col gap-6 px-4 py-4">
        <header className="flex items-center gap-2">
          <h1 className="border-l-4 border-primaryBlue pl-3 text-2xl font-semibold">inbox</h1>
          <SourceChip mocked />
        </header>
        <section aria-labelledby="requests-title" className="min-h-40">
          <h2 id="requests-title" className="mb-2 text-sm font-semibold">
            requests
          </h2>
          {pending.length === 0 && <p className="text-sm text-textTertiary">no requests</p>}
          <ul className="flex flex-col gap-3">
            {pending.map((request) => (
              <li key={request.id} className="rounded-card border border-primaryStroke bg-backgroundSecondary p-3">
                <p className="font-mono text-xs text-textTertiary">{request.fromAnon}</p>
                <p className="mt-1 text-sm">{request.text}</p>
                <p className="mt-1 text-xs text-textTertiary">
                  <Link to={`/board/${request.board}/${request.threadSlug}#p${request.postId}`} className="rounded-control border border-transparent text-primaryBlue hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
                    /{request.board}/
                  </Link>
                  <span className="ml-2">{ago(request.at)}</span>
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => postAnonIgnore({ id: request.id })}>
                    ignore
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const next = postAnonAccept({ id: request.id, reveal: false })
                      if (next.chatId) navigate(`/anon/${next.chatId}`)
                    }}
                  >
                    accept anon chat
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      const next = postAnonAccept({ id: request.id, reveal: true })
                      if (next.chatId) navigate(`/anon/${next.chatId}`)
                    }}
                  >
                    accept and reveal
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="chats-title">
          <h2 id="chats-title" className="mb-2 text-sm font-semibold">
            chats
          </h2>
          {chats.length === 0 && <p className="text-sm text-textTertiary">no chats</p>}
          <ul className="flex flex-col gap-2">
            {chats.map((chat) => (
              <li key={chat.id}>
                <Link to={`/anon/${chat.id}`} className="flex items-center gap-2 rounded-card border border-primaryStroke bg-backgroundSecondary px-3 py-2 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none">
                  <span className="font-mono text-sm">{chat.themRevealed && chat.themName ? chat.themName : chat.themAnon}</span>
                  <span className="ml-auto text-xs text-textTertiary">{chat.messages.length}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}
