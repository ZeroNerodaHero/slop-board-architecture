# Media and images

Law for chat pictures, post pictures, catalog thumbs, the home wall, upload previews, and the thread viewer. A boards or thread commit scores at least 90 on the rubric or it does not land. A 0 on a hard criterion does not land even when the rest would clear 90.

Bubble is the default shape for a new or logged-out reader. Every screen has to work in block, soft, and bubble, and in every theme including paper, dark, catppuccin, Yotsuba, and stawbury.

## How it is built

One painter. Chat, post, emote, and link pictures go through `MediaBox` (`frontend/src/shared-components/MediaBox.tsx`). Avatars stay `Face` / `Avatar`. Group banners stay the fixed-height `object-cover` banner. Do not add a second `<img>` painter for a post or a catalog thumb.

`MediaBox` is a `relative block overflow-hidden` span. The loading wash is `absolute inset-0 rounded-[inherit]` with `SKELETON` (`bg-backgroundTertiary`) and `motion-safe:animate-pulse`. The image is `absolute inset-0 h-full w-full object-cover` (or `object-contain`), `opacity-0` until it loads, then `opacity-100`, `transition-opacity duration-150`, `motion-reduce:transition-none`. A url already in `wasLoaded` skips the wash (`loading="eager"`, `decoding="sync"`). A broken file is `RiFileDamageLine` in `text-textTertiary`. No shimmer, no gradient, no ring. Locked by `frontend/tests/media-skeleton.test.ts`.

The box is reserved before the bytes arrive. `boxStyle` / `fitSize` in `frontend/src/infra/picture-size.ts`. Fallback is `FALLBACK_SIZE` `[4, 3]`. `fitSize` scales down into `max`, never up. With `max`, the style is `width` + `aspectRatio` + `maxWidth: 100%`. `wide` is `width: 100%` and an aspect at least `maxW / maxH`. No `max` means the parent already holds the box. Measure with `measurePicture` (`createImageBitmap`), not a throwaway `Image()`.

Chat mosaic is `ChatImages` in `frontend/src/shared-components/ChatPanel.tsx`. Do not copy it.

- One picture, log or blocks: `boxStyle` into `SINGLE_MAX` `[448, 120]` or `SINGLE_MAX_SMALL` `[256, 80]`, `rounded-card`.
- Many, log or blocks: `w-[28rem] overflow-hidden rounded-card`, `flex-col gap-1 mt-1`, rows `h-24` (`h-16` when small), `gap-1`, cells `flex-1`. First row length is the count when it is 2 or fewer, otherwise `ceil(n / 2)`.
- Flush (bubbles, `MediaFlush` in `ChatLine`): `grid w-[240px] max-w-full gap-0.5`. Many are `grid-cols-2`. An odd last cell is `col-span-2 aspect-[2/1]`. The others are `aspect-square`. One flush picture uses `wide` `boxStyle` into `FLUSH_MAX` `[240, 320]`.
- Hover is `THUMB_HOVER`: a `black/25` wash, 150ms. Not a scale.
- Focus is `outline-2 -outline-offset-2 outline-primaryBlue` with the bare `outline` class.
- Cap is `MAX_CHAT_IMAGES` = 10 (`frontend/src/infra/chat-attach.ts`).
- A sealed picture shows the word `sensitive` and a `show` button. A gone picture is `MediaGoneNote`.
- Mosaic tile buttons stay square in every shape. They are in the `SQUARE` table of `frontend/scripts/shape-audit.mjs` because the bubble clips them.

Clicking a picture opens `MediaView` (`frontend/src/shared-components/MediaView.tsx`). `ChatImages` uses `useOpenMedia()` from `MediaGallery` when a gallery is above it, and otherwise portals its own `MediaView`. `MediaGallery` (`frontend/src/shared-components/MediaGallery.tsx`) builds `items` with `mediaOf` (`frontend/src/infra/media-gallery.ts`) and portals one viewer. There is one viewer. Its id is `chat-picture-view`.

`MediaView({ items, at, shown, onStep, onClose })`:

- Native `<dialog id="chat-picture-view">`, `bg-neutral-700/85`, transparent backdrop, `container-type: size`. Click beside the picture closes it. Escape closes it.
- The picture is sized with container queries (`EDGE` 3, `SPAN` 94): `width: min(94cqw, 94cqh * ratio)`, invisible until measured. The thread behind it does not reflow.
- `items` is every picture on that line, in order. Arrows and the `n / n` chip render only when `items.length > 1` and `onStep` is set. Left and right keys step. `stepIn` wraps.
- Header, same chips as the player: sender is `#chat-media-sender` (`CHIP`, `Face` 28px, name, `clock(at)`). Download is `#chat-media-download` (`MenuButton` for a picture: png, jpg, webp, original; a button for video). Close is `#chat-picture-close` with `ControlTip`, not a page `Tooltip`. Count is `#chat-picture-count`.
- `sender` on each item is `{ from, avatar, at }` from `Sender` in `media-gallery.ts`. Without it the header chip is absent. Pass it.
- Video in the same viewer uses `VideoStage` (`rounded-card bg-black`, play, seek, mute). Do not build a second player.

Chat video frames, when a surface has video, are `ChatVideoPlayer` plus `FRAME_CLASS` in `frontend/src/infra/chat-video-card.ts`: tall `w-[220px] aspect-[9/16]`, square `w-[240px] aspect-square`, wide `w-[360px] aspect-video`. Unknown ratio is wide. Play mark is `h-12 w-12 rounded-control border-white/30 bg-black/70`. Duration uses `CHIP`. Poster is `MediaBox` `fit="contain"` over `BlurredPicture`.

The group composer is the reply composer. It lives in the dock of `ChatPanel.tsx` (`footer[data-dock]`), not in a card in the scroll.

- `ComposerSlot` (`frontend/src/shared-components/ComposerSlot.tsx`) with `className` `flex items-end gap-2` plus `PILL`.
- `PILL` (`frontend/src/shared-components/input.ts`): `bubble:gap-1 bubble:rounded-control bubble:border bubble:border-primaryStroke bubble:bg-background bubble:p-1 bubble:focus-within:border-primaryBlue`.
- `COMPOSER_SLOT`: `h-8 w-8 rounded-control border border-primaryStroke`. Phone hit area grows through `FIELD_BUTTON` and `FIELD_BUTTON_SQUARE` (`max-md:w-10`, bubble phone stays 32).
- The lead is a hidden `<input type="file" multiple>`. Accept is `ATTACH_ACCEPT` when the room takes video, otherwise `PICTURE_ACCEPT`.
- `attach` is `AttachMenu` (`frontend/src/shared-components/AttachMenu.tsx`). The button is `RiAddLine`, `aria-label="attach"`. It portals a `useStackedWindow` panel (`w-[11.5rem]` for the menu, `w-80` for a view). Rows are `rounded-control` `h-9` (`max-md:h-11`): image, voice message, emotes. A count badge sits on the `+` when something is attached. The panel does not push the field.
- The field is `ChatTextBox` (`frontend/src/shared-components/ChatTextBox.tsx`). Placeholder on main is `comment`. Send is Enter. Send is a square primary `Button` `h-8 w-8` with `RiArrowUpLine`, not a word.
- Voice is `useVoiceRecorder`, passed as `AttachMenu`'s `voice`. The menu row is `voice message`. The clip is `VoiceView` / `MemoTile` (wide tile, bars, send, remove). Do not invent a mic button beside the field.
- Many pictures: `pictures[]`, `max: MAX_CHAT_IMAGES`. Previews are `ImageView` in `AttachViews.tsx`. Row `ROW` is `h-[112px]` (`max-md:h-[104px]`), `p-3 gap-2`. Tile is `h-[88px] w-[88px]` (`max-md:h-20 max-md:w-20`) `rounded-card` `object-cover`. Progress is a 3px `primaryBlue` bar. A failed upload is `border-decrease` plus `Retry` (tooltip `retry`). That retry is the failed state only.
- Remove is `Remove` in `AttachViews.tsx`: `absolute right-1 top-1 h-6 w-6`, `RiCloseLine` size 14, tooltip `remove`. On main it is painted at rest. On a board tile it is `opacity-0` until hover or `focus-visible`, and painted under `@media (hover: none)`. `TILE_ICON` adds `max-md:after:-inset-2.5` so the phone hit target is bigger. There is no replace button, no camera chip, no tooltip `replace`, and no refresh icon. Dropping files on the composer adds pictures (`takeDropped` in `ChatPanel.tsx`, then `addPictures`). Add stays the `+` tile (tooltip `add image`). On a board, the tile is the hit area: hover, then click or drop, replaces that picture.
- Errors are `NoticeDialog`, not a line under the field.
- A quote, when there is one, is the one-line bar `#chat-replying`: `border-l-2 border-primaryBlue`, `text-xs`, a cancel `×`. It is not a second card. The visible words are `replying to` plus the name. `quoteWords` fills the screen-reader text (the line, `a picture`, `a voice message`). Escape in the field clears it (`room.setReply(null)`). The atom is `room.replyAtom`.

