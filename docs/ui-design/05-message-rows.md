# message rows

A post, a chat line, a thread in the side list, and the box you reply in reuse the pieces group chat already has. A forum page is those pieces inside the page frame. It is a thing you read for a long time, reply in, quote, flip through pictures, and leave for the next thread. Whether a board row is a box or a divider, and whether the board catalog is cards, is an open comparison. It is not a gate.

The pictures of rows are the real components (the api was down, so live rooms had no history). Shell shots are the empty pages. `05-home-phone.png`, `05-groups.png`, `05-watch.png` and `05-group-room.png` were taken after a theme write and can show yotsuba; the row shots named below are dark except the yotsuba one.

Gates, before the points. A 0 on criterion 5, 7, 15, 16 or 17 rejects the commit, and the weights put that total at 89 even if every other point lands. Any occurrence of the removed post-signature feature in a boards commit rejects it. A total under 90 does not land. Box versus divider, and the card catalog, are not among the gates.

## how a row is built

`ChatLineShape` in `frontend/src/shared-components/ChatLine.tsx` is the row. Group and stream chat render it from `ChatLog` inside `ChatPanel.tsx`, with `bare` and `rowTopPad`. Both stay private to that file. The exports a board can import are `RoomLines` and `ChatPanel`. DMs use the same shape from `FriendChat` `DmRow`, in a column with `p-2.5`. Log uses `gap-1`. The other styles use `gap-0.5`.

Chat style is `settings.chatStyle` (`chatStyleAtom`), default `bubbles`. The three are `log`, `bubbles`, `blocks`. Site shape is `settings.shape`, default `bubble`: no `data-shape` is block, `data-shape="soft"`, `data-shape="bubble"`. Theme presets include `dark`, `paper`, `yotsuba`, `stawbury`.

Grouping is `placeOf`. `RUN_MS` is 5 minutes. `samePrev` is the same speaker, the same verified bit, the same streamer bit, the same platform. `bucket` is a new minute. Padding from `rowTopPad`: log `0.25rem`; blocks `0.375rem` on a new run or a reply and `0.125rem` inside a run; bubbles `calc(1px + 0.25rem)` on a new run, else `--chat-minute-pad` or `--chat-run-pad`.

The gutter is `w-8`. Faces (`frontend/src/infra/chat-face.ts`): log `h-4 w-4`, bubbles `h-6 w-6`, blocks `h-8 w-8`. `faceShown`: blocks on the first line of a run; bubbles on the first line from someone else when the line is faced; log on every faced line. Crowd (a group or a stream) prints the name on the first bubble. A DM omits crowd, so the bubble name is `sr-only`. Mine sits on the right, with no face, on `OWN_BUBBLE` (`border-ownBubble bg-ownBubble`), the colour from `ownBubbleOf`.

Name colour: streamer `text-increase`, verified `text-primaryBlue` or the role tint, anon `text-decrease`. Marks on the name: `OAuthMark`, `Badge`, `LiveMark` (square, no radius). The you pill is `rounded-control bg-primaryBlue/15 px-1 text-xs uppercase text-primaryBlue`, and only when the line is mine and the style is not bubbles. DMs use `ProfileLink`, mine is `text-primaryBlue`, and there is no you pill. `SealedMark` shows on a sealed DM line and on a group line that is sealed and not pending.

Time is `clock` in the gutter when the minute changes, and the full stamp is the tooltip on that clock. Hover actions are `LineActions`: `BAR_BUTTON` is `h-7 w-7` (`max-md:h-11 max-md:w-11`), `rounded-control`. In group chat the order is react, reply, extra, more. On a board post the controls are reply and the more menu (`report post`). No reaction chip, no like, no vote. The bar is `opacity-0` until hover or focus (`ACTIONS_HIDDEN`), or a 450ms long-press. The line hover is `bg-primaryStroke/10` across the row. Group chat also draws `ReactionChips`. A board post does not. A quote is `ReplyQuote` (a left bar in bubbles, a tie in blocks and log). The reply above the composer is `#chat-replying`: `border-l-2 border-primaryBlue`, one truncated line, a cancel control.

Pending send is `opacity-50`. A failed send is `opacity-70`, and the words `not sent` sit inline on the text (`ml-1.5 text-xs text-decrease`). Composer errors are the `ComposerSlot` flash: shake, `border-decrease`, no line of text under the field. Attach failures open `NoticeDialog`.

