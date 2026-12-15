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
| Inputs / Composer | `shared-components/input.ts` (`INPUT`, `PILL`, `IN_PILL`, `COMPOSER_SLOT`), `SearchInput.tsx` (`SEARCH_BOX`), `ComposerSlot.tsx`, `ChatTextBox.tsx`, `AttachMenu.tsx`, `AttachViews.tsx` (`ImageView`, `VoiceView`, `AttachTile`, `TILE_ICON`), `PicturePick.tsx` | Single-line `rounded-control` inputs; fused bubble composer pill (`[data-multi]` -> `rounded-card`); `+` attach menu with multi-image thumbnail row (`88×88px` `rounded-card`, top-right `h-6 w-6` `×`), voice recorder, and hover/drop-to-replace (`[@media(hover:none)]` phone corner badge) |
| Sidebar Rows | `shared-components/UserPanel.tsx`, `shared-components/Friends.tsx` (`Row`, `GroupRow`, `Head`), `shared-components/FriendsSkeleton.tsx` (`RAIL_FACE`, `INSET`, `MIN_GAP`), `app/explore/ServerRoom.tsx:1590-1635` | Slim 34px desktop rows, 32px thumbs, 16px uppercase headers |
| Modals / Sheets | `shared-components/ConfirmDialog.tsx`, `NoticeDialog.tsx`, `MobileSheet.tsx` (`MODAL_BODY`, `SHEET_DIALOG`, `PAGE_DIALOG`), `user-modal/parts.tsx` (`OptionCard`, `Section`) | Centered desktop body; hero-centered + bottom-pinned actions on phone sheets |
| Media Viewer | `shared-components/MediaGallery.tsx`, `shared-components/MediaView.tsx` | Fullscreen `<dialog>` gallery with prev/next step, keyboard nav, download, no custom lightbox needed |
| Chat Rows & Replies | `shared-components/ChatLine.tsx` (`LineActions`, `BAR_BUTTON`, `data-reply-quote`), `shared-components/ChatPanel.tsx` (`#chat-replying`, `room.replyAtom`), `shared-components/bury-wall.ts` (`buryMarkPal`, `buryPixels`), `shared-components/PersonCard.tsx`, `shared-components/ProfileLink.tsx` | Seeded bury avatars, clickable poster card (befriend/actions), row `MenuButton` (`reply`, `report post`), composer `#chat-replying` bar (Esc clears), embedded reply quote with jump-to-original |
| Badges / Counts | `shared-components/Badge.tsx`, `FlagChip.tsx`, `UnreadBadge.tsx`, `Reactions.tsx`, `PresenceSquare.tsx`, `Face.tsx`, `GroupMark.tsx` | Group tag pill, small bordered status chip, tabular count pill, reaction buttons (`Button size="sm"`), avatars |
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
- **Empty states** (`EmptyBand.tsx`, `HomePage.tsx`, `ExplorePage.tsx` `MakeTile`): `rounded-card border border-dashed border-secondaryStroke` (or `primaryStroke`), centered RemixIcon (`28`–`32px`) above a single lowercase line (`<=8` words).
- **Compact listboxes** (`VoiceTab.tsx` `CameraList`/`DeviceList`): fixed-height `rounded-card border border-primaryStroke bg-background`, rows separated by `border-b border-primaryStroke last:border-b-0`, selected `bg-primaryBlue/10 text-primaryBlue`, hover `bg-backgroundTertiary`.
- **Left sidebar standard** (`Friends.tsx`, `FriendsSkeleton.tsx`, `UserPanel.tsx`, `ServerRoom.tsx:1590-1615`):
  - **Header**: `HEAD_PX = 16` (`h-4` / `h-6` in `ServerRoom`), `text-xs font-semibold uppercase leading-none tracking-wider text-textTertiary`, inline count (`FRIENDS 4`, `GROUPS 3`), zero padded box or thick bar.
  - **Rows**: `ROW_H` = `h-[calc(2rem+2px)]` (**34px** desktop), `max-md:h-[calc(2.5rem+4px)]` (**44px** phone); `gap-2`; `MIN_GAP = 4` (4px between rows); `INSET` (`pl-[calc(0.75rem-1px)] pr-2`).
  - **Thumbnails**: `RAIL_FACE` = `h-8 w-8` (**32×32px** desktop, `max-md:h-10 max-md:w-10` phone), `rounded-avatar` or `rounded-control border border-primaryStroke`. Never 64px fat thumbnails.
  - **Hover / Selected**: slim `rounded-control border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue` (or `ServerRoom` channel row `rounded-control`, active `bg-primaryStroke/40 font-semibold`, hover `hover:bg-primaryStroke/20`). Zero fat bordered card-per-row.
  - **Type**: single-line truncated `text-sm font-semibold` label + `text-xs text-textTertiary` quiet metadata/counts.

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
| **Board / Catalog Header** | `PageFrame` (`SectionCrumb` / `CRUMB`), `SearchInput` (`SEARCH_BOX`), `Segmented` or `Select`, `Button size="sm"` | Breadcrumb pill `home \| /board/` or compact header with `SearchInput`, sort `Segmented`/`Select`, primary `new thread` `Button size="sm"`. | Custom `<select>`, custom pill breadcrumb, bare text sort links |
| **Catalog Grid & Thread Tile** | `CARD_LINK` (`app/home/cards.ts`), `PILL` (`live-cards.tsx`), `EmptyBand` | Dense `rounded-card` tiles (`border-primaryStroke bg-backgroundSecondary bubble:border-transparent hover:border-primaryBlue`), fixed-aspect thumbnail box (`rounded-control` or `bubble:m-1.5 rounded-card`), subject 1 line truncated (`text-sm font-semibold`), short OP snippet (`line-clamp-2`/`3 text-xs text-textSecondary`), quiet `tabular-nums` reply/image counts (`size={12}` icons). | Variable-height masonry pop-in, `shadow-*` hover elevation, bloated multi-section social cards |
| **Thread Sidebar (Billy Decision 01)** | `Panel` (`panelClassName`), `Friends.tsx` `Head` & `Row`/`GroupRow`, `FriendsSkeleton.tsx` (`RAIL_FACE`, `INSET`, `MIN_GAP`), `ServerRoom.tsx:1590-1615` | **Header**: 16–24px slim row (`text-xs font-semibold uppercase tracking-wider text-textTertiary`) with compact back chevron (`h-7 w-7 rounded-control`), `/board/`, right-aligned count — no tall divided header box. **Rows**: slim (`34–44px` desktop, `min-h-11` phone), `h-8 w-8` (32px, max 36px) square thumb (`rounded-control border border-primaryStroke`), subject 1 line truncated (`text-sm font-semibold`), 1 compact context line (`text-xs text-textTertiary`: short OP snippet or last-reply age + quiet reply/image counts with `size={12}` icons), `rounded-control` hover (`hover:bg-primaryStroke/20` or `hover:border-primaryStroke`), quiet selected fill (`bg-primaryStroke/40` or `bg-backgroundTertiary`). | Fat 64px thumbnails, padded rounded card-per-row with heavy blue selected box, giant empty whitespace, title-only rows with zero context |
| **Post Row (OP & Replies — Billy Decision 05)** | `ChatLine` (`LineActions`, `BAR_BUTTON`, `MenuButton` `[data-line-menu]`, `data-reply-quote`), `ChatPanel` (`#chat-replying`), `bury-wall.ts` (`buryMarkPal`/`buryPixels`), `Face`/`Avatar`, `PersonCard`/`ProfileLink`, dense 1px-stroke rows | **Posters are people**: seeded bury pfp (`rounded-avatar`) per anonymous poster (account identity when signed in); tapping poster opens `main`'s user card (`PersonCard`, befriend/actions). **Row menu**: reuse `ChatLine`'s normal `MenuButton` (`BAR_BUTTON`) with `reply` and `report post`. **Replying**: picking `reply` sets reply target and shows `#chat-replying` preview above composer (Esc clears); sent reply embeds quoted post above reply text (`data-reply-quote`), clickable to jump to original. **Images**: fixed reserved-size thumb (`rounded-card`) opening `MediaView` on click. | Hex user IDs (`09fc33e1`), `#50029` post-number buttons or `"quote"` tooltips, `>>50039` text quoting / `>>id` parsers / backlinks / hover-previews, custom post action toolbars, inline image expand, resolution/expand badges, any trace of the removed post-signature feature |
| **Image Viewing & Flipping (Billy Decision 04)** | `MediaView` (`shared-components/MediaView.tsx`: `MediaView({ items, at, shown, onStep, onClose })`) & `MediaGallery` (`MediaGallery.tsx`) | Collect every image in the thread in post order into `items`. Clicking any post thumbnail opens `MediaView` full-page with `onStep` (keyboard arrows + prev/next buttons + poster/time header + download + close). Post thumbnail stays a fixed reserved size so clicking never shifts post layout. | Inline "grow it a bit" 4chan-style image expand, custom `<div className="fixed inset-0">` or `<dialog>` lightbox, resolution badges (`220×220`, `{w}×{h}`), expand/collapse corner icons |
| **Reply / New-Thread Composer (Billy Decision 03)** | `ComposerSlot`, `ChatTextBox`, `AttachMenu` (`+` button), `AttachViews` (`ImageView`, `VoiceView`, `AttachTile`, `TILE_ICON`), `PicturePick`, `PILL`/`IN_PILL`/`INPUT` (`input.ts`), `FileDrop` | **Reuse `main`'s group chat composer verbatim** — same fused `PILL` (`[data-multi]` -> `rounded-card`), same `+` `AttachMenu` supporting multi-image and voice notes, same Enter-to-send behavior. **Attachments**: thumbnails only (`88×88px` `max-md:h-20 max-md:w-20` `rounded-card` `object-cover`); hover image to replace by click or drop (phone uses `PicturePick` `[@media(hover:none)]` corner badge); remove is a small top-right `×` (`TILE_ICON` `h-6 w-6` `data-icon14`, `max-md:after:-inset-2.5`). One-word lowercase placeholders (`reply`, `subject`, `search`). Errors open `ConfirmDialog`/`NoticeDialog`. | Separate hand-rolled textarea card, filename or `1440×960` dimension/resolution text, **any replace button anywhere**, dedicated image/key toolbar icons outside `+` `AttachMenu`, inline error lines that push composer up, emoji/quick-pick bars |
| **Menus, Confirmations & Errors** | `MenuButton`, `ConfirmDialog` (`closable stayOpen busy`, `heroIcon`, `heroDanger`), `NoticeDialog`, `MODAL_BODY`, `SHEET_DIALOG` | All destructive confirms and action errors open centered `ConfirmDialog`/`NoticeDialog` (`MODAL_BODY`). All menus use `MenuButton` (`soft:px-1 bubble:px-1`). | Inline `"sure? yes/no"` row swaps, toast stacks, uncentered modals, bare `<div role="dialog">` without `useStackedWindow` / `<dialog>` |

