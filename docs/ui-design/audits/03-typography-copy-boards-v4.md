# Typography and copy audit: boards-v4

Commit `2afde117` (`boards v4: thread page sidebar and random-suffix thread slugs`). The board UI is not under `frontend/`. That tree matches the old main merge. The surfaces are in `frontend-proto/`:

- `frontend-proto/src/app/board/BoardPage.tsx`
- `frontend-proto/src/app/board/ThreadPage.tsx`
- `frontend-proto/src/app/board/ThreadSidebar.tsx`
- `frontend-proto/src/app/board/compose.tsx`
- `frontend-proto/src/app/board/prefs.tsx`
- `frontend-proto/src/app/home/boards-feed.tsx`

Rubric from `docs/ui-design/03-typography-copy.md`. Gate score is **0**. The commit contains the removed post-signature feature, which is an automatic fail. The rubric total underneath that is **18 / 100**. Criteria 18, 19, 20, and 21 are each 0, so the commit would also sit under 88 with the name deleted.

The boxed catalog, the boxed home feed, and the boxed thread are the baseline. Experiments 06 and 07 are not applied. Boxes, divider rows, and a card catalog do not add or remove points.

| # | Criterion | Score |
| --- | --- | --- |
| 1 | Geist only | 1 / 2 |
| 2 | Type scale | 1 / 3 |
| 3 | Weights | 3 / 3 |
| 4 | Line height | 1 / 2 |
| 5 | Color tokens | 1 / 2 |
| 6 | Lowercase, eight words | 2 / 3 |
| 7 | No explainers | 1 / 2 |
| 8 | One-word placeholder | 2 / 3 |
| 9 | Self-explaining labels | 0 / 2 |
| 10 | Time words | 1 / 2 |
| 11 | Counts | 0 / 1 |
| 12 | Truncation | 1 / 2 |
| 13 | Daily-use reading and reply | 1 / 6 |
| 14 | Daily-use jumping | 1 / 3 |
| 15 | Restraint | 1 / 6 |
| 16 | Refinement | 1 / 4 |
| 17 | Would Billy use this | 0 / 5 |
| 18 | Sidebar rows match main | 0 / 12 |
| 19 | Group chat composer | 0 / 12 |
| 20 | Post images open the group viewer | 0 / 12 |
| 21 | Posters are people, replies are group replies | 0 / 12 |

## Why the points

