# 01. Layout and app shell

Law for every boards or thread commit. Score with the rubric at the bottom. Under 90 does not land. The gate at the end of the rubric fails the commit even at 100.

Source of truth is `main` at `4f9e266`. `.cursor/rules/*.mdc` beat the critic note where they disagree. The code beats the critic note where the note misstates a merged PR. Critic section 8 (imageboard looks) is inference and is not a layout to copy.

Screenshots: `docs/ui-design/img/01-*.png`, taken 2026-12-15 against `npm run dev` with no API (proxy 502 to 127.0.0.1). The red "api is down" / "http 502" lines are that outage, not chrome. The DM window is specified from code; it only opens for a mutual follow, so it is not pictured.

## How it is built

One app frame. Routes render inside it. A page does not bring its own top bar, its own left rail, or its own width scale.

| Piece | Where |
| --- | --- |
| Frame | `Shell` in `frontend/src/router.tsx` |
| Page column | `<div className="relative min-w-0 flex-1">` around `<Outlet />` |
| Page header and width | `PageFrame` in `frontend/src/shared-components/PageFrame.tsx` |
| Left rail | `UserPanel` in `frontend/src/shared-components/UserPanel.tsx` |
| Rail lists | `Friends` in `frontend/src/shared-components/Friends.tsx` |
| Rail metrics | `INSET`, `RAIL_FACE`, `FACE_COLUMN_W` in `frontend/src/shared-components/FriendsSkeleton.tsx` |
| Phone drawer | `SwipeDrawer` in `frontend/src/shared-components/SwipeDrawer.tsx`, opened by `DrawerOpener` |
| Phone full-height pages | `PHONE_SHELL` in `frontend/src/infra/mobile.ts` (`useIsMobile`, breakpoint `767.98px`) |
| Section titles | `SECTION_TITLE`, `LIVE_LINE`, `OFFLINE_LINE` in `frontend/src/shared-components/section.ts` |
| Cards | `CARD`, `CARD_LINK` in `frontend/src/app/home/cards.ts` |
| Panels | `panelClassName` in `frontend/src/shared-components/Panel.tsx` |
| Buttons | `Button`, `buttonClassName` in `frontend/src/shared-components/Button.tsx` |
| Reply field | `ComposerSlot` in `frontend/src/shared-components/ComposerSlot.tsx`, field `ChatTextBox` in `frontend/src/shared-components/ChatTextBox.tsx` |
| Attach | `AttachMenu` in `frontend/src/shared-components/AttachMenu.tsx`. Thumbs and voice live in `AttachViews.tsx`. Cap `MAX_CHAT_IMAGES` (10) in `frontend/src/infra/chat-attach.ts` |
| Group chat footer | `ChatPanel.tsx` footer `data-dock`, about line 1409. `FriendChat.tsx` uses the same three pieces |
| Picture viewer | `MediaView` in `frontend/src/shared-components/MediaView.tsx`. Opened from `ChatImages` in `ChatPanel.tsx` and from `MediaGallery.tsx` |
| Windows | `useStackedWindow`, `STACK_BASE` 50, `STACK_CEILING` 70 in `frontend/src/infra/window-stack.ts` |
| Update strip | `UpdateBanner` sets `--banner-h` |
| Scroll restore | `useScrollMemory` in `frontend/src/infra/scroll-memory.ts` |
| Shape | `data-shape` via `frontend/src/infra/shape.ts`. Default `bubble` |
| Theme | `PRESETS` in `frontend/src/infra/theme.ts`. Tokens only |
| Type | Geist Variable, body `text-[1.25rem]` in `frontend/src/app/globals.css` |
| Radii | `frontend/tailwind.config.ts` `borderRadius` maps to `--r-*` |

`Shell` is a row: banner, then `UserPanel` plus the page. `panelSideAtom` flips the row. Floating windows (DM, notifications, voice, debug) mount as siblings, not as bars.

`PageFrame` modes, in order:

- Phone (`useIsMobile`): sticky header, `DrawerOpener`, title, `TopActions`. `bleed` drops the page padding. `fill` makes `main` a column that fills `PHONE_SHELL`.
- `person`: profile header. Face, name, subline, actions. `min-h-14`.
- `section`: catalog header. `SectionCrumb` plus `ShellRow`. Used by `/active` (`section="live"`) and `/groups` (`section="offline"`).
- `shell`: home and group rooms. `SHELL` width. Untitled home uses `-mb-16` so the bell and go live sit on the page without taking a row. Titled shell draws the blue bar title and `SHELL_LINE`.
- Default: narrow pages (join, login result, 404). `max-w-[960px]`.

