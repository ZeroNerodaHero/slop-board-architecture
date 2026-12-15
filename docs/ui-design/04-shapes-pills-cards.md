# 04 — Shapes, Pills, and Cards

Design spec and audit rubric for radii, shapes, pills, cards/tiles/panels, borders-over-shadows, buttons, icons, sidebar density, and daily-use refinement on `main`.

> Precedence: `.cursor/rules/*.mdc` and `main` code/tests override everything. Section-8 imageboard assumptions carry lower weight than verified `main` patterns.

---

## 1. How It Is Built

### Shape & Radius System
- **Tokens**: `frontend/tailwind.config.ts:11-24` replaces Tailwind's default `borderRadius` scale (`rounded-sm/md/lg/xl/2xl/full` emit **nothing**) and empties `boxShadow: {}`.
- **CSS variables**: `frontend/src/app/globals.css:29-65` defines `--r-panel`, `--r-control`, `--r-card`, `--r-avatar`, `--r-emote`, `--r-cell`, `--r-bubble`, `--r-bubble-outer`, `--r-bubble-join` on `:root` (`block`), `:root[data-shape='soft']`, and `:root[data-shape='bubble']`.
- **Tailwind variants**: `frontend/tailwind.config.ts:100-106` registers `soft:`, `bubble:`, and `beside:`. `future.hoverOnlyWhenSupported: true` (`tailwind.config.ts:8-10`) gates all `hover:` rules behind `@media (hover: hover)`.
- **State & boot**: `frontend/src/infra/shape.ts` (`SHAPES = ['block', 'soft', 'bubble']`, `DEFAULT_SHAPE = 'bubble'`), `frontend/src/boot/theme.js` (pre-paint `data-shape` + `settings.themeVars`), `frontend/src/infra/atoms/settings-atoms.ts:270-374`.
- **Class merging**: `frontend/src/utils/cn.ts` extends `tailwind-merge` with `radius: ['panel', 'control', 'bubble', 'avatar', 'card', 'emote']` and preserves bare `outline` alongside `outline-1`/`outline-2`.
- **Bubble icon sizing CSS rule**: `frontend/src/app/globals.css:67-71` forces `18px` SVGs inside icon-only `:is(button, a).rounded-control[aria-label]` in `bubble` shape unless opted out with `data-icon14` (e.g., `h-6 w-6` actions in `UserPanel.tsx:82,139`).

### Automated Guards (Fail `npm run lint` & `npm run build`)
- `frontend/scripts/shape-audit.mjs` (tested by `frontend/tests/shape-highlights.test.ts`): AST-scans all `.tsx` for (1) hover/focus/selected bg/border/outline highlights missing a shape token, (2) hardcoded radii (`rounded-none`, `rounded-[Npx]`) on highlighted elements, (3) `outline-*` color/width without bare `outline`. Only elements in its `SQUARE` table may stay unrounded.
- `frontend/scripts/no-box-shadow.sh`: rejects `shadow-*`, `box-shadow:`, `boxShadow:`. Only allowed `box-shadow`: `.sidebar-edge-shadow` (`globals.css:238`, left `#user-panel` only). Only allowed `drop-shadow`: video overlay glyphs (`VideoControls.tsx:136`).
- `frontend/scripts/no-native-select.sh`: forbids `<select>`, `<option>`, `<optgroup>`, `<datalist>`.
- Invariant tests: `tests/shape.test.ts`, `tests/shape-highlights.test.ts`, `tests/close-no-tooltip.test.ts`, `tests/modal-centering.test.ts`, `tests/modal-hero-icons.test.ts`, `tests/select-look.test.ts`, `tests/player-pills.test.ts`, `tests/home-headers.test.ts`, `tests/group-card.test.ts`, `tests/starred-groups.test.ts`, `tests/status-bubble.test.ts`, `tests/window-stack.test.ts`.