Pictures in a line are `ChatImages`. One picture is at most 448×120 (`SINGLE_MAX`), a flush column is 240×320, a mosaic is `w-[28rem]` with rows `h-24`. Video frames (`FRAME_CLASS`): tall `w-[220px] aspect-[9/16]`, square `w-[240px]`, wide `w-[360px] aspect-video`. A link card is `w-[360px]`. A voice clip in the line is `h-9 w-64`. A click asks `OpenMediaContext` first. When that returns true, the provider's `MediaView` opens. `ChatImages` opens its own viewer only when no provider claims the click.

The chat column is 340px or 360px (`ChatSlot`). A group room grid is `lg` 176px | 1fr | 224px, `xl` 220px. Lines sit in `#chat-lines` at `px-2 py-1 text-sm`. A panel is `rounded-panel border border-primaryStroke bg-backgroundSecondary`.

Radii are tokens. Block is 0. Soft is 6px on control, bubble, card, panel. Bubble is control `999px`, message `16px` (`--r-bubble-outer` 18px, join 5px), card `12px`, panel `14px`, avatar `50%`. A highlight sits on `rounded-control`, `rounded-card`, `rounded-panel` or `rounded-avatar`. Focus is a border or `outline` plus `outline-2` plus `outline-primaryBlue`. There is no box shadow, except the sidebar edge and the video speaker glyph.

## how it looks

`docs/ui-design/img/05-rows-styles.png` is the three styles in one dark frame, bubble shape. Bubbles: face 24px on the first line from someone else, name and badge on that line, the next line in the same minute has no new name, mine is a blue bubble on the right with no face. Blocks: face 32px, name and clock on the head line, the you pill on mine. Log: clock in the 32px gutter, face 16px on every line, name on every line.

`05-rows-actions.png` forces the hover bar: three `h-7 w-7` controls, react, reply, more. `05-rows-soft.png` is the 6px radii. `05-rows-block.png` is square. `05-rows-yotsuba.png` is the same rows on the yotsuba preset. `05-rows-phone.png` is 390px wide: the bar is the phone size, the rows stack.

`05-rows-system.png` is the chrome around the log: a notice line, a missed-call line, a shield line, the reply strip (`replying to` plus cancel), and the dock (`+`, one-word placeholder, send). The words on the notice lines are stand-ins. The real copy is `FriendChat` `NoticeLine`, `CallLine`, `ShieldMarker`. The DM column is one faced line, a sealed mark, and the time under it.

`05-home-desktop.png` is the home shell with the api down: trending groups, active streams, go live. The settings gear never mounts while `me` is still loading, so there is no settings shot. `05-watch.png` is `/watch/bun`: the player, and a chat column of skeleton lines over a comment dock. `05-groups.png` and `05-group-room.png` are the empty group shells.

`05-media-view.png` is the target viewer (a photo of the group viewer open on a picture). `05-post-image-inline.png` is the miss: the picture grew inside the card, with an expand glyph and a `220×220` badge. `05-sidebar-fat.png` is the miss for the thread list: a tall selected card, a wide thumb, a two-line title, counts under the title.

## the thread list

Match `Friends.tsx`. `ROW_H` is `h-[calc(2rem+2px)]` and on the phone `max-md:h-[calc(2.5rem+4px)]`. The thumb is `RAIL_FACE`: `h-8 w-8`, phone `h-10 w-10`, square. The friends classes stay: `flex min-w-0 flex-1 items-center gap-2 rounded-control border outline-none hover:border-primaryStroke focus-visible:border-primaryBlue`. A row that is not open keeps `border-transparent`. The open thread swaps that for `border-primaryBlue` at rest and puts `aria-current="page"` on the link. `border-primaryStroke` is the hover colour. `TAB_ON` in `frontend/src/utils/tabs.ts` is the selected border, `border-primaryBlue`. The border is 1px in both states, so the row does not shift. There is no fill. A fill scores 0, and `bg-primaryStroke/40` scores 0. The subject is one line, `truncate text-sm font-semibold leading-tight`. It does not wrap to a second line. Reply count and image count are `text-xs text-textTertiary` on that same line. There is no excerpt, no snippet, and no age.

The header is `Head`: height `HEAD_PX` (16), icon 16, `text-xs font-semibold uppercase tracking-wider text-textTertiary`, the count in the same phrase as the word (`friends 2`). A back caret to the board uses that type. A `px-3 py-2.5 text-sm` bar with the count split off fails.

