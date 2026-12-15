# Audit: boards-v4 against the identity rubric

Branch `origin/boards-v4` at `2afde117a750b0ac59b3e076a1fb8c3f6f73ea1b`. The board UI is `frontend-proto/src/app/board/` and `frontend-proto/src/app/home/boards-feed.tsx`. It is not in `frontend/`. `main` is ahead of the merge-base `110213b5` by the slots commit. This audit scores the proto, not `frontend/`.

Recorded score: **0 / 100**.

Tally before the gates: **11 / 100**. Gates G1, G2, and G3 each fail. Any one of them sets the score to 0.

## Gates

**G1 fails.** The removed post-signature feature is in the commit.

- `frontend-proto/src/app/board/compose.tsx` 104–171 builds the control (key icon, password field, placeholder). `NewThreadDialog` mounts it at 191 and sends it at 247. `ReplyComposer` mounts it at 409 and sends it at 457.
- `frontend-proto/src/app/board/store.ts` 77–79 is a fixture about that feature. The mark helper is at 276. `open` (404) and `reply` (427) take it and store it on the post (421, 431).
- `frontend-proto/src/contracts/model.ts` 30 is the field on `Post`.
- `frontend-proto/src/app/board/ThreadPage.tsx` 119 renders it beside the hex id.

Delete those. Do not rename them. The guard in `frontend/tests/no-post-signature.test.ts` fails the build on the tokens.

**G3 fails.** Posters are hex ids, and replies are quote marks.

- `ThreadPage.tsx` 118 prints the hex (`post.anon`, `font-code`). The list that fills it is `store.ts` `ANONS` at 171, stamped at 187, 292, 324, and in the post builders at 421 and 431.
- `ThreadPage.tsx` 126–137 is the `#id` button, tooltip `quote`.
- `ThreadPage.tsx` `PostBody` 18–40 splits `>>` numbers out of the body and turns them into links.
- `compose.tsx` 413–414 writes `>>` plus the id into the textarea.
- `store.ts` `quoteOf` 212–218 parses `>>` out of the body. Fixtures at 45–46 and the generator at 294 put those marks in the text.

No `Face`, no `BuryMark`, no `LineActions`, no `ReplyQuote`, no `#chat-replying`.

**G2 fails.** A post image grows in place.

- `compose.tsx` `PostImageView` 68–101. Collapsed box is `imageBox(image, 560, 380)` for the OP and `imageBox(image, 340, 240)` for a reply. Expanded box is `imageBox(image, 960, 720)`. The button aria is `expand image` / `collapse image`. The corner badge is the pixel size plus `RiExpandDiagonalLine` / `RiCollapseDiagonalLine` (93–98).
- `ThreadPage.tsx` 58 keeps `expanded`. 140–146 passes it into `PostImageView` and toggles it. The post layout changes on click.

## Scores

| # | Criterion | Pts | Got |
| --- | --- | --- | --- |
| 1 | Face only | 4 | 0 |
| 2 | Generated face and bury | 4 | 0 |
| 3 | Group mark and tag | 4 | 0 |
| 4 | Presence | 3 | 0 |
| 5 | Name color | 4 | 0 |
| 6 | Check, oauth, guest | 3 | 0 |
| 7 | Badge | 3 | 0 |
| 8 | Profile open | 3 | 0 |
| 9 | Anon vs account | 3 | 0 |
| 10 | Chat row | 3 | 0 |
| 11 | Shape, shadow, copy, buttons | 3 | 2 |
| 12 | No invented chrome | 3 | 3 |
| 13 | Sidebar density | 8 | 0 |
| 14 | Group composer | 8 | 0 |
| 15 | Attachments | 8 | 0 |
| 16 | Post image viewer | 10 | 0 |
| 17 | Daily use | 8 | 3 |
| 18 | Restraint | 7 | 2 |
| 19 | Refinement | 6 | 1 |
| 20 | Would Billy use this | 5 | 0 |
| | Tally | 100 | 11 |
| | After G1, G2, and G3 | | **0** |

### Why

