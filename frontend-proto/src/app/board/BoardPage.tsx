import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';

import { DraftPost } from '@/app/board/draft';
import { HideWords, kept, useFilters } from '@/app/board/prefs';
import { getThreads } from '@/contracts/get-threads';
import { BOARDS, type ThreadCard } from '@/contracts/model';
import { openThread } from '@/contracts/open-thread';
import { MediaBox } from '@/shared-components/MediaBox';
import { PageFrame } from '@/shared-components/PageFrame';
import { ago } from '@/utils/since';

const CARD =
  'flex h-full min-w-0 gap-3 rounded-card border border-primaryStroke bg-backgroundSecondary p-3 hover:border-primaryBlue focus-visible:border-primaryBlue focus-visible:outline-none';

function ThreadLink({ board, card, archived = false }: { board: string; card: ThreadCard; archived?: boolean }) {
  return (
    <Link to={`/board/${board}/${card.slug}`} className={CARD}>
      {card.thumb && (
        <MediaBox
          src={card.thumb.src}
          alt=""
          size={[card.thumb.w, card.thumb.h]}
          max={[168, 120]}
          className="shrink-0 rounded-card border border-primaryStroke max-md:max-w-[5.5rem]"
        />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="line-clamp-2 text-sm font-semibold">{card.subject}</span>
        {archived ? (
          <span className="mt-1 text-xs text-textTertiary">closed</span>
        ) : (
          <span className="mt-1 line-clamp-2 text-sm text-textSecondary">{card.excerpt}</span>
        )}
        {!archived && (
          <span className="mt-auto flex flex-wrap gap-x-3 gap-y-1 pt-2 text-xs tabular-nums text-textTertiary">
            <span>{card.replies} replies</span>
            <span>{card.images} images</span>
            <span>{ago(new Date(card.bumpedAt).toISOString(), Date.now())}</span>
            {card.sunk && <span className="text-caution">sunk</span>}
          </span>
        )}
      </span>
    </Link>
  );
}

export function BoardPage() {
  const { board: slug = '' } = useParams();
  const navigate = useNavigate();
  const board = BOARDS.find((item) => item.slug === slug);
  const { filters } = useFilters();
  if (!board) return <Navigate to="/" replace />;
  const lists = getThreads(slug);
  const active = lists.active.filter((card) => kept(filters, slug, `${card.subject} ${card.excerpt}`));
  const archived = lists.archived.filter((card) => kept(filters, slug, card.subject));
  return (
    <PageFrame wide shell title={`/${board.title}/`} titleId="board-title" aside={<HideWords />}>
      <div className="flex max-w-3xl flex-col gap-4">
        <DraftPost
          id="thread"
          kind="thread"
          onPost={(body) => {
            if (!body.image) return;
            const made = openThread({
              board: slug,
              subject: body.subject || body.image.alt || 'image',
              text: body.text,
              image: body.image,
              ...(body.author ? { author: body.author } : {}),
              ...(body.tripcode ? { tripcode: body.tripcode } : {}),
              ...(body.turnstile_token ? { turnstileToken: body.turnstile_token } : {})
            });
            navigate(`/board/${slug}/${made.slug}`);
          }}
        />
        <ul className="flex flex-col gap-2">
          {active.map((card) => (
            <li key={card.slug}>
              <ThreadLink board={slug} card={card} />
            </li>
          ))}
        </ul>
        {active.length === 0 && <p className="py-10 text-center text-sm text-textTertiary">nothing here</p>}
        {archived.length > 0 && (
          <section>
            <h2 className="text-sm font-semibold text-textSecondary">archive</h2>
            <ul className="mt-2 flex flex-col gap-2">
              {archived.map((card) => (
                <li key={card.slug}>
                  <ThreadLink board={slug} card={card} archived />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </PageFrame>
  );
}
