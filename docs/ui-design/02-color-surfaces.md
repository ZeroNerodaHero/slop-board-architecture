# 02 — Color, Theme, and Surfaces

Reference for `main` (`ZeroNerodaHero/slop-stream-architecture`). Hard rules in `.cursor/rules/*.mdc` win on conflict; UI Critic taste notes (`/cursor/stores/bot/ui-critic-billy-taste.md`) and Billy decisions 01–05 are binding (UI Critic Section 8 is inference and weighted lower than `main`-code evidence).

---

## 1. How It Is Built

### Token Pipeline & Pre-Paint Hydration
- **CSS variables & base rules**: `frontend/src/app/globals.css` (`:root` defaults to dark, `color-scheme: dark`, `body` = `bg-background font-sans text-[1.25rem] leading-relaxed text-textPrimary antialiased`, `::selection` = `bg-primaryBlue text-background`, `input, textarea` = `focus:border-primaryBlue focus:outline-none`, scrollbar thumb = `rgb(var(--text-tertiary))` on `transparent` track).
- **Tailwind theme tokens**: `frontend/tailwind.config.ts`
  - `boxShadow: {}` (shadow scale deleted).
  - `future: { hoverOnlyWhenSupported: true }` (gates `:hover` behind `@media (hover: hover)`).
  - Custom shape variants: `soft` (`:root[data-shape="soft"] &`), `bubble` (`:root[data-shape="bubble"] &`), `beside`.
  - Radius tokens backed by `--r-*`: `rounded-panel`, `rounded-control`, `rounded-card`, `rounded-avatar`, `rounded-bubble`, `rounded-bubble-outer`, `rounded-bubble-join`, `rounded-emote`, `rounded-cell`, `rounded-none`.
  - Color tokens (RGB triplets supporting Tailwind `/opacity`, except `color-mix` `increaseInk` / `increaseHover`):
    - Surfaces: `background` (`--background`), `backgroundSecondary` (`--background-secondary`), `backgroundTertiary` (`--background-tertiary`)
    - Ink: `textPrimary` (`--text-primary`), `textSecondary` (`--text-secondary`), `textTertiary` (`--text-tertiary`)
    - Accent: `primaryBlue` (`--primary-color`), `primaryBlueHover` (`--primary-color-hover`), `ownBubble` (`--own-bubble`)
    - Borders: `primaryStroke` (`--primary-stroke`), `secondaryStroke` (`--secondary-stroke`)
    - Semantic: `increase` (`--increase`), `increaseInk` (`color-mix(in srgb, rgb(var(--increase)) var(--increase-ink), black)`), `increaseHover` (`color-mix(in srgb, rgb(var(--increase)) 85%, black)`), `decrease` (`--decrease`), `caution` (`--caution`, static `#f09632` on `:root`)
- **Theme engine**: `frontend/src/infra/theme.ts`
  - 10 presets (`PRESETS`): `dark`, `light`, `paper`, `midnight`, `latte`, `frappe` (label `frappé`), `macchiato`, `mocha`, `yotsuba`, `stawbury`. `RETIRED_PRESETS = { bsod: 'mocha' }`.
  - Custom themes via OKLab `derivePalette({ background, accent, text })`: detects `isDark`, tints surfaces 5% and ink/strokes 9% toward accent, enforces `primaryColor >= 3:1` on `background`, `textPrimary >= 4.5:1` and `textSecondary >= 4.5:1` on `backgroundTertiary`, `textTertiary >= 3:1`, `increase`/`decrease >= 3:1`.
  - `ownBubbleOf(p)` = `ensureContrast(p.primaryColor, WHITE, 4.5, BLACK)` so white ink on own chat bubbles passes AA in every theme.
  - `toCssVars(palette)` also computes scheme-dependent scalars: `--sidebar-edge-shadow` (`4px 0 12px -6px rgb(0 0 0 / 0.55)` dark, `0.18` light), `--hover-shade` (`0.15` dark, `0.1` light), `--increase-ink` (`100%` dark, `70%` light; verified >=4.5:1 by `frontend/tests/shield-marker-ink.test.ts`).
  - `applyPalette(p, root)` sets CSS vars + `color-scheme: dark | light` on `:root` (enabling CSS `light-dark()`).
- **Persistence & zero-FOUC boot**:
  - `frontend/src/infra/atoms/settings-atoms.ts`: `themeAtom` (`settings.theme`), `paletteAtom`, `shapeAtom` (`settings.shape`, default `'bubble'` via `frontend/src/infra/shape.ts`). Writes precomputed `{ vars, scheme }` to `localStorage['settings.themeVars']`.
  - `frontend/src/boot/theme.js` (injected before CSS in `frontend/vite.config.mts`) + `frontend/src/main.tsx` apply `settings.themeVars`, font size, and `data-shape` before first paint.
- **Settings UI**: `frontend/src/shared-components/user-modal/AppearanceTab.tsx` (token labels: `background`, `boxes`, `lifted`, `text`, `text 2`, `text 3`, `accent`, `accent hover`, `stroke`, `stroke 2`, `live`, `danger`; `ThemePreview`, `PaletteStrip`, `ShapeSwatch`).