Width variable inside `PageFrame`: `fluid` removes the cap, `shell` is 1600, `wide` is 1360, else 960. `shell` and `section` ignore that variable and use `SHELL`, which is already 1600. `fluid` on a desktop `shell` page does not widen past 1600. `fluid` does remove the cap on phone, on `person`, and on the default header.

Tests that lock this: `frontend/tests/home-headers.test.ts`. Shape highlights: `frontend/scripts/shape-audit.mjs`. Shadows: `frontend/scripts/no-box-shadow.sh`. Window z: `frontend/tests/window-stack.test.ts` (tooltip z equals `STACK_CEILING`).

## How it looks

Dark default (`theme.ts` `DARK`, also `:root` in `globals.css`):

| Token | RGB |
| --- | --- |
| `background` | 15 17 21 |
| `backgroundSecondary` | 24 27 34 |
| `backgroundTertiary` | 32 36 46 |
| `textPrimary` | 242 243 245 |
| `textSecondary` | 154 163 178 |
| `textTertiary` | 110 118 132 |
| `primaryBlue` | 79 139 255 |
| `primaryStroke` | 42 47 58 |
| `secondaryStroke` | 58 64 78 |
| `increase` | 63 185 80 |
| `decrease` | 248 81 73 |

Yotsuba is the same tokens with other numbers (`background` 255 255 238, `textPrimary` 128 0 0, `primaryBlue` 0 0 238). It is a palette. It is not a layout. See `01-groups-yotsuba.png`.

Radii from `globals.css`. Block deletes `data-shape` and every radius is 0. Soft is 6px on panel, control, card, avatar. Bubble (the default): panel 14, control 999, card 12, avatar 50%, bubble 16.

| Shape shot | File |
| --- | --- |
| Bubble groups | `docs/ui-design/img/01-groups-desktop.png` |
| Block groups | `docs/ui-design/img/01-groups-block.png` |
| Soft groups | `docs/ui-design/img/01-groups-soft.png` |

### Page column

`SHELL` = `mx-auto w-full max-w-[1600px] px-6 pb-10 max-md:px-4`.

`SHELL_ROW` = `sticky top-[var(--banner-h,0px)] z-30 flex h-16 items-center gap-4 bg-background py-3`.

Titled shell h1: `border-l-4 border-primaryBlue pl-3 text-[1.75rem] font-semibold leading-tight`. Back is `HomeLink` (`buttonClassName('secondary')`, `px-3 py-1.5 text-sm`, caret 18). No tooltip on that caret.

Section crumb: height 37px, `rounded-control`, `border-primaryStroke`, `bg-backgroundSecondary`. Left segment "home" plus a back arrow, 1px divider, then the page name at `text-xl font-semibold`. Phone hides the word "home" and widens the hit target (`max-md:w-[35px]`, `after:-inset-[5px]`). Press `active:scale-[0.97]`.

`TopActions`: bell, then `go live` (`buttonClassName('primary')`, `px-3 py-1.5 text-sm`, phone `h-11`). Hidden only on `/live`. They do not move between pages.

Untitled home header is `h-16 -mb-16`. It does not push the first section down. Section headings are their own sticky `h-16` pills (`SECTION_TITLE`: `text-xl font-semibold`, 4px bottom border, bubble turns that into a pill with a 8px dot).

Shots: `01-home-desktop.png`, `01-groups-desktop.png`, `01-active-desktop.png`, `01-group-room-desktop.png`, `01-people-desktop.png`.

### Home first screen

`#home-top`: `gap-6`, `md:grid-cols-[3fr_7fr]`, from 1100px `grid-cols-[1fr_2fr]`. Groups carry `md:order-first`, so groups are the left, narrower column and streams are the right, wider column. Phone is one column, streams first, `gap-0`.

`fitRows` (`frontend/src/app/home/fit-rows.ts`): height is the viewport minus `--banner-h`, clamped 520 to 1600. Group rows are at least 56px (`ROW_H`) with a 6px gap, and the leftover is spread so the block ends on the fold. Recently offline stays under that fold. It is not deleted. The critic note that said the strip was removed does not match PR 902 or `HomePage.tsx`.

Group rows: `h-16` on phone, `md:min-h-[56px]`, `rounded-card`, `border-primaryStroke`, hover `border-primaryBlue`, banner washed under the type.

### Left sidebar

Collapsed rail `w-14` (56px), sticky, full height under the banner. Open width `w-[min(300px,calc(100vw-12rem))]`, 100ms width ease-out. Open rail is `z-40` (above page bars at `z-30`, below windows at 50). Left side only: `sidebar-edge-shadow`. That is the one allowed box shadow. Bubble insets the rail 8px and rounds it with `rounded-panel`, fill `backgroundSecondary`.