## the reply dock

The reply composer is the group chat footer in `ChatPanel.tsx`. The pieces are `ComposerSlot`, `ChatTextBox`, and `AttachMenu`. The lead control is the `+` (`aria-label="attach"`, `RiAddLine`, `iconSize` 20). Its class is `COMPOSER_SLOT` plus `IN_PILL` plus `FIELD_BUTTON` plus `FIELD_BUTTON_SQUARE`: `h-8 w-8 rounded-control border border-primaryStroke`, and in bubble `IN_PILL` clears that border. The menu rows are `h-9` (`max-md:h-11`) `rounded-control text-sm`: image, voice message, mood when `mood` is passed, emotes when there is a login. The group footer does not pass `mood`. Send is `Button` with `RiArrowUpLine`, `h-8 w-8`, tooltip `send`. Enter sends (`isSendKey`: Enter, not shift, not while composing). The placeholder is the one word `comment`. The field is `ChatTextBox` at `min-h-8 text-sm`, with `IN_PILL`. On the phone the `+` and the send grow with `FIELD_BUTTON` (`max-md:h-10`, bubble `h-8`).

The dock sits where `data-dock` sits: under the log, in space that is already there. A reply in progress is the `#chat-replying` strip, not a quote marker typed into the field. Errors are the slot flash or `NoticeDialog`.

Voice is the menu row `voice message`, then `VoiceView`: record, a memo tile, send, remove. One pending voice, the way chat holds one. Pictures are the menu's `ImageView`, up to `MAX_CHAT_IMAGES` (10). A tile is `h-[88px] w-[88px]` (`max-md:h-20 max-md:w-20`) `rounded-card`, `object-cover`. The tile shows the picture. It does not show a filename, a pixel size, or a caption.

On main, `Remove` in `AttachViews.tsx` is always painted: `TILE_ICON` plus `absolute right-1 top-1 h-6 w-6`, close icon 14, tooltip `remove`, and the phone hit area is `max-md:after:-inset-2.5`. Main's `ImageView` does not swap a file. `PicturePick` is the profile and banner picker.

A board tile follows decision 03. The tile is the hit area. Hovering it, then clicking or dropping, replaces that file. There is no visible replace button, no camera chip, and no control whose label says replace or change image. The hidden file input stays `className="hidden"`. A drop on the empty dock still adds. A failed upload keeps the retry control (`aria-label="retry"`).

The board `×` is the same `h-6 w-6` corner control. On a pointer that hovers it is `opacity-0` until hover or `focus-visible`. Under `@media (hover: none)` it is always painted. The phone hit area stays `TILE_ICON`'s `max-md:after:-inset-2.5`.

A new thread uses this same `ComposerSlot`, `ChatTextBox`, and `AttachMenu`. It can sit in an inline dock or in a dialog. Either container scores. A second image button, or a word button labelled `reply`, is a different composer.

The removed post-signature feature is absent. No key icon, no secret field, no extra name on the post.

## post images

Clicking a picture in `ChatImages` calls `useOpenMedia()` first. When the provider's `open` returns true, `ChatImages` stops. `MediaGallery` is that provider for one line: it takes `{ line, children }`, builds `items` with `mediaOf`, and mounts one `MediaView`. `onStep` walks that line. A thread that steps every image provides `OpenMediaContext` and one `MediaView` whose `items` are the thread. `ChatImages` inside that provider does not open its own viewer. Wrapping each post in `MediaGallery` steps that post only.

```tsx
<OpenMediaContext.Provider value={open}>
  {posts}
  {shown && <MediaView items={items} at={index} shown={sensitive} onStep={step} onClose={close} />}
</OpenMediaContext.Provider>
```

`items` is every image in the thread, in post order. Each item is `{ kind: 'picture', id, sender }` with `sender` `{ from, avatar, at }` from `frontend/src/infra/media-gallery.ts`. The header chip `#chat-media-sender` is then the face (`h-7 w-7`), the name, and `clock(at)`. Download is `#chat-media-download`. Close is `#chat-picture-close`. With more than one image, `onStep` is set, so `#chat-picture-prev`, `#chat-picture-next`, the `n / total` chip, and the arrow keys step through the thread. The dialog is `#chat-picture-view`, `fixed inset-0`, `bg-neutral-700/85`. Clicking the empty field closes it. Escape closes it. The chips are `CHIP` from `VideoControls.tsx`: `border-white/10 bg-black/70 text-white`.

