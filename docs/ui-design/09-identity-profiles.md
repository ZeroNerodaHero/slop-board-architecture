# Identity, avatars and profiles

Reviewer 09. The bar is `main` in `frontend/`. A boards commit lands only at 90 or above, and only if both gates pass.

Shots in `docs/ui-design/img/` are this Vite app with mocked `/api` fixtures. The live API did not answer. Faces, bury marks, the check and the badge are the real components.

## How it is built

### A person

- `Face` (`frontend/src/shared-components/Face.tsx`). `version !== null` renders `Avatar`. Otherwise `GeneratedAvatar`. No letter, no hex, no initials.
- `Avatar` (`Avatar.tsx`). `img` from `api.avatarUrl`. Default `mr-3 inline-block h-10 w-10 rounded-avatar border border-primaryStroke object-cover`.
- `GeneratedAvatar` (`GeneratedAvatar.tsx`). Canvas from `paintFace` (`infra/generated-face.ts`), `AVATAR_SIZE` 256 (`avatar-data.ts`). An empty name is a `?` box: `flex h-10 w-10 rounded-avatar border border-primaryStroke bg-backgroundTertiary text-lg font-semibold uppercase text-textTertiary`.
- `PresenceSquare` only (`.cursor/rules/presence.mdc`). The face's parent is `relative`. Corner mark 12px, bubble 14px, `absolute -bottom-1 -right-1 border-2`. Word 10px. Chip 8px. Shape: `soft:rounded-[3px] bubble:rounded-avatar`. Block stays square.
- Name color is `Speaker` in `ChatPanel.tsx` (~185–200). Role tint when `verified` and the role has a color. Else streamer `text-increase`, verified `text-primaryBlue`, anon `text-decrease`. Anon tooltip is `not logged in`. In chat, `useSpeakerPress` opens `openProfilePopup` only when `verified || streamer`. On a board, a guest poster is not tappable for now. A signed-in poster is.
- `Who` (`PersonRow.tsx`). A literal `✓` in `text-increase`. Tooltip `verified`. Aria `has an account`. On the profile tab and the you rail, when this login owns the name: tooltip `logged in: this name is yours`, aria `logged in`.
- Guest pill (`ProfileTab.tsx` ~385). `rounded-control border border-primaryStroke px-1.5 text-xs font-semibold uppercase leading-5 tracking-wider text-textTertiary`. The word is `guest`.
- `OAuthMark`. `RiVerifiedBadgeFill` in `text-primaryBlue`. Tooltip `OAUTH_MARK_WORDS` (`verified: google or discord linked`). Only when `oauth_verified`.
- `chat-paint.ts` `NAME_COLORS` are hex for the stream burn-in only. The page uses tokens.
- `SealedMark` only when `line.sealed && !pending`. `text-increase`, `RiShieldCheckFill` if verified else `RiShieldFill`, size 12, tooltip `private`. An unsealed DM has no shield and no orange.
- There is no tombstone. A gone uploader is the line `by a gone account` (`EmotesSection.tsx`). A bad watch name is the status `bad name` and no headline. An empty name is `?`. A failed profile popup is `could not load {name}.`

### A group

- `GroupMark` (`GroupMark.tsx`). Uploaded icon via `groupImage` (`infra/group-image.ts`, null when `version == null`). Else `BuryMark`.
- `BuryWall` and `BuryMark` (`bury-wall.ts`). Group color, darker diagonal bands, pixel buries from seed `banner:` + name or `icon:` + name. Not letters. Not balloons.
- `groupWords` (`infra/api.ts`). Title, else the slug. Tag is `String(tag).padStart(4, '0')`, so 42 is `#0042`. Rendered `font-normal` in `text-textTertiary` or `text-textSecondary`. Not a chip.
- `Badge` (`Badge.tsx`). `GroupMark` plus an uppercase pill: `px-1 text-xs font-semibold uppercase leading-4 tracking-wider`, background `group.color`, ink `groupInk`. Wrapper `inline-flex overflow-hidden rounded-control`. Hover card is `Tooltip`, `w-[340px]`, banner `h-[104px]`, icon `h-20 w-20 -mt-10 rounded-avatar border-4`.
- A starred group is an amber stroke on the mark: `border-amber-400 outline outline-1 outline-offset-0 outline-amber-400` (`Friends.tsx` `GroupRow`, `GroupsTab.tsx`). Not a star chip. `FavoriteButton` is the control.