A post is a chat line. `ChatLineShape` in `frontend/src/shared-components/ChatLine.tsx`, the same row group chat paints.

- The face slot is `FACE_SIZE` (`frontend/src/infra/chat-face.ts`): log `h-4 w-4`, bubbles `h-6 w-6`, blocks `h-8 w-8`, `rounded-avatar`. A signed-in poster uses `Face` / `Avatar` and their account name. An anonymous poster has no id text. The face is `BuryMark` (`frontend/src/shared-components/bury-wall.ts`), the same mark `GroupMark` paints when a group has no icon: `buryMarkPal(seed)` and `buryPixels`, seed stable per poster. Not a hex, not `GeneratedAvatar`.
- The name press is `Speaker` in `ChatPanel.tsx`. A signed-in poster calls `openProfilePopup` (`ProfilePopup`, `#profile-popup`). `PersonCard` is only the hover card. A guest is not pressable: `pressable` is `popup && (line.verified || line.streamer)`. Do not build a second card, and do not make a guest tappable.
- Actions are `LineActions`, placed by `Corner` as `[data-line-actions]`: `absolute`, `rounded-control border border-primaryStroke bg-backgroundSecondary`. Hidden until hover (`ACTIONS_HIDDEN`, `group-hover/line`) or a long press (`LONG_PRESS_MS` 450). Reply is the bar button (`RiReplyLine`, tooltip `reply`) and it calls `room.setReply(line)`. The more button is `MenuButton` (`RiMoreFill`, label `more`). Report is one item in that menu, label `report post`. Later mod actions are more items in that same menu (`lineModItems` in `GroupMod.tsx` is the pattern). Not a toolbar, not a post number. No reaction chip, no like, no vote, no score.
- The sent reply is `ReplyQuote` (`data-reply-quote`) above the text. Bubbles: `border-l-2 border-primaryStroke pl-1.5 text-xs`. Blocks and log: the tie `data-reply-tie`. A 16px `Face`, the name, one truncated line. Click calls `onJump` and scrolls to the original. A deleted original says `original message was deleted`.
- Post numbers are not on the screen. The body is not parsed for a quote marker. The reply is a `reply_to` id on the post, the same way a chat line carries `reply`.

Home wall. `LiveWall` (`frontend/src/app/home/LiveWall.tsx`) is the `/active` mosaic: `grid-cols-12`, `auto-rows-[56px]` (`xl` 70, phone 52, phone 6 columns). `WALL_GAP` is `gap-3` and wins over `gap-1.5`. Tiles are `rounded-card border-primaryStroke bg-black`, hover and focus `border-primaryBlue` `duration-150`, bubble `border-transparent` until hover or focus. The photo scales `1.05` over 300ms, `motion-reduce` none. Chips on the photo reuse `PILL` from `frontend/src/app/home/live-cards.tsx`. `z-10` inside a tile is the chip, not a window. Home itself shows `LiveColumn` (three tiles), not the full mosaic. The page grid is `gap-6 md:grid-cols-[3fr_7fr] min-[1100px]:grid-cols-[1fr_2fr]`: groups left, streams right. `GROUP_ROW` is `h-16` (`md:min-h-[56px]`) `rounded-card`, banner `object-cover`, `GroupMark` `h-11 w-11` (`md:h-9 md:w-9`) `rounded-avatar`. Empty banners are bury marks, not a default balloon. `StreamPicture`: a custom thumb is `BlurredPicture` until the preview video; a camera still is `Thumb` `object-cover`. Cards use `CARD` / `CARD_LINK` in `frontend/src/app/home/cards.ts`.