### Surface Elevation & Shape Shift
- **Layer 0 (`bg-background`)**: page canvas (`body`), sticky page bars (`PageFrame`), text inputs (`INPUT`, `SEARCH_BOX`, `MOD_FIELD`), `Select` trigger, sidebar in `block`/`soft` (`UserPanel`), modal left rails (`UserModal`, `ServerRoom` manage), option cards (`OptionCard`), listbox frames (`VoiceTab` `LIST_BOX`), inset bodies in `bubble` (`ProfilePopup`).
- **Layer 1 (`bg-backgroundSecondary`)**: cards (`CARD`, `CARD_LINK` in `frontend/src/app/home/cards.ts`, `GROUP_SQUARE_BOX` in `GroupSquare.tsx`), panels (`panelClassName` in `frontend/src/shared-components/Panel.tsx`), dialogs/modals (`ConfirmDialog`, `UserModal`, `ProfilePopup`, `FriendChat`), floating menus/tooltips (`MenuButton`, `Select` `LIST`, `TIP_CARD`), sidebar in `bubble` (`bubble:bg-backgroundSecondary`), secondary `Button`.
- **Layer 2 (`bg-backgroundTertiary`)**: lifted/active surfaces — active tabs (`TAB_ON` in `frontend/src/utils/tabs.ts`), bubble section header pills (`SECTION_TITLE` in `frontend/src/shared-components/section.ts`), `Segmented` active thumb, peer chat bubbles (`ChatLine`), skeleton bones (`Bone`, `SKELETON`), secondary `sm` button hover, `UserPanel` footer actions, reply quote banners (`ChatPanel`), `PREFIX_TONE.empty`, `AttachTile` (`AttachViews.tsx`).
- **Bubble border-to-fill shift**: In `block` and `soft`, panels/cards/rails separate via `1px solid` `border-primaryStroke`. In `bubble` (default), outer containers frequently drop strokes (`bubble:border-transparent` or `bubble:border-0`) and rely on Layer 0 <-> Layer 1 fill step (`CARD`, `PageFrame` `BUBBLE_HEADER`/`SHELL_LINE`, `UserPanel`, `ChatPanel`, `ChatLine`, `UserModal` rail, `ChannelList`).
- **Inverted dark polarity (Catppuccin)**: In `frappe`, `macchiato`, and `mocha`, `background` (base) is lighter than `backgroundSecondary` (mantle) and `backgroundTertiary` (crust). Never assume `backgroundTertiary` is always lighter than `background` in dark themes; always pick the semantic layer token.

### Borders, Accents, Semantic & Custom Hues
- **Borders & dividers**:
  - `border-primaryStroke` / `divide-primaryStroke`: default 1px structural edge and list divider.
  - `border-secondaryStroke`: emphasized hover stroke (`Button` `sm` secondary, `Select`, `OptionCard`, `UserPanel` actions), `Segmented` active thumb, dashed empty/create/drop zones (`LiveWall` `#empty`, `ExplorePage` `MakeTile`, `GroupsTab` `#groups-empty`).
  - `border-primaryStroke/60`: softer row dividers inside dense log lists (`Inspector`, `GroupMod`).
  - `border-l-4 border-primaryBlue`: canonical page and modal title accent bar (`PageFrame`, `ConfirmDialog`, `UserModal`).
  - `border-b-4` (`LIVE_LINE` `border-increase` / `OFFLINE_LINE` `border-textTertiary` in `section.ts`), transforming to a `h-2 w-2` dot inside a `bg-backgroundTertiary` pill in `bubble`.
  - `border-primaryBlue`: keyboard focus (`focus-visible:border-primaryBlue`), card hover (`CARD_LINK`, `panelClassName(..., true)`, `MosaicTile`, `GroupSquare`), selected option/tab (`OptionCard`, `TAB_ON`, `PICK_LIT`).
- **Accent & ink pairing**:
  - `Button` (`frontend/src/shared-components/Button.tsx`):
    - `primary`: `bg-primaryBlue border-primaryBlue text-background hover:bg-primaryBlueHover` (uses `text-background` so ink flips cleanly across dark and light presets).
    - `secondary`: `bg-backgroundSecondary border-primaryStroke text-textPrimary hover:border-primaryBlue` (`sm` hover uses `bg-backgroundTertiary border-secondaryStroke`).
    - `outline`: `bg-transparent border-primaryBlue text-primaryBlue hover:bg-primaryBlue/10`.
    - `outline-danger`: `bg-transparent border-decrease text-decrease hover:bg-decrease/10`.
    - `danger`: `bg-decrease border-decrease text-white`.
    - `success`: `bg-increase border-increase text-background hover:bg-increaseHover`.
  - Own chat bubbles use `bg-ownBubble text-white` (`ChatLine.tsx`, `FriendChat.tsx`), guaranteed >=4.5:1 by `ownBubbleOf()`.
- **Semantic presence (`PresenceSquare.tsx`)**:
  - `streaming`: diagonal 50/50 hard-stop `linear-gradient(to bottom right, rgb(var(--increase)) 50%, rgb(var(--primary-color)) 50%)`; word = `text-primaryBlue`.
  - `online`: `bg-increase`; word = `text-increase`.
  - `dnd`: `bg-caution` with horizontal `bg-backgroundSecondary` bar; word = `text-decrease`.
  - `offline`: `bg-textTertiary`; word = `text-textSecondary`.
  - Unshielded DMs show no shield and no `caution` orange (`FriendChat.tsx`).