### Profile, hover, chat row

- `ProfileLink` goes to `/watch/:name`. With `settings.profilePopup` (default true), a plain click opens `openProfilePopup`.
- `ProfilePopup` is a dialog. On a phone it is a sheet. Face `h-14 w-14 text-2xl`, title `text-xl`, then `Who`, `Word`, badge, followers, bio `line-clamp-3`.
- `PersonCard` is the hover card only: 260px wide, `fixed z-[70]`, face `h-8 w-8`, `rounded-panel border border-primaryStroke bg-backgroundSecondary p-3`. A tap does not open it. A tap on a signed-in poster calls `openProfilePopup`. Do not invent a z-index.
- The header Billy likes is `PageFrame` with `person` (`PageFrame.tsx` ~298, used by `WatchPage.tsx` ~693). Face in `mobileStart` (`h-8 w-8` on a phone, `h-10 w-10` on desktop), name `truncate text-base font-medium leading-tight`, subline `truncate text-xs leading-4 text-textSecondary`, check, badge, oauth, then `TopActions`. `ProfileTab` is the settings editor, not that header.
- `ChatLineShape` is `log`, `blocks`, or `bubbles`. Default style is bubbles. Default shape is bubble (`shape.ts`).
- `FACE_SIZE` (`infra/chat-face.ts`): log `h-4 w-4 text-[9px]`, bubbles `h-6 w-6 text-[11px]`, blocks `h-8 w-8 text-sm`.
- `faceShown`: blocks on the first line of a run; bubbles on the first line that is not mine; log when the line is faced. A run breaks after 5 minutes.
- The `you` chip is only when the line is mine and the style is not bubbles: `rounded-control bg-primaryBlue/15 px-1 text-xs uppercase text-primaryBlue`.
- The row menu is `LineActions` (`ChatLine.tsx` 251). It sits in the `actions` slot of `ChatLine`. Reply is the reply button (`onReply`, `RiReplyLine`, tooltip `reply`). Anything else, including report, is a `LineMenuItem` in that same more menu. Not a second toolbar.
- A reply quote on a sent line is `ReplyQuote` (`ChatLine.tsx` 332). `data-reply-quote`, face `h-4 w-4`, name, `quoteWords`, click jumps (`onJump`). Bubbles use `border-l-2 border-primaryStroke pl-1.5`. The body does not contain a quote mark.
- The composer preview is `#chat-replying` (`ChatPanel.tsx` 1457–1483): `replying to`, the name, `quoteWords` of the whole post, cancel `x`. `room.setReply(line)` sets it. Escape clears it (1561–1565).
- A signed-in poster uses `Face` and their account. A tap calls `openProfilePopup` (`ChatPanel.tsx` `useSpeakerPress`, ~171). Hover, and only hover, is `PersonCard`. A guest poster is a bury face: `buryMarkPal(seed)` and `buryPixels` (`bury-wall.ts`), the same paint `BuryMark` uses, at `FACE_SIZE`, seed stable per poster. A guest poster is not tappable for now. No hex id. No post number. No `ReactionChips`, no like, no score. `LineActions` gets `onReply` and a report item. Do not pass `onReact`.

### Sidebar density

This is the row a thread list has to match. `Friends.tsx`.

- `ROW_H`: `h-[calc(2rem+2px)]` (34px). Phone `h-[calc(2.5rem+4px)]` (44px).
- Mark: `h-8 w-8` (`RAIL_FACE`), phone `h-10 w-10`, `rounded-control border`.
- Row: `gap-2`, `rounded-control border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue`, one line `text-sm font-semibold truncate`. Tag `text-xs text-textTertiary`.
- Head (`Head`, `HEAD_PX` 16): `text-xs font-semibold uppercase leading-none tracking-wider text-textTertiary`. The count sits on that same line.
- The current thread row is that same sidebar box with `border-primaryBlue`. Not a fill. Not `bg-primaryStroke/40`. Not `bg-primaryBlue/10`. The channel list wash (`ServerRoom.tsx` ~1600, `bg-primaryStroke/40`) is a different, shorter row. Do not copy it onto a thread list.