### Core Primitives & Constants
| Layer | File & Export | Role |
|---|---|---|
| Buttons | `shared-components/Button.tsx` (`Button`, `buttonClassName`, `PRESS`) | 6 variants, 2 sizes, `rounded-control`, `active:scale-[0.97]` |
| Follow / Star | `shared-components/FollowButton.tsx`, `FavoriteButton.tsx` | Zero-width-shift follow toggle; amber star button |
| Pickers / Menus | `shared-components/Select.tsx`, `Segmented.tsx`, `MenuButton.tsx`, `Switch.tsx`, `LabeledSwitch.tsx` | Site-drawn dropdown (`LIST` `rounded-card`, `OPTION` `rounded-control`), sliding segmented bar, portaled menu (`rounded-panel`, `soft:px-1 bubble:px-1`) |
| Tooltips | `shared-components/Tooltip.tsx` (`TIP_CARD`) | Portaled `rounded-card border border-primaryStroke bg-backgroundSecondary`; never native `title=` |
| Panels | `shared-components/Panel.tsx` (`panelClassName`) | `rounded-panel border border-primaryStroke bg-backgroundSecondary` |
| Cards | `app/home/cards.ts` (`CARD`, `CARD_LINK`), `app/home/live-cards.tsx` (`Card`, `PILL`, `LiveBadge`, `ViewersPill`), `app/explore/GroupSquare.tsx` (`GROUP_SQUARE_BOX`) | Surface cards, stream tiles, dark-glass media pills, square banner tiles |
| Headings / Crumbs | `shared-components/section.ts` (`SECTION_TITLE`, `LIVE_LINE`, `OFFLINE_LINE`), `shared-components/PageFrame.tsx` (`SectionCrumb`, `CRUMB`) | Bottom-bar headings that morph into pills in `bubble`; segmented `home \| page` pill |
| Inputs / Composer | `shared-components/input.ts` (`INPUT`, `PILL`, `IN_PILL`, `COMPOSER_SLOT`), `SearchInput.tsx` (`SEARCH_BOX`), `ComposerSlot.tsx`, `ChatTextBox.tsx`, `AttachMenu.tsx`, `AttachViews.tsx` (`ImageView`, `VoiceView`, `AttachTile`, `Remove`, `TILE_ICON`), `PicturePick.tsx` | Single-line `rounded-control` inputs; fused bubble composer pill (`[data-multi]` -> `rounded-card`); `+` attach menu with multi-image thumbnail strip (`88×88px` `rounded-card`). On a board tile the `h-6 w-6` `×` is hover-only and painted under `@media (hover: none)`, and the tile is the replace hit area with no camera chip. Voice recorder stays. |
| Sidebar Rows | `shared-components/UserPanel.tsx`, `shared-components/Friends.tsx` (`Row`, `GroupRow`, `Head`, `ROW_H`), `shared-components/FriendsSkeleton.tsx` (`RAIL_FACE`, `INSET`, `MIN_GAP`) | Slim one-line 34px desktop rows (`44px` phone), 32px thumbs, 16px uppercase headers, border-only hover/current highlight |
| Modals / Sheets | `shared-components/ConfirmDialog.tsx`, `NoticeDialog.tsx`, `MobileSheet.tsx` (`MODAL_BODY`, `SHEET_DIALOG`, `PAGE_DIALOG`), `user-modal/parts.tsx` (`OptionCard`, `Section`) | Centered desktop body; hero-centered + bottom-pinned actions on phone sheets |
| Media Viewer | `shared-components/MediaGallery.tsx`, `shared-components/MediaView.tsx` | Fullscreen `<dialog>` gallery with prev/next step, keyboard nav, download, no custom lightbox needed |
| Chat Rows & Replies | `shared-components/ChatLine.tsx` (`LineActions`, `BAR_BUTTON`, `ReplyQuote`, `data-reply-quote`), `shared-components/ChatPanel.tsx` (`#chat-replying`, `useSpeakerPress`, `room.replyAtom`), `infra/atoms/profile-popup-atoms.ts` (`openProfilePopup`), `shared-components/ProfileLink.tsx`, `shared-components/PersonCard.tsx`, `shared-components/bury-wall.ts` (`BuryMark`, `buryMarkPal`) | Seeded `BuryMark` avatars for guests (not tappable), signed-in poster tap -> `openProfilePopup` (hover -> `PersonCard` only), row `MenuButton` (`reply`, `report post`, zero reactions), `#chat-replying` bar (Esc clears), embedded `ReplyQuote` with jump-to-original |
| Badges / Counts | `shared-components/Badge.tsx`, `FlagChip.tsx`, `UnreadBadge.tsx`, `PresenceSquare.tsx`, `Face.tsx`, `GroupMark.tsx` | Group tag pill, small bordered status chip, tabular count pill, avatars (never reaction chips or likes on boards) |
| Icons | `@remixicon/react` + per-module Vite plugin (`frontend/vite.config.mts:52-105`) | Exclusively RemixIcon (`Ri*Line` default, `Ri*Fill` active) |

---

## 2. How It Looks

### Radii Across the 3 Shapes (`globals.css:29-65`)
| Token | `block` | `soft` | `bubble` (default) | Use |
|---|---|---|---|---|
| `rounded-control` | `0px` | `6px` | `999px` | Buttons, pills, inputs, search boxes, switches, chips, menu/select rows, sidebar rows, channel rows, count badges |
| `rounded-card` | `0px` | `6px` | `12px` | Cards, stream/group tiles, embeds, option cards, `Select` list, `Tooltip`, multi-line composer, dashed empty boxes, compact listboxes |
| `rounded-panel` | `0px` | `6px` | `14px` | Modals (`md:rounded-panel`, phones `max-md:rounded-t-panel`), floating windows, `Panel`, `MenuButton` panel, sidebar rail (`#user-panel`), room rails |
| `rounded-avatar` | `0px` | `6px` | `50%` | `Face`, `GeneratedAvatar`, circular `GroupMark`, live dots |
| `rounded-emote` | `0px` | `14%` | `24%` | Custom emote images |
| `rounded-cell` | `0px` | `22%` | `50%` | Grid cells, role dots |
| `rounded-bubble` / `outer` / `join` | `0px` | `6px` / `6px` / `2px` | `16px` / `18px` / `5px` | Chat message bubbles and fused runs (`ChatLine.tsx`, `infra/bubble-run.ts`) |
| `rounded-[inherit]` | inherits | inherits | inherits | Overlays, scrims, skeletons, progress fills inside a shaped parent |

![Home in bubble shape (dark)](img/04-home-bubble-dark.png)
![Home in block shape (dark)](img/04-home-block-dark.png)
![Home in soft shape (dark)](img/04-home-soft-dark.png)

### Elevation via 1px Borders (Zero Shadows, Zero Rings)
- **Surface steps** (`infra/theme.ts`, 10 presets: `dark`, `light`, `paper`, `midnight`, `latte`, `frappe`, `macchiato`, `mocha`, `yotsuba`, `stawbury`; retired `bsod` -> `mocha`):
  - Canvas: `bg-background`
  - Raised surface (cards, panels, modals, secondary buttons): `bg-backgroundSecondary` + `border border-primaryStroke`
  - Interactive lift / active tab / pill / hover fill / skeleton bone: `bg-backgroundTertiary` + `border-secondaryStroke`
