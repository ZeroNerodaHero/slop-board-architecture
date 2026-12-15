# message rows

A post, a chat line, a thread in the side list, and the box you reply in are the same pieces group chat already uses. A forum page is that row, that list, and that dock, inside the page frame. It is a thing you read for a long time, reply in, quote, flip through pictures, and leave for the next thread. A second card language fails.

The pictures of rows are the real components (the api was down, so live rooms had no history). Shell shots are the empty pages. `05-home-phone.png`, `05-groups.png`, `05-watch.png` and `05-group-room.png` were taken after a theme write and can show yotsuba; the row shots named below are dark except the yotsuba one.

Gates, before the points. A 0 on criterion 9, 17, 18 or 19 rejects the commit, and the weights put that total at 89 even if every other point lands. Any occurrence of the removed post-signature feature in a boards commit rejects it. A total under 90 does not land.

## how a row is built

`ChatLineShape` in `frontend/src/shared-components/ChatLine.tsx` is the row. Group and stream chat render it from `ChatLog` in `ChatPanel.tsx` with `bare` and `rowTopPad`. DMs use the same shape from `FriendChat` `DmRow`, in a log with `p-2.5` and `gap-0.5`.

Chat style is `settings.chatStyle` (`chatStyleAtom`), default `bubbles`. The three are `log`, `bubbles`, `blocks`. Site shape is `settings.shape`, default `bubble`: no `data-shape` is block, `data-shape="soft"`, `data-shape="bubble"`. Theme presets include `dark`, `paper`, `yotsuba`, `stawbury`.

Grouping is `placeOf`. `RUN_MS` is 5 minutes. `samePrev` is the same speaker, the same verified bit, the same streamer bit, the same platform. `bucket` is a new minute. Padding from `rowTopPad`: log `0.25rem`; blocks `0.375rem` on a new run or a reply and `0.125rem` inside a run; bubbles `calc(1px + 0.25rem)` on a new run, else `--chat-minute-pad` or `--chat-run-pad`.

The gutter is `w-8`. Faces (`frontend/src/infra/chat-face.ts`): log `h-4 w-4`, bubbles `h-6 w-6`, blocks `h-8 w-8`. `faceShown`: blocks on the first line of a run; bubbles on the first line from someone else when the line is faced; log on every faced line. Crowd (a group or a stream) prints the name on the first bubble. A DM omits crowd, so the bubble name is `sr-only`. Mine sits on the right, with no face, on `OWN_BUBBLE` (`border-ownBubble bg-ownBubble`), the colour from `ownBubbleOf`.

Name colour: streamer `text-increase`, verified `text-primaryBlue` or the role tint, anon `text-decrease`. Marks on the name: `OAuthMark`, `Badge`, `LiveMark` (square, no radius). The you pill is `rounded-control bg-primaryBlue/15 px-1 text-xs uppercase text-primaryBlue`, and only when the line is mine and the style is not bubbles. DMs use `ProfileLink`, mine is `text-primaryBlue`, no you pill, `SealedMark` when the line is sealed.

Time is `clock` in the gutter when the minute changes, and the full stamp is the tooltip on that clock. Hover actions are `LineActions`: `BAR_BUTTON` is `h-7 w-7` (`max-md:h-11 max-md:w-11`), `rounded-control`, order react, reply, extra, more. The bar is `opacity-0` until hover or focus (`ACTIONS_HIDDEN`), or a 450ms long-press. The line hover is `bg-primaryStroke/10` across the row. Reactions are `ReactionChips`. A quote is `ReplyQuote` (a left bar in bubbles, a tie in blocks and log). The reply above the composer is `#chat-replying`: `border-l-2 border-primaryBlue`, one truncated line, a cancel control.

Pending send is `opacity-50`. A failed send is `opacity-70` plus the words `not sent` in the reserved line. Composer errors are the `ComposerSlot` flash: shake, `border-decrease`, no line of text under the field. Attach failures open `NoticeDialog`.