Sidebar density, the law for a thread list. `Friends.tsx` inside `#user-panel` (`UserPanel.tsx`). The edge shadow on that panel is the one allowed `box-shadow`. Do not copy the shadow.

- `ROW_H` = `h-[calc(2rem+2px)]` desktop (34px) and `max-md:h-[calc(2.5rem+4px)]` (44px).
- Mark is `GroupMark` `h-8 w-8 rounded-control border` (phone `h-10 w-10`). That is the thumb size. Not `h-12 w-16`.
- The link is `flex min-w-0 flex-1 items-center gap-2 rounded-control border border-transparent outline-none hover:border-primaryStroke focus-visible:border-primaryBlue`, plus `ROW_TAP`.
- Title is `text-sm leading-tight truncate font-semibold`. The quiet token on the same baseline is `text-xs text-textTertiary`.
- `Head` is `HEAD_PX` 16, `text-xs font-semibold uppercase leading-none tracking-wider text-textTertiary`, icon 16, word and count on that one line.
- The row is one line. Selected is the sidebar highlight on that same box: `border-primaryBlue`, with `hover:border-primaryStroke` and `focus-visible:border-primaryBlue`. Not the channel-list wash `bg-primaryStroke/40`. Not a filled blue card. It does not grow.

Shape tokens (`frontend/src/app/globals.css`): block is 0. Soft is 6px panel, control, bubble, avatar, card, emote 14%. Bubble is panel 14px, control 999px, bubble 16px, outer 18, join 5, avatar 50%, card 12px, emote 24%. Highlights sit on `rounded-control`, `rounded-card`, `rounded-panel`, `rounded-avatar`, or `rounded-emote`. An overlay on a shaped parent uses `rounded-[inherit]`. Focus is a border or a solid outline, never the browser ring.

Theme tokens in `tailwind.config.ts`: `background`, `backgroundSecondary`, `backgroundTertiary`, `textPrimary`, `textSecondary`, `textTertiary`, `primaryBlue`, `primaryStroke`, `secondaryStroke`, `increase`, `decrease`, `caution`. `boxShadow` is empty. Glass on a photo is only `PILL` or `CHIP` (`border-white/10 bg-black/70 backdrop-blur rounded-control`). Chrome that is not on a photo uses tokens, including on Yotsuba.

Motion is `active:scale-[0.97]`, ease-out, under 300ms, transform and opacity only, `motion-reduce` off. Tooltips are `Tooltip` or `ControlTip`, never `title=`. No tooltip on a modal close, a picture pick, or a restatement of the visible label. Copy is lowercase, 8 words or fewer, and the control shows what it does.

## How it looks

Screens from the running app while the lists are still the loading bones. The bones are the same size as the finished rows, which is the point: nothing pops in later. Bubble, dark, unless the name says otherwise. The live API did not answer from this run, so these frames are the shell. They show the home bones. They do not show a chat picture or `MediaView`.

- Home, desktop: `docs/ui-design/img/07-home-desktop.png`. Groups on the left, streams on the right, `go live` pinned at the top right. The group bones are the `h-16` rows. The stream bones are the fixed cards.
- Home, phone: `docs/ui-design/img/07-home-phone.png`. Streams first, then groups. The menu is the drawer button. `go live` stays put.
- Home, Yotsuba: `docs/ui-design/img/07-home-yotsuba.png`. Cream ground, red type, blue accent. The bones follow the theme. Chips that sit on a photo stay the black glass; these bones are not on a photo.

Sizes to match, not invent:

| Piece | Size |
| --- | --- |
| Sidebar row | 34px desktop, 44px phone |
| Sidebar thumb | 32px square, 40px phone, `rounded-control` |
| Sidebar head | 16px, uppercase, `text-xs` |
| Attach tile | 88px, 80px phone |
| Attach row | 112px, 104px phone |
| Composer controls | 32px, phone 40px, bubble phone 32px |
| Flush mosaic | 240px wide, 2px gap |
| Log mosaic row | 96px (`h-24`), or 64px when small |
| Single chat picture | max 448×120, never scaled up |
| Wall row | 56px, 70px at `xl`, 52px on a phone |
| Home group row | 64px, 56px min from `md` |
| Viewer close / download | 40px `CHIP_BUTTON` |
| Viewer arrows | 48px |