- **Bubble borderless surface rule**: Cards (`CARD`), `GroupRow`, `FeaturedGroup`, `MosaicTile`, `CRUMB`, `#user-panel`, and `ServerRoom` channel nav drop outer strokes in bubble via `bubble:border-transparent`, relying on surface step contrast and restoring `hover:border-primaryBlue` or `bubble:hover:bg-backgroundTertiary`.
- **Focus rules** (`.cursor/rules/shape-highlights.mdc`):
  - Boxed controls (inputs, bordered buttons, sidebar rows): `border border-transparent focus-visible:border-primaryBlue focus-visible:outline-none` (or `border-primaryStroke` -> `focus-visible:border-primaryBlue`).
  - Other focusables (`Button size="sm"`, links): `focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue` (always with bare `outline`).
- **Starred emphasis** (`Friends.tsx:464`, `GroupsTab.tsx:118`): `border-amber-400 outline outline-1 outline-offset-0 outline-amber-400` — never a star chip badge.
- **No `box-shadow`, `shadow-*`, `drop-shadow` (except `VideoControls.tsx:136`), or `ring-*`**.

![Settings appearance tab in yotsuba theme](img/04-settings-yotsuba-bubble.png)

### Buttons (`shared-components/Button.tsx`)
- **Base**: `inline-flex items-center justify-center rounded-control border font-semibold transition-[color,background-color,border-color,transform] duration-100 active:scale-[0.97] motion-reduce:active:scale-100`.
- **Variants**:
  - `primary`: `bg-primaryBlue border-primaryBlue text-background` (commits, submit, go live)
  - `secondary` (default): `bg-backgroundSecondary border-primaryStroke text-textPrimary` (`md`: `hover:border-primaryBlue`; `sm`: `hover:border-secondaryStroke hover:bg-backgroundTertiary`)
  - `success`: `bg-increase border-increase text-background` (following, done)
  - `danger`: `bg-decrease border-decrease text-white` (destructive modal confirm only)
  - `outline`: `bg-transparent border-primaryBlue text-primaryBlue hover:bg-primaryBlue/10` (active toggle/reaction, forward row action)
  - `outline-danger`: `bg-transparent border-decrease text-decrease hover:bg-decrease/10` (every destructive row action)
- **Sizes**: `md` (`px-5 py-3`), `sm` (`px-3 py-1.5 text-sm max-md:min-h-11`).
- **Icon-only button sizes**:
  - Dense toolbar (`BAR_BUTTON`, `BlockTools` `TOOL`, `ServerRoom` `ICON_BUTTON`): `h-7 w-7 max-md:h-11 max-md:w-11` (`rounded-control`)
  - Standard square (`COMPOSER_SLOT`, sort buttons, close `×`, carousel): `h-8 w-8 max-md:h-10` / `max-md:h-11` (`rounded-control`)
  - Micro card/sidebar footer (`UserPanel` `CARD_ACTION`): `h-6 w-6 max-md:h-11 max-md:w-11` with `data-icon14`
- **Motion**: `active:scale-[0.97]` only; ease-out `<300ms` (`100ms` buttons, `150ms` borders/slides); transform/opacity only; `motion-reduce:` respected.

### Pills
| Pill Type | Reference | Geometry & Classes |
|---|---|---|
| Section heading | `section.ts` `SECTION_TITLE` | `block`/`soft`: `border-b-4 pb-1 text-xl font-semibold`; `bubble`: `rounded-control border-b-0 bg-backgroundTertiary px-4 py-1.5` + `h-2 w-2 rounded-control` status dot (`LIVE_LINE` / `OFFLINE_LINE`) |
| Breadcrumb pill | `PageFrame.tsx` `SectionCrumb` | `h-[37px] rounded-control border border-primaryStroke bg-backgroundSecondary bubble:border-transparent bubble:bg-backgroundTertiary` (`← home \| page`) |
| Composer pill | `input.ts` `PILL` + `IN_PILL` | `bubble`: fuses attach + textarea + send inside one `rounded-control border bg-background p-1 focus-within:border-primaryBlue`; switches to `rounded-card` when `[data-multi]` |
| Media overlay | `live-cards.tsx` `PILL`, `PlayerPills.tsx`, `VideoControls.tsx` `CHIP` | `rounded-control border border-white/10 bg-black/70 px-2 py-0.5 text-sm font-semibold text-white backdrop-blur-sm`; `LiveBadge`: `bg-decrease text-xs font-bold uppercase` + `h-1.5 w-1.5` dot |
| Count / Unread | `UnreadBadge.tsx`, `ChatPausedBar.tsx` | `h-4 min-w-4 rounded-control bg-primaryBlue px-0.5 text-[10px] font-semibold leading-none tabular-nums text-background` |
| Group / Flag chip | `Badge.tsx`, `FlagChip.tsx` | `Badge`: `rounded-control` icon + tinted uppercase tag; `FlagChip`: `rounded-control border px-1.5 text-[11px] leading-4` |

![Groups explore page: SectionCrumb, FeaturedGroup, MakeTile, GroupSquare, Card](img/04-groups-explore-bubble.png)
![Group room: Panel, channel rail, bubble runs, ReactionChips, fused PILL composer](img/04-room-pills-bubbles.png)

