# boards ui inventory

Reuse these pieces. Do not invent a second look.

## chat row

- `ChatLineShape` in `ChatLine.tsx`. Avatar gutter, name, badges, time, body, attachments. Shape follows `chatStyleAtom` (bubble is the default).
- Avatar size: `FACE_SIZE` in `chat-face.ts`.
- Account author: `Face`, `ProfileLink`, `Badge`, `OAuthMark`, `PersonCard` with `usePeek` and `follow` (same card as group chat, including befriend).
- Anonymous author: `BuryMark` from `bury-wall.ts`, seeded per poster, same box as a chat avatar. No id is shown.
- Actions: `LineActions` (reply, more menu). Report is a menu row.
- Quote: `ReplyQuote`. The composer bar matches `#chat-replying` in `ChatPanel.tsx`.

## composer

- `ComposerSlot`, `ChatTextBox`, `AttachMenu` (+ menu). Same send key and voice recorder as group chat.
- Image tiles are `ImageView` thumbnails. Hover or drop changes one tile. The remove mark is the tile x, visible on phones.
- Signed-out posts stay anonymous. Signed-in posts get one `Button` toggle, default anonymous.

## images

- Thumbnails keep a fixed `aspectRatio`. A click opens `MediaView` with every image in the thread, poster and time in the header.
- No size text on a thumbnail.

## sidebar

- Rows match the left sidebar in `Friends.tsx`: `h-[calc(2rem+2px)]`, `h-8 w-8` thumb, `rounded-control`, `hover:border-primaryStroke`, one-line subject, quiet counts, opening line.
- Header is the small uppercase tertiary row, not a fat card.

## shell and chrome

- `PageFrame`, sidebar, bell, and group pages stay as they are.
- `ConfirmDialog` for a report. Phone thread list uses `SHEET_DIALOG`.
- Tokens: `rounded-control`, `rounded-card`, `rounded-panel`, `rounded-avatar`, `primaryStroke`, `primaryBlue`, `textSecondary`. No shadow, no ring, no hardcoded window z-index.
- Copy is lowercase and short. Placeholders are one word.

## rubric

1. A thread row is a group chat row. An account poster is tappable into the existing person card.
2. Anonymous posters are bury faces, with no id on screen.
3. Reply is the group reply: menu, "replying to" bar, embedded quote, jump back. No post numbers.
4. The composer is `ComposerSlot` + `ChatTextBox` + `AttachMenu`, including voice and several images.
5. A post image opens `MediaView` for the whole thread. The thumbnail does not grow.
6. The thread list matches the left sidebar density.
7. The old post signature cannot return. `scripts/word-guard.mjs` fails the build.