1–10. The post header (`ThreadPage.tsx` 117–139) is a `font-code` hex, an optional signature mark, `(you)` in `text-primaryBlue`, and a time. No `Face`, no name color, no `Who`, no `OAuthMark`, no `Badge`, no `PresenceSquare`, no `ProfileLink`. Home boards (`boards-feed.tsx` 18–36) are `hsl(hue)` squares with `/title/` text. Not `GroupMark`, not `BuryWall`, not `groupWords`. Catalog cards (`BoardPage.tsx` 74–80) are image tiles with no face.

11. Got 2. `rounded-card` / `rounded-control`, `Button`, `Tooltip`, no box shadow, short labels. Lost 1 for a second composer shell and the dashed drop zone's extra line (`compose.tsx` 349, `drop, paste, or pick`).

12. Got 3. No tombstone and no shield painted on a post. Keep it that way. Do not add either.

13. Got 0. `ThreadSidebar.tsx` `ThreadRow` 27–32 is `gap-2.5 rounded-card border p-1.5`. Thumb 34–44 is `h-12 w-16 rounded-card`. Title 46 is `line-clamp-2 text-xs`. Counts 47–56 sit on a second line with icons. Selected is `border-primaryBlue bg-primaryBlue/10`. Header 130–137 is `px-3 py-2.5 text-sm`, count in a separate `text-xs`. Panel is `w-[280px]`. The phone sheet (`ThreadListSheet` 204) reuses the same fat rows.

14. Got 0. `ReplyComposer` (`compose.tsx` 466–573) is a `rounded-panel` card, a `<textarea id="reply-text">` (520), an image icon button (556–566), the signature control, and a text `Button` labelled `reply` (568). Enter does not send. Ctrl/cmd+Enter does (531–535). `NewThreadDialog` (280–388) is a second form: dashed drop well, subject input, textarea. Neither is `ComposerSlot`, `ChatTextBox`, or `AttachMenu`.

15. Got 0. One image. The reply preview (477–514) shows `image.alt` as a filename and `{image.w}×{image.h}`, plus `reply-image-replace` (491–501) and a remove button beside it. The new-thread stage (303–328) paints the pixel size on the picture and a replace button (`thread-image-replace`). No `AttachMenu`, no voice row, no `MAX_CHAT_IMAGES`, no `PicturePick`.

16. Got 0. See G2. No `MediaView`. No thread-ordered `items`. No sender chip.

17. Got 3. Quote writes `>>id` into the textarea (`compose.tsx` 412–416) and `#id` jumps. The catalog and the sidebar do switch threads. Lost the rest: the reply dock is a foreign card, images grow inline, the list is too fat to scan, and the signature field pops in and shifts the row (layout stability).

18. Got 2. Reuses `Button`, `Tooltip`, `PageFrame`, `DropTarget`, `input.ts` classes. The board package is still its own composer, its own image stage, its own store, filters, watch, archive, and sunk. Chat already has the dock and the viewer.

19. Got 1. Type mixes `text-xs`, `text-sm`, and `font-code`. The signature field appears under the icons and pushes the send button. The attachment row appears above the textarea and pushes it. The expanded image changes the post height. Focus on the textarea is `focus:outline-none` with a transparent border, so the card's `focus-within` has to carry it, and the inner field does not.

20. Got 0. The sidebar is the fat list he rejected. The reply box is the card he rejected. The image is the inline grow he rejected. He already uses the group composer and `MediaView`.

## Fixes

Delete the old path first. Then use the main component named here.

1. **G1.** Delete the signature control, the model field, the store helper, the fixture subject, and the header span. Files and lines are under G1 above. Do not leave a renamed copy.

2. **G2 and criterion 16.** Delete `PostImageView`'s expand state and the corner badge (`compose.tsx` 68–101). Delete `expanded` in `ThreadPage.tsx` (58, 140–146). Keep one fixed thumb box (the unexpanded `imageBox` size, chosen once). Click portals `MediaView` from `frontend/src/shared-components/MediaView.tsx`, the way `ChatImages` does at `ChatPanel.tsx` 301–310. `items` is every image in `thread.posts`, in order. `at` is the clicked image. `sender` is `{ from: <the name the row shows>, avatar: null, at: post.at }` so the header is `Face` + name + `clock`. `onStep` moves through that list. `onClose` clears. Do not add a dialog.