Pictures in a line are `ChatImages`. One picture is at most 448×120 (`SINGLE_MAX`), a flush column is 240×320, a mosaic is `w-[28rem]` with rows `h-24`. Video frames (`FRAME_CLASS`): tall `w-[220px] aspect-[9/16]`, square `w-[240px]`, wide `w-[360px] aspect-video`. A link card is `w-[360px]`. A voice clip in the line is `h-9 w-64`. Clicking a picture calls `MediaView`.

The chat column is 340px or 360px (`ChatSlot`). A group room grid is `lg` 176px | 1fr | 224px, `xl` 220px. Lines sit in `#chat-lines` at `px-2 py-1 text-sm`. A panel is `rounded-panel border border-primaryStroke bg-backgroundSecondary`.

Radii are tokens. Block is 0. Soft is 6px on control, bubble, card, panel. Bubble is control `999px`, message `16px` (`--r-bubble-outer` 18px, join 5px), card `12px`, panel `14px`, avatar `50%`. A highlight sits on `rounded-control`, `rounded-card`, `rounded-panel` or `rounded-avatar`. Focus is a border or `outline` plus `outline-2` plus `outline-primaryBlue`. There is no box shadow, except the sidebar edge and the video speaker glyph.

## how it looks

`docs/ui-design/img/05-rows-styles.png` is the three styles in one dark frame, bubble shape. Bubbles: face 24px on the first line from someone else, name and badge on that line, the next line in the same minute has no new name, mine is a blue bubble on the right with no face. Blocks: face 32px, name and clock on the head line, the you pill on mine. Log: clock in the 32px gutter, face 16px on every line, name on every line.

`05-rows-actions.png` forces the hover bar: three `h-7 w-7` controls, react, reply, more. `05-rows-soft.png` is the 6px radii. `05-rows-block.png` is square. `05-rows-yotsuba.png` is the same rows on the yotsuba preset. `05-rows-phone.png` is 390px wide: the bar is the phone size, the rows stack.

`05-rows-system.png` is the chrome around the log: a notice line, a missed-call line, a shield line, the reply strip (`replying to` plus cancel), and the dock (`+`, one-word placeholder, send). The words on the notice lines are stand-ins. The real copy is `FriendChat` `NoticeLine`, `CallLine`, `ShieldMarker`. The DM column is one faced line, a sealed mark, and the time under it.

`05-home-desktop.png` is the home shell with the api down: trending groups, active streams, go live. The settings gear never mounts while `me` is still loading, so there is no settings shot. `05-watch.png` is `/watch/bun`: the player, and a chat column of skeleton lines over a comment dock. `05-groups.png` and `05-group-room.png` are the empty group shells.

`05-media-view.png` is the target viewer (a photo of the group viewer open on a picture). `05-post-image-inline.png` is the miss: the picture grew inside the card, with an expand glyph and a `220×220` badge. `05-sidebar-fat.png` is the miss for the thread list: a tall selected card, a wide thumb, a two-line title, counts under the title.

## the thread list

Match `Friends.tsx`. `ROW_H` is `h-[calc(2rem+2px)]` and on the phone `max-md:h-[calc(2.5rem+4px)]`. The thumb is `RAIL_FACE`: `h-8 w-8`, phone `h-10 w-10`, square. The row is `gap-2`, `rounded-control`, `border border-transparent`, `hover:border-primaryStroke`, `focus-visible:border-primaryBlue`. The subject is one line, `truncate text-sm font-semibold leading-tight`. Reply count and image count are `text-xs text-textTertiary` on that same line. One more token fits on that line: a short opening snippet, or the age of the last reply. The current row is the channel current in `ServerRoom.tsx`: `bg-primaryStroke/40`, neighbours `hover:bg-primaryStroke/20`, `text-sm leading-7`. It is not a blue filled card.

The header is `Head`: height `HEAD_PX` (16), icon 16, `text-xs font-semibold uppercase tracking-wider text-textTertiary`, the count in the same phrase as the word (`friends 2`). A back caret to the board uses that type. A `px-3 py-2.5 text-sm` bar with the count split off fails.

## the reply dock