A thread row may add one extra fact (an OP snippet, or how long since the last reply) if it still fits the 34px row. Reply count and image count stay. They are quiet `text-xs text-textTertiary`, on the subject line, not a second stacked row.

### The composer

Group chat already has the composer. `ChatPanel.tsx` footer (~1486) and `FriendChat.tsx` (~1553).

- `ComposerSlot` (`ComposerSlot.tsx`) plus `ChatTextBox` (`ChatTextBox.tsx`) plus `AttachMenu` (`AttachMenu.tsx`).
- Classes from `input.ts`: `PILL`, `COMPOSER_SLOT` (`h-8 w-8 rounded-control border border-primaryStroke`), `IN_PILL`, `FIELD_BUTTON`, `FIELD_BUTTON_SQUARE`.
- The attach control is the `+` (`RiAddLine`, `aria-label="attach"`). The menu rows are `image`, `voice message`, and, when they apply, `mood` and `emotes`. The panel is `useStackedWindow`, `rounded-panel border border-primaryStroke bg-backgroundSecondary`.
- Send is `Button` `#chat-send`, square `h-8 w-8`, `RiArrowUpLine`. Enter sends (`isSendKey`: Enter, not shift, not while composing). A slow mode swaps the icon for the wait, same width.
- Images go through `AttachImages` and `MAX_CHAT_IMAGES` (10, `infra/chat-attach.ts`). Tiles are `ImageView` in `AttachViews.tsx`: `h-[88px] w-[88px]`, phone `h-20 w-20`, `object-cover`, `rounded-card`. No filename. No dimensions. No resolution.
- Remove is the small `x` on the tile (`AttachViews.tsx` `Remove`, `absolute right-1 top-1 h-6 w-6`, tooltip `remove`). It is always painted, not hidden until hover. On a phone the hit target grows (`max-md:after:-inset-2.5`). `PicturePick` is the hover overlay that replaces a picture: hidden until hover on a desktop, and a corner chip that stays visible when the device has no hover (`[@media(hover:none)]:opacity-100`).
- Replacing an image is a hover on the image, not a button. `PicturePick`: overlay `opacity-0`, shown by the parent's hover reveal (`group-hover/...:opacity-100`), camera icon, click or drop while hovered. Phone: the camera chip stays in the corner, `[@media(hover:none)]:opacity-100`. There is no control whose label is `replace` anywhere on a new surface.
- Voice is the `voice message` row in that same `+` menu: `VoiceView`, `useVoiceRecorder`, the memo tile. Not a second button beside send.
- A reply quote is one line above the slot (`#chat-replying`), border-l `border-primaryBlue`, cancel `x`. It is not a second card.

Shot: `09-group-room-desktop.png`. The dock is `+`, placeholder `comment`, square send.

### Post images

Clicking a picture opens `MediaView` (`frontend/src/shared-components/MediaView.tsx`). `ChatImages` in `ChatPanel.tsx` (~301) and `MediaGallery.tsx` already do this. Do not build a lightbox, a second `<dialog>`, or an inline grow.

- Call `MediaView({ items, at, shown, onStep, onClose })` through `createPortal` on `document.body`, the way those two call sites do.
- `items` is every image in the thread, post order. Each item is a `MediaItem` (`infra/media-gallery.ts`): `{ kind: 'picture', id, sender }` with `sender: { from, avatar, at }`. Arrows exist when `items.length > 1` and `onStep` is set. Left and right step through the thread.
- The header is the one `MediaView` already draws: `#chat-media-sender` (`Face` `h-7 w-7`, name, `clock`), download (`#chat-media-download`), close. Do not draw another header.
- The thumb in the post is one fixed box from the first paint (`ChatImages` / `boxStyle` in `infra/picture-size.ts`). The click does not change that box. Layout stability: nothing in the post moves.
- No resolution text on the thumb. No expand icon. No `220×220` badge.