### Cards, Tiles, Panels, and Slim Sidebar Rows
- **Panels** (`Panel.tsx`): `rounded-panel border border-primaryStroke bg-backgroundSecondary` for full workspace panes (`ChatPanel`, room rails, floating windows, dialogs).
- **Cards** (`cards.ts` `CARD`/`CARD_LINK`): `overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary bubble:border-transparent` + `hover:border-primaryBlue bubble:hover:bg-backgroundTertiary`. Media thumbs in `Card` inset in bubble via `bubble:m-1.5 bubble:mb-0 bubble:rounded-card`.
- **Empty states**: Large Explore/Home hero slots use `EmptyBand` (`app/explore/EmptyBand.tsx`, dashed `rounded-card`), while empty panes, modals, and boards need only a centered RemixIcon (`28`–`32px`) above one lowercase line (`<=8` words, no extra dashed box chrome required).
- **Compact listboxes** (`VoiceTab.tsx` `CameraList`/`DeviceList`): fixed-height `rounded-card border border-primaryStroke bg-background`, rows separated by `border-b border-primaryStroke last:border-b-0`, selected `bg-backgroundTertiary text-textPrimary`, hover `bg-backgroundTertiary`.
- **App left sidebar standard** (`Friends.tsx`, `FriendsSkeleton.tsx`, `UserPanel.tsx`):
  - **Header**: `HEAD_PX = 16` (`h-4`), `text-xs font-semibold uppercase leading-none tracking-wider text-textTertiary`, inline count (`FRIENDS 4`, `GROUPS 3`), zero padded box or thick bar.
  - **One-line rows**: `ROW_H` = `h-[calc(2rem+2px)]` (**34px** desktop), `max-md:h-[calc(2.5rem+4px)]` (**44px** phone); `gap-2`; `MIN_GAP = 4` (4px between rows); `INSET` (`pl-[calc(0.75rem-1px)] pr-2`). **Strictly one line** (`flex min-w-0 flex-1 items-baseline gap-1` like `Friends.tsx:479-482`) — never a second stacked line.
  - **Thumbnails**: `RAIL_FACE` = `h-8 w-8` (**32×32px** desktop, `max-md:h-10 max-md:w-10` phone), `rounded-avatar` or `rounded-control border border-primaryStroke`. Never 64px fat thumbnails.
  - **Hover / Current highlight**: `rounded-control border border-transparent outline-none hover:border-primaryStroke focus-visible:border-primaryBlue` (`Friends.tsx:199,451`); current row matches this app sidebar border highlight (e.g., `border-primaryStroke` or `border-primaryBlue`), **not** `ServerRoom.tsx:1600`'s channel-list wash `bg-primaryStroke/40` / `hover:bg-primaryStroke/20`, and never a fat bordered card-per-row.
  - **Type**: single-line truncated `text-sm font-semibold` label + quiet inline `text-xs text-textTertiary` metadata/counts on the same line.

![Main left sidebar expanded: 32px thumbs, 34px rows, 16px headers, amber starred border](img/04-sidebar-expanded-bubble.png)
![Phone layout (390px): stacked cards, pills, and min-h-11 touch targets](img/04-home-phone-bubble.png)

### Icons (`@remixicon/react`)
- **Library**: exclusively `@remixicon/react` (`Ri*Line` default, `Ri*Fill` active/selected). Decorative icons always carry `aria-hidden`.
- **Empirical size scale across `main`** (513 calls):
  - `12`: micro metadata next to `text-xs` (counts, timestamps, check marks)
  - `14`: dense controls, badges, `CARD_ACTION` (add `data-icon14` in bubble), modal close `ConfirmDialog`
  - `16`: default UI icon (`Button size="sm"`, `SearchInput`, `FollowButton`, `FavoriteButton`, `BAR_BUTTON`, sidebar icons)
  - `18`: nav rail tabs, `Carousel`, `AttachMenu`, and auto-applied in `bubble` on icon-only `rounded-control` buttons (`globals.css:67-71`)
  - `20`: top header chrome (`NotificationsBell`, `SectionCrumb` back arrow, `UserModal` close `×`)
  - `22`: mobile drawer triggers (`DrawerOpener`)
  - `24–28`: medium choice/preview icons (`PicturePick`, presence cards)
  - `32`: empty-region icons
  - `size-11 max-md:size-24` (44px / 96px): `ConfirmDialog` `heroIcon` (`FaceIdHero` up to 128px on phone sheets)
- **Tooltip rules** (`.cursor/rules/tooltips.mdc`, `tests/close-no-tooltip.test.ts`): use site `<Tooltip>` (never `title=`). Icon-only buttons require `aria-label` + matching `<Tooltip>`. **Never** put a tooltip on modal top-right `×`, back caret, picture picks, or anything restating visible text.

---

## 3. How to Replicate on New Surfaces (Boards, Catalog, Thread, Sidebar, Post Row, Composer)