1. Geist is the inherited face. The poster line is a hex id in `font-code` (`ThreadPage.tsx` line 118). A name is sans semibold, next to a face.
2. `text-[15px]` on the post body (`ThreadPage.tsx` line 21). `text-[11px]` on catalog time, the sunk chip, the count chip, the sidebar meta, and both image badges (`BoardPage.tsx` lines 91, 95, 109; `ThreadSidebar.tsx` line 47; `compose.tsx` lines 95 and 303). `text-[10px]` on the home corner chip (`boards-feed.tsx` line 259) matches the fused-badge exception. The 15px and 11px sizes ignore the text-size setting.
3. Titles and the `(you)` mark are semibold. Meta is normal. No stray bold.
4. Post body is `leading-relaxed` on the one-off 15px size. Chat body is `text-sm leading-snug`.
5. Most ink is a token. The glass chip on a thumb is the allowed `text-white` exception, and it is used to print a resolution, which criterion 20 already rejects. Home tiles paint `hsl(...)` (`boards-feed.tsx` line 33), so Yotsuba maroon can sit on an arbitrary dark fill.
6. Chrome is short and lowercase (`new thread`, `archive`, `closed`, `reply`, `post`, `subject`, `text`). Slash-wrapped titles (`/${board}/`) are a different voice. The removed post-signature field is its own fail.
7. `drop or pick` under `new thread` (`BoardPage.tsx` line 71). `drop, paste, or pick` under `add image` (`compose.tsx` line 349). `comments closed` is a new block under the posts (`ThreadPage.tsx` lines 152–155).
8. `subject`, `text`, `reply`, and `word` are one word. The signature field's placeholder is the banned name.
9. `sunk` (`BoardPage.tsx` line 92, `ThreadSidebar.tsx` line 56) does not say what happened. The quote control's visible label is a post number (`ThreadPage.tsx` lines 129–136) with tooltip `quote`. The picture says `expand image` / `collapse image` (`compose.tsx` line 83). The signature field does not say what the person gets. A hex id is not a name.
10. Thread time uses `ago` plus a `toLocaleString` tooltip, which matches the stamp pattern. `newsDate` (`boards-feed.tsx` line 181) is a second date formatter. The viewer, which does not exist here, would have used `clock`.
11. Reply and image counts are raw integers with singular and plural (`ThreadPage.tsx` lines 100–101) and `tabular-nums`. They do not use `compactCount`.
12. Archive titles `truncate`. Catalog subjects `line-clamp-2`, which is fine on a card. Post body wraps. The sidebar subject is `line-clamp-2` (`ThreadSidebar.tsx` line 46), which is the fat row, scored on 18.
13. Meta uses `flex-wrap`, so the time drops a line (`ThreadPage.tsx` lines 107–115). The composer is a form under the thread (`compose.tsx` lines 465–474). The post sitting in a box is the baseline. Who is speaking, and how a reply quotes, is criterion 21.
14. A phone `threads` button and a sidebar exist (`ThreadPage.tsx` lines 96–99). The list is the fat one, and the count line is `max-lg:hidden`.
15. `compose.tsx` is about 575 lines: its own image box, its own dialog, the signature field, a replace button, and `useNow` (`clock.ts`) beside `ago`. A thread page built from `PageFrame`, `ChatTextBox`, `AttachMenu`, and `MediaView` would not look like this.
16. Mixed 11, 12, 14, and 15px. Meta wraps. The picture changes size when opened. Helper lines sit under buttons.
17. Short lowercase chrome is recognizable. The thread reads as an imageboard: slash titles, arrow quotes, a number as the quote control, a picture that grows in the post, and the composer he rejected. He would not use this page.
18. `ThreadRow` (`ThreadSidebar.tsx` lines 21–62) is `gap-2.5 rounded-card p-1.5`, thumb `h-12 w-16` (48×64) `rounded-card`, title `line-clamp-2 text-xs leading-snug`, second line `mt-1 text-[11px]`, selected `border-primaryBlue bg-primaryBlue/10`. Header (lines 130–137) is a `text-sm font-semibold` back link `/{board}/` plus a separate `text-xs` count. `Friends` `GroupRow` is 34px, a 32px square mark, one truncated `text-sm` line, hover border only. `Head` is 16px uppercase with the count on that line.
19. `reply-composer` (`compose.tsx` lines 465–569) is a bordered card, a `<textarea>`, an image button, the signature field, and a `reply` word button. With a picture (lines 476–514) the row shows a filename, `{w}×{h}`, a replace button (`reply-image-replace`, tooltip `replace`), and a remove button. The new-thread dialog repeats the replace button and a dimension chip (lines 303–329). No `ComposerSlot`, no `ChatTextBox`, no `AttachMenu`, no voice, one image only. Decision 03 shots `03a`, `03b`, and `03c` are this box.
20. `PostImageView` (`compose.tsx` lines 68–101) grows the picture: collapsed `imageBox` 340×240 or 560×380, expanded 960×720. The button is `expand image` / `collapse image`. The badge is an expand icon plus `{w}×{h}` at `text-[11px]`. `ThreadPage.tsx` lines 58 and 140–146 keep an `expanded` map and pass it down. There is no `MediaView`. Clicking changes the post layout. Decision 04 shot `04a-thread-image-inline.png` is this. The target is `04b-group-mediaview-reference.png`.
21. The poster is a hex id in `font-code` with no face (`ThreadPage.tsx` line 118). That is `05a-hex-userid.png`. The right side is a `#` number that quotes (`ThreadPage.tsx` lines 126–137), tooltip `quote`. That is `05b-quote-button.png`. The body splits on `>>` plus digits and renders them as links (`ThreadPage.tsx` lines 18–45). That is `05c-greater-than-quote.png`. There is no `BuryMark`, no `Face`, no `PersonCard`, no `LineActions`, no `#chat-replying`, and no `ReplyQuote`. Reply inserts the arrow-number into the textarea (`quoteRef` on `ThreadPage.tsx` line 60 and the button at lines 129–136). The body is parsed instead of a `reply_to` id.

## Fixes

Delete the board-specific pieces first. Then wire the main components. Do not rename the removed post-signature feature. Remove it.

`frontend-proto/src/app/board/compose.tsx`