You-row sits at the bottom on desktop, at the top in the phone drawer. Face `h-8 w-8` (`RAIL_FACE`), phone `h-10 w-10`. Icon buttons `h-6 w-6`, glyph 14, phone hit `h-11 w-11`.

List header (`Head` in `Friends.tsx`): height 16px (`HEAD_PX`), `text-xs font-semibold uppercase leading-none tracking-wider text-textTertiary`, icon 16 in the face column, count on that same line (`groups 3`).

List row (`Row` and `GroupRow`):

- Box: `h-[calc(2rem+2px)]` (34px at the default root), phone `h-[calc(2.5rem+4px)]`. `gap-2`. `rounded-control`. `border border-transparent`. Hover `border-primaryStroke`. Focus `border-primaryBlue`. No fill. No `rounded-card`. No inner padding.
- Mark: `h-8 w-8` square (`rounded-control` on a group). Phone `h-10 w-10`.
- Name: one line, `truncate text-sm font-semibold leading-tight`. A quiet extra (`text-xs text-textTertiary`) sits on that same baseline, as the group tag does.
- Inset on the `<li>`: `pl-[calc(0.75rem-1px)] pr-2` (`INSET.left`).
- There is no selected fill. A current row, when a list needs one, is that same box with `border-primaryBlue`. Not `bg-primaryBlue/10`. Not `bg-primaryStroke/40`. That wash is the group channel list (`ServerRoom.tsx` around line 1600). Billy named the app sidebar, and the subject stays one truncated line.

The group channel list is a different, shorter row (`text-sm leading-7`, no thumb, `bg-primaryStroke/40` when current). Do not copy it for a thread list. Billy named the app sidebar.

Shots: `01-home-sidebar.png` (open rail), `01-home-desktop.png` (collapsed).

### Phone

Header: `min-h-[calc(4rem+var(--safe-top))]`, `border-b border-primaryStroke`, hamburger `h-11 w-11`, title `text-xl font-semibold`. Home with no title shows the section name you have scrolled to (`useCurrentPart`). Bell is not in that bar. Go live is. Section pages put the crumb in the bar. A titled page with no `mobileEnd` puts a home icon beside go live.

Drawer: `SwipeDrawer`, 90% width, `z-50`, dim 0.6, you-row on top, lists under it. `01-home-phone.png`, `01-drawer-phone.png`, `01-groups-phone.png`, `01-group-room-phone.png`.

A room that owns the screen wraps itself in `PHONE_SHELL` (`fixed`, height `100dvh` minus the banner, `--sticky-top:0px`). Group room and watch do this. Watch phone pins the composer to the bottom of that column. `01-profile-phone.png`.

### Profile header

`person` on `PageFrame`. He said he likes this header. Face, name `text-base font-medium`, subline `text-xs leading-4 text-textSecondary`, actions on the right, `TopActions` after them. Desktop chat sits in `chatLayoutClass` (`ChatSlot.tsx`): beside grid, gap 24px, bubble gap 8px. Shot: `01-profile-desktop.png`.

### Other shells

| Surface | Frame | Shot |
| --- | --- | --- |
| People | `wide`, default header, 1360, card grid `minmax(240px,1fr)` gap 12 | `01-people-desktop.png` |
| Settings | `<dialog>` `md:h-[min(680px,calc(100dvh-3rem))] md:w-[min(960px,...)] md:rounded-panel`. Rail `sm:w-56`. Title `border-l-4 text-lg`. Close X has no tooltip. Phone is full viewport, tabs in a strip | `01-settings-desktop.png`, `01-settings-phone.png` |
| DM | `FriendChat`: `useStackedWindow(ref, 'dm')`. Desktop `bottom-6 h-[min(440px,70vh)] w-[min(400px,calc(100vw-3rem))]`, `left-[324px]` or `right-[324px]`. Phone is a sheet | not pictured |
| Group room | `wide fluid shell`. Desktop grid `lg:grid-cols-[176px_minmax(0,1fr)_224px]`, xl channel column 220. Chat height `100dvh - var(--title-row) - var(--banner-h) - 14px`, min 420. Desktop `scroll-snap-type: y mandatory`; the room snaps under the banner | `01-group-room-desktop.png` |

### Z and scroll

- Page sticky bars: `z-30`.
- Update banner and the open rail: `z-40`.
- Windows: `useStackedWindow` only. No `z-*` on the window. Band is 50 up to but not including 70.
- Tooltips and portaled menus: `z-[70]`, locked to `STACK_CEILING` by the test. The rule file still says 60. The test and `window-stack.ts` win. Do not copy 60.
- Modals: `<dialog>` top layer. No z.
- `html` from `md`: `overflow-y: scroll`, `scrollbar-gutter: stable`. `scroll-padding-top` is the title row plus the banner.
- Fill panes (`overflow-y-auto overscroll-contain`) scroll themselves. The page does not scroll under them.
- Phone drawer or sheet open: `html` overflow hidden.