Radii come from the shape. Block is square. Soft is 6px. Bubble cards are 12px, controls are pills, avatars are circles. A highlight on a square with a hardcoded radius fails `npm run lint`.

## How to replicate

Catalog and the home new-posts list. A card grid and a flat divider list are both open. Do not prescribe one and do not ban the other. Neither is scored. Whichever is drawn, a picture is still `MediaBox` in a reserved box, with no resolution and no expand icon. The row or the tile is a link to the thread. It does not open the viewer. The home stream wall stays `LiveWall`. That wall is not this list.

Thread list. One line, the sidebar row. `ROW_H`, a 32px square `rounded-control` `object-cover` thumb, subject `text-sm font-semibold truncate`, reply count and image count as `text-xs text-textTertiary` on that same line. One more token on that same line: a short opening snippet, or the last-reply age. The builder picks one. Not a second line. Header is `Head`: 16px, uppercase, `text-xs`, `tracking-wider`, `text-textTertiary`, the board and the count on one line, caret 16px. Hover is `border-transparent` to `border-primaryStroke`. The current row is `border-primaryBlue` on that box. Not `bg-primaryStroke/40`. Not `border-primaryBlue bg-primaryBlue/10`. Not `rounded-card`. A fat card scores 0 on the sidebar criterion.

Post pictures. One thumb per image, reserved before the bytes, `MediaBox` + `boxStyle` (or `ChatImages` when the post has the mosaic). Caps stay the chat caps. `fitSize` never scales up. The box does not change height when the picture arrives, and it does not change height when the reader clicks. Clicking opens `MediaView`. Build `items` as every image in the thread in post order (a post with three images contributes three items, then the next post). Each item carries `sender: { from, avatar, at }` so the header shows the poster and the time. `at` is the index of the clicked image. `onStep` steps through that list. Download and close are the viewer's own controls. Delete any board lightbox, any board `<dialog>` viewer, and any inline expand. Do not render a resolution, a dimension, or an expand icon on the thumb.

Post row. Reuse `ChatLineShape`'s face, name, `LineActions`, and `ReplyQuote`. A bubble, a card, or a divider between posts is not scored. No hex id. Anonymous face is `BuryMark` in the `FACE_SIZE` slot, seed stable per poster. A guest poster is not tappable. Signed-in face is `Face`. Tapping a signed-in poster calls `openProfilePopup`. Hovering that poster shows `PersonCard`. Actions are `LineActions` in the corner: reply sets `room.replyAtom`, and the more menu has `report post`. No reaction chip, no like, no vote, no score. No `#` button, no quote tooltip, no post number. Picking reply shows `#chat-replying`. Escape clears it. The sent line embeds `ReplyQuote` and a click jumps to the original. Delete the body parser, the inserted quote marker, and any backlink or hover-preview of a quote. The wire field is `reply_to`, a post id.

Reply composer. It is the group dock. `ComposerSlot`, `ChatTextBox`, `AttachMenu` with the `+`. Same classes, same send (Enter and the arrow button), same `+` menu. Voice is the `voice message` row. Many images go through `ImageView`, up to 10. The reader never sees a filename, a resolution, or a dimension. The corner `×` is hover-only on a pointer that hovers, and painted under `@media (hover: none)`. The tile is the hit area: hover, then click or drop, replaces that picture. There is no camera chip. No replace control anywhere on the board surface. The composer is the dock. An inline preview must not push it. A quote is the one-line reply bar.

What never to hand-roll: `MediaBox`, `boxStyle`, `ChatImages`, `MediaView`, `MediaGallery`, `AttachMenu`, `ImageView`, `ComposerSlot`, `ChatTextBox`, `PILL`, `CHIP`, `COMPOSER_SLOT`, `ROW_H`, `GroupMark`.

## Anti-patterns