The thumbnail in the post is `ChatImages` (one picture at most 448×120, a run of them the `w-[28rem]` mosaic, flush 240 wide). Its box is the same size before the click and after the viewer closes. The click does not set an expanded flag, does not change width or aspect, and does not push the next post. The `aria-label` is `open image N of M` when the line has more than one picture, and `open image` when it has one. There is no expand glyph and no `220×220` (or any other size) on the picture.

Delete the board expand: `PostImageView`, `imageBox`, and the expanded map. Do not add a second lightbox or a native dialog viewer of your own.

## a forum post, in order

1. The page frame stays the room frame. The log is `RoomLines` or `ChatPanel`. `ChatLog` and `rowTopPad` stay inside `ChatPanel`.
2. Each post carries the chat pieces: face, name, `LineActions`, `ReplyQuote`. The outer container, box or divider, is the open comparison and is not scored.
3. Pictures are `ChatImages`. The click opens the thread-wide `MediaView`.
4. A poster is a face and a name. A signed-in poster is their account. Anyone else is a `BuryMark` seeded for that poster, and the seed is not drawn. Reply uses `replyAtom` and `ReplyQuote`. The field stays the words the person typed.
5. A closed thread is a system row in the reserved line style (`NoticeLine`), one short line, not a card.
6. The dock is the chat footer. It is on screen from the first paint. It does not grow a second card when you attach something.
7. The side list is `ROW_H` rows. The header is `Head`.

## what fails

- A hex id where a name should be, a `#id` quote button, or a quote marker typed into the field. `05-hex-userid.png`, `05-quote-button.png`, `05-quote-marker.png`.
- A code-font anon or a `(you)` word. A boxed post and a divider post are both allowed.
- An image that grows in place, a zoom cursor, an expand icon, or a size badge. `05-post-image-inline.png`.
- A viewer that is not `MediaView`, or arrows that only walk one post.
- A reply box that is a `textarea` card, an image button beside the field, a word button `reply`, a filename, a pixel size, or a visible replace button.
- A replace button anywhere on the boards screens.
- The removed post-signature feature, in any spelling, in the diff.
- A thread list row taller than `ROW_H`, a thumb wider than 32px, a two-line title, an excerpt, counts on their own line, a current row with a fill, or `bg-primaryStroke/40`. `05-sidebar-fat.png`.
- A header that is `text-sm` with a separated count.
- A hover loupe, a second copy of the thumb, a hardcoded `z-[60]`, or an `hsl()` tile. Overlay chips that match `VideoControls` `CHIP` (`border-white/10 bg-black/70 text-white`), the live-card pill, and `MediaView` score. `LinkEmbed` uses `from-black/75`.
- A shadow, a native select, a browser focus ring, a hardcoded window z-index, an explainer sentence, a toast, a line that appears under a control and pushes the dock.
- `ChatNotice` on a chat line. `PresenceSquare` on a message row. `GroupMod` `LogLine` as a post.

## posters and replies

The board keeps the feeling of a board. The 2000s imageboard chrome goes. A poster is a person, and a reply is a group-chat reply.

Signed-in posters use the account. The face is `Face` (`name`, `avatar`) at `FACE_SIZE`. The name uses the speaker colours in `Speaker` (`ChatPanel.tsx`): streamer `text-increase`, verified `text-primaryBlue` or the role tint, otherwise `text-decrease`. `OAuthMark`, `Badge`, and `LiveMark` sit on that name. Hover opens `PersonCard` (`frontend/src/shared-components/PersonCard.tsx`). That card is the hover card only. The click opens `openProfilePopup`.

A poster with no account gets `BuryMark({ color, seed })` from `frontend/src/shared-components/bury-wall.ts`. `GroupMark` paints it as `BuryMark` with `color` and `seed={name}`. `buryMarkPal(seed)` and `buryPixels` are the paint. The seed is stable for that poster and is not drawn. The guest face and the guest name are not buttons. No hex id, no `font-code` anon, no raw id in the row. `05-hex-userid.png`.

There is no post number in the UI. No `#50029`, no tooltip that says quote on a number. `05-quote-button.png`.