### Motion, focus, type

Press is `active:scale-[0.97]`, killed by `motion-reduce`. Transitions 100ms or 150ms, ease-out `cubic-bezier(0.23,1,0.32,1)`, never ease-in, never over 300ms. Animate color, border, transform, opacity. Hover is a color or a border. Focus on a boxed control is `border-primaryBlue` and `outline-none`. Everywhere else is `outline outline-2 outline-primaryBlue`. No `ring-*`. No `shadow-*` except `.sidebar-edge-shadow` and the video speaker `drop-shadow`.

Body is Geist, 20px, `leading-relaxed`. UI text inside controls is usually `text-sm` (14px) or `text-xs` (12px). Do not invent `text-[11px]`, `text-[15px]`, or `text-[10px]` for page chrome.

## How to replicate

Import `PageFrame`. Pass a mode that already exists. Put actions in `aside`, `titleEnd`, or `mobileEnd`. Do not add a bar above or under the header.

**Board catalog.** Same frame as groups: `<PageFrame wide section="offline" title=… titleId=…>`. Crumb on the left, bell and go live on the right. A new thread is a `Button` `size="sm"` in `aside` or `titleEnd`. Whether each thread is a card or a flat divider row is not decided. Do not score either one. The home mosaic is for live video.

**Thread page.** Same frame as a group room: `<PageFrame wide fluid shell fill>` inside `PHONE_SHELL` on a phone, with `bleed` when the column should run to the edges. Title is the board link plus the subject, the way `ServerRoom` puts the group name and the channel in the shell title. `HomeLink` still goes home. The way back to the board is that title link, not a second toolbar.

The thread list is the app sidebar row. Use the class strings on `Row` / `GroupRow` / `Head` in `Friends.tsx`. See the hard criterion. Desktop: a `panelClassName` column in the room grid's side track (176 / 220), not a new 280px card stack. Phone: the list is a `SwipeDrawer` or the `mobileEnd` control that opens the sheet the room already uses. It is not a text button under the header.

**Post row.** The chat pieces, inside whatever container the open comparison is using. Do not score a box against a divider. The face is `SpeakerFace` size (`FACE_SIZE` in `frontend/src/infra/chat-face.ts`). A signed-in poster uses their account `Face`. A guest uses `BuryMark` (`bury-wall.ts`), seeded with `buryMarkPal(seed)` the way `GroupMark` seeds a mark, and the seed is not shown. A signed-in name or face calls `openProfilePopup` (`Speaker` / `SpeakerFace` in `ChatPanel.tsx`). `PersonCard` is only the hover card. A guest is not tappable. No new card.

Actions are `LineActions` on the hover bar (`data-line-actions`): the reply `BarButton`, and a `menu` item `report`. Do not pass `onReact`. Do not render `ReactionChips`. No like, no vote, no score. Later mod actions go in that menu, the way `lineModItems` does. There is no `#` button, no "quote" tooltip, and no post number on the row.

The picture is a fixed reserved thumb, the way `ChatImages` reserves a box before the file arrives. Click does not change that box. There is no resolution badge and no expand icon.

**Reply.** Same as chat. Reply sets the target (`room.setReply` / `replyAtom`). The composer shows `#chat-replying` ("replying to" plus the post). Escape clears it. The sent reply renders `ReplyQuote` above the text, with `data-reply-to` set to the post id, and a click jumps to that post. The body is not parsed for `>>` and a number. No backlink list. No hover card that exists only to preview a quote.

**Opened picture.** Import `MediaView` from `frontend/src/shared-components/MediaView.tsx` and render it the way `ChatImages` and `MediaGallery` do: `createPortal(<MediaView items at shown onStep onClose />, document.body)`. `items` is every image in the thread, post order, each `{ kind: 'picture', id, sender }` with `sender` `{ from, avatar, at }` so the header is the poster and the time. `at` is the clicked image. `onStep` moves through that list. Do not write a second viewer. Delete `imageBox`, `PostImageView`, and any inline expand. The open viewer is the one in `04b-group-mediaview-reference.png`: dimmed page, picture centered, `#chat-media-sender`, `#chat-media-download`, `#chat-picture-close`, and the prev/next arrows when there is more than one image.

**Composer.** The group chat footer, not a new box. Import `ComposerSlot`, `ChatTextBox`, and `AttachMenu` and pass them the way `ChatPanel` does (`id="chat"`, `PILL`, `COMPOSER_SLOT`, `IN_PILL`, `FIELD_BUTTON`, `FIELD_BUTTON_SQUARE`). The lead control is the `+` (`RiAddLine`, `aria-label="attach"`). The menu rows are the ones `AttachMenu` already builds: image, and voice message. Enter sends (`isSendKey`); Shift+Enter is a newline. The send button is the square `#chat-send`. A quote is the `chat-replying` strip above the pill, not a second field. Pin that footer to the bottom of the fill column the way watch phone pins `ChatPanel`. Nothing is added under the field.