- **Hover, active & tint opacity scale**:
  - Neutral interactive rows: `hover:bg-primaryStroke/10` (`ChatLine`), `hover:bg-primaryStroke/20` (`MenuButton`, `ChannelList`, `VoicePanel`, `ROLE_ROW`), `hover:bg-primaryStroke/25` (`PowerTile` off), `hover:bg-primaryStroke/30` (`BAR_BUTTON`, `ReactionPicker`), `bg-primaryStroke/40` (selected channel/voice row), `hover:bg-backgroundTertiary` (`Select`, `CameraRow`, `DeviceRow`, `AttachMenu` rows), `hover:bg-backgroundTertiary/60` (`TAB_OFF`, `Notifications`).
  - Accent tints: `bg-primaryBlue/5` (`OptionCard` checked, `ChatTab`/`StatsTab` active), `bg-primaryBlue/[0.08..0.09]` (`AvatarDialog` selected, `ShieldToggle` pending bar with `border-primaryBlue/20`), `bg-primaryBlue/10` (`Button` outline hover, `CameraRow`/`DeviceRow` selected, `ReactionChips` yours, `ModTab` `PICKED`, `ChatSource` on), `bg-primaryBlue/15` (`ChatLine` flash, self `Mention`, "you" tag).
  - Danger tints: `bg-decrease/10` (`Button` `outline-danger` hover, `border-decrease/40` error banners, `ComposerSlot` error mark with `hover:bg-decrease/20`, `ChatNotice`), `hover:bg-decrease/15` + `hover:border-decrease/40` (`UserPanel` logout).
  - Media scrims & overlays (theme-independent over video/images): `bg-black/70 border border-white/10 text-white backdrop-blur-sm` (`PILL` in `live-cards.tsx`, `CHIP` in `VideoControls.tsx`, `OfflinePill`, `LastLivePill`), `bg-black/55` (`GroupSquare` live pill), `bg-gradient-to-t from-black/85..90` (`MosaicTile`, `HeroCaption`), `backdrop:bg-black/60` (`ConfirmDialog`, `UserModal`).
  - Translucent floating chat (`#chat-modal.chat-clear` in `globals.css`): saves solid vars to `--solid-*`, forces dark-over-video tokens, uses `rgb(0 0 0 / 0.4)` + `border-color: rgb(255 255 255 / 0.12)` + `backdrop-filter: blur(8px)`, restores solid tokens on `[data-line-actions]`.
- **Group / role / board custom hues**:
  - `GROUP_SWATCHES` (`GroupColorPick.tsx`): 8 swatches (`#5865f2`, `#f85149`, `#3fb950`, `#f2cc60`, `#bc8cff`, `#ff9f43`, `#39d2c0`, `#ff6bcb`).
  - `frontend/src/infra/group-ink.ts`: `autoInk(color)` picks `#fff`/`#000`; `groupInk(color, text)` validates custom hex; `emoteGroupInk(color, bg)` ensures >=4.5:1 AA.
  - `Badge.tsx`: badge pill uses `group.color` + `groupInk`; `GroupCard` band uses `light-dark(color-mix(in srgb, <color> 14%, rgb(var(--background-secondary))), color-mix(in srgb, <color> 20%, rgb(var(--background-secondary))))`.
  - `HomePage.tsx` `GroupRow`: covers full row with group color/banner behind `bg-gradient-to-r from-backgroundSecondary/85 via-backgroundSecondary/75 to-backgroundSecondary/30` so theme ink stays legible; `w-1 bg-primaryBlue` left bar when `server.mine`.
  - `ServerRoom.tsx` `roleInk` & `PersonCard.tsx`: adjusts low-contrast yellow `#f2cc60` in light themes via `light-dark(...)` and runs `ensureContrast(fromHex(role.color), card, 4.5)`.
  - `BuryWall` / `BuryMark` (`bury-wall.ts`): scattered bury bots with `shade(color, -0.14)` stripes and `pastel(color)` mark fill (never balloon art).
  - Rare sanctioned Tailwind color exceptions (entire `main` repo): `amber-400` for starred group avatar outline (`Friends.tsx`, `GroupsTab.tsx`: `border-amber-400 outline outline-1 outline-offset-0 outline-amber-400`, never a star chip), `FavoriteButton` filled star, `ExplorePage` featured chip (`bg-amber-400 text-neutral-900`), and `WatchPage`/`AboutEditor` draft dot; `neutral-700/85` on `MediaView.tsx` lightbox backdrop.

### Automated Build & Lint Gates (`frontend/package.json`)
- `sh frontend/scripts/no-box-shadow.sh`: fails on any `shadow-*`, `box-shadow:`, `boxShadow:` except `.sidebar-edge-shadow` (`box-shadow: var(--sidebar-edge-shadow);` in `globals.css`) and `VideoControls.tsx` speaker `drop-shadow`.
- `sh frontend/scripts/no-native-select.sh`: fails on `<select>`, `<option>`, `<optgroup>`, `<datalist>`.
- `node frontend/scripts/shape-audit.mjs` (+ `frontend/tests/shape-highlights.test.ts`): AST audit failing on hover/focus/active/selected/aria/data `bg-*`/`border-*`/`outline*` without a shape token, hardcoded radii (`rounded-sm|md|lg|xl|2xl|full|none|[px]`) on a highlight, or `outline-*` color/width without bare `outline`.
- `frontend/tests/shield-marker-ink.test.ts`: asserts `--increase-ink` >=4.5:1 AA across all 10 presets.