The reply composer is the group chat footer in `ChatPanel.tsx`. The pieces are `ComposerSlot`, `ChatTextBox`, and `AttachMenu`. The lead control is the `+` (`aria-label="attach"`, `RiAddLine`), class `COMPOSER_SLOT`: `h-8 w-8 rounded-control border border-primaryStroke`. The menu rows are `h-9` (`max-md:h-11`) `rounded-control text-sm`: image, voice message, emotes when there is a login. Send is `Button` with `RiArrowUpLine`, `h-8 w-8`, tooltip `send`. Enter sends (`isSendKey`: Enter, not shift, not while composing). The placeholder is the one word `comment`. The field is `ChatTextBox` at `min-h-8 text-sm`. On the phone the `+` and the send grow with `FIELD_BUTTON` (`max-md:h-10`, bubble `h-8`).

The dock sits where `data-dock` sits: under the log, in space that is already there. A reply in progress is the `#chat-replying` strip, not a quote marker typed into the field. Errors are the slot flash or `NoticeDialog`.

Voice is the menu row `voice message`, then `VoiceView`: record, a memo tile, send, remove. One pending voice, the way chat holds one. Pictures are the menu's `ImageView`, up to `MAX_CHAT_IMAGES` (10). A tile is `h-[88px] w-[88px]` (`max-md:h-20 max-md:w-20`) `rounded-card`, `object-cover`. The tile shows the picture. It does not show a filename, a pixel size, or a caption.

Remove is `Remove` in `AttachViews.tsx`: `absolute right-1 top-1 h-6 w-6`, close icon 14, tooltip `remove`. On a pointer that hovers, the control is `opacity-0` until `group-hover` or `focus-visible`. On `(hover: none)` and `max-md` it stays visible, and the hit target stays the one on `TILE_ICON`: `max-md:after:-inset-2.5`.

There is no replace button. No tooltip `replace`, no `aria-label` that says replace, no refresh icon whose job is to swap a file. Hovering a tile (or focusing it) and clicking, or dropping a file on it, swaps that one file. A drop on the dock still adds, the way chat drop adds. The file input is `className="hidden"`. A failed upload keeps the existing retry control (`aria-label="retry"`). That control is not a replace button.

The new-thread dialog uses this same dock inside the dialog. A second form, a second image button, or a word button labelled `reply` is a different composer.

The removed post-signature feature is absent. No key icon, no secret field, no extra name on the post.

## post images

Clicking a picture opens `MediaView` (`frontend/src/shared-components/MediaView.tsx`), the viewer `ChatPanel` and `MediaGallery` already mount:

```tsx
<MediaView items={items} at={index} shown={shown} onStep={step} onClose={close} />
```

`items` is every image in the thread, in post order. Each item is `{ kind: 'picture', id, sender }` with `sender` `{ from, avatar, at }` from `frontend/src/infra/media-gallery.ts`. The header chip `#chat-media-sender` is then the face (`h-7 w-7`), the name, and `clock(at)`. Download is `#chat-media-download`. Close is `#chat-picture-close`. With more than one image, `onStep` is set, so `#chat-picture-prev`, `#chat-picture-next`, the `n / total` chip, and the arrow keys step through the thread. The dialog is `#chat-picture-view`, `fixed inset-0`, `bg-neutral-700/85`. Clicking the empty field closes it. Escape closes it.

The thread is one opener for that whole list, the same contract as `MediaGallery`, with the list being the thread rather than one line. A per-post gallery that only steps that post's pictures fails when the thread has more.

The thumbnail in the post is `ChatImages` (one picture at most 448×120, a run of them the `w-[28rem]` mosaic, flush 240 wide). Its box is the same size before the click and after the viewer closes. The click does not set an expanded flag, does not change width or aspect, and does not push the next post. `aria-label` is `open image`. There is no expand glyph and no `220×220` (or any other size) on the picture.

Delete the board expand: `PostImageView`, `imageBox`, and the expanded map. Do not add a second lightbox or a native dialog viewer of your own.

## a forum post, in order