- Delete `PostImageView` (lines 68–101) and `imageBox` sizes that change (lines 60–66). The post thumb is one fixed box. Click calls the thread's open handler. `aria-label` is `open image`. No expand icon, no `{w}×{h}`.
- Delete the hook that starts at line 104, the password field, its placeholder, its tooltip, and the control it renders in the reply row (line 567). Delete every stored value and call site the guard would flag: this file at lines 108, 116, 118, 120–123, 132, 135–136, 150, 164, 191, 247, 384, 409, 457, 462, 567; `store.ts` lines 30, 40, 77–79, 188, 293, 325, 404, 421, 427, 431; `contracts/model.ts` line 30; `contracts/open-thread.ts` lines 11–12 and 20; `contracts/post-reply.ts` lines 10–11 and 19; `tests/boards-v4.test.ts` lines 45, 47–48; `ThreadPage.tsx` line 119 (the extra signature beside the name).
- Replace the reply form (lines 465–569) with `ComposerSlot`, `ChatTextBox`, and `AttachMenu`, copied in structure from the `ChatPanel` footer whose id is `chat`. Placeholder `comment`. Send is the square button, tooltip `send`. Images and voice go through the `+` menu, up to `MAX_CHAT_IMAGES`.
- Delete the attachment row (lines 476–514): filename, dimensions, `reply-image-replace`. The tile is the hit area: hover, then click or drop, replaces that file. No camera chip. The × is `h-6 w-6`, `opacity-0` until hover or `focus-visible`, and painted under `@media (hover: none)`.
- New thread (lines 294–350) is the same inline dock, not a dialog. Delete the replace button (lines 307–317), the dimension chip (lines 303–305), and `drop, paste, or pick` (line 349). The picture is an `ImageView` thumb.

`frontend-proto/src/app/board/ThreadPage.tsx`

- Delete `expanded` state (line 58) and the `expanded` / `onToggle` props (lines 140–146).
- On image click, portal `MediaView` from `frontend/src/shared-components/MediaView.tsx`. `items` is every image in the thread, post order. Each item is `{ kind: 'picture', id, sender: { from, avatar, at } }` as `mediaOf` builds a `MediaItem`. `at` is the clicked index. `onStep` wraps. Do not draw a header, arrows, download, or close. Those are inside `MediaView` (`chat-media-sender`, `chat-media-download`, `chat-picture-close`, `chat-picture-prev`, `chat-picture-next`).
- Delete `PostBody`'s arrow-number split (lines 18–45) and `quoteRef` (line 60, used at lines 129–136). Do not insert `>>` digits into the field.
- Post body (line 21): `text-sm leading-snug`. A reply renders `ReplyQuote` from `ChatLine.tsx` above the text (`text-xs leading-4`, face, name semibold, body truncated). Click jumps to the original. A missing original says `original message was deleted`. The stored link is `reply_to`, not markup in the text.
- Meta (lines 117–138): delete the hex id and the `#` number button. One row, no wrap: `BuryMark` (seeded per poster, `buryMarkPal` / `buryPixels`, the `GroupMark` path) or `Face` when the poster is signed in, then the name `truncate font-semibold`. Time is `ago` or `when` with `stamp` as the tooltip. Hover on a signed-in name opens `PersonCard`. A tap calls `openProfilePopup` (`ChatPanel.tsx` `useSpeakerPress`). A guest name and bury face are not tappable.
- Actions: `LineActions` inside `Corner` (`data-line-actions`). Reply button label `reply`. Report is a more-menu item, label `report`. Picking reply sets the same reply target the room uses and shows `#chat-replying` (`replying to` plus the name). Escape clears it.
- `comments closed` (lines 152–155) must not be a new block. Use a fixed slot or a modal. The composer is the dock and does not move.
- Counts (lines 100–101): `compactCount` once they can reach four digits. Keep singular and plural.

`frontend-proto/src/app/board/ThreadSidebar.tsx`

- `ThreadRow` (lines 21–62): `Friends` `ROW_H`, mark `h-8 w-8 rounded-control` (phone `h-10 w-10`), title `truncate text-sm font-semibold` on one line, counts and age as `text-xs text-textTertiary tabular-nums` on that same baseline. Hover `border-primaryStroke`. Current row `border-primaryBlue` with no fill. No `bg-primaryStroke/40`, no `rounded-card`, no `bg-primaryBlue/10`, no `text-[11px]`, no `line-clamp-2`, no second line, no 48×64 thumb.
- Header (lines 130–137): `Head` style, `text-xs font-semibold uppercase leading-none tracking-wider`, word and count in one 16px line.
- Drop `sunk`. `closed` is already a word the app uses.

`frontend-proto/src/app/board/BoardPage.tsx`

- Title: the board's words in `PageFrame`, not `/${board.title}/` (line 47).
- Lines 91, 95, 109: `text-[11px]` becomes `text-xs`. Delete the sunk chip, or use `closed` at `text-xs`.
- Line 71: delete `drop or pick`.

`frontend-proto/src/app/home/boards-feed.tsx`

- Line 33: a token background, not `hsl(...)`.
- `newsDate` (line 181): `dayWords` or `when`.
- Keep `SECTION_TITLE` from `section.ts` (line 26). That part is already right.

`frontend-proto/src/app/board/clock.ts`

- Delete `useNow` if the only caller was a ticking label. `ago` takes `now` from the same clock the room already uses.