---

## 2. How It Looks

### Concrete Preset Palette Matrix (`frontend/src/infra/theme.ts`)

| Preset | Scheme | `background` | `backgroundSecondary` | `backgroundTertiary` | `textPrimary` | `primaryBlue` | `primaryStroke` | `increase` / `decrease` |
|---|---|---|---|---|---|---|---|---|
| `dark` (default) | dark | `#0f1115` | `#181b22` | `#20242e` | `#f2f3f5` | `#4f8bff` | `#2a2f3a` | `#3fb950` / `#f85149` |
| `light` | light | `#ffffff` | `#f5f6f9` | `#ebedf2` | `#111318` | `#2563eb` | `#d4d7de` | `#16853e` / `#dc2626` |
| `paper` | light | `#f7f3eb` | `#f0ebe1` | `#e7e1d5` | `#26201a` | `#2558b0` | `#d4ccbd` | `#147d3a` / `#c43024` |
| `midnight` | dark | `#080c18` | `#101525` | `#181f34` | `#e8ecf8` | `#5892ff` | `#222c46` | `#34c759` / `#ff5c54` |
| `latte` | light | `#eff1f5` | `#e6e9ef` | `#dce0e8` | `#4c4f69` | `#8839ef` | `#ccd0da` | `#388f25` / `#d20f39` |
| `frappé` | dark* | `#303446` | `#292c3c` | `#232634` | `#c6d0f5` | `#8caaee` | `#414559` | `#a6d189` / `#e78284` |
| `macchiato` | dark* | `#24273a` | `#1e2030` | `#181926` | `#cad3f5` | `#8aadf4` | `#363a4f` | `#a6da95` / `#ed8796` |
| `mocha` | dark* | `#1e1e2e` | `#181825` | `#11111b` | `#cdd6f4` | `#89b4fa` | `#313244` | `#a6e3a1` / `#f38ba8` |
| `yotsuba` | light | `#ffffee` | `#f0e0d6` | `#e8d2c6` | `#800000` | `#0000ee` | `#d9bfb7` | `#117743` / `#cc1105` |
| `stawbury` | light | `#fff4f9` | `#fde6f1` | `#f9d6ea` | `#4a1c3a` | `#c92271` | `#f2c4de` | `#127a54` / `#c81c3c` |

`*` Catppuccin dark presets invert layer luminance (`background` > `backgroundSecondary` > `backgroundTertiary`).

### Shape Radius Tokens (`frontend/src/app/globals.css`)
- `block` (no `data-shape`): all radii `0px`.
- `soft` (`data-shape="soft"`): `panel`/`control`/`bubble`/`bubble-outer`/`avatar`/`card` = `6px`, `bubble-join` = `2px`, `emote` = `14%`, `cell` = `22%`.
- `bubble` (`data-shape="bubble"`, default): `panel` = `14px`, `control` = `999px`, `bubble` = `16px`, `bubble-outer` = `18px`, `bubble-join` = `5px`, `avatar`/`cell` = `50%`, `card` = `12px`, `emote` = `24%`.

### Rendered Screenshots (`main`)
- Default new-user home (`dark` + `bubble`): `docs/ui-design/img/02-home-dark-bubble.png` — `#0f1115` canvas, `#181b22` bubble sidebar with `.sidebar-edge-shadow`, `#20242e` pill headers, hue-tinted `GroupRow` gradients with `w-1 bg-primaryBlue` membership bars, dark glass `bg-black/70` stream pills.
- Structural square home (`dark` + `block`): `docs/ui-design/img/02-home-dark-block.png` — 0px corners, 1px `primaryStroke` edges, `border-b-4` section headers (`border-increase` / `border-textTertiary`), `bg-background` sidebar.
- Light surface polarity (`paper` + `soft`): `docs/ui-design/img/02-home-paper-soft.png` — warm paper `#f7f3eb` / `#f0ebe1`, 6px radii, light `--sidebar-edge-shadow`, dark-on-light text legibility over group hue gradients.
- Imageboard reference theme (`yotsuba` + `block`): `docs/ui-design/img/02-home-yotsuba-block.png` — `#ffffee` canvas, `#f0e0d6` panels, `#d9bfb7` 1px strokes, `#800000` ink, `#0000ee` accent with `#ffffee` button text.
- Group room (`dark` + `bubble` vs `yotsuba` + `block`): `docs/ui-design/img/02-group-room-dark-bubble.png` and `docs/ui-design/img/02-group-room-yotsuba-block.png` — channel rail (`bg-primaryStroke/40` active, `hover:bg-primaryStroke/20`), own bubble (`bg-ownBubble text-white`) vs peer bubble (`bg-backgroundTertiary`), role ink contrast, `ComposerSlot` footer.
- Expanded left sidebar + DM window (`dark` + `bubble`): `docs/ui-design/img/02-dm-dark-bubble.png` — slim 34px sidebar rows (`Friends.tsx` `ROW_H`), 32px avatars, amber outline on starred `bunni`, hover `PersonCard`, floating unshielded `FriendChat` (`bg-backgroundSecondary`, zero shield/orange).
- Profile / Watch reference header (`dark` + `bubble`): `docs/ui-design/img/02-profile-dark-bubble.png` — `PageFrame person`, `OfflinePill`, `LastLivePill`, `FollowButton`, `bg-backgroundSecondary` tabbed panel with `bg-backgroundTertiary` active tab.
- Appearance settings (`mocha` + `bubble`): `docs/ui-design/img/02-settings-appearance-mocha.png` — inverted Catppuccin base/mantle rail vs pane, `border-l-4 border-primaryBlue` title, all 3 shapes and 10 presets.
- Phone layout (`390×844`, `dark` + `bubble`): `docs/ui-design/img/02-mobile-home-dark-bubble.png` — stacked mobile header, live column, and trending group rows.