3. **Criterion 14.** Delete `ReplyComposer`'s card, textarea, image button, and text submit (`compose.tsx` 466–573). Render `ComposerSlot` + `ChatTextBox` + `AttachMenu` as `ChatPanel.tsx` 1486–1619 does. Classes from `input.ts` (`PILL`, `COMPOSER_SLOT`, `IN_PILL`, `FIELD_BUTTON`). Send is `Button` with `RiArrowUpLine`, `h-8 w-8`. Enter sends via `isSendKey`. The new-thread subject can stay one `ChatTextBox` line above the same slot. Delete the dashed well (`compose.tsx` 332–350).

4. **Criterion 15.** Images and voice come from `AttachMenu`'s `images` and `voice` props (`ChatPanel.tsx` 1518–1546). Tiles are `ImageView` (`AttachViews.tsx` 192–239): 88px, `object-cover`, no filename, no pixel size. Cap is `MAX_CHAT_IMAGES`. Replace is `PicturePick` on the tile (hover overlay, camera, click or drop). Phone uses `[@media(hover:none)]:opacity-100` on that chip. Remove stays the corner `x` (`AttachViews.tsx` `Remove`, 182–189). Delete `reply-image-replace`, `thread-image-replace`, and every `aria-label` that says replace. Do not add a replace button on any other surface.

5. **Criterion 13.** Replace `ThreadRow` (`ThreadSidebar.tsx` 10–62) with the `Friends.tsx` `GroupRow` metrics. Row `ROW_H` (`h-[calc(2rem+2px)]`), thumb `h-8 w-8 rounded-control`, subject one `text-sm font-semibold truncate` line, counts `text-xs text-textTertiary` on that line, plus one snippet or a last-reply age if it still fits. The current row is that same box with `border-primaryBlue`. Not `bg-primaryStroke/40`. Not `bg-primaryBlue/10`. Header matches `Head`: 16px, `text-xs font-semibold uppercase tracking-wider text-textTertiary`, count inline (`Friends.tsx` 280–309). The phone sheet uses the same rows.

6. **Criteria 1–9.** Post header (`ThreadPage.tsx` 117–139): `Face` (`version` null → generated face), `Speaker` colors, `Who` when the name has an account, `OAuthMark` only when linked, `Badge` when the group has one, `PresenceSquare` on the face. A guest stays `text-decrease` with tooltip `not logged in` and is not tappable for now. A signed-in name tap calls `openProfilePopup`. `(you)` in blue is not the check. Home tiles (`boards-feed.tsx` 31–36): `GroupMark` on `BuryWall`, title and `#tag` from `groupWords`. Not `hsl()` and not `/title/` as the whole tile.

7. **Criterion 10.** Thread posts are not a second card chrome. A run of posts uses `ChatLineShape` and `FACE_SIZE`. If a card must stay, it still uses `Face` at the chat size and does not invent a new row.

8. **G3.** Delete the hex list and every place a post prints it (`store.ts` 171, 187, 292, 324, 421, 431, `ThreadPage.tsx` 118). A signed-in poster is `Face`. A tap calls `openProfilePopup` (`ChatPanel.tsx` `useSpeakerPress`, ~171). `PersonCard` is the hover card only. A guest is `BuryMark` (`bury-wall.ts` `buryMarkPal` / `buryPixels`), seed stable per poster, class `FACE_SIZE`, and is not tappable for now. Do not pass `onReact`. No `ReactionChips`. Delete the `#id` quote button (`ThreadPage.tsx` 126–137). Delete `PostBody`'s splitter (18–40), `quoteOf` (`store.ts` 212–218), and the `>>` insert (`compose.tsx` 413–414). Reply calls the same path as `room.setReply`: the composer shows `#chat-replying` (`ChatPanel.tsx` 1457–1483) for the whole post, and Escape clears it (1561–1565). The sent line renders `ReplyQuote` (`ChatLine.tsx` 332) and the click jumps to the original. Actions are `LineActions` (`ChatLine.tsx` 251) in the `ChatLine` actions slot: reply via `onReply`, report as one `LineMenuItem` in that menu. No new toolbar. No post number left in the UI.

9. **Criteria 17–20.** After 2–5 and G3, the dock, the viewer, the row, and the list are the ones on main. That is what moves daily use, restraint, refinement, and whether he would use it. Do not add a filter, a watch toggle, or an archive section until those match.