**Pictures and voice on a post.** Same attachment path as chat. Several pictures, up to `MAX_CHAT_IMAGES`, through `AttachImages`. A voice note through `AttachVoice` and `VoiceView`. What the person sees is the thumbnail row in `ImageView`: `AttachTile`, 88px square (80px on a phone), `object-cover`. No filename, no pixel size, no resolution. There is no replace button anywhere on the page. Hovering a thumbnail replaces that one image (click or drop while hovered). Remove is `Remove` in `AttachViews.tsx`: always painted, `absolute right-1 top-1 h-6 w-6`, close glyph 14, class `TILE_ICON`. It is not hidden until hover. The phone hit grows from `TILE_ICON`'s `max-md:after:-inset-2.5`. Tapping the thumbnail is how a phone replaces it, the same idea as `#profile-avatar-open`. A failed send opens `ConfirmDialog`, not a line.

**Empty.** Centered remix icon plus one line of 8 words or fewer. `ConfirmDialog` already centers. No "be the first" sentence.

## What must never be added

- A second top bar, a breadcrumb under `PageFrame`, a sticky app bar, or a title row that repeats the shell title.
- A new left rail. `UserPanel` is the rail. A thread list is an in-page column that looks like the rail's rows.
- A new width (`max-w-4xl`, `max-w-3xl`, `max-w-prose`, an arbitrary `max-w-[…]`).
- A new `PageFrame` prop that locks the document (`fit`, `h-dvh`, `overflow-hidden` on `main`). Home already fills the first screen by measuring rows.
- Hiding go live, moving the bell, or replacing home's two columns. Boards get routes (`/board/…`). They do not take the home grid, the streams column, or the below-fold list.
- A `z-` class on a window. Stack it with `useStackedWindow`. Tooltips and portaled menus use `z-[70]`, which is `STACK_CEILING`. That number is allowed on those, and on nothing else.
- Hardcoded colors (`hsl(…)`, `bg-black/75`, `text-white`, `border-white/…`) on chrome. Over a photo, the live-card pill in `live-cards.tsx` is the one existing dark chip. Do not spread it onto rows that sit on `background`.
- Inline error text, a toast, a helper under a field, a card that exists only to say a minor state ("comments closed", "draft").
- A control that shows the same action twice (a back caret in the shell and another back under it).
- A replace button, anywhere. Not on an image, not in a menu, not as a tooltip. Hover or drop replaces. A phone taps the picture.
- An inline expand on a post image, a resolution badge, an expand icon, or a second lightbox. The only viewer is `MediaView`.
- A hex poster id, a post number, a `#` quote button, or a `>>` quote in the body. Posters are people. Replies are chat replies.
- A reaction chip, a like, a vote, or a score.
- A rule that the catalog or a post must be a card, or must be a divider row. That comparison is still open.
- The removed post-signature feature. Do not add it. Do not name it. A commit that contains it fails the gate.

## Anti-patterns already in the boards tree

`origin/boards-v4` at `2afde117` puts the surfaces in `frontend-proto/`, not in `frontend/`. `PageFrame` there adds `fit`. Home is rewritten. These are the layout misses:

- Home (`frontend-proto/src/app/home/HomePage.tsx`, `boards-feed.tsx`) replaces streams and groups with a board tile grid, a post feed, a news column, and a blog column. `fit` locks `main` to `h-dvh` and `overflow-hidden`. Go live is removed when the path is `/`. A fixed "boards mock" chip sits at `bottom-2 right-2 z-30`.
- Board tiles are `aspect-square` with an `hsl()` fill. That ignores every theme, including Yotsuba.
- `BoardPage.tsx` is a card grid (`grid-cols-2` up to 5) plus a dashed "new thread" tile (`min-h-[220px]`) in the first cell. The grid versus a divider list is not a miss. The dashed tile, the `hsl()` fills, the `bg-black/75 text-white` chips, and the `scale-[1.02]` hover are.
- `ThreadPage.tsx` prints `post.anon` (a hex id, `05a-hex-userid.png`) and a `#id` button whose tooltip is "quote" (`05b-quote-button.png`). `PostBody` splits the text on `>>` plus a number and turns it into a link (`05c-greater-than-quote.png`). `ReplyComposer` inserts that same token into the field. There is no `BuryMark`, no `openProfilePopup`, no `LineActions`, no `#chat-replying`, and no `ReplyQuote`.
- `ThreadPage.tsx` uses the shell title, then adds another row: a back link, a "threads" button, counts, and a watch button. The reading column is `max-w-4xl`. Posts are `rounded-card` with `gap-3` and `p-4`. Body copy is `text-[15px]`. `scroll-mt-24` ignores `--title-row`.
- `ThreadSidebar.tsx` is the fat list Billy rejected. Rows are `rounded-card` with `p-1.5`, a `h-12 w-16` thumb, a two-line subject (`line-clamp-2`), and counts on a second line. The current row is `border-primaryBlue bg-primaryBlue/10`. The header is `px-3 py-2.5 text-sm font-semibold` with a bottom border. Phone hides that list and opens `ThreadListSheet` from the extra row. Shot of what he hates: the feedback image he attached (tall thumbs, blue selected card, counts underneath).
- `PostImageView` in `compose.tsx` grows the picture in place (`imageBox`, 560×380 or 340×240, then 960×720) and paints a pixel-size badge plus an expand icon. That is `04a-thread-image-inline.png`. Click should open `MediaView`, as in `04b-group-mediaview-reference.png`.
- `ReplyComposer` in `compose.tsx` is a separate textarea card: an image button, a key button, and a send pill. Attaching a picture inserts a row above the field with the filename, the pixel size, a replace button, and a remove button. That is the reply he rejected (`03a-reply-box.png`, `03b-reply-box-with-image.png`, `03c-image-attachment-row.png`). The new-thread dialog repeats it, and it is its own `<dialog>` instead of `ConfirmDialog`. A hover preview in the feed is `fixed z-[60]`.
- The removed post-signature feature is in `compose.tsx`, `ThreadPage.tsx`, `store.ts`, and `frontend-proto/tests/boards-v4.test.ts`.

Critic section 8 is inference. The thread list beside a thread still follows the app sidebar (decision 01). A `>>` quote is still out (decision 05). Whether a catalog or a post is a card or a divider row is open, so neither is a fail. Paint stays on the tokens so Yotsuba and paper work without a special case.

## Rubric

100 points. Each item is pass/fail per check. Partial credit is allowed only where the item says so. A thread list that is fatter than the sidebar row scores 0 on item 15, not a partial.

Landing needs four things: 90 or more on this rubric, 8/8 on item 18, 10/10 on item 19, and a pass on the signature gate.

1. **One shell (3).** The page is a child of `Shell` and its root is `PageFrame`. No second `main`, no hand-rolled sticky app header, no `fit` / `h-dvh` / `overflow-hidden` on the page column. Check: the route is in `router.tsx` under `Shell`, and the page file imports `PageFrame` and does not style `main` itself.
2. **No second bar (4).** Nothing sticky or full-width sits above or below the `PageFrame` header. Bell and go live render on every page except `/live`, in `TopActions`, same place. Home is not a special case. Check: one `header` from `PageFrame`; `#go-live` present; no extra `flex` row of back / counts / buttons under it.
3. **Variant and width (3).** Catalog uses `section`. A thread or room uses `wide fluid shell` (and `fill` when the composer is pinned). A profile uses `person`. A short form uses the default 960. No other `max-w-*`. Check: the `PageFrame` props, then grep the new files for `max-w-`.
4. **Header chrome (2).** Titled shell h1 is the blue bar at `text-[1.75rem]`. Section pages use `SectionCrumb` at 37px / `text-xl`. Back is `HomeLink` or the crumb, with no tooltip. Check against `PageFrame.tsx` and `01-group-room-desktop.png` / `01-groups-desktop.png`.
5. **App rail and page columns (4).** `UserPanel` is unchanged. An in-page column uses `panelClassName` and the room grid tracks (176 / 220 and 224 / 56) or a single reading column inside `SHELL`. It does not invent a width. Check: diff does not edit `UserPanel.tsx` unless the task is the rail; new columns use those tracks.
6. **Phone frame (4).** Under 768px the rail is the drawer, not a collapsed `w-14`. A fill page uses `PHONE_SHELL`, `bleed`, and `mobileEnd` for the one extra action. Hits are at least 44px (`h-11`). Check at 390px: `01-home-phone.png`, `01-groups-phone.png`, `01-profile-phone.png`.
7. **Spacing, radii, type (3).** Gaps and padding are the existing steps (4, 8, 12, 16, 24). Radii are `rounded-control`, `rounded-card`, `rounded-panel`, `rounded-avatar`, or `rounded-[inherit]`. Type is `text-xs`, `text-sm`, `text-base`, `text-xl`, or the shell's `text-[1.75rem]`. No `text-[11px]` / `text-[15px]` / `text-[10px]`. Check: grep, and the shape audit.
8. **Z-index and scroll (3).** Sticky page chrome is `z-30` and uses `top-[var(--banner-h)]` or `--page-top`. A window has no `z-` class. It uses `useStackedWindow`. Tooltips and portaled menus may use `z-[70]` because that is `STACK_CEILING`. No other `z-[`. Scroll-margin uses `--title-row` or `--page-top`, not a raw `scroll-mt-24`. A fill room scrolls inside the pane. The document scrolls everywhere else. Check: a window in the diff has no `z-` class, and `scroll-mt` is not a raw offset.
9. **Layout stability (3).** Nothing inserted after render pushes the header, the list, or the composer. Pictures sit in a fixed box before they load and keep that box. Errors and confirms are `ConfirmDialog`. No toast, no helper line under a field. Skeletons match the final row height. Check: load the page, expand a picture, fail a send, and confirm the composer and the rows did not move.
10. **Tokens, shapes, themes (3).** Colors are tokens. The page is right in block, soft, and bubble, and in dark, paper, and Yotsuba, with no `hsl()`, hex, or `white` / `black` chrome. Check: set `settings.shape` and `settings.theme` to `{kind:'preset', name:'yotsuba'}` and look. `01-groups-yotsuba.png` is the shell done right.
11. **Daily-use UX (12).** Six checks, 2 each. Zero on a check that needs a hunt, a dead control, or an extra modal.
    - A long thread can be read without the page jumping when pictures load or open.
    - Reply stays on screen while you read (pinned in the fill column). Nothing below the field pushes it.
    - Reply is the chat reply: one reply control, `#chat-replying` shows the post, Escape clears it. A `#` button or a `>>` token is 0.
    - A picture opens in `MediaView` and steps to the next without resizing the row.
    - The next thread and the board are one click from a list that is already on screen on desktop, and from the phone header or drawer, not from a button you scroll to find.
    - Back and go live do the thing the rest of the app does. Back in the shell goes home. The board link in the title goes to the board. Go live is where it always is.