| Surface | Reuse Directly from `main` | Exact Geometry & Rules | Never Hand-Roll |
|---|---|---|---|
| **Board Header** | `PageFrame` (`SectionCrumb` / `CRUMB`), `SearchInput` (`SEARCH_BOX`), `Segmented` or `Select`, `Button size="sm"` | Breadcrumb pill `home \| /board/` or compact header with `SearchInput`, sort `Segmented`/`Select`, primary `new thread` `Button size="sm"`. | Custom `<select>`, custom pill breadcrumb, bare text sort links |
| **Board Thread List (Open A/B: Cards vs Divider Rows)** | If tiled/boxed: `CARD_LINK` (`app/home/cards.ts`), `PILL` (`live-cards.tsx`). If flat rows: `border-b border-primaryStroke last:border-b-0` | **Boxed/card catalog vs flat 1px-divider rows is Billy's open A/B — neither is prescribed or banned.** If tiled/boxed: reuse `CARD_LINK` (`rounded-card border-primaryStroke bg-backgroundSecondary bubble:border-transparent hover:border-primaryBlue`), fixed-aspect thumb (`rounded-control` or `bubble:m-1.5 rounded-card`). If flat rows: 1px `border-primaryStroke` dividers, fixed reserved thumb, `rounded-control` focus/hover highlights. Empty board: centered icon + `<=8` words (no mandatory dashed box). | Variable-height masonry pop-in, `shadow-*` elevation, reaction chips / likes / upvotes / share / join pills, nested cards-in-cards |
| **Thread Sidebar (Billy Decision 01)** | `Panel` (`panelClassName`), `Friends.tsx` `Head` & `Row`/`GroupRow` (`ROW_H`), `FriendsSkeleton.tsx` (`RAIL_FACE`, `INSET`, `MIN_GAP`) | **Header**: `HEAD_PX = 16` (`text-xs font-semibold uppercase leading-none tracking-wider text-textTertiary`), inline count, compact back chevron — no tall divided bar. **One-line rows only**: exact `ROW_H` (**34px** desktop, **44px** phone), `RAIL_FACE` (`h-8 w-8` = 32px square thumb, `max-md:h-10 max-md:w-10` phone), `gap-2`, `MIN_GAP = 4`, single `items-baseline gap-1` line with 1-line truncated `text-sm font-semibold` subject + quiet inline `text-xs text-textTertiary` counts (and optional snippet or age on that same line — **no second line**). **Highlight**: app sidebar border style (`rounded-control border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue`, current row matching that border highlight — **not** `bg-primaryStroke/40`). | Second stacked line in a row, fat 64px thumbnails, padded card-per-row, channel-list `bg-primaryStroke/40` wash, heavy blue filled selected card, tall divided headers |
| **Post Row (OP & Replies — Billy Decision 05; Boxed vs Divider Open A/B)** | `ChatLine` (`LineActions`, `BAR_BUTTON`, `MenuButton` `[data-line-menu]`, `ReplyQuote`, `data-reply-quote`), `ChatPanel` (`#chat-replying`, `useSpeakerPress`), `openProfilePopup` (`profile-popup-atoms.ts`), `ProfileLink`, `PersonCard`, `bury-wall.ts` (`BuryMark`, `buryMarkPal`), `Face` | **Container**: boxed vs flat 1px-divider rows are an open A/B — apply clean 1px border & shape tokens to whichever layout is chosen. **Posters**: signed-in posters render `Face` + account name; **tapping** calls `openProfilePopup` (`ProfileLink`/`useSpeakerPress`), **hovering** opens `PersonCard` (hover card only). Guest/anonymous posters render seeded `BuryMark` (`rounded-avatar`, seed hidden) and are **not tappable for now** (no `openProfilePopup`, no `PersonCard`). **Row menu**: `ChatLine`'s `BAR_BUTTON` + `MenuButton` (`reply`, `report post`; **zero reaction chips or likes**). **Replying**: `reply` sets target, shows `#chat-replying` above composer (Esc clears); sent reply renders `ReplyQuote` (`data-reply-quote`) clickable to jump to original. **Images**: fixed reserved-size `rounded-card` thumb opening `MediaView`. | Hex user IDs (`09fc33e1`), clickable guest profiles, `#50029` post-number buttons or `"quote"` tooltips, `>>50039` text quoting / parsers / backlinks, `ReactionChips` / react button / likes, custom toolbars, inline image expand, resolution/expand badges, any trace of the removed post-signature feature |
| **Image Viewing & Flipping (Billy Decision 04)** | `MediaView` (`shared-components/MediaView.tsx`: `MediaView({ items, at, shown, onStep, onClose })`) & `OpenMediaContext` (`media-context.ts`) | Collect every image in the thread in post order into `items` (`{ kind: 'picture', id, sender }`). Clicking any post thumbnail opens `MediaView` full-page with `onStep` (keyboard arrows + prev/next buttons + `#chat-media-sender` header + download + close). Post thumbnail stays a fixed reserved size so clicking never shifts post layout. | Inline "grow it a bit" 4chan-style image expand, custom `<div className="fixed inset-0">` or `<dialog>` lightbox, resolution badges (`220×220`, `{w}×{h}`), expand/collapse corner icons |
| **Reply Composer & Attachments (Billy Decision 03)** | `ComposerSlot`, `ChatTextBox`, `AttachMenu` (`+` button), `AttachViews` (`ImageView`, `VoiceView`, `AttachTile`, `Remove`, `TILE_ICON`), `PILL`/`IN_PILL`/`INPUT` (`input.ts`), `FileDrop` | **Reuse `main`'s group chat composer verbatim** — fused `PILL` (`[data-multi]` -> `rounded-card`), `+` `AttachMenu` supporting multi-image (`MAX_CHAT_IMAGES = 10`) and voice notes, Enter-to-send (`isSendKey`). **Attachments**: thumbnail-only `88×88px` (`max-md:h-20 max-md:w-20`) `rounded-card` `object-cover` tiles. The tile is the replace hit area: hover, then click or drop, with no visible button and no camera chip. The `×` is `h-6 w-6`, `opacity-0` until hover or `focus-visible`, and painted under `@media (hover: none)`, with `max-md:after:-inset-2.5`. **Never a replace button anywhere**. One-word lowercase placeholders. Errors open `ConfirmDialog`/`NoticeDialog`. | Separate hand-rolled textarea card, filename or `1440×960` dimension/resolution text, **any replace button anywhere**, dedicated image/key toolbar icons outside `+` `AttachMenu`, inline error lines that push composer up, emoji/quick-pick bars |
| **Menus, Confirmations & Errors** | `MenuButton`, `ConfirmDialog` (`closable stayOpen busy`, `heroIcon`, `heroDanger`), `NoticeDialog`, `MODAL_BODY`, `SHEET_DIALOG` | All destructive confirms and action errors open centered `ConfirmDialog`/`NoticeDialog` (`MODAL_BODY`). All menus use `MenuButton` (`soft:px-1 bubble:px-1`). | Inline `"sure? yes/no"` row swaps, toast stacks, uncentered modals, bare `<div role="dialog">` without `useStackedWindow` / `<dialog>` |