## How it looks

Tokens, not raw colors. Radii are `rounded-control`, `rounded-card`, `rounded-panel`, `rounded-avatar`, `rounded-emote` (`.cursor/rules/shape-highlights.mdc`). Block is square, soft is rounded, bubble (the default) is round. Font is Geist. No `box-shadow` except the one sidebar edge.

| Surface | What you see | Shot |
| --- | --- | --- |
| Home group row | Generated bury face, name, `#0042` in the same line, member chip | `09-home-desktop.png`, `09-home-phone.png` |
| Live card | Face, name, green `✓`, `BUN` pill, bio | `09-home-desktop.png` |
| You rail, logged out | Generated face of the nick, sign up / log in. No check | `09-you-rail-desktop.png`, `09-you-drawer-phone.png` |
| Group room | Bury icon, `bunni #0042`, `BUN` pill, member faces, `+` composer. The channel wash in that shot is the channel list, not the thread-list rule | `09-group-room-desktop.png`, `09-group-room-phone.png` |
| Watch title | Face, badge, `✓`, oauth mark. Player in the shot failed to load; the title row is the evidence | `09-watch-desktop.png`, `09-watch-phone.png` |
| Watch, yotsuba | Same title row on the paper theme. Identity stays the tokens | `09-watch-yotsuba.png` |
| Settings, logged out | Face and `not logged in`. The shot opened appearance, not the profile tab | `09-settings-profile-desktop.png` |
| Groups index, phone | Bury tiles, `#tag`, featured chip | `09-groups-phone.png` |

`09-groups-desktop.png` was a blank capture and is not in this folder.

Yotsuba restyles the tokens. Identity does not grow a second chrome for it.

## How to replicate

Import these. Do not redraw them.

- Person: `Face`, `PresenceSquare`, `Who`, `OAuthMark`, `Badge`, `ProfileLink`, `SealedMark`.
- Group: `GroupMark`, `BuryWall`, `groupWords`, `groupInk`.
- Hover and profile: `PersonCard` on hover, `openProfilePopup` on tap, `Tooltip`. No new z-index. A guest poster has neither.
- Chat row: `ChatLineShape` and `FACE_SIZE`.
- Thread list: `Friends` `ROW_H`, `RAIL_FACE`, `Head`, and the channel selected classes in `ServerRoom.tsx`.
- Reply box: `ComposerSlot`, `ChatTextBox`, `AttachMenu`, `isSendKey`, `Button`. Wire images and voice the way `ChatPanel.tsx` wires `images` and `voice`.
- A picture click: `MediaView` with thread-ordered `items` and `sender`.
- A post row: `ChatLine` with `LineActions` (reply and report, no reactions) and, when it answers another post, `ReplyQuote`. The reply target is the same preview as `#chat-replying`. A signed-in poster is `Face`, and a tap calls `openProfilePopup`. A guest is `BuryMark` and is not tappable for now.
- Boxed rows against divider rows, and a card catalog against a flat list, are an open comparison. Do not score either one. Do not ban either one.

## Anti-patterns

- A hex id, a letter, an initial, or a post number where a person goes. No `#50029`. No tooltip `quote` on a number.
- A `>>` number in the composer or in the post body. Reply is `#chat-replying` and `ReplyQuote`, not a parsed quote mark.
- A custom toolbar of post actions. The menu is `LineActions`. Report is one item in that menu.
- An `hsl()` tile or a `/title/` word where `GroupMark` and `BuryWall` go.
- A thread list row taller than 34px, a 4:3 thumb, a two-line title, or a selected state of `border-primaryBlue bg-primaryBlue/10` on `rounded-card`.
- A reply box that is its own bordered card, a `<textarea>`, an image icon, or a key icon. Send is the square arrow, and Enter sends.
- A filename, a pixel size, or a resolution on an attachment or a post image.
- A replace button. Anywhere. Hover the image (`PicturePick`). Phone uses the corner chip that is already in `PicturePick`.
- One image only, or no voice row, when the `+` menu already does both.
- Clicking a post image grows it in the post, or opens a new lightbox or a new `<dialog>`. It opens `MediaView`. The thumb box does not change size.
- The removed post-signature feature. Any form of it, in code, tests, fixtures, or docs. Gate G1.
- A tombstone, `[deleted]`, greentext, a shield on an ordinary post, a star chip for a starred group, a balloon banner, a box shadow, a browser focus ring, a native `<select>`, a hardcoded window z-index, a sentence of explainer copy, or a like, a vote, a score, or `ReactionChips`.