---

## 3. How to Replicate on a New Surface (Boards, Catalog, Thread, Sidebar, Composer)

1. **Page shell & header**:
   - Use `PageFrame` (`frontend/src/shared-components/PageFrame.tsx`) — never build a bespoke header bar.
   - Keep `border-l-4 border-primaryBlue pl-3` on page/modal titles and `SECTION_TITLE` (`section.ts`) for section dividers.
2. **Board feed, catalog & thread surfaces** (open A/B — tokens apply to either layout):
   - **Boxed cards vs flat divider rows and card catalog vs list view are NOT decided** (Billy's open A/B `experiment-06/07`). Do not prescribe or ban either layout; apply `main`'s surface tokens cleanly to whichever layout is being built:
     - Canvas stays `bg-background` with zero `box-shadow`.
     - If boxed: use `bg-backgroundSecondary`, `rounded-card border border-primaryStroke hover:border-primaryBlue bubble:border-transparent bubble:hover:border-primaryBlue` (matching `CARD_LINK` in `app/home/cards.ts`).
     - If flat divider rows: separate rows on `bg-background` with 1px `border-primaryStroke` (`divide-y divide-primaryStroke`) and shape-tokenized row hover highlights (`rounded-control`).
   - Regardless of layout: keep single-line metadata (`text-xs text-textTertiary tabular-nums`), fixed-size reserved thumbnail frames (`bg-backgroundTertiary` placeholder box before load so zero layout shift), and **no reaction chips, votes, or anything like likes**.
   - Empty board/thread: centered Remixicon (`size={32}`, `text-textTertiary`) + `<=8` word lowercase line (`text-textSecondary`), never cheerleader copy.
3. **Thread sidebar — MUST match `main`'s app left sidebar (Billy decision 01)**:
   - Match `Friends.tsx` (`PersonRow`/`GroupRow`/`Head`) — **never** build tall ~64px thumbnail cards per thread and **never** borrow `ServerRoom.tsx`'s `ChannelList` `bg-primaryStroke/40` wash.
   - Header: match `Friends.tsx` `Head` (`text-xs font-semibold uppercase leading-none tracking-wider text-textTertiary`, compact 1-line 16px bar with `{word} {count}`, no tooltip on back caret).
   - Rows: pinned strictly to **one line** at `Friends.tsx` `ROW_H` (`h-[calc(2rem+2px)]` = 34px desktop, `max-md:h-[calc(2.5rem+4px)]` = 44px phone) with a **small 32px square thumb** (`h-8 w-8 rounded-control border border-primaryStroke shrink-0`, `max-md:h-10 max-md:w-10`, like `GroupMark` in `Friends.tsx:463`), 1-line truncated subject (`text-sm font-semibold truncate`), and quiet counts + compact context (short OP snippet or last-reply age in `text-xs text-textTertiary tabular-nums`) on that single row.
   - Hover/selected treatment: match the app sidebar (`Friends.tsx:199,451`) — `rounded-control border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue`, with the current row highlighted via the app sidebar's crisp stroke (`border-primaryStroke`), **never** the channel-list wash (`bg-primaryStroke/40`) and **never** a filled `bg-primaryBlue/10` card.
4. **Thread reply composer — MUST reuse `main`'s group chat composer (Billy decision 03)**:
   - Reuse `ComposerSlot` (`frontend/src/shared-components/ComposerSlot.tsx`), `ChatTextBox` (`frontend/src/shared-components/ChatTextBox.tsx`), `AttachMenu` (`frontend/src/shared-components/AttachMenu.tsx` with the `+` trigger), and `PILL` / `IN_PILL` / `COMPOSER_SLOT` / `FIELD_BUTTON` (`frontend/src/shared-components/input.ts`) — exact same wiring as `ChatPanel.tsx:1487-1565`.
   - Placeholder: one lowercase word (`comment` or `reply`).
   - Support voice notes and multiple images via `AttachMenu` (`AttachImages` + `AttachVoice`, `AttachViews.tsx`).
   - Image attachments: **thumbnails only** (`AttachTile` 88×88 / 80×80 square in `AttachViews.tsx`). **Never** show filename, resolution, or dimensions. **Never** add a replace button or a camera chip. The tile is the hit area: hover, then click or drop, replaces that file. The top-right `×` (`AttachViews.tsx:182-190`, `h-6 w-6`) is `opacity-0` until hover or `focus-visible`, and painted under `@media (hover: none)`. The phone hit stays `max-md:after:-inset-2.5`.
   - Replying/quoting bar: reuse `ChatPanel.tsx:1458-1485`'s `#chat-replying` preview strip (`border-l-2 border-primaryBlue bg-backgroundTertiary py-0.5 pl-2 text-xs`, `Esc` clears) — never insert `>>id` quote text into the composer and never shift the composer with inline errors/help lines.
5. **Post images — MUST reuse `main`'s `MediaView` full-page viewer (Billy decision 04)**:
   - Reuse `MediaView({ items, at, shown, onStep, onClose })` (`frontend/src/shared-components/MediaView.tsx`, with its `bg-neutral-700/85` lightbox scrim and `CHIP`/`CHIP_BUTTON` dark-glass top controls) — identical to `ChatPanel` / `MediaGallery`.
   - `items` contains every image in the thread in post order so arrows step across the thread's images; header displays poster + time, download, and close.
   - Thumbnails in posts stay fixed reserved-size boxes (`bg-backgroundTertiary` while loading) so clicking never expands inline or shifts post layout.
   - **Never** draw a resolution badge (e.g. `220×220`) or expand icon over post thumbnails, and never build a bespoke lightbox, native `<dialog>` viewer, or inline grow-expand.
6. **Posters, post row actions & replies — MUST match `main` group chat (Billy decision 05)**:
   - **Poster identity**: delete hex IDs (`09fc33e1`) completely. Give each poster a seeded bury avatar (`frontend/src/shared-components/bury-wall.ts` `buryMarkPal`/`buryPixels`/`BuryMark`, rendered like `ChatLine`); signed-in posters use their account identity (`Face`). Tapping a signed-in poster calls **`openProfilePopup`** (`frontend/src/infra/atoms/profile-popup-atoms.ts:14`, opening `ProfilePopup` as `ChatPanel.tsx:175` / `ProfileLink.tsx` do; `PersonCard` is only the hover/focus peek card). **Guest posters are not tappable for now** (matching `ChatPanel.tsx:182`).
   - **Post actions**: reuse `ChatLine`'s row action bar & menu (`LineActions` / `MoreMenu` in `ChatLine.tsx:200-310`, `rounded-control border border-primaryStroke bg-backgroundSecondary`, containing reply and report post). Omit `onReact` and `ReactionChips` — **no reaction chips or anything like likes**. Delete `#50029` post-number quote buttons and their `"quote"` tooltip — post numbers are never rendered as UI.
   - **Replying / quoting**: zero `>>50039` text quoting or `>>id` regex parsers. Clicking reply sets the reply target, showing `ChatPanel.tsx:1458-1485`'s `#chat-replying` preview strip (`border-l-2 border-primaryBlue bg-backgroundTertiary py-0.5 pl-2 text-xs`, `Esc` clears). Sent replies render `ReplyQuote` (`ChatLine.tsx:332-375`, `border-l-2 border-primaryStroke pl-1.5 text-xs`) embedded above the body; clicking jumps to the original post.
7. **Post actions, buttons, pickers, errors & modals**:
   - Every action uses `Button` / `buttonClassName` (`frontend/src/shared-components/Button.tsx`): `primary` for submit, `size="sm"` for row actions, `outline` for forward row action, `outline-danger` for destructive.
   - Option pickers use `Select` (`frontend/src/shared-components/Select.tsx`) or `Segmented` (`Segmented.tsx`) — never native `<select>`.
   - Errors/notices open `ConfirmDialog` (`closable alone` with `heroIcon`/`heroDanger`, `frontend/src/shared-components/ConfirmDialog.tsx`) or use `ComposerSlot`'s fixed error mark (`#id-error`), never inline red text or toasts.
   - Icons-only controls get `aria-label` + `<Tooltip>` above; **no tooltip** on modal close `×`, back caret, picture picks, or redundant labels; never `title=`.
   - Motion: `active:scale-[0.97]` only for press; `ease-out <300ms` on `transform`/`opacity`; honor `prefers-reduced-motion` and `@media (hover: hover)`.

---

## 4. Anti-Patterns Seen in AI-Built Surfaces

- **Hardcoded colors & dark-only assumptions**: raw `bg-zinc-*`, `bg-neutral-*`, `text-white` on non-media panels, `#hex` borders/pills, or `rgba(...)` backgrounds that break `paper`, `light`, `yotsuba`, `stawbury`, and Catppuccin `mocha`.
- **Elevation slop**: `shadow-*`, `drop-shadow-*`, `ring-*` used as glow/shadow, glassmorphism on normal UI boxes, or glowing colored outlines instead of 1px `border-primaryStroke` / `border-primaryBlue` + Layer 0/1/2 fill steps.
- **Fat sidebar cards (Billy decision 01)**: 64px rounded thumbnails, 2-line titles, padded bordered cards per thread, `bg-primaryStroke/40` channel-list wash, or filled `bg-primaryBlue/10` selected boxes instead of `main`'s 1-line 34px `Friends.tsx` app sidebar rows.
- **Bespoke composer & bloated attachment rows (Billy decision 03)**: standalone textarea card with resize handle, scattered circular icon buttons outside `+`, attachment rows printing filenames + `1440×960` pixel dimensions, or an explicit **replace** button anywhere.
- **Inline image expand & resolution badges (Billy decision 04)**: clicking a post image to grow it inline (shifting post layout), overlaying `220×220` resolution pills or expand glyphs on thumbnails, or building a bespoke lightbox instead of reusing `MediaView.tsx`.
- **2000s imageboard artifacts & social bloat (Billy decision 05)**: hex poster IDs (`09fc33e1`), `#50029` clickable post-number quote buttons with `"quote"` tooltips, `>>50039` inline text quotes/parsers, reaction chips, votes, or anything like likes — instead of bury avatars, `openProfilePopup` on signed-in posters (guests non-tappable for now), `ChatLine` `LineActions` menu (without reactions), `#chat-replying` preview, and `ReplyQuote`.
- **Banned post-signature feature (Billy decision 02)**: any trace of the removed post-signature feature (inputs, icons, labels, CSS, props, mock data, docs, tests, or types) is an **automatic fail**.
- **Over-built, unasked-for bloat (Billy follow-up)**: 15+ custom components, bespoke state machines, preset quick-pick chips, emoji slots, save buttons where autosave fits, info `(i)` tooltips, star chip icons, redundant labels, or multi-step modals for routine actions (reply, quote, image expand/flip, board switching).
- **Layout-shifting inline feedback**: error lines, helper paragraphs, "posted!" banners, or confirmation text appearing inline after an action and pushing the thread or composer.
- **Shape & focus violations**: `hover:bg-*` on bare unrounded elements, hardcoded `rounded-lg`/`rounded-md`/`rounded-full` instead of shape tokens, `focus-visible:outline-primaryBlue` without bare `outline`, or native `<select>`.
- **Wordy/corporate copy & code comments**: any UI string >8 words, explainer paragraphs under headers, "be the first to post!" cheerleading, multi-word placeholders, or any code comments.

---

## 5. Rubric (100 Points)

Automatic fail gates (any violation caps the surface as **FAIL** regardless of total score):
- Any `box-shadow`, `shadow-*`, `drop-shadow`, or `ring-*` as shadow outside `.sidebar-edge-shadow` / `VideoControls.tsx` (`no-box-shadow.sh`).
- Any native `<select>`, `<option>`, `<optgroup>`, `<datalist>` (`no-native-select.sh`).
- Any code comments (`.cursor/rules/no-comments.mdc`).
- Any occurrence of the removed post-signature feature anywhere in code, tests, CSS, copy, or mocks (Billy decision 02).

| # | Criterion | Pts | Gate | Check (Code & Visual) |
|---|---|---:|---|---|
| 1 | **Token-only color palette** | 6 | — | Code: grep for Tailwind palette colors (`bg/text/border-(slate\|gray\|zinc\|neutral\|stone\|red\|blue\|green\|yellow\|purple\|pink\|indigo\|orange\|teal\|cyan\|emerald\|rose\|sky\|violet\|fuchsia\|lime)-`), inline `#hex` / `rgb()` / `hsl()` outside sanctioned media scrims or `amber-400` star outline. Visual: switches cleanly on theme change with zero frozen colors. |
| 2 | **Zero box-shadow / ring-shadow** | 6 | AUTO-FAIL | Code: `sh frontend/scripts/no-box-shadow.sh` passes + zero `ring-` or `drop-shadow` in board/thread files. Visual: boxes defined purely by 1px strokes and surface steps. |
| 3 | **Three-tier surface hierarchy** | 6 | — | Code: canvas uses `bg-background`, panels/cards/dialogs use `bg-backgroundSecondary`, lifted/active/skeleton/quote slots use `bg-backgroundTertiary`. Visual: clear layer separation in `dark`, `paper`, and inverted-polarity `mocha`. |
| 4 | **Border & divider discipline (incl. bubble shift)** | 6 | — | Code: 1px `border-primaryStroke` / `divide-primaryStroke` default, `border-secondaryStroke` hover/dashed, `border-l-4 border-primaryBlue` titles; outer containers drop strokes cleanly in `bubble` (`bubble:border-transparent`) where fill steps carry separation. Visual: inspect `block`, `soft`, `bubble`. |
| 5 | **Shape-token highlights & focus outlines** | 5 | — | Code: `node frontend/scripts/shape-audit.mjs` passes with zero new `SQUARE` hacks; zero hardcoded `rounded-sm\|md\|lg\|xl\|2xl\|full` on highlights; boxed controls use `focus-visible:border-primaryBlue focus-visible:outline-none`, others use `focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue`. |
| 6 | **Multi-theme parity (all 10 presets + custom)** | 6 | — | Visual + Code: inspect `dark`, `paper`, `mocha`, `yotsuba`, `stawbury` in `block` and `bubble`; native feel in `yotsuba` (dense 1px strokes, readable `#800000` ink, `#0000ee` accent); zero contrast failures (>=4.5:1 body text). |
| 7 | **Primary accent & semantic status discipline** | 4 | — | Code: `bg-primaryBlue` / `bg-increase` pair with `text-background` (never hardcoded `text-white`); `bg-decrease` / `bg-ownBubble` pair with `text-white`; `caution` used only for DND/warning, never unshielded chrome; `primaryBlue` reserved for commit actions, focus, active indicators, and links. |
| 8 | **Hover, active & media-scrim opacity conventions** | 4 | — | Code: neutral row hover uses `primaryStroke/10..30` or `backgroundTertiary`; `primaryBlue/5..15` tints are reserved for option cards, self-mentions, and jump flashes (**never** thread sidebar selected rows, which follow the app sidebar highlight); danger tint uses `decrease/10..20`; media badges/scrims use `bg-black/70 border-white/10 text-white` or `from-black/85..90`. |
| 9 | **Board/group hue & contrast safety** | 4 | — | Code: any custom board/group hue runs through `groupInk` / `ensureContrast` / `light-dark(color-mix(...))` or sits behind `from-backgroundSecondary/85` gradient veil; never raw user hex or dark `hsl()` directly behind theme ink. |
| 10 | **Hard repo rules, primitives & banned-feature gate** | 4 | AUTO-FAIL | Code: `Button`/`buttonClassName` on all actions (no bare word buttons); `Tooltip` only (no `title=`, no tooltip on close `×`/back caret/redundant labels); Geist font; 1-word lowercase placeholders; <=8-word lowercase copy; zero inline layout-shifting errors (use `ConfirmDialog` or `ComposerSlot` error slot); `no-native-select.sh`; zero comments; zero occurrences of the removed post-signature feature. |
| 11 | **Thread sidebar parity with `main` app sidebar (Billy decision 01)** | 6 | HARD | Code + Visual vs `Friends.tsx` (`ROW_H`, `RAIL_FACE`, `Head`): strictly 1-line rows at `ROW_H` (34px desktop / 44px phone), 32px square thumb (`40px` phone), 1-line truncated subject, quiet counts + useful context (OP snippet or last-reply age), `Head` header style, app sidebar highlight (`border-primaryStroke` — never `ChannelList`'s `bg-primaryStroke/40` wash or `bg-primaryBlue/10` cards). Zero fat ~64px cards. |
| 12 | **Thread reply composer & attachments parity (Billy decision 03)** | 6 | HARD | Code + Visual vs `ChatPanel.tsx` (`ComposerSlot`, `ChatTextBox`, `AttachMenu`, `AttachViews`, `PILL`/`IN_PILL`): reuses group chat composer rather than bespoke textarea card; `+` menu supports multiple images + voice; image attachments show thumbnails only (zero filename, zero dimensions/resolution, zero replace buttons anywhere — the tile is the replace hit area (no visible button, no camera chip), and the top-right `×` is hover-only on a pointer that hovers and painted under `@media (hover: none)`). |
| 13 | **Post images open `MediaView` full-page viewer (Billy decision 04)** | 6 | HARD | Code + Visual vs `MediaView.tsx`: reuses `MediaView({ items, at, shown, onStep, onClose })` across all thread images in post order (poster + time, download, close, arrow stepping); thumbnails keep fixed reserved size (never expand inline); zero resolution badges (e.g. `220×220`) or expand icons on post images; zero bespoke lightbox/viewer code. |
| 14 | **Posters, row actions & group-style replies (Billy decision 05)** | 6 | HARD | Code + Visual vs `ChatLine.tsx` / `ChatPanel.tsx` / `bury-wall.ts`: zero hex poster IDs (`09fc33e1`); seeded bury pfp per poster (or account `Face` when signed in); tapping signed-in poster calls `openProfilePopup` (`PersonCard` is hover-only; guest posters not tappable for now); `ChatLine` `LineActions`/`MoreMenu` (reply + report post, zero reaction chips or likes); zero `#50029` post-number quote buttons; group-style `#chat-replying` preview + embedded `ReplyQuote` jump instead of `>>id` text quotes. |
| 15 | **Daily-use UX (Billy follow-up)** | 7 | — | Visual + Interaction: reading long threads, group-style replying, expanding/flipping images via `MediaView`, and jumping between threads and boards are instant, obvious, low-friction; zero dead clicks, zero unnecessary modals, zero hunting for controls. |
| 16 | **Restraint & less code (Billy follow-up)** | 6 | — | Code: counts components, props, local states, and custom primitives vs reusing `main`; penalizes any feature nobody asked for or any surface a human using `main` parts could write in noticeably fewer lines. |
| 17 | **Surface refinement & visual rhythm (Billy follow-up)** | 6 | — | Visual + Code: consistent row pitch, alignment, border geometry, padding rhythm, crisp `active:scale-[0.97]` ease-out `<300ms` transitions, fixed-size media boxes (zero pop-in), zero competing badges/chrome clutter. |
| 18 | **The "Would Billy use this?" test (Billy follow-up)** | 6 | — | Holistic review grounded in Billy's taste notes and decisions: would he choose to spend time here daily instead of scrapping it to hand-build in 5 hours? |

**Total: 100 points** (Core Color/Theme/Surfaces + Hard Gates: 51 pts | Billy Decisions 01, 03, 04, 05: 24 pts | Billy Daily-Use / Restraint / Refinement / Would-Use: 25 pts).