---

## 4. Anti-Patterns Seen in AI-Built Surfaces

- **Fat sidebar cards (Billy Decision 01)**: 64px thumbnails, big padded selected `rounded-card` boxes, bold oversized titles, counts floating alone with zero snippet/age context, tall divided headers.
- **Hand-rolled reply box & replace buttons (Billy Decision 03)**: separate textarea card instead of `ComposerSlot` + `ChatTextBox` + `AttachMenu`, attachment rows printing filenames or `1440×960` dimensions, explicit replace buttons anywhere (hover click/drop replaces; small top-right `×` removes).
- **Inline image expand & resolution badges (Billy Decision 04)**: clicking a post thumbnail grows it inline (shifting thread layout), stamps a `220×220` dimension pill and expand icon on the image, or builds a custom lightbox instead of opening `main`'s `MediaView` across all thread images.
- **2000s imageboard artifacts (Billy Decision 05)**: hex poster IDs (`09fc33e1`) instead of seeded bury avatars + clickable user cards, `#50029` post-number quote buttons + `"quote"` tooltips instead of `ChatLine`'s row `MenuButton` (`reply`, `report post`), and `>>50039` text quoting / backlinks / `>>id` parsers instead of group-style `#chat-replying` preview + embedded `data-reply-quote` replies.
- **Vibe-coded over-engineering**: 10+ tiny wrapper components, prop-drilling 15 flags, redundant state machines, fake "power features" nobody asked for (view-mode toggles that break layout, custom filters, stats dashboards, info `(i)` tooltips, quick-pick chips, emoji pickers, save buttons where autosave applies).
- **Hardcoded or dead radii**: `rounded-md`, `rounded-lg`, `rounded-full` (emits **0px** because `tailwind.config.ts` replaces `borderRadius`!), `rounded-[8px]`, or highlighted buttons with no shape token (fails `shape-audit.mjs`).
- **Shadows & rings**: `shadow-sm/md/lg`, `drop-shadow-*`, `box-shadow`, `ring-1/2`, `focus:ring-*` (fails `no-box-shadow.sh` / `shape-audit.mjs`).
- **Unboxed actions & rogue chips**: bare text `<button>` ("reply", "hide", "sort") with no box/border, or one-off bordered spans/chips instead of `Button`/`buttonClassName`/`FlagChip`/`Badge`.
- **Native browser chrome**: `<select>`/`<option>`/`<datalist>` (fails `no-native-select.sh`), `title="..."` attributes instead of `<Tooltip>`, or `<Tooltip>` slapped onto modal close `×` (fails `close-no-tooltip.test.ts`).
- **Layout shift after render**: inline red error lines under inputs, `"copied!"` / `"posted!"` confirmation banners, helper paragraphs under headings, unreserved thumbnail boxes that jump when images load, or inline `"sure?"` delete swaps.
- **Dead friction in daily use**: replying forces opening a separate modal that obscures the thread; viewing images can't flip to next/prev image in the thread; switching threads or boards takes 3 clicks; dead clicks on card padding or thumbnails.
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
| 2 | **Zero shadows, zero rings & 1px border hierarchy across themes** | **5** | **Code**: `frontend/scripts/no-box-shadow.sh` passes; `rg '\bring-'` = 0; surfaces use `bg-background` -> `bg-backgroundSecondary` -> `bg-backgroundTertiary` + `border-primaryStroke`/`secondaryStroke` (no hardcoded hex/gray colors). **Visual**: Inspect in `dark`, `light`/`paper`, and `yotsuba` — crisp 1px strokes, readable contrast, looks native in `yotsuba`. |
| 3 | **Shape-audit & focus/highlight compliance** | **4** | **Code**: `node frontend/scripts/shape-audit.mjs` passes with 0 new violations and no unjustified `SQUARE` entries; boxed controls use `border focus-visible:border-primaryBlue focus-visible:outline-none`; others use `focus-visible:outline focus-visible:outline-2 ... focus-visible:outline-primaryBlue` (bare `outline` present). **Visual**: Tab through every control — every focus ring follows the active shape token. |
| 4 | **Boxed actions & `Button` / `buttonClassName` reuse** | **5** | **Code**: Every clickable action uses `<Button>`, `buttonClassName()`, or a documented `main` control constant (`BAR_BUTTON`, `ICON_BUTTON`, `COMPOSER_SLOT`, `Segmented`, `Select`, `MenuButton`); zero bare-text action buttons; destructive row buttons use `outline-danger`; commits use `primary`; motion uses `active:scale-[0.97]` (`motion-reduce:active:scale-100`). **Visual**: Hover and press buttons across desktop & 390px phone (`max-md:min-h-11`). |
| 5 | **Pill anatomy (headings, breadcrumbs, overlays, counts)** | **4** | **Code**: Section headings reuse `SECTION_TITLE` (`section.ts`) or `SectionCrumb` (`PageFrame.tsx`); dark media overlays reuse `PILL` (`live-cards.tsx`); counts use `tabular-nums` `rounded-control`; no rogue one-off bordered chips. **Visual**: Compare headers and overlay pills directly against `04-home-bubble-dark.png` and `04-groups-explore-bubble.png`. |
| 6 | **Card, tile, panel & post-row anatomy** | **5** | **Code**: Panes use `panelClassName`; catalog tiles reuse `CARD_LINK`; post rows use dense 1px-stroke structure (no nested cards-in-cards); thumbnails have explicit fixed dimensions (no CLS); empty states use centered icon + dashed `rounded-card` + `<=8` words. **Visual**: Long thread with 20+ posts scans densely, not a bloated marketing card feed. |
| 7 | **Thread sidebar density & header parity vs `main` (Billy Decision 01 — Hard Gate)** | **7** | **Code**: Compare sidebar row height, thumb size, spacing, typography, selected/hover classes, and header markup directly against `Friends.tsx` (`ROW_H` 34px, `RAIL_FACE` 32px, `MIN_GAP` 4px, `Head` `HEAD_PX` 16px uppercase `text-xs tracking-wider text-textTertiary`) and `ServerRoom.tsx:1590-1615`. **Visual**: Compare directly against `04-sidebar-expanded-bubble.png` — slim rows, ~32px square thumb, 1-line truncated subject, quiet counts + extra context (OP snippet or last-reply age), slim header, ZERO fat cards or 64px thumbs. **0/7 if rows remain fat cards.** |
| 8 | **Thread reply composer & attachment parity vs `main` group chat (Billy Decision 03 — Hard Gate)** | **8** | **Code**: Thread reply reuses `ComposerSlot` + `ChatTextBox` + `AttachMenu` (`+` button) + `AttachViews` (`ImageView`/`VoiceView`) rather than a custom textarea card; supports multi-image and voice notes via `+` menu; zero replace buttons anywhere; zero filename/dimension/resolution text on attachments; remove uses top-right `×` (`TILE_ICON` `h-6 w-6` `data-icon14`); replace uses hover click/drop with `PicturePick` `[@media(hover:none)]` phone touch equivalent. **Visual**: Compare directly against `04-room-pills-bubbles.png` — fused `PILL` composer (`[data-multi]` -> `rounded-card`), thumbnail-only `88×88px` `rounded-card` attachment strip, zero replace button, zero metadata clutter. **0/8 if hand-rolled textarea card, filename/dimensions printed, or any replace button exists.** |
| 9 | **Post image viewer parity via `MediaView` (Billy Decision 04 — Hard Gate)** | **7** | **Code**: Clicking any post thumbnail opens `main`'s `MediaView` (`frontend/src/shared-components/MediaView.tsx`: `MediaView({ items, at, shown, onStep, onClose })`) with `items` = all images in the thread in post order; zero inline expand state, zero custom lightbox/dialog viewer, zero resolution badges (`{w}×{h}` / `220×220`), zero expand/collapse icons on post images or thread image previews. **Visual**: Clicking a post image never shifts post layout (thumbnail stays fixed reserved size) and opens full-page `MediaView` with poster + time header, download, close, and arrow/button flipping across every image in the thread. **0/7 if inline expand, custom lightbox, or resolution/expand badge exists.** |
| 10 | **Poster identity, row menu & group-style replies (Billy Decision 05 — Hard Gate)** | **8** | **Code**: Zero hex poster IDs (`post.anon` hex like `09fc33e1`); each anonymous poster renders a seeded bury avatar (`bury-wall.ts` `buryMarkPal`/`buryPixels`, `Avatar`/`Face`) and signed-in posters use account identity; tapping poster opens `main`'s user card (`PersonCard`/`ProfileLink`, befriend/actions); post actions use `ChatLine`'s row `MenuButton` (`BAR_BUTTON`, `[data-line-menu]`) with `reply` and `report post` (no custom toolbar); zero `#50029` post-number UI or `"quote"` tooltip; zero `>>50039` text quoting, `>>id` parser, backlinks, or hover-preview code; replying uses `#chat-replying` preview above composer (Esc clears) and renders quoted post embedded above reply text (`data-reply-quote`), clickable to jump to original. **Visual**: Compare post rows directly against `04-room-pills-bubbles.png` (`ChatLine` avatars, row menu, embedded reply quotes). **0/8 if hex ID, `#id` quote button, or `>>id` text quoting remains.** |
| 11 | **Icon library, size scale & tooltip hygiene** | **4** | **Code**: 100% `@remixicon/react` (`Ri*Line`/`Ri*Fill`) with `aria-hidden`; sizes adhere to scale (`12`/`14`/`16`/`18`/`20`/`22`/`28`/`32`); micro `h-6 w-6` buttons carry `data-icon14`; `rg '\btitle='` = 0; icon-only controls have `aria-label` + `<Tooltip>`; modal close `×`, back caret, and visible-text controls have NO `<Tooltip>` (`close-no-tooltip.test.ts` passes). **Visual**: Icons optically align with adjacent text; bubble 18px rule doesn't blow up micro buttons. |
| 12 | **Layout stability & modal/sheet discipline** | **4** | **Code**: Zero inline error/status/helper text toggled after click; errors & confirms use `ConfirmDialog`/`NoticeDialog` (`closable stayOpen`, `MODAL_BODY`, `heroIcon` for text-only notices); phone sheets keep actions pinned low (`SHEET_DIALOG`); wrong inputs use `aria-invalid` + `border-decrease` + `animate-shake`; floating windows register `useStackedWindow`. **Visual**: Trigger validation error, delete confirm, copy, image click, and reply — zero layout shift, composer never jumps. |
| 13 | **Copy restraint & zero rejected widgets** | **4** | **Code**: Every user-facing string, label, aria-label, and tooltip is `<=8` words, lowercase, no explainer sentences, no confirmation toasts; all placeholders are 1 lowercase word (`placeholders.mdc`); zero emoji slots, quick-pick chips, info `(i)` tooltips, star chips, redundant labels, or duplicate actions on screen. **Visual**: Scan every visible string on catalog, thread, composer, and modals. |
| 14 | **Daily-use UX (Billy Follow-up — Core)** | **9** | **Code & Interactive Visual**: Test all 5 core loops end-to-end: (a) **reading a long thread** (dense rhythm, clickable embedded reply quotes jumping to originals, jump to OP/bottom without hunting), (b) **replying** (fast inline/docked group chat composer, Enter-to-send, `#chat-replying` bar with Esc clear, no forced blocking modal), (c) **quoting/replying to a post** (1 click via post row menu sets reply target and focuses composer), (d) **viewing & flipping images** (1-click `MediaView` gallery flipping across all thread images with keyboard arrows/Esc), (e) **jumping between threads & boards** (1-click slim sidebar switching + instant board/catalog jump, zero dead clicks, zero hunting for controls). |
| 15 | **Restraint & less code (Billy Follow-up — Core)** | **8** | **Code**: Audit total LOC, file/component count, prop counts, `useState`/`useEffect` counts, and duplicated helpers vs what a human reusing `main`'s `Button`, `Panel`, `CARD_LINK`, `ComposerSlot`, `ChatTextBox`, `AttachMenu`, `MediaView`, `ChatLine`, `PersonCard`, `SearchInput`, `Select`, `Segmented`, `MenuButton`, `ConfirmDialog`, and `Friends` patterns needs. Penalize every unasked-for feature, dead abstraction, reimplemented primitive, or bloated multi-file split that adds lines without user value. |
| 16 | **Visual refinement (Billy Follow-up — Core)** | **6** | **Visual (desktop 1440px, 1280px, phone 390px)**: Pixel-level check of baseline/vertical alignment, consistent padding & gap rhythm, uniform button/icon/thumb sizes, crisp hover/focus/active transitions (`100–150ms` ease-out, zero jank), zero visual noise/clutter/redundant borders/orphaned badges. |
| 17 | **"Would Billy use this?" test (Billy Follow-up — Core)** | **6** | **Honest Holistic Verdict**: Ignoring politeness and checklist gaming — would Billy actually open this page every day to browse boards and read/reply to threads, or does it feel lazy, sloppy, generic, and vibe-coded compared to hand-building it in 5 hours? Score brutally (`0–1` vibe-coded slop, `2–3` usable but rough/bloated, `4–5` solid daily driver with minor nits, `6` sharp, fast, restrained, unmistakable `main` craft). |

*Billy follow-up weight: Criteria 14–17 = **29 / 100 points** (exceeds the 25-point minimum), plus Criteria 7 (7 pts), 8 (8 pts), 9 (7 pts), 10 (8 pts), and AF-5 enforcing Decisions 01–05.*

*Non-gating note (`experiment-06/07`): flat 1px-divider rows without boxes on the home feed, board list, and thread view are an open visual comparison experiment, **not** a rule or rubric gate. Do not penalize boxed baselines for having boxes or lacking dividers (votes/likes/share/join pills remain rejected as unasked-for clutter under Criteria 13 & 15).*