12. **Restraint (5).** The new UI is `PageFrame` plus rows, a `panelClassName` column, and the chat footer. No feed, news, blog, mock chip, pause button, or second dialog system. A reviewer can point at a main file for every block. Fail if a human using those pieces would need noticeably fewer lines. `compose.tsx` at 575 lines and a rewritten `HomePage` fail this.
13. **Refinement (4).** One rhythm. Rows share a height. Header, list, and composer line up to the same inset. Hover and focus match `Button` and the sidebar (border, 100ms, ease-out, press `scale-[0.97]`). No second type size, no photo zoom on hover, no chip that restates a visible word. Check beside `01-groups-desktop.png` and the open rail.
14. **Would Billy use this (7).** Score 7 only if he would leave this page open every day: fast to read, fast to reply, nothing in the way. A card catalog is not, by itself, a reason for 0. Score 0 if the thread list is the fat one he rejected, or the home is no longer his home. His words on the current thread UI: lazy, sloppy, over-built, not something he wants to use. That is a 0 or a 1, not a 5.
15. **Thread list is a sidebar row (10, hard).** Judged against `Friends.tsx` `Row`, `GroupRow`, and `Head`, not against the channel list and not against the boards-v4 sidebar. If the row is a card, the thumb is larger than 32px on either side, or the row is taller than `ROW_H`, this whole item is 0.
    - Row box is `ROW_H` (`h-[calc(2rem+2px)]`, phone `h-[calc(2.5rem+4px)]`), `gap-2`, `rounded-control`, `border border-transparent`, hover `border-primaryStroke`, focus `border-primaryBlue`. No `rounded-card`, no inner padding. (3)
    - Thumb is `h-8 w-8` (`max-md:h-10 max-md:w-10`), `rounded-control`. (2)
    - One line only: subject `truncate text-sm font-semibold`. Counts stay, as `text-xs tabular-nums text-textTertiary` on that line. One extra fact (a short opening snippet or the last reply's age) may sit on that same baseline, `text-xs text-textTertiary`, truncated. A second line, including `line-clamp-2`, zeros this chunk. (2)
    - Current row is `border-primaryBlue` on that same box. Not `bg-primaryBlue/10`. Not `bg-primaryStroke/40`. The channel list is the wrong highlight. (1)
    - Header matches `Head`: 16px tall, `text-xs font-semibold uppercase tracking-wider text-textTertiary`, count on that line, `INSET.left`. (2)

    Visual check: put the open rail (`01-home-sidebar.png`) beside the thread list. Row height, thumb, and type should match. The feedback shot of `/music/` does not.

16. **Reply composer is the group chat composer (6, hard).** Reply and new thread both. Judged against the `data-dock` footer in `ChatPanel.tsx` (the same pieces in `FriendChat.tsx`). If the field is a separate textarea card, or the file does not render `ComposerSlot`, `ChatTextBox`, and `AttachMenu`, this whole item is 0.
    - Those three components are imported and rendered. A pasted copy of their markup is 0 on this chunk. (3)
    - Same pill: `PILL`, `COMPOSER_SLOT`, `IN_PILL`, `FIELD_BUTTON`, `FIELD_BUTTON_SQUARE`. The lead control is `+` (`RiAddLine`, `aria-label="attach"`), not a picture icon and not a key icon. Send is the square button. Enter sends through `isSendKey`. A quote is the `chat-replying` strip. (2)
    - The `+` menu is `AttachMenu`'s own rows. Image and voice message are in it. Mood and emotes only when `AttachMenu` would already show them. (1)

    Visual check: the footer matches a group chat box. It does not match `03a-reply-box.png`.

17. **Attachments are thumbnails, and there is no replace button (6, hard).** If a picture row shows a filename, a pixel size, or a resolution, or if any control is a replace button (visible text, tooltip, or `aria-label`), this whole item is 0. That ban is the whole diff, not just the composer.
    - Several pictures, capped at `MAX_CHAT_IMAGES`, through `AttachImages`. Each one is an `AttachTile` thumb (88px, 80px on a phone, `object-cover`) inside `ImageView`. No text beside it. (2)
    - A voice note is `AttachVoice` and `VoiceView`, the same recorder chat uses. Not a new mic button on the pill. (2)
    - Hovering a thumb replaces that image, by click or by drop. Remove is the existing `Remove`: always painted, top right, `h-6 w-6`. Do not hide it until hover. The phone hit is the `max-md:after:-inset-2.5` already on `TILE_ICON`. A tap on the thumb replaces it, as `#profile-avatar-open` does. (2)

    Visual check: an attached picture looks like a chat thumb, not like `03b-reply-box-with-image.png` or `03c-image-attachment-row.png`.

18. **A post image opens the group chat viewer (8, hard).** Judged against `MediaView` as `ChatImages` and `MediaGallery` open it, and against `04b-group-mediaview-reference.png`. If a click grows the picture in the post, or the viewer is anything other than that `MediaView`, this whole item is 0. Under 8/8 the commit does not land.
    - The page imports `MediaView` from `frontend/src/shared-components/MediaView.tsx` and renders `MediaView({ items, at, shown, onStep, onClose })`. No copied viewer, no second `<dialog>` lightbox, no `imageBox` / expand state. (3)
    - `items` is every image in the thread in post order. `at` is the one that was clicked. `onStep` steps through that list. Each item has `sender` (`from`, `avatar`, `at`) so `#chat-media-sender` shows the poster and the time. Download is `#chat-media-download`. Close is `#chat-picture-close`. Prev and next are `#chat-picture-prev` and `#chat-picture-next`. (3)
    - The thumb in the post is one reserved box, the way `ChatImages` reserves one, and it is the same box after the click. No resolution badge, no expand icon, no pixel size. (2)

    Visual check: the open viewer matches `04b-group-mediaview-reference.png`. The post matches neither the grown image nor the `220×220` badge in `04a-thread-image-inline.png`.

19. **Posters are people and replies are chat replies (10, hard).** Judged against `ChatLine` / `LineActions` / `ReplyQuote` and against `05a-hex-userid.png`, `05b-quote-button.png`, and `05c-greater-than-quote.png`. If a hex id, a post number, or a `>>` quote is shown, this whole item is 0. Under 10/10 the commit does not land.
    - No hex id in the post. A guest face is `BuryMark`, seeded with `buryMarkPal` per poster, at `FACE_SIZE`. A signed-in poster uses that account's `Face`. The seed is not printed. (3)
    - A signed-in name or face calls `openProfilePopup`. A guest is not a control. `PersonCard` is the hover card only. No new profile card. (2)
    - The row uses `LineActions` on `data-line-actions`. Reply is the reply `BarButton`. Report is a `menu` item labeled `report`. Later mod actions join that menu. No `#` control, no "quote" tooltip, no `ReactionChips`, no like, no vote, no score. (2)
    - Reply sets the target the way `room.setReply` does. `#chat-replying` previews the post. Escape clears it. The sent reply is `ReplyQuote` with `data-reply-to` set to the post id, and a click jumps to it. `PostBody`'s `>>` split, the token inserted into the composer, and any quote-only hover preview are gone. (3)

    Visual check: the face, the name, the menu, and the quote match chat. A box versus a divider is not part of this item. It does not look like `05a`, `05b`, or `05c`.

### Gate

The removed post-signature feature is forbidden. Any boards commit that contains it, under any name, in code, tests, mocks, or docs, scores 0 and does not land. Do not reintroduce it. Do not write its old name in new files. This is not one of the 100 points. It wipes the score.