## Rubric

20 criteria. 100 points. A hard criterion is all or nothing.

Gates sit outside the 100. If a gate fails, the recorded score is 0 and the commit does not land. The tally is still written so the misses are visible.

### Gates

- **G1. Removed post-signature feature.** A case-insensitive whole-word hit for the tokens the guard builds, in any tracked file in the commit. The guard is `frontend/tests/no-post-signature.test.ts`. It fails `npm test` and the frontend CI job. A longer word that only contains those letters, and a hop written as two words after `round`, are not hits. This guide does not spell the tokens.
- **G2. Post image viewer.** A post image grows inline, shows a resolution or an expand icon, or opens anything other than `MediaView`. Score 0.
- **G3. Posters are people, replies are group replies.** Score 0 if any of these are true. A hex id is shown. A post number is shown, or a number button quotes. The composer or the body contains a `>>` number, or a parser splits those out of the text. Reply does not use the `#chat-replying` preview of the whole post, Escape does not clear it, or the sent line does not use `ReplyQuote` with a click that jumps. Actions are a custom toolbar instead of `LineActions`, or the row shows `ReactionChips`, a like, a vote, or a score. A signed-in poster is not `Face`, or a tap on that name does not call `openProfilePopup`. A guest poster is tappable, or is not a bury face from `buryMarkPal` / `buryPixels` at `FACE_SIZE`. `PersonCard` is used as the tap target. Boxes versus dividers, and a card catalog versus a list, are not part of this gate.

### Points

