# boards-v4 message rows

Branch `boards-v4`, surfaces in `frontend-proto/` (there is no board page under `frontend/src` on that branch). Scored against `docs/ui-design/05-message-rows.md`.

**11 / 100. Does not land.**

This is the boxed baseline. Box versus divider is not scored. Criteria 5, 7, 15, 16 and 17 score 0, so the commit is rejected even if the rest were full. The removed post-signature feature is in `frontend-proto/src/app/board/compose.tsx` (the key control and the secret field, from line 104, and the reply and new-thread uses). That is an automatic fail on its own.

| # | criterion | max | score |
| --- | --- | --- | --- |
| 1 | row pieces | 3 | 3 |
| 2 | three chat styles | 2 | 2 |
| 3 | shape tokens | 2 | 1 |
| 4 | face size and place | 1 | 0 |
| 5 | posters are people, replies are group replies | 11 | 0 |
| 6 | grouping | 1 | 1 |
| 7 | post image opens MediaView | 11 | 0 |
| 8 | system rows | 2 | 0 |
| 9 | tokens, type, copy, no shadow | 3 | 0 |
| 10 | layout stays put | 3 | 0 |
| 11 | daily use | 10 | 2 |
| 12 | restraint | 9 | 1 |
| 13 | refinement | 5 | 1 |
| 14 | would Billy use this | 4 | 0 |
| 15 | thread list matches the sidebar | 11 | 0 |
| 16 | reply dock is the chat composer | 11 | 0 |
| 17 | attachments are thumbs, voice, many | 11 | 0 |

Criterion 5 is 0 because each post shows a hex id, a `#id` button with a quote tooltip, and replies by inserting a quote marker into the field (`ThreadPage.tsx` lines 18–49 and 117–137, `compose.tsx` around line 413). There is no `BuryMark`, no `PersonCard`, and no `LineActions`.

Shape gets 1 because the cards use `rounded-card`, `rounded-control` and `rounded-panel`. The selected thread row is a filled blue card, so it misses the 1px `border-primaryBlue` rest state. Tokens score 0 because `boards-feed.tsx` paints tiles with `hsl(...)` (line 33) and a hover copy of the picture at `z-[60]` (line 157). Chip colours that match `VideoControls` `CHIP` are not the miss.

Daily use gets 2 because a thread can be opened and a reply can be typed. The reply is a separate form, the picture grows in the post, and the side list is a fat card, so the long-thread path is a hunt. Restraint gets 1 of 9 because the page adds a composer, a file row, a secret field, a size badge and a loupe. Refinement gets 1 because the boxes have borders and radii, and the reply spacing is still a form. Criteria 1, 2 and 6 score full because a boxed row is allowed and the page has no like, vote, or reaction chip.

## fixes

`frontend-proto/src/app/board/ThreadPage.tsx`

- Lines 107–149. The outer box is not scored. Inside the row, use the chat pieces.
- Lines 117–138. Delete the hex id (`post.anon`), the `(you)` word, the `ago()` clock, and the `#id` quote button (the tooltip that says quote, lines 127–137). A signed-in poster is `Face` plus the account name. Anyone else is `BuryMark` (`bury-wall.ts`, seeded per poster, seed not drawn) at `FACE_SIZE`. Hover on a signed-in poster is `PersonCard`. The click is `openProfilePopup`. A guest is not tappable. Time is `clock` plus the stamp tooltip. Actions are `LineActions`: reply calls `setReply`, and the more menu includes `report post`. No reaction chip, no like, no vote. No post number is shown.
- Line 58 and lines 141–146. Delete the `expanded` map. The picture is `ChatImages`. The click goes through `OpenMediaContext` to one thread-wide `MediaView`. The thumb label is `open image N of M` when the line has more than one picture.
- Lines 18–49, `PostBody`. Delete the `>>` splitter and the in-body links. A reply stores `reply_to` and renders `ReplyQuote` with `onJump`. The dock shows `#chat-replying` from `replyAtom`. Escape clears it. Delete backlinks and any hover preview of those markers.
- Lines 152–154. `comments closed` is a notice row, one line, not a centered card.

`frontend-proto/src/app/board/compose.tsx`

- Lines 60–101. Delete `imageBox` and `PostImageView`. No inline grow, no expand icon, no `w×h` badge. The thumb is `ChatImages` at a fixed box (`SINGLE_MAX` 448×120, mosaic `w-[28rem]`, flush 240 wide).
- The thread builds one `MediaItem[]` in post order, each `{ kind: 'picture', id, sender: { from, avatar, at } }`, and renders `MediaView` from `frontend/src/shared-components/MediaView.tsx` with `onStep` when there is more than one image. Header, download, close, prev and next stay that component's.
- Lines 104–171 and every use in the new-thread dialog and `ReplyComposer`. Delete the removed post-signature feature. Do not rename it.
- Lines 394–574, `ReplyComposer`. Delete the `<form>`, the `<textarea id="reply-text">`, the quote-marker inserter (`quoteRef`, around line 413), the image button, the word button `reply`, and the preview row (lines 476–514) that shows a filename, `w×h`, a refresh button (`reply-image-replace`, line 491) and a remove button. Mount `ComposerSlot`, `ChatTextBox` and `AttachMenu` the way `ChatPanel.tsx` does around lines 1486–1619. Reply state is `replyAtom` and `#chat-replying`. After the name, `quoteWords` is a visible `text-textTertiary` span in the truncating line. Placeholder `comment`. Send is the up arrow. Enter sends. Escape clears the reply.
- A new thread can be an inline dock or a dialog. Either one uses `ComposerSlot`, `ChatTextBox`, and `AttachMenu`. Delete the replace control at line 307 and the pick button at line 556. There is no replace button anywhere.
- Attachments: `ImageView` tiles, up to `MAX_CHAT_IMAGES` (10), voice through the `voice message` row and `VoiceView`. The tile is the hit area: a click or a drop while hovered replaces that file, with no visible replace button. The `×` is hover-only on a pointer that hovers, and always painted under `@media (hover: none)`.

`frontend-proto/src/app/board/ThreadSidebar.tsx`

- Lines 27–59, `ThreadRow`. Height becomes `ROW_H` (`h-[calc(2rem+2px)]`, phone `h-[calc(2.5rem+4px)]`). The thumb becomes `h-8 w-8` (`RAIL_FACE`), not `h-12 w-16`. The subject is one `truncate text-sm` line, not `line-clamp-2`. Counts stay `text-xs text-textTertiary` on that line. No excerpt. The classes stay the friends row. The open thread uses `border-primaryBlue` at rest, `aria-current="page"` on the link, and no fill.
- Lines 130–138. The header becomes `Head`: 16px, `text-xs font-semibold uppercase tracking-wider`, the count in the label. Drop `px-3 py-2.5 text-sm` and the split count.

`frontend-proto/src/app/board/BoardPage.tsx`

- The catalog layout is an open comparison. It is not scored as a sidebar and it is not scored as a divider list.

`frontend-proto/src/app/home/boards-feed.tsx`

- Line 33. The `hsl(...)` tile becomes a token fill (`bg-backgroundSecondary`, `border-primaryStroke`).
- Line 157. Delete the fixed `z-[60]` hover copy of the picture. Opening a picture is `MediaView`.
