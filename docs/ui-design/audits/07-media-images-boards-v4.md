# boards-v4 against the media rubric

Reviewed `frontend-proto/` on `boards-v4`. `frontend/` is unchanged. Landed score is 0. The points below are the media reading before the gates. Any one gate is enough to stop the commit. Cards and bubbles are the baseline. A missing divider is not a deduction.

Gates that are 0:

- The removed post-signature feature is still named, stored, and rendered. `frontend-proto/src/app/board/compose.tsx` (the field, its placeholder, and the value sent with the post), `frontend-proto/src/app/board/store.ts`, and the mark beside the name in `frontend-proto/src/app/board/ThreadPage.tsx`. Delete it. Do not rename it.
- Thread viewer, 0. `PostImageView` in `compose.tsx` grows the picture in the post (`imageBox`, 560×380 or 340×240, 960×720 when open). The chip shows the pixel size and an expand icon.
- Sidebar, 0. `ThreadSidebar.tsx` rows are fat cards.
- Composer, 0. `ReplyComposer` is its own card, not the group dock.
- Attachment thumbs, 0. The preview row shows a filename, a pixel size, a replace control, and a remove control beside the row.
- Post row, 0. The header shows a hex id and a `#` button with a quote tooltip. The body splits on a `>>` marker. The composer inserts that marker.

## Scores

| # | Criterion | Pts | Got |
| --- | --- | --- | --- |
| 1 | One painter | 5 | 0 |
| 2 | Reserved box | 7 | 3 |
| 3 | Skeleton fade | 3 | 0 |
| 4 | Shape tokens | 4 | 3 |
| 5 | Theme tokens | 4 | 2 |
| 6 | No shadow or window z | 3 | 2 |
| 7 | Chat mosaic | 3 | 0 |
| 8 | Video frame | 2 | 1 |
| 9 | Thread viewer | 8 | 0 |
| 10 | Wall and catalog tiles | 2 | 1 |
| 11 | Short copy | 2 | 1 |
| 12 | Daily-use | 9 | 2 |
| 13 | Restraint | 6 | 1 |
| 14 | Refinement | 5 | 2 |
| 15 | Would Billy use this | 5 | 0 |
| 16 | Sidebar density | 7 | 0 |
| 17 | Chat composer | 9 | 0 |
| 18 | Attachment thumbs | 7 | 0 |
| 19 | Post row | 9 | 0 |
| | Reading | 100 | 18 |
| | Landed | 100 | 0 |

1. Bare `<img>` in `BoardPage.tsx` (82, 126), `ThreadSidebar.tsx` (36), `compose.tsx` (`PostImageView` 92, the reply preview 482, the new-thread preview 302), and `boards-feed.tsx` (137, 158). Use `MediaBox`.
2. Catalog tiles are `aspect-[4/3]` and the sidebar thumb is a fixed box, so some space is reserved. `imageBox` (`compose.tsx` 60) can scale a small picture up, and expanding changes the post height. Use `boxStyle` / `fitSize`.
3. No `SKELETON` wash, no opacity fade, no `RiFileDamageLine`.
4. `rounded-card`, `rounded-control`, and `rounded-panel` are used. Bubble cards keep a stroke (`border-primaryStroke`) instead of going borderless until hover.
5. Board tiles in `boards-feed.tsx` 33 use `hsl(...)` fills. Chips are `bg-black/75`, not `PILL` or `CHIP` (`black/70`).
6. No box shadow. `boards-feed.tsx` 157 is a fixed `z-[60]` hover card. The sticky `z-30` title matches home and is fine.
7. Posts do not use `ChatImages`.
8. No custom player, and no path through `ChatVideoPlayer`.
9. Click toggles `expanded` in `ThreadPage.tsx` 58 and 141. Delete `PostImageView` and `imageBox`. Open `MediaView` with every image in the thread, in post order, each with `sender`.
10. Catalog cards use `rounded-card` and a hover border. The new-thread cell is `min-h-[220px]` with the helper `drop or pick` (`BoardPage.tsx` 60). Home board tiles are the `hsl()` squares.
11. Placeholders are short. The dimension chip, the filename, and `drop or pick` are extra.
12. The sidebar jump is one click. Opening a picture shifts the thread. The reply preview pushes the field. The removed post-signature control sits on the composer.
13. `imageBox`, `PostImageView`, the pointer-following preview, the dimension chip, `PostBody`'s marker split (`ThreadPage.tsx` 18), and a second composer.
14. Some token borders and 150ms hovers. Catalog thumbs scale. Chips mix `black/75` with the rest of the chrome. The action row is not `LineActions`.
15. The thread is a card feed with an inline zoom, a hex id, and a separate reply card.
16. `ThreadRow` (`ThreadSidebar.tsx` 27) is `rounded-card p-1.5`, selected `border-primaryBlue bg-primaryBlue/10`, thumb `h-12 w-16` (34), title `line-clamp-2` (46), counts on a second line (47). The aside header (`130`) is `px-3 py-2.5 text-sm` with a bottom border, and the count sits apart from the title. Rebuild on `ROW_H`, a 32px square `rounded-control` thumb, one line, `Head` at 16px.
17. `ReplyComposer` (`compose.tsx` 466) is a `rounded-panel` card. The field is a textarea. The send control is a word button. The attach control is an image icon, and the removed post-signature control sits beside it. Replace the card with `ComposerSlot`, `ChatTextBox`, and `AttachMenu`. Pass `useVoiceRecorder` as `voice`. Pass `pictures[]` with `max: MAX_CHAT_IMAGES`.
18. `#reply-image-preview` (`compose.tsx` 477) is an in-flow row: `imageBox` at 128×76, the filename (485), the pixel size (487), a replace button (491), and a remove button beside it. Delete the row. Previews are `ImageView` tiles. No replace control anywhere.
19. `ThreadPage.tsx` 118 prints the hex. Lines 127–135 print `#` plus the id, with tooltip `quote`, and that click inserts a marker (`compose.tsx` 413). `PostBody` (18–23) splits the body on that marker. There is no `BuryMark`, no `Face`, no `PersonCard`, no `LineActions`, no `#chat-replying`, no `ReplyQuote`. A post should be `ChatLineShape`. Anonymous face is `BuryMark` with a stable seed. Signed-in face is `Face`. The name opens `PersonCard`. Reply sets the reply target. The more menu gets `report post`. Store `reply_to`. Delete the marker parser.

## Fixes

Use the pieces named above. Delete `imageBox`, `PostImageView`, the inline preview row, the hex, the `#` button, and the marker parser before adding the chat row. Do not add a replace button. Do not add a second viewer or a second profile card.