---

## 4. Anti-Patterns Seen in AI-Built Surfaces

- **Fat or two-line sidebar rows (Billy Decision 01)**: 64px thumbnails, two-line stacked text inside a row, padded selected `rounded-card` boxes, channel-list `bg-primaryStroke/40` wash instead of the app sidebar border highlight, tall divided headers.
- **Hand-rolled reply box & replace buttons (Billy Decision 03)**: separate textarea card instead of `ComposerSlot` + `ChatTextBox` + `AttachMenu`, attachment rows printing filenames or `1440×960` dimensions, explicit replace buttons or a camera chip (the `×` is hover-only on a pointer that hovers and painted under `@media (hover: none)`; the tile is the replace hit area).
- **Inline image expand & resolution badges (Billy Decision 04)**: clicking a post thumbnail grows it inline (shifting thread layout), stamps a `220×220` dimension pill and expand icon on the image, or builds a custom lightbox instead of opening `main`'s `MediaView` across all thread images.
- **2000s imageboard artifacts & social bloat (Billy Decision 05)**: hex poster IDs (`09fc33e1`) instead of seeded `BuryMark` avatars (guests inert) and signed-in `Face` + `openProfilePopup` tap / `PersonCard` hover; `#50029` post-number quote buttons + `"quote"` tooltips instead of `ChatLine`'s `MenuButton` (`reply`, `report post`); `>>50039` text quoting / parsers / backlinks instead of `#chat-replying` + `ReplyQuote`; **reaction chips, likes, upvotes/downvotes, or share/join pills**.
- **Over-built wrappers & extra chrome**: 10+ tiny wrapper components, reimplemented buttons/cards/dialogs, dashed boxes around every empty board, fake power features (view-mode toggles, info `(i)` tooltips, quick-pick chips, save buttons where autosave applies).
- **Hardcoded or dead radii**: `rounded-md`, `rounded-lg`, `rounded-full` (emits **0px** because `tailwind.config.ts` replaces `borderRadius`!), `rounded-[8px]`, or highlighted buttons with no shape token (fails `shape-audit.mjs`).
- **Shadows & rings**: `shadow-sm/md/lg`, `drop-shadow-*`, `box-shadow`, `ring-1/2`, `focus:ring-*` (fails `no-box-shadow.sh` / `shape-audit.mjs`).
- **Unboxed actions & rogue chips**: bare text `<button>` ("reply", "hide", "sort") with no box/border, or one-off bordered spans/chips instead of `Button`/`buttonClassName`/`FlagChip`/`Badge`.
- **Native browser chrome**: `<select>`/`<option>`/`<datalist>` (fails `no-native-select.sh`), `title="..."` attributes instead of `<Tooltip>`, or `<Tooltip>` slapped onto modal close `×` (fails `close-no-tooltip.test.ts`).
- **Layout shift after render**: inline red error lines under inputs, `"copied!"` / `"posted!"` confirmation banners, helper paragraphs under headings, unreserved thumbnail boxes that jump when images load, or inline `"sure?"` delete swaps.
- **Dead friction in daily use**: replying forces opening a separate modal that obscures the thread; viewing images can't flip to next/prev image in the thread; switching threads or boards takes 3 clicks; dead clicks on padding or thumbnails.
- **Copy bloat**: >8 words, Title Case, explainer sentences, cheerful empty states ("Be the first to start a conversation!"), multi-word placeholders ("Write your reply here...").
- **The removed post-signature feature (Billy Decision 02)**: any UI field, badge, pill, prop, CSS class, copy, test, or mock referencing it is an **automatic fail**.

---

## 5. Rubric (100 Points)

### Automatic Fails (Score = 0 / Block Merge Regardless of Points)
- **AF-1**: Any `box-shadow`, `shadow-*`, `drop-shadow` (outside `VideoControls.tsx:136` / `.sidebar-edge-shadow`), or `ring-*` in new/changed files.
- **AF-2**: Any native `<select>`, `<option>`, `<optgroup>`, or `<datalist>`.
- **AF-3**: Any code comment (`//`, `/* */`, `{/* */}`, JSDoc, TODO) outside allowed lint/compiler pragmas.
- **AF-4**: Non-Geist font family added to UI chrome.
- **AF-5 (Billy Decision 02)**: Any appearance of **the removed post-signature feature** anywhere in tracked code, tests, mocks, CSS, docs, or UI.

### Weighted Criteria (17 Criteria = 100 Points)