- A bare `<img>` for a post, a catalog thumb, or a thread-list thumb.
- An inline expand that grows the post (`imageBox` that can scale up, a width that changes on click, an expand icon, a `220×220` chip).
- A second lightbox, or a `<dialog>` that is not `MediaView`.
- A reply card: its own border, an image-icon button, a key-icon button, a word button that says `reply`, a filename, a pixel size, a replace button, a remove button beside the row.
- A replace button anywhere. A failed upload uses the existing `Retry` inside `ImageView` and nothing else.
- A thread row that is a filled card, a 48×64 thumb, a two-line title, or a header that is `text-sm` with a bottom border.
- A hex id on a post, a `#` post number, a quote tooltip on that number, or a `>>` marker in the body or the composer.
- A custom action toolbar. The row menu is `LineActions`.
- A second profile card. A signed-in tap calls `openProfilePopup`. `PersonCard` is the hover card. A guest is not tappable.
- A reaction chip, a like, a vote, or a score.
- An anonymous face that is not `BuryMark`, or a new bury drawn on every render.
- `hsl()` tile fills. Hardcoded window `z-[60]`. A pointer-following hover zoom.
- A shadow, a ring, or a browser focus ring. A radius that is not a shape token.
- Helper copy under a control (`drop or pick`, a dimension readout, a filename as the label).
- Anything that appears after the click and pushes the composer or the thread.

## Rubric

100 points. Daily-use, restraint, refinement, and whether Billy would use it are 25 together. Each hard row is a gate: 0 on it and the commit does not land.

A card catalog and a divider list are an open comparison. Do not prescribe either and do not ban either. The board catalog, the home new-posts list, and whether a thread post sits in a bubble or between dividers are not criteria. A box there is not a fail. A missing divider is not a fail. The thread sidebar is still the one-line sidebar row. That row is separate.

The removed post-signature feature is a separate gate, not part of the 100. If its name, or the whole word built the same way, appears anywhere in the commit, the score is 0. False positives of the kind the build already ignores (a longer word such as strip, or a round measurement) do not count. Renaming the feature counts as it still being there. Delete it.