| # | Criterion | Pts | Pass | Verify |
| --- | --- | --- | --- | --- |
| 1 | Face only | 4 | Every person is `Face` or a bury face. No letter, hex, or initial. No post number. | A raw id in the header fails. A `#` plus digits as a control fails. |
| 2 | Generated face and bury | 4 | No uploaded picture means `GeneratedAvatar` or `BuryMark` / `BuryWall`. | Empty `version` still paints a face. Group art is bury, not a letter. |
| 3 | Group mark and tag | 4 | `GroupMark` + `groupWords`. Tag is four digits, `font-normal`, not a chip. | 42 renders `#0042` beside the title. |
| 4 | Presence | 3 | `PresenceSquare` only, on a `relative` face. | No second online dot. Shape tokens match the rule. |
| 5 | Name color | 4 | Role tint, else streamer `text-increase`, verified `text-primaryBlue`, anon `text-decrease`. | Anon is `text-decrease` with tooltip `not logged in`. |
| 6 | Check, oauth, guest | 3 | `Who` check, `OAuthMark` only when linked, guest pill when logged out. | No second check icon. Guest pill classes match `ProfileTab`. |
| 7 | Badge | 3 | `Badge` pill. Mark sizes `xs` / `sm` / `md` from `Badge.tsx`. | Uppercase pill, `rounded-control`, group color. |
| 8 | Profile open | 3 | A signed-in name tap calls `openProfilePopup`. `PersonCard` is hover only. No new z-index. | Tap a signed-in poster: the profile dialog opens. A guest poster does not. Hover still uses `PersonCard`. |
| 9 | Anon vs account | 3 | Guest: bury face, `text-decrease`, not tappable for now, no oauth. Account: `Face`, check, tap opens `openProfilePopup`, oauth only if linked. | A guest row has no click handler on the name. A signed-in row does. |
| 10 | Chat row | 3 | `ChatLine` + `FACE_SIZE` + `LineActions` + `ReplyQuote`. | The menu is the group row menu. A sent reply embeds `ReplyQuote`. A `>>` number in the body fails, and it also fails gate G3. |
| 11 | Shape, shadow, copy, buttons | 3 | Shape tokens, no shadow, copy ≤ 8 words, `Button` for actions. | `npm run lint` shape and shadow scripts. No explainer under a header. |
| 12 | No invented chrome | 3 | No tombstone. Shield only from `SealedMark` on a sealed line. | No gravestone, no `[deleted]`, no shield on an open post. |
| 13 | Sidebar density | 8 | Hard. 0 unless the row matches `Friends`. One line. | Desktop row 34px, thumb 32px square, one `text-sm` line, quiet counts, current row `border-primaryBlue` on that same box. Head 16px uppercase. A taller row, a second line of title, a 64×48 thumb, a blue `rounded-card`, or the channel wash `bg-primaryStroke/40` is 0. |
| 14 | Group composer | 8 | Hard. 0 unless the reply box is the group composer. | `ComposerSlot` + `ChatTextBox` + `AttachMenu` (`+`). Send is the square arrow. Enter sends. A `<textarea>` card, an image icon, or a key icon is 0. |
| 15 | Attachments | 8 | Hard. 0 unless attachments match chat. | Thumbs only (`ImageView` tile). Hover-replace is `PicturePick`. Remove is the corner `x` and it is always visible. Voice and many images come from the `+` menu (`MAX_CHAT_IMAGES`). A filename, a pixel size, a replace button, a single-image cap, or no voice row is 0. |
| 16 | Post image viewer | 10 | Hard. 0 unless a click opens `MediaView`. | `items` is every thread image in order. Header is the sender chip, download, close. Arrows step. The thumb box does not change size. No resolution, no expand icon, no second lightbox, no new `<dialog>`. Inline grow is 0, and it also fails gate G2. |
| 17 | Daily use | 8 | A long thread, a reply, a quote, images, and a jump to another thread are obvious. No dead click, no extra modal, no hunting. | Reply is the dock you already know. Quote does not open a second form. Images open the viewer. The thread list is the slim sidebar. |
| 18 | Restraint | 7 | The surface is main's parts. Penalize a parallel composer, a parallel viewer, a parallel identity, or a feature the chat dock already has. | Fewer new lines than a hand-rolled board. Delete the old path before adding one. |
| 19 | Refinement | 6 | One rhythm: alignment, spacing, hover, focus, no pop-in that shifts the dock or the post. | Opening a control does not push the composer. The thumb does not jump. Focus is a border or a solid outline. |
| 20 | Would Billy use this | 5 | Honest. A surface he has already called too fat, or a bad comment box, or an imageboard expand, is 0. | He uses the group composer and `MediaView` today. A thread that feels like those can score. A thread that feels like a clone cannot. |

Daily use, restraint, refinement, and would-he-use-this are 26 points.

## What a miss looks like

The hated thread list is a 280px panel, header `py-2.5 text-sm`, rows `rounded-card p-1.5`, thumbs `h-12 w-16`, titles `line-clamp-2 text-xs`, counts on a second line, selected `border-primaryBlue bg-primaryBlue/10`. That is criterion 13 at 0.

The hated reply box is a bordered card, a `<textarea>` with placeholder `reply`, an image icon, a key icon, and a text button that says `reply`. With a picture it adds a row: thumb, filename, `1440×960`, a replace icon, a remove icon. That is criteria 14 and 15 at 0.

The hated post image grows in the card and wears a `220×220` badge with an expand icon. The target is the full-page group viewer: sender, time, download, close, arrows through the thread. That is criterion 16 at 0 and gate G2.

The hated poster row is a hex id (`09fc33e1`) and a `#50029` button whose tooltip is `quote`. The hated quote is `>>50039` typed into the box. That is gate G3. The row is a bury face or the account `Face`, the menu is `LineActions`, and the reply is the group preview plus `ReplyQuote`.