| # | Criterion | Pts | Code & Visual Verification Steps |
|---|---|---:|---|
| 1 | **Shape tokens & 3-shape parity (`block` / `soft` / `bubble`)** | **6** | **Code**: `rg 'rounded-(sm\|md\|lg\|xl\|2xl\|full\|\[\d)'` returns 0 hits in surface files; every surface uses `rounded-control`/`card`/`panel`/`avatar`/`[inherit]`; cards/panels apply `bubble:border-transparent` where matching `main`. **Visual**: Inspect in `block` (0px), `soft` (6px), `bubble` (999px/12px/14px) — zero unrounded pills, zero clipped children, no hardcoded corners. |
| 2 | **Zero shadows, zero rings & 1px border hierarchy across themes** | **5** | **Code**: `frontend/scripts/no-box-shadow.sh` passes; `rg '\bring-'` = 0; surfaces use `bg-background` -> `bg-backgroundSecondary` -> `bg-backgroundTertiary` + `border-primaryStroke`/`secondaryStroke` (no hardcoded hex/gray/`hsl` contrast traps). **Visual**: Inspect in `dark`, `light`/`paper`, and `yotsuba` — crisp 1px strokes, readable contrast, looks native in `yotsuba`. |
| 3 | **Shape-audit & focus/highlight compliance** | **4** | **Code**: `node frontend/scripts/shape-audit.mjs` passes with 0 new violations and no unjustified `SQUARE` entries; boxed controls use `border focus-visible:border-primaryBlue focus-visible:outline-none`; others use `focus-visible:outline focus-visible:outline-2 ... focus-visible:outline-primaryBlue` (bare `outline` present). **Visual**: Tab through every control — every focus indicator follows the active shape token. |
| 4 | **Boxed actions & `Button` / `buttonClassName` reuse** | **5** | **Code**: Every clickable action uses `<Button>`, `buttonClassName()`, or a documented `main` control constant (`BAR_BUTTON`, `ICON_BUTTON`, `COMPOSER_SLOT`, `Segmented`, `Select`, `MenuButton`); zero bare-text action buttons; destructive row buttons use `outline-danger`; commits use `primary`; motion uses `active:scale-[0.97]` (`motion-reduce:active:scale-100`). **Visual**: Hover and press buttons across desktop & 390px phone (`max-md:min-h-11`). |
| 5 | **Pill anatomy (headings, breadcrumbs, overlays, counts)** | **4** | **Code**: Section headings reuse `SECTION_TITLE` (`section.ts`) or `SectionCrumb` (`PageFrame.tsx`); dark media overlays reuse `PILL` (`live-cards.tsx`) / `CHIP` (`VideoControls.tsx`); counts use `tabular-nums` `rounded-control`; zero rogue one-off bordered chips. **Visual**: Compare headers and overlay pills against `04-home-bubble-dark.png` and `04-groups-explore-bubble.png`. |
| 6 | **Surface, tile & panel anatomy (Open A/B neutral)** | **5** | **Code**: Full panes use `panelClassName`; thumbnails reserve explicit fixed dimensions (no CLS); **neutral on boxed/card catalog vs flat 1px-divider rows** — if cards/tiles are used, they reuse `CARD`/`CARD_LINK` (`bubble:border-transparent`, no nested cards-in-cards); if flat rows are used, dividers are 1px `border-primaryStroke` with `rounded-control` highlights; empty states stay light (centered icon + `<=8` words, no unnecessary dashed box per empty board); modals use `ConfirmDialog`/`PAGE_DIALOG` + `SHEET_CLOSE`. **Visual**: Both dense lists and thread views read cleanly without nested boxes or bloated marketing cards. |
| 7 | **Thread sidebar density, one-line rows & highlight parity (Decision 01 — Hard Gate)** | **7** | **Code**: Exact `Friends.tsx` geometry — `ROW_H` (34px desktop, 44px phone), `RAIL_FACE` (`h-8 w-8` = 32px square thumb, `max-md:h-10 max-md:w-10` phone), `MIN_GAP = 4`, `Head` (`HEAD_PX = 16`, uppercase `text-xs tracking-wider text-textTertiary`, inline count). **Strictly one line per row** (`text-sm font-semibold` truncated subject + inline `text-xs text-textTertiary` counts and optional snippet/age — **zero second line**). Hover & current row match the **app sidebar** border highlight (`Friends.tsx:199,451`: `rounded-control border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue`, current row border highlight — **not** `bg-primaryStroke/40` wash or blue filled card). **Visual**: Compare against `04-sidebar-expanded-bubble.png`. **0/7 if two-line rows, fat cards, 64px thumbs, or `bg-primaryStroke/40` wash.** |
| 8 | **Thread reply composer & attachment shapes (Decision 03 — Hard Gate)** | **8** | **Code**: Reuses `ComposerSlot` + `ChatTextBox` + `AttachMenu` (`+`) + `AttachViews` (`ImageView`/`VoiceView`) inside fused `PILL` (`[data-multi]` -> `rounded-card`); multi-image (`MAX_CHAT_IMAGES = 10`) + voice via `+`; thumbnail-only `88×88px` (`max-md:h-20 max-md:w-20`) `rounded-card` `object-cover` tiles; the `×` is hover-only on a pointer that hovers and painted under `@media (hover: none)` (`h-6 w-6`, `max-md:after:-inset-2.5`); the tile is the replace hit area with no camera chip; zero filename/dimension/resolution text; **zero replace buttons anywhere**. **Visual**: Compare against `04-room-pills-bubbles.png`. **0/8 if hand-rolled textarea card, filename/dimensions printed, or any replace button exists.** |
| 9 | **Post image thumb & `MediaView` viewer (Decision 04 — Hard Gate)** | **7** | **Code**: Post thumbnail stays a fixed reserved-size `rounded-card` button with zero inline expand state, zero resolution pill (`{w}×{h}`), zero expand/collapse icon; clicking opens `MediaView` (`shared-components/MediaView.tsx`) across all thread images in post order with `onStep`, `#chat-media-sender`, download, and close (zero custom lightbox). **Visual**: Clicking never shifts post layout and steps cleanly across thread media. **0/7 if inline expand, custom lightbox, or resolution/expand badge exists.** |
| 10 | **Poster identity, row menu & group-style replies (Decision 05 — Hard Gate)** | **8** | **Code**: Zero hex poster IDs (`09fc33e1`); signed-in posters render `Face` + account name where **tap** calls `openProfilePopup` (`ProfileLink`/`useSpeakerPress`) and **hover** opens `PersonCard` (hover card only); guest posters render seeded `BuryMark` (`rounded-avatar`, seed hidden) and are **not tappable for now**; post actions use `ChatLine`'s `BAR_BUTTON` + `MenuButton` (`reply`, `report post`; **zero `ReactionChips` or react button**); zero `#50029` quote button/tooltip, zero `>>id` quoting/parsers/backlinks; reply uses `#chat-replying` (Esc clears) + `ReplyQuote` (`data-reply-quote`, click jumps to original). **0/8 if hex ID, clickable guest profile, `#id` button, `>>id` quoting, or reaction chips remain.** |
| 11 | **Icon library, size scale & tooltip hygiene** | **4** | **Code**: 100% `@remixicon/react` (`Ri*Line`/`Ri*Fill`) with `aria-hidden`; sizes adhere to scale (`12`/`14`/`16`/`18`/`20`/`22`/`28`/`32`); micro `h-6 w-6` buttons carry `data-icon14`; `rg '\btitle='` = 0; icon-only controls have `aria-label` + `<Tooltip>`; modal close `×`, back caret, and visible-text controls have NO `<Tooltip>` (`close-no-tooltip.test.ts` passes). **Visual**: Icons optically align with adjacent text; bubble 18px rule doesn't blow up micro buttons. |
| 12 | **Layout stability & modal/sheet discipline** | **4** | **Code**: Zero inline error/status/helper text toggled after click; errors & confirms use `ConfirmDialog`/`NoticeDialog` (`closable stayOpen`, `MODAL_BODY`, `heroIcon` for text-only notices); phone sheets keep actions pinned low (`SHEET_DIALOG`); wrong inputs use `aria-invalid` + `border-decrease` + `animate-shake`; floating windows register `useStackedWindow`. **Visual**: Trigger validation error, delete confirm, copy, image click, and reply — zero layout shift, composer never jumps. |
| 13 | **Copy restraint & zero rejected widgets** | **4** | **Code**: Every user-facing string, label, aria-label, and tooltip is `<=8` words, lowercase, no explainer sentences, no confirmation toasts; all placeholders are 1 lowercase word (`placeholders.mdc`); **zero reaction chips, likes, upvotes/downvotes, share/join pills, emoji bars, quick-pick chips, info `(i)` tooltips, star chips, or duplicate actions**. **Visual**: Scan every visible string and badge on board, thread, composer, and modals. |
| 14 | **Daily-use UX (Billy Follow-up — Shape & Interaction Flow)** | **9** | **Interactive**: Switching threads via the one-line sidebar takes 1 click with clear current-row border state; replying stays docked in the fused `PILL` composer (`Enter` sends, `Esc` clears `#chat-replying`, `+` attaches multi-image or voice without jumping layout); clicking any reserved thumb opens thread-wide `MediaView` with arrow/Esc stepping; tapping a signed-in poster opens `openProfilePopup` (guests inert); jumping back to board/other boards takes 1 click with zero dead clicks. |
| 15 | **Restraint & less code (Billy Follow-up — Primitive Reuse)** | **8** | **Code**: Measure LOC, component count, state/effect count, and hand-rolled style duplication vs reusing `main`'s `Button`, `Panel`, `CARD_LINK`, `PILL`/`IN_PILL`/`COMPOSER_SLOT`, `AttachMenu`/`AttachViews`, `MediaView`, `ChatLine`/`BAR_BUTTON`/`MenuButton`, `Friends` `ROW_H`/`RAIL_FACE`/`Head`, `SearchInput`, `Select`, `Segmented`, `ConfirmDialog`. Deduct for every duplicated button/card/composer/dialog shell, extra dashed-box chrome, or unasked-for control (reactions, likes, replace buttons, custom filters). |
| 16 | **Visual refinement (Billy Follow-up — Shape, Stroke & Density Craft)** | **6** | **Visual (1440px, 1280px, 390px phone)**: Consistent radii per active shape (`block`/`soft`/`bubble`), aligned icon baselines on the `12`/`14`/`16`/`18` scale (`data-icon14` intact on `h-6 w-6`), crisp 1px border steps across `dark`, `paper`, and `yotsuba` (no broken inline `hsl` contrast), `bubble:border-transparent` applied on cards/panels where `main` drops outer strokes, zero orphaned badges or nested strokes, and clean `100–150ms` transitions. |
| 17 | **"Would Billy use this?" test (Billy Follow-up — Daily-Driver Bar)** | **6** | **Holistic Verdict**: Does this feel cut from the same cloth as `main`'s sidebar, home, and group chat — lean code, crisp 1px geometry, zero bloat, zero imageboard-cosplay chrome — such that Billy would open it daily rather than rebuild it in 5 hours? Score `0–1` over-built slop, `2–3` functional but heavy/duplicated, `4–5` lean daily driver with minor nits, `6` unmistakable `main` craft. |

*Billy follow-up weight: Criteria 14–17 = **29 / 100 points** (exceeds the 25-point minimum), plus Criteria 7 (7 pts), 8 (8 pts), 9 (7 pts), 10 (8 pts), and AF-5 enforcing Decisions 01–05.*

*Open A/B note (`experiment-06/07`): boxed vs flat 1px-divider rows and the board card catalog are **undecided** — neither is prescribed or banned. Score whichever variant is built on its own shape, stroke, and primitive-reuse quality (reaction chips, likes, upvotes, and share/join pills remain rejected under Criteria 10, 13 & 15).*
