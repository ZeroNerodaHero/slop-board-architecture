# Audit: boards-v4 against the layout shell rubric

Commit: `origin/boards-v4` at `2afde117a750b0ac59b3e076a1fb8c3f6f73ea1b`.

The board, thread, and catalog UI is in `frontend-proto/`, not in `frontend/`. `frontend/` on this commit is not the surface under review. Rubric: `docs/ui-design/01-layout-shell.md`. Landing needs 90, 8/8 on item 18, 10/10 on item 19, and a clean signature gate.

**Score: 17/100. Does not land.** Item 18 is 0/8, item 19 is 0/10, and the signature gate fails. Any one of those is enough.

| # | Criterion | Score |
| --- | --- | --- |
| 1 | One shell | 2/3 |
| 2 | No second bar | 2/4 |
| 3 | Variant and width | 1/3 |
| 4 | Header chrome | 1/2 |
| 5 | App rail and page columns | 2/4 |
| 6 | Phone frame | 1/4 |
| 7 | Spacing, radii, type | 1/3 |
| 8 | Z-index and scroll | 1/3 |
| 9 | Layout stability | 1/3 |
| 10 | Tokens, shapes, themes | 1/3 |
| 11 | Daily-use UX | 1/12 |
| 12 | Restraint | 1/5 |
| 13 | Refinement | 1/4 |
| 14 | Would Billy use this | 1/7 |
| 15 | Thread list is a sidebar row | 0/10 |
| 16 | Reply composer is the group chat composer | 0/6 |
| 17 | Attachments are thumbnails, no replace button | 0/6 |
| 18 | A post image opens the group chat viewer | 0/8 |
| 19 | Posters are people and replies are chat replies | 0/10 |

## Scores

1. **2/3.** `BoardPage`, `ThreadPage`, and the proto `HomePage` render `PageFrame` inside `Shell`. `PageFrame` grew a `fit` prop (`md:h-dvh md:overflow-hidden` on `main`). That is a new shell mode. Home opts into it.

2. **2/4.** The shell title is real. `ThreadPage.tsx` then adds a second row (`mb-4`): a back link, a "threads" button, reply and image counts, and `WatchButton`. `TopActions` hides go live when the path is `/` as well as `/live` (`!onLivePage && !onHome`).

3. **1/3.** Board and thread pass `wide shell`, which is the 1600 frame, but the thread reading column is `max-w-4xl`. The board page is not `section`. Home uses `fit` instead of the measured first screen. The card grid itself is not scored.

4. **1/2.** Board title is the blue bar (`title={`/${board.title}/`}`). The thread subject is the shell h1, then the extra row repeats navigation the shell already has. Section crumb is never used.

5. **2/4.** `UserPanel` is untouched. The thread list is a new `aside#thread-sidebar` at `w-[280px]`, sticky, `rounded-panel`. It is not a room-grid track (176 / 220) and it is not the rail.

6. **1/4.** The app drawer still opens. The thread page does not use `PHONE_SHELL`, `bleed`, or `fill`. Under `lg` the list is a button that opens `ThreadListSheet`. Hits on that row are `text-xs` buttons, not the phone header slot.

7. **1/3.** Radii are mostly tokens. Type leaves the scale: post body `text-[15px]`, card chips and sidebar counts `text-[11px]`. Gaps mix `gap-2`, `gap-2.5`, `gap-3`, `gap-6`, and `p-1.5` on the thread row.

8. **1/3.** Home's feed is its own scroller inside `fit`. The hover preview is `fixed z-[60]` in `boards-feed.tsx`. Posts use `scroll-mt-24` instead of `--title-row` / `--page-top`.

9. **1/3.** Catalog thumbs are `aspect-[4/3]` and stay put. Post pictures do not: `imageBox()` sizes to the file (max 560×380, 340×240, or 960×720 once expanded), so the thread jumps. The reply form grows when a picture is attached. "comments closed" is a card inserted under the list. The click-to-grow itself is item 18.

10. **1/3.** Board tiles are `hsl(${hue} 42% 28%)`. Chips are `bg-black/75 text-white border-white/10`. Those ignore paper, Yotsuba, and the rest of the presets.

11. **1/12.**
    - Read without a jump: 0. `imageBox` changes height.
    - Reply stays put: 0. The composer sits under the posts and grows.
    - Reply is the chat reply: 0. The control is a `#id` button, and the body is a `>>` token. Neither is `#chat-replying`.
    - Pictures step in `MediaView`: 0. They expand in place.
    - Next thread is one click from a list already on screen: 1 on desktop only, and that list fails item 15. Phone opens a sheet. Half of this check, so 1.
    - Back and go live: 0. A second back link sits under the shell caret. Go live is missing on the rewritten home.

12. **1/5.** `Button`, `PageFrame`, `INPUT`, and `MenuButton` are reused. The home is rewritten (`BoardsList`, `LiveFeed`, `LivePill`, `SiteNews`, `MockToggle`). `compose.tsx` is 575 lines and does not use the chat composer. A thread built from `PageFrame`, the sidebar row, the room grid, and the chat footer would be a much smaller diff.

13. **1/4.** The shell header is the one clean band. Under it: a card per post, a second header row, a fat list, photo zoom on catalog hover (`scale-[1.02]`), and a fixed mock chip.

14. **1/7.** He called this thread lazy, sloppy, and over-built, and the reply box is the one in `03a-reply-box.png`. The post header is the hex id in `05a-hex-userid.png`. The familiar top chrome is the only reason this is not 0. He would not leave it open.