1. The page frame stays the room frame. The log is `ChatLog` or the same `bare` list with `rowTopPad`.
2. Each post is `ChatLineShape`. The opening post is the first line of a run. Replies group with `placeOf` when the speaker and the five minutes say so.
3. Pictures are `ChatImages`. The click opens the thread-wide `MediaView`.
4. A quote of another post is `ReplyQuote` plus the reply strip. The field stays the words the person typed.
5. A closed thread is a system row in the reserved line style (`NoticeLine`), one short line, not a card.
6. The dock is the chat footer. It is on screen from the first paint. It does not grow a second card when you attach something.
7. The side list is `ROW_H` rows. The header is `Head`.

## what fails

- A post as a `rounded-card` with its own header, a code-font name, a `(you)` word, and a `#id` button.
- An image that grows in place, a zoom cursor, an expand icon, or a size badge. `05-post-image-inline.png`.
- A viewer that is not `MediaView`, or arrows that only walk one post.
- A reply box that is a `textarea` card, an image button beside the field, a word button `reply`, a filename, a pixel size, or a swap control.
- A replace button anywhere on the boards screens.
- The removed post-signature feature, in any spelling, in the diff.
- A thread list row taller than `ROW_H`, a thumb wider than 32px, a two-line title, counts on their own line, or a selected row of `border-primaryBlue bg-primaryBlue/10`. `05-sidebar-fat.png`.
- A header that is `text-sm` with a separated count.
- A hover loupe, a second copy of the thumb, `z-[60]`, `hsl(...)` tiles, `bg-black/75`, `border-white/10`, `text-white` on a chip.
- A shadow, a native select, a browser focus ring, a hardcoded window z-index, an explainer sentence, a toast, a line that appears under a control and pushes the dock.
- `ChatNotice` on a chat line. `PresenceSquare` on a message row. `GroupMod` `LogLine` as a post.

## rubric

100 points, 19 criteria. Daily use, restraint, refinement, and whether Billy would use it are 26. A 0 on 9, 17, 18 or 19 rejects the commit.

| # | criterion | pts |
| --- | --- | --- |
| 1 | one row primitive | 4 |
| 2 | three chat styles | 3 |
| 3 | shape tokens | 2 |
| 4 | face size and place | 2 |
| 5 | name row | 4 |
| 6 | grouping | 2 |
| 7 | quotes | 2 |
| 8 | reactions and hover bar | 3 |
| 9 | post image opens MediaView | 11 |
| 10 | system rows | 2 |
| 11 | tokens, type, copy, no shadow | 3 |
| 12 | layout stays put | 3 |
| 13 | daily use | 10 |
| 14 | restraint | 7 |
| 15 | refinement | 5 |
| 16 | would Billy use this | 4 |
| 17 | thread list matches the sidebar | 11 |
| 18 | reply dock is the chat composer | 11 |
| 19 | attachments are thumbs, voice, many | 11 |

**1. one row primitive (4).** Every post is `ChatLineShape` (or `DmRow` / `ChatRow`, which render it). A hand-rolled `<li>` card scores 0.

**2. three chat styles (3).** The row follows `chatStyleAtom`: bubbles, blocks, and log, including mine on the right in bubbles and the you pill only outside bubbles. A single hardcoded card scores 0.

**3. shape tokens (2).** Radii are `rounded-control`, `rounded-card`, `rounded-panel`, `rounded-bubble`, `rounded-avatar`. Block is square, soft is 6px, bubble uses the bubble tokens. A fixed px radius on a highlight scores 0.

**4. face size and place (2).** Faces use `FACE_SIZE` and `faceShown`. A missing face, or a face on every bubble including yours, scores 0.

**5. name row (4).** Streamer, verified, anon, oauth, badge, and live mark follow the colours and components above. Time is `clock` plus the stamp tooltip. The you pill matches the rule. A code-font anon, a `(you)` word, or the removed post-signature feature on the name scores 0.

**6. grouping (2).** `placeOf` / `samePrev` / `rowTopPad`. Every post painted as a full separated card scores 0.

**7. quotes (2).** `ReplyQuote` in the row and the `#chat-replying` strip on the dock. A quote marker inserted into the field scores 0.