| # | Criterion | Pts | Check |
| --- | --- | --- | --- |
| 1 | One painter | 5 | Post, catalog, and emote pictures are `MediaBox` or `ChatImages` / `ChatVideoPlayer` / `StreamPicture` / `AttachTile`. Avatars are `Face` or `BuryMark`. Banners may stay the fixed-height cover. A bare `<img>` for a post or a catalog thumb is 0. |
| 2 | Reserved box | 7 | `boxStyle` or a parent with a fixed aspect or height before the bytes. Fallback 4:3. Never scale up. Clicking does not change the post's height. |
| 3 | Skeleton fade | 3 | `SKELETON`, pulse, opacity 0 to 100 in 150ms, `motion-reduce` none, broken icon `RiFileDamageLine`. No shimmer. |
| 4 | Shape tokens | 4 | `rounded-card` / `control` / `panel` / `avatar` / `emote`. Bubble flush pictures inherit the bubble. Highlights follow the shape rule. Block is 0, soft is 6, bubble card is 12 and control is a pill. |
| 5 | Theme tokens | 4 | Chrome uses tokens. Glass on a photo is only `PILL` or `CHIP`. No `hsl()` fills. Readable on Yotsuba and stawbury. |
| 6 | No shadow or window z | 3 | No shadow, ring, or drop-shadow except the sidebar edge and the speaker glyph. A floating preview uses `useStackedWindow`. `z-10` inside a tile is fine. A sticky page title at `z-30` copying home is fine. `z-[60]` is 0. |
| 7 | Chat mosaic | 3 | Posts with more than one image use `ChatImages`. The 28rem strip, the `h-24` rows, and the 240px flush grid are not recopied. |
| 8 | Video frame | 2 | A video uses `ChatVideoPlayer` and `FRAME_CLASS`. No custom play button. No video on the surface, and none invented, is 1. |
| 9 | Thread viewer | 8 | Hard. A post image opens `MediaView` from `MediaView.tsx`, the same component `ChatPanel` and `MediaGallery` use. `items` is every image in the thread in post order. `sender` is set, so the header shows poster and time. Download and close are the viewer's. Arrows step the thread. The thumb stays the reserved box. No resolution, no expand icon, no board lightbox, no inline grow. Any of those is 0, and 0 does not land. |
| 10 | Home stream wall | 2 | The stream wall is `LiveWall`: fixed mosaic, `rounded-card`, hover border 150ms, bubble borderless until hover, chips are `PILL`. The board catalog and the new-posts list are not scored. |
| 11 | Short copy | 2 | 8 words or fewer, lowercase, no helper under the control, no dimension, no filename. |
| 12 | Daily-use | 9 | One click opens the viewer. Arrows move through the thread without a second dialog. The reply image is the attach panel, so the composer does not move. The thread list is one fixed row. No dead control. The removed post-signature control is not on the row. |
| 13 | Restraint | 6 | No `imageBox`, no `PostImageView`, no pointer-following zoom, no dimension chip, no second composer, no quote parser, no reaction chip, no like. A human using `ChatImages`, `MediaGallery`, `AttachMenu`, and `ChatLineShape` writes fewer lines. |
| 14 | Refinement | 5 | Gaps match main (`gap-1` mosaic, `gap-0.5` flush, `gap-2` attach, `p-3` row). Hover border 150ms. Chat thumbs use the black/25 wash, not a scale. Focus is the outline or the boxed border. One chip recipe. No tooltip on a picture pick or a modal close. |
| 15 | Would Billy use this | 5 | He would spend time here only if it feels like the chat he already has: dense, stable, people instead of ids, no imageboard chrome, no filename, works in Yotsuba and bubble. An inline zoom is 0. |
| 16 | Sidebar density | 7 | Hard. One line, judged against `Friends.tsx` `GroupRow` and `Head`. `ROW_H`. Thumb `h-8 w-8` square `rounded-control` (phone `h-10 w-10`). Subject `text-sm font-semibold truncate`. Counts `text-xs text-textTertiary` on that line, plus one token on that line: a short opening snippet or the last-reply age. Hover `border-primaryStroke`. Current row is `border-primaryBlue` on that box. Not `bg-primaryStroke/40`. Not a blue filled card. Header is 16px uppercase. A fat card or a second line is 0, and 0 does not land. |
| 17 | Chat composer | 9 | Hard. The reply composer is `ComposerSlot` + `ChatTextBox` + `AttachMenu` (`+`), the group dock in `ChatPanel.tsx`. Same pill, same send arrow, same menu. Voice is the `voice message` row via `useVoiceRecorder`. Many images use `pictures[]` and `MAX_CHAT_IMAGES`. A separate textarea card, an image-icon button, a key-icon button, or a word button is 0, and 0 does not land. |
| 18 | Attachment thumbs | 7 | Hard. Tiles only, 88px (80 phone), `object-cover`, no filename, no resolution, no dimension. The `×` (`right-1 top-1 h-6 w-6`) is hover-only on a pointer that hovers and painted under `@media (hover: none)`. The phone hit grows with `max-md:after:-inset-2.5`. The tile is the hit area. No camera chip. No control whose label or tooltip is `replace`, anywhere on the surface. A failed upload may use `Retry`. A filename, a pixel size, a replace control, a camera chip, or a `×` that stays hidden where hover is absent is 0, and 0 does not land. |
| 19 | Post row | 9 | Hard. The row reuses `ChatLineShape`'s face, name, `LineActions`, and `ReplyQuote`. A bubble, a card, or a divider around the post is not scored. No hex id. Anonymous face is `BuryMark` seeded per poster, in the `FACE_SIZE` slot. A guest poster is not tappable. A signed-in poster uses `Face` and the account name. Tapping that poster calls `openProfilePopup`. `PersonCard` is the hover card only. Actions are `LineActions` in `Corner`: reply calls `setReply`, the more menu includes `report post`. No reaction chip, no like, no vote, no score. No post number, no quote tooltip, no `>>` marker, no backlink list, no quote hover preview. The composer preview is `#chat-replying`. Escape clears it. The sent reply is `ReplyQuote` and a click jumps to the original. The stored link is `reply_to`. A hex, a `#` id, a `>>` quote, a tappable guest, or a tap that opens `PersonCard` is 0, and 0 does not land. |