15. **0/10.** `ThreadRow` in `ThreadSidebar.tsx` is a card: `rounded-card`, `p-1.5`, `gap-2.5`, thumb `h-12 w-16`, subject `line-clamp-2 text-xs`, counts on a second line at `text-[11px]`. Current is `border-primaryBlue bg-primaryBlue/10`. Header is `px-3 py-2.5 text-sm font-semibold` with a bottom border. The row is taller than `ROW_H` and the thumb is not 32px square, so the hard zero applies. `frontend-proto/tests/boards-v4.test.ts` locks `w-[280px]` and `ThreadListSheet`, which locks the failure in.

16. **0/6.** `ReplyComposer` and `NewThreadDialog` in `compose.tsx` are textarea cards. They do not render `ComposerSlot`, `ChatTextBox`, or `AttachMenu`. The lead controls are a picture button and a key button. Send is a "reply" pill. Quote does not use the `chat-replying` strip. This is `03a-reply-box.png`.

17. **0/6.** One picture per post. The attached row shows the filename and the pixel size (`1440×960` in `03c-image-attachment-row.png`), plus `#thread-image-replace` / `#reply-image-replace` (`aria-label="replace image"`, tooltip "replace") and a remove button. The picture button's label flips to "replace image" once a file is set. No `AttachImages`, no `VoiceView`, no thumbnail row. The replace buttons alone zero the item, and they are not only in the composer.

18. **0/8.** `PostImageView` toggles `expanded` and restyles with `imageBox`. The control is `aria-label` "expand image" / "collapse image", with `RiExpandDiagonalLine`, and the badge prints the pixel size (`220×220` in `04a-thread-image-inline.png`). There is no `MediaView`. Clicking changes the post. The thread's images are not one `items` list. This is under 8/8, so the commit does not land on this item alone.

19. **0/10.** `ThreadPage` prints `post.anon` and a `#id` button with tooltip "quote". `PostBody` splits on `>>` plus a number. `ReplyComposer` writes that token into the field. No `BuryMark`, no `Face`, no `openProfilePopup`, no `LineActions`, no `#chat-replying`, no `ReplyQuote`. This is `05a-hex-userid.png`, `05b-quote-button.png`, and `05c-greater-than-quote.png`. Under 10/10, so the commit does not land on this item alone.

## Gate

Fail. The removed post-signature feature is in `frontend-proto/src/app/board/compose.tsx`, `ThreadPage.tsx`, `store.ts`, and `frontend-proto/tests/boards-v4.test.ts`. Item 18 is 0/8. Item 19 is 0/10. The commit does not land.

## Fixes

Use the piece named on the right. Do not restyle it.

| File | Change | Use |
| --- | --- | --- |
| `frontend-proto/src/shared-components/PageFrame.tsx` | Delete `fit`. Stop hiding go live on `/`. | `PageFrame` on main |
| `frontend-proto/src/app/home/HomePage.tsx`, `boards-feed.tsx` | Delete the board home. Keep groups on the left, streams on the right, recently offline below the fold. | `frontend/src/app/home/HomePage.tsx` |
| `BoardPage.tsx` | Use the section frame. New thread is a `Button` `size="sm"` in `aside` or `titleEnd`, not a dashed 220px tile. Drop the `hsl()` tiles and the black chips. Leave the card-or-divider choice alone. | `ExplorePage` / `ActivePage` with `section` |
| `ThreadPage.tsx` | `wide fluid shell fill` inside `PHONE_SHELL` on a phone. Title is the board link plus the subject. Delete the `mb-4` row, `max-w-4xl`, and `scroll-mt-24`. Delete `post.anon`, the `#id` button, and `PostBody`'s `>>` split. A post is a chat line: guest `BuryMark` or account `Face`, tap calls `openProfilePopup`, actions are `LineActions` (reply, and `report` in the menu). A reply is `#chat-replying` while composing and `ReplyQuote` once sent, keyed by the post id. | `ChatLineShape`, `Speaker`, `SpeakerFace`, `LineActions`, `ReplyQuote`. `ServerRoom` for the frame |
| `ThreadSidebar.tsx` | Replace `ThreadRow` and the header with the rail row. Phone list is the same rows in a drawer, not `ThreadListSheet`. Update the test that locks 280px. | `Friends.tsx` `Row`, `GroupRow`, `Head` |
| `compose.tsx` | Delete both custom forms. Reply and new thread render `ComposerSlot`, `ChatTextBox`, and `AttachMenu` with the chat pill classes. Several pictures via `AttachImages` (`MAX_CHAT_IMAGES`). Voice via `AttachVoice` / `VoiceView`. Thumbs only. Hover or drop on a thumb replaces it. The × is hover-only on a pointer that hovers, and painted under `@media (hover: none)`. The tile is the replace hit area. No camera chip. Delete every replace button, including the picture button whose label becomes "replace image". | `ChatPanel.tsx` footer from the `data-dock` block. `ImageView`, `VoiceView` |
| `compose.tsx` `PostImageView`, `ThreadPage.tsx` | Delete `imageBox`, the expand state, the pixel-size badge, and the expand icon. A click portals `MediaView` with every thread image in post order, `sender` set, `onStep` moving through that list. The thumb box does not change. | `MediaView` as `ChatImages` and `MediaGallery` open it |
| `compose.tsx`, `ThreadPage.tsx`, `store.ts`, `boards-v4.test.ts` | Delete the removed post-signature feature. Do not rename it. | nothing. it does not come back |
| `boards-feed.tsx` | Delete the `z-[60]` hover preview. | no hover card. a window would use `useStackedWindow` |

Colors in all of the above are tokens. No `hsl()`, no `bg-black/75`, no `text-white` on chrome.