**8. reactions and hover bar (3).** `ReactionChips` and `LineActions` with `BAR_BUTTON`. No bar, or a bar that is a new control set, scores 0.

**9. post image opens MediaView (11). Hard: any miss scores 0 and rejects the commit.** All of these are true:

- The click renders `MediaView` from `shared-components/MediaView.tsx`. No other lightbox, no extra `<dialog>` viewer, no inline grow.
- `items` is every image in the thread, post order. Each has `sender` so `#chat-media-sender` shows face, name, and `clock`.
- `onStep` is set when the thread has more than one image. Prev, next, `n / total`, and arrow keys step the thread.
- Download and close are the viewer's own controls.
- The thumb box does not change size when the viewer opens or closes. No `expanded` state, no `aria-expanded` on the picture, no zoom cursor.
- The thumb has no size text and no expand or collapse icon.
- `PostImageView` and `imageBox` are gone.

**10. system rows (2).** Closed, missed, shield, and similar lines use the notice/call/shield row, one line, in space that already exists. A centered card scores 0.

**11. tokens, type, copy, no shadow (3).** Geist, the colour tokens, no `box-shadow`, no native select, no hardcoded window z-index, copy at 8 words or fewer, lowercase, no explainer. One hardcoded `hsl`, `bg-black/75`, or `z-[60]` on a board surface scores 0.

**12. layout stays put (3).** Nothing added after first paint pushes another row or the dock. Errors are the slot flash or a modal. The picture box is reserved. A pop-in attachment row or a growing picture scores 0.

**13. daily use (10).** Reading a long thread, replying, quoting, flipping images, and jumping threads is the chat path: the dock is already there, Enter sends, a picture opens the viewer, the side list is a slim row. A dead click, an extra modal, or a hunt for the reply box costs points. 0 if a normal reply takes a different composer than group chat.

**14. restraint (7).** The page adds no control group chat does not have. A second composer, a file row, a secret field, a loupe, or a size badge costs points. 0 if the boards UI invents a control and also keeps the chat one.

**15. refinement (5).** Type, spacing, and alignment match the cited classes (`text-sm`, `ROW_H`, `COMPOSER_SLOT`, `BAR_BUTTON`). Rough but token-correct work scores 2. A form that only looks boxed scores 0.

**16. would Billy use this (4).** 4 if he would read and reply here the way he uses group chat. 0 if the thread is a card stack, the reply box is a form, or the pictures grow in place. He said that UI is lazy and he would rather build a thinner one.

**17. thread list matches the sidebar (11). Hard: any miss scores 0 and rejects the commit.** All of these are true:

- Row height is `ROW_H`. Thumb is `RAIL_FACE` (`h-8 w-8`, phone `h-10 w-10`).
- Subject is one truncated `text-sm font-semibold` line.
- Reply count and image count are `text-xs text-textTertiary` on that line, plus one snippet or one age, still on that line.
- Hover is `border-transparent` / `hover:border-primaryStroke` / `rounded-control`. Current is `bg-primaryStroke/40`.
- Header is `Head`: 16px, `text-xs uppercase tracking-wider`, count inline with the label.

**18. reply dock is the chat composer (11). Hard: any miss scores 0 and rejects the commit.** The reply composer and the new-thread composer are `ComposerSlot` + `ChatTextBox` + `AttachMenu`. The only lead button is `+`. Send is the up arrow. Enter sends. Placeholder is `comment`. The dock does not push the thread. The removed post-signature feature is absent. A `textarea` card, an image button on the dock, or a `reply` word button scores 0.

**19. attachments are thumbs, voice, many (11). Hard: any miss scores 0 and rejects the commit.** All of these are true:

- Images use `ImageView` tiles, up to 10, thumbnail only.
- No filename, no pixel size, no caption beside the thumb.
- Voice is the `voice message` menu row and `VoiceView`.
- Remove is the hover `x` at the tile's top right, with the phone hit target from `TILE_ICON`.
- Replacing a picture is hover plus click, or a drop on the tile. There is no replace button anywhere on the boards screens.