Actions are `LineActions`, same component, same place, same `BAR_BUTTON`s. Reply is the reply button and calls `room.setReply` (`replyAtom`). The more menu is `LineMenuItem`s and includes `report post`. Later mod actions are more items in that menu. There is no react control, no `ReactionChips`, no like, and no vote. A custom toolbar scores 0.

The dock shows `#chat-replying`: `replying to`, the speaker, then `quoteWords` of the whole post. On a board that last span is visible `text-textTertiary`, inside the existing truncating span, after the name, where main keeps an `sr-only` span. It stays one line and ellipsizes with the span. The cancel button is `h-6`, and that sets the height. Leave `ChatPanel.tsx` and `FriendChat.tsx` as they are. Escape and the cancel control call `setReply(null)`.

The sent reply renders `ReplyQuote` above the text. Click runs `onJump` to the original. The post stores `reply_to` as an id. The body has no quote marker. Delete the `>>` splitter in `PostBody`, the inserter in `ReplyComposer` (`compose.tsx` around the `quoteRef`), and any backlink list or hover preview of those markers. `05-quote-marker.png`.

## rubric

100 points, 17 criteria. Daily use, restraint, refinement, and whether Billy would use it are 28. A 0 on 5, 7, 15, 16 or 17 rejects the commit.

| # | criterion | pts |
| --- | --- | --- |
| 1 | row pieces | 3 |
| 2 | three chat styles | 2 |
| 3 | shape tokens | 2 |
| 4 | face size and place | 1 |
| 5 | posters are people, replies are group replies | 11 |
| 6 | grouping | 1 |
| 7 | post image opens MediaView | 11 |
| 8 | system rows | 2 |
| 9 | tokens, type, copy, no shadow | 3 |
| 10 | layout stays put | 3 |
| 11 | daily use | 10 |
| 12 | restraint | 9 |
| 13 | refinement | 5 |
| 14 | would Billy use this | 4 |
| 15 | thread list matches the sidebar | 11 |
| 16 | reply dock is the chat composer | 11 |
| 17 | attachments are thumbs, voice, many | 11 |

**1. row pieces (3).** Group chat rows are `ChatLineShape` (`DmRow` and `ChatRow` render it). On a board, a boxed row and a divider row both score here. Score 0 when the row adds a like, a vote, or a reaction chip.

**2. three chat styles (2).** Group chat follows `chatStyleAtom`: bubbles, blocks, and log, including mine on the right in bubbles and the you pill only outside bubbles. A board thread is not required to ship all three. A box and a divider both score these points.

**3. shape tokens (2).** Radii are `rounded-control`, `rounded-card`, `rounded-panel`, `rounded-bubble`, `rounded-avatar`. Block is square, soft is 6px, bubble uses the bubble tokens. A fixed px radius on a highlight scores 0.

**4. face size and place (1).** A face uses `FACE_SIZE` and `faceShown`. A missing face scores 0. Who the face is belongs to criterion 5.

**5. posters are people, replies are group replies (11). Hard: any miss scores 0 and rejects the commit.** All of these are true:

- A signed-in poster is `Face` plus the account name. Anyone else is `BuryMark({ color, seed })` in the `FACE_SIZE` slot. The seed is not drawn.
- No hex id and no other raw id is visible on the post.
- Hover on a signed-in poster opens `PersonCard`. The click opens `openProfilePopup`. A guest poster is not tappable.
- Actions are `LineActions`: the reply button and a more menu that includes `report post`. No react control, no reaction chip, no like, no vote. Later mod actions are items in that menu.
- No post number is shown. No `#id` button, no quote tooltip on a number.
- Reply sets `replyAtom`. The dock shows `#chat-replying`. After the name, `quoteWords` is a visible `text-textTertiary` span inside the truncating line. Escape clears it.
- The sent reply is `ReplyQuote` with `onJump`. The stored link is `reply_to`. The body has no quote marker, no backlink list, and no hover preview of one.

**6. grouping (1).** Group chat uses `placeOf` / `samePrev` / `rowTopPad`. A board that keeps one row per post, boxed or divided, scores this point.

**7. post image opens MediaView (11). Hard: any miss scores 0 and rejects the commit.** All of these are true:

- The click goes through `OpenMediaContext`. One provider and one `MediaView` show the thread. No other lightbox, no extra `<dialog>` viewer, no inline grow. `MediaGallery` on each post steps that post only.
- `items` is every image in the thread, post order. Each has `sender` so `#chat-media-sender` shows face, name, and `clock`. The thumb `aria-label` is `open image N of M` when that line has more than one picture.
- `onStep` is set when the thread has more than one image. Prev, next, `n / total`, and arrow keys step the thread.
- Download and close are the viewer's own controls.
- The thumb box does not change size when the viewer opens or closes. No `expanded` state, no `aria-expanded` on the picture, no zoom cursor.
- The thumb has no size text and no expand or collapse icon.
- `PostImageView` and `imageBox` are gone.

**8. system rows (2).** Closed, missed, shield, and similar lines use the notice/call/shield row, one line, in space that already exists. A centered card scores 0.

**9. tokens, type, copy, no shadow (3).** Geist, the colour tokens, no `box-shadow`, no native select, no hardcoded window z-index, copy at 8 words or fewer, lowercase, no explainer. One hardcoded `hsl()` or a `z-[60]` window scores 0. `border-white/10`, `text-white`, and `bg-black/70` on a chip that matches `VideoControls` `CHIP`, the live-card pill, or `MediaView` score. `LinkEmbed`'s `from-black/75` scores.

**10. layout stays put (3).** Nothing added after first paint pushes another row or the dock. Errors are the slot flash or a modal. The picture box is reserved. A pop-in attachment row or a growing picture scores 0.

**11. daily use (10).** Reading a long thread, replying, quoting, flipping images, and jumping threads is the chat path: the dock is already there, Enter sends, a picture opens the viewer, the side list is a slim row. A dead click, an extra modal, or a hunt for the reply box costs points. 0 if a normal reply takes a different composer than group chat.

**12. restraint (9).** The page adds no control the reply row does not have. A like, a vote, a reaction chip, a second composer, a file row, a secret field, a loupe, or a size badge costs points. 0 if the boards UI invents a control and also keeps the chat one.

**13. refinement (5).** Type, spacing, and alignment match the cited classes (`text-sm`, `ROW_H`, `COMPOSER_SLOT`, `BAR_BUTTON`). Rough but token-correct work scores 2. The reply composer matching a form instead of the chat dock scores 0. A boxed post does not.

**14. would Billy use this (4).** 4 if he would read and reply here the way he uses group chat. 0 if the reply box is a form, or the pictures grow in place. A boxed row is not, by itself, a 0. He said the earlier thread UI is lazy and he would rather build a thinner one.

**15. thread list matches the sidebar (11). Hard: any miss scores 0 and rejects the commit.** This is the list beside a thread, the friends sidebar, not the board catalog. All of these are true:

- Row height is `ROW_H`. Thumb is `RAIL_FACE` (`h-8 w-8`, phone `h-10 w-10`).
- Subject is one truncated `text-sm font-semibold` line.
- Reply count and image count are `text-xs text-textTertiary` on that same line. An excerpt, a snippet, or an age scores 0.
- The classes are the friends row: `rounded-control border outline-none hover:border-primaryStroke focus-visible:border-primaryBlue`. The open thread uses `border-primaryBlue` at rest and `aria-current="page"` on the link. No fill. `bg-primaryStroke/40` scores 0.
- Header is `Head`: 16px, `text-xs uppercase tracking-wider`, count inline with the label.

**16. reply dock is the chat composer (11). Hard: any miss scores 0 and rejects the commit.** The reply composer is `ComposerSlot` + `ChatTextBox` + `AttachMenu`. The only lead button is `+`. Send is the up arrow. Enter sends. Placeholder is `comment`. The dock does not push the thread. The removed post-signature feature is absent. A `textarea` card, an image button on the dock, or a `reply` word button scores 0. A new thread uses those same three pieces, in an inline dock or in a dialog. Either container scores.

**17. attachments are thumbs, voice, many (11). Hard: any miss scores 0 and rejects the commit.** All of these are true:

- Images use `ImageView` tiles, up to 10, thumbnail only.
- No filename, no pixel size, no caption beside the thumb.
- Voice is the `voice message` menu row and `VoiceView`.
- The `×` sits at the tile's top right. It is hover-only on a pointer that hovers, and always painted under `@media (hover: none)`. The phone hit target is `TILE_ICON`'s `max-md:after:-inset-2.5`.
- The tile is the hit area. A click or a drop while it is hovered replaces that file. A visible replace button scores 0.
