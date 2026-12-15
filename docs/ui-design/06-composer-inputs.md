# 06 — Composer and Inputs

Scope: `ComposerSlot`, `ChatTextBox`, `AttachMenu`, send button, inputs, text areas, toggles/checkboxes, file drop & paste, disabled/validation/shake states, and how board catalog & thread reply composers must reuse them.

Baseline: `origin/main` (`4f9e266`). Screenshots captured from live `main` dev server (`docs/ui-design/img/06-*.png`).

---

## 1. How It Is Built

### Core tokens & base styles
- **Radius tokens** (`frontend/tailwind.config.ts`, `frontend/src/app/globals.css`, `frontend/src/infra/shape.ts`):
  - Only radius scale on site: `rounded-none`, `rounded-panel`, `rounded-control`, `rounded-bubble`, `rounded-bubble-outer`, `rounded-bubble-join`, `rounded-avatar`, `rounded-card`, `rounded-emote`, `rounded-cell`. Never hardcode px radii on interactive highlights.
  - Shapes (`DEFAULT_SHAPE = 'bubble'`):
    - `block`: all `--r-* = 0px`
    - `soft` (`[data-shape='soft']`): `--r-panel/control/bubble/avatar/card = 6px`, `--r-bubble-join = 2px`
    - `bubble` (`[data-shape='bubble']`): `--r-panel = 14px`, `--r-control = 999px`, `--r-bubble = 16px`, `--r-card = 12px`, `--r-avatar = 50%`
  - Tailwind shape variants: `soft:`, `bubble:`, `beside:`.
  - Bubble icon sizing rule (`globals.css`): `:root[data-shape='bubble'] :is(button, a).rounded-control[aria-label]:not([data-icon14])... > svg { width: 18px; height: 18px; }`. Add `data-icon14=""` on dense `14px` icon buttons so bubble mode does not upscale them.
- **Colors & themes** (`frontend/src/infra/theme.ts`, `frontend/tailwind.config.ts`):
  - 10 presets (`dark`, `light`, `paper`, `midnight`, `latte`, `frappe`, `macchiato`, `mocha`, `yotsuba`, `stawbury`) + custom derived palettes via CSS vars (`background`, `backgroundSecondary`, `backgroundTertiary`, `textPrimary`, `textSecondary`, `textTertiary`, `primaryBlue`, `primaryBlueHover`, `primaryStroke`, `secondaryStroke`, `increase`, `decrease`, `caution`).
  - Zero `box-shadow` (`boxShadow: {}` in `tailwind.config.ts`, enforced by `frontend/scripts/no-box-shadow.sh`). Every container/control is a `1px` stroke.
- **Typography & motion** (`frontend/tailwind.config.ts`, `frontend/src/infra/motion.ts`):
  - Font: `Geist Variable` sans, `Geist Mono Variable` mono.
  - Mobile anti-zoom (`globals.css` `@media (max-width: 767.98px)`): `textarea, [data-composer], select, input:not(...)` forced to `font-size: max(16px, 1rem) !important`.
  - Base input focus (`globals.css` `@layer base`): `input, textarea { @apply focus:border-primaryBlue focus:outline-none; }`.
  - Press: `active:scale-[0.97] motion-reduce:active:scale-100`. Enter/exit: `cubic-bezier(0.23,1,0.32,1)` (`EASE_OUT_CLASS`), `< 300ms`, animating only `transform`/`opacity`. `future.hoverOnlyWhenSupported: true`.
  - Validation shake: `animate-shake` (`0.4s ease-in-out`, ±4px horizontal keyframes at `20/40/60/80%`), always gated with `motion-safe:`.
  - Attach enter: `animate-attach-in` (`120ms EASE_OUT`, `opacity: 0; translateY(4px)`).

### Shared input class constants (`frontend/src/shared-components/input.ts`)
- `INPUT`: `w-full rounded-control border border-primaryStroke bg-background px-2.5 py-[calc(3px+0.125em)] text-base leading-[1.125] text-textPrimary placeholder:text-textTertiary focus:border-primaryBlue disabled:opacity-40 max-md:min-h-10 max-md:text-[length:max(1rem,16px)]`
- `PILL`: `bubble:gap-1 bubble:rounded-control bubble:border bubble:border-primaryStroke bubble:bg-background bubble:p-1 bubble:focus-within:border-primaryBlue bubble:max-md:p-[3px]` — collapses outer controls + text box into one unified pill in `bubble` mode.
- `IN_PILL`: `bubble:border-transparent bubble:bg-transparent bubble:max-md:min-h-8` — strips inner borders inside `PILL`.
- `COMPOSER_SLOT`: `flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-background text-textSecondary transition-colors duration-100 hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none`
- `INPUT_BUTTON`: `px-3 py-[3px] text-base leading-snug max-md:min-h-10`
- `CONTROL_HEIGHT`: `h-7 max-md:h-11`
- Touch hit expansion (visual stays compact, tap area ≥ 44px on phones): `FIELD_TAP`, `FIELD_BOX`, `FIELD_BUTTON`, `FIELD_BUTTON_SQUARE` (`max-md:after:-inset-0.5` / `bubble:max-md:after:-inset-1.5`).
- Prefix inputs: `PREFIX_TAG` + `PREFIX_TONE` (`empty` | `filled` | `bad`), used by `PrefixField.tsx` and `WordsUnlock.tsx`.

### Composer stack
- **`ComposerSlot`** (`frontend/src/shared-components/ComposerSlot.tsx` + `frontend/src/infra/composer-state.ts`):
  - Unified state machine: `ComposerState = ready | prompt | blocked | busy`, plus `ComposerFlash = { kind: 'error' | 'confirm', text, at }` (`FLASH_MS = 3000`, `COUNT_FROM = 50`, `MAX_WORDS = 8`).
  - Layout: single horizontal `items-end gap-2` row (`PILL` in `bubble`; `bubble:has-[[data-composer][data-multi]]:rounded-card` snaps pill to `12px` card on multiline). Zero rows added above or below for errors or status.
  - Slots:
    - Left: `attach` (in `ready`) or `StateIcon` with `Tooltip` (`prompt`/`blocked`/`busy`).
    - Middle: `lists` (portaled/positioned autocomplete) + `<label className="relative flex min-w-0 flex-1">{field(fieldProps)}</label>` + late char counter (`count < 50`, `pr-12`, red bold `< 0`) or `Countdown`.
    - Right: `send` (primary `Button`, `RiArrowUpLine` `18px`, `h-8 w-8`) | `action` (`Button variant="primary" size="sm"`) | `busy` spinner | `error` (`RiErrorWarningFill`, `border-decrease text-decrease`, open `Tooltip`, re-triggered `data-shake` reflow in `useEffect`).
  - Accessibility: single `sr-only aria-live="polite"` announcement region.
- **`ChatTextBox`** (`frontend/src/shared-components/ChatTextBox.tsx`, `frontend/src/infra/composer-text.ts`, `frontend/src/shared-components/composer-dom.ts`):
  - `contentEditable` `role="textbox" aria-multiline="true" data-composer=""`.
  - Auto-grows via `fitComposer` up to `MAX_COMPOSER_LINES = 6`, then scrolls internally (`overflow-y: auto`). Sets `data-multi` (triggers pill→card radius) and `data-empty` (renders CSS `data-[empty]:before:content-[attr(data-placeholder)]`).
  - Keyboard: `Enter` sends (`isSendKey` ignores Shift + IME composition), `Shift+Enter` inserts newline.
  - Plain-text paste (`plainPaste`), inline `:emote:` `<img>` rendering, undo/redo history (`HISTORY_GAP_MS = 800`, `HISTORY_MAX = 100`).
  - Exposes standard input properties (`value`, `selectionStart`, `selectionEnd`, `setSelectionRange`, `insertText`, `form`) so cursor-based insertion (e.g., `@mentions` or `:emotes:`) works identically to `<textarea>`.
- **`AttachMenu` + `AttachViews` + `ChatAttach`** (`frontend/src/shared-components/AttachMenu.tsx`, `AttachViews.tsx`, `ChatAttach.tsx`, `frontend/src/infra/attach-menu.ts`, `chat-attach.ts`):
  - Trigger: single `+` button (`RiAddLine`, `aria-label="attach"`, **no `Tooltip`** — picture-pick rule). Shows blue badge (`-right-1 -top-1 h-4 min-w-4 rounded-avatar bg-primaryBlue text-[10px]`) when items queued, or red pulsing dot when recording voice.
  - Panel: portaled above trigger (`ATTACH_GAP = 6`), registered with `useStackedWindow(pop, 'attach', shown)`, `rounded-panel border border-primaryStroke bg-backgroundSecondary motion-safe:animate-attach-in`. Menu width `11.5rem`; subview width `w-80` (`max-md:w-[calc(100vw-20px)]`).
  - Subviews (`image`, `voice`, `emotes`, `mood`): all share `AttachHeader` (`h-10 max-md:h-12` + back button) and a single **1×N horizontal strip** `AttachRow` (`h-[112px] max-md:h-[104px] p-3 gap-2`) of `AttachTile` (`88×88px` desktop, `80×80px` phone).
  - Image tiles (`ImageView`): `<img className="h-full w-full object-cover" />` only. Upload progress overlay (`bg-background/45` + `3px` blue bottom progress bar), failed retry (`border-decrease` + `RiRefreshLine`), small top-right `Remove` `×` (`absolute right-1 top-1 h-6 w-6`, `RiCloseLine size={14}`, with `max-md:after:-inset-2.5` touch expansion — always painted on `main` where `ImageView` does not swap files; on boards Decision 03 makes `×` hover-only on desktop and painted under `@media (hover: none)`). The board tile is the replace hit area. There is no camera chip. The `+` add tile (`ADD_TILE`) while `pictures.length < max`. Zero filename, zero dimensions/resolution, zero replace button.
  - Voice view (`VoiceView`): records, previews waveform, sends/removes voice notes inside the exact same `+` menu pattern.
  - Errors open `NoticeDialog` (`id-error`); never shift composer height.
- **File drop & paste** (`frontend/src/shared-components/FileDrop.tsx`, `frontend/src/infra/file-drop.ts`, `ChatAttach.tsx`):
  - `installDropGuard()` in `main.tsx` stops browser tab hijacking on stray drops.
  - `useFileDrop` + `DropTarget` (`border-2 border-dashed border-primaryBlue bg-background/70 rounded-[inherit]` + `"drop to upload"` pill, zero shadow, zero hardcoded z-index).
  - `DropSinkContext` / `useOfferDrop` lets a room page delegate drops into the active composer.
  - Clipboard image paste via `pasteFiles(e, pickFiles)`.
- **Autocomplete popups**: `EmoteComplete.tsx`, `MentionComplete.tsx`, shared panel/row tokens in `frontend/src/utils/match.ts` (`PICK_PANEL`, `PICK_ROW`, `PICK_LIT`, `PICK_DIM`, with `soft:px-1 bubble:px-1` + `rounded-control`).
- **Real consumers**: `ChatPanel.tsx` (`#chat`, `#chat-replying` bar, `keepFocus` from `infra/keyboard.ts`, rate-limit countdown send button), `FriendChat.tsx` (`#friend-chat`, `MobileSheet` with `COMPOSER_BOTTOM` safe-area padding).

### Form controls across `main`
- **`Button`** (`frontend/src/shared-components/Button.tsx`): `primary` | `secondary` | `success` | `danger` | `outline` | `outline-danger`; `md` (`px-5 py-3 disabled:opacity-40`) | `sm` (`px-3 py-1.5 text-sm max-md:min-h-11 disabled:opacity-50`); `buttonClassName(...)` for links/labels; `DisabledGroup` (`group-disabled.tsx`) avoids double-dimming.
- **`SearchInput`** (`frontend/src/shared-components/SearchInput.tsx`, `ChatSearch.tsx`): the **only** search box allowed on the site (enforced by `search-input.test.ts`). `RiSearchLine` `16px` at `left-[9px]`, `pl-9 pr-1`, `min-h-8 max-md:min-h-10`, `placeholder="search"`, clear `×` (`Tooltip content="clear"`).
- **`Select`** (`frontend/src/shared-components/Select.tsx`): custom portaled combobox+listbox (`rounded-card p-1`, `RiExpandUpDownLine`, `RiCheckLine`, typeahead). Native `<select>`, `<option>`, `<optgroup>`, `<datalist>` are forbidden (`no-native-select.sh`).
- **Toggles & pickers**:
  - `Switch` (`shared-components/Switch.tsx`): `h-5 w-9`, `16px` thumb (`h-4 w-4`), `role="switch"`.
  - `LabeledSwitch` (`shared-components/LabeledSwitch.tsx`, used by `VisibilityToggle.tsx`): `h-[34px] max-md:h-10`, `26×26px` icon knob, invisible CSS grid stack keeps width constant across states.
  - `Checkbox` (`shared-components/user-modal/parts.tsx`): `16×16px` `appearance-none` + `RiCheckLine` `12px`, `soft:rounded-[3px] bubble:rounded-[5px]`.
  - `OptionCard` (`parts.tsx`): radio card (`relative` `<label>` + `sr-only` `<input type="radio">`, `border-primaryBlue` + `ON` label when checked).
  - `ShowTile` (`ChatTab.tsx`): `role="checkbox"` visual card.
  - `Segmented` (`Segmented.tsx`, `h-7`), `Stepper` (`Stepper.tsx`, `h-7 max-md:h-10`), `Slider` (`Slider.tsx`).
- **Profile and banner replace (`PicturePick`)** (`frontend/src/shared-components/PicturePick.tsx`): the avatar and banner picker. Desktop hover reveals `bg-black/50` + `RiCameraLine` (`opacity-0 group-hover:opacity-100`); phones (`[@media(hover:none)]`) show a corner camera chip. A board attach tile does not use this chip. The tile itself is the hit area.
- **Text areas & autosave**: `StatusBubble` (`ProfileTab.tsx`): fixed `h-16` box, autosaves (`800ms` debounce / blur / Enter), no save button, late counter appears past `100` chars in pre-reserved space (`invisible` when hidden), clear `×` with no tooltip.
- **Validation faults**: `ServerRoom.tsx` channel input & `AppearanceTab.tsx` `HexField` — `aria-invalid`, `border-decrease`, `motion-safe:animate-shake`, optional right `RiErrorWarningLine` tooltip, zero inline error lines below the field.
- **Related `main` primitives binding on thread surfaces**:
  - **Left sidebar (Decision 01 & R1)** (`shared-components/Friends.tsx`, `FriendsSkeleton.tsx`, `utils/tabs.ts:20`): **one-line** rows (`ROW_H`: `h-[calc(2rem+2px)]` desktop / `max-md:h-[calc(2.5rem+4px)]` phone), `32×32px` thumb (`h-8 w-8`), `1px` hover `border-primaryStroke`, `text-sm font-semibold truncate` title, `HEAD_PX = 16` uppercase `text-xs font-semibold tracking-wider text-textTertiary` header. **Current thread row (R1)**: keep the `Friends.tsx` row classes unchanged (`border`), swap `border-transparent` for `border-primaryBlue` at rest (matching `TAB_ON` in `utils/tabs.ts:20`; the `1px` border is always present so nothing shifts), add `aria-current="page"` on the link, and use **no fill** (any fill fails, including the channel-list wash `bg-primaryStroke/40`).
  - **Media viewer (Decision 04)** (`shared-components/MediaView.tsx`): `MediaView({ items, at, shown, onStep, onClose })` — full-page modal with poster + time header, download, close, and arrow stepping across all media in post order.
  - **Group reply bar, row menu & poster identity (Decision 05 & R2)**:
    - Reply target bar (`shared-components/ChatPanel.tsx`: `room.replyAtom`, `#chat-replying`, `border-l-2 border-primaryBlue bg-backgroundTertiary py-0.5 pl-2 text-xs`, `#chat-reply-cancel` `h-6` `×`, `Escape` clears and refocuses `ChatTextBox`). **Boards-only preview (R2)**: inside the existing truncating span (`min-w-0 flex-1 truncate`) after the name, render `quoteWords` (`ChatLine.tsx`) as a visible `text-textTertiary` span in place of `ChatPanel.tsx`'s `sr-only` span, keeping it to one line with an ellipsis (`h-6` cancel button sets height so nothing shifts). Never edit `ChatPanel.tsx` or `FriendChat.tsx` on `main`.
    - Message row menu & quoted-reply block (`shared-components/ChatLine.tsx`): `LineActions` / `MenuButton` (`reply`, `report post`, extensible for mod actions) + embedded `ReplyQuote` above reply text clicking to jump to original.
    - Poster identity & user card: signed-in posters show their account identity and tapping them calls `openProfilePopup` (`infra/atoms/profile-popup-atoms.ts` → `ProfilePopup.tsx`; `PersonCard` is hover-only). Guest/anon posters render seeded `BuryMark` (`shared-components/bury-wall.ts`: `buryMarkPal(seed)` / `buryPixels`, as `GroupMark` uses it) and are **not tappable for now**.

---

## 2. How It Looks

| Surface / State | Visual spec | Reference screenshot |
|---|---|---|
| Group composer (default `bubble` + `dark`) | Single unified pill (`PILL`), `1px` `border-primaryBlue` on focus, `32×32px` `+` slot left, single-line `ChatTextBox` middle, `32×32px` primary `↑` right. Right pane shows `SearchInput` (`placeholder="search"`). | ![Group composer](img/06-group-composer-desktop.png) |
| Multiline `bubble` transition | On line 2 (`data-multi`), outer `PILL` snaps from `999px` to `rounded-card` (`12px`); `+` and `↑` pin to bottom (`items-end`). Auto-grows to 6 lines then scrolls. | ![Multiline composer](img/06-group-composer-multiline.png) |
| `AttachMenu` menu view | Portaled `11.5rem` `rounded-panel` `bg-backgroundSecondary` `1px` stroke floating `6px` above `+`. Three rows (`image`, `voice message`, `emotes`) with `rounded-control` hover fills. | ![Attach menu](img/06-group-attach-menu.png) |
| `AttachMenu` image subview (`1×N`) | `w-80` panel, `h-10` back header (`← image`), `112px` single horizontal row of `88×88px` square `AttachTile`s (thumbnails only, top-right `24×24px` `×`, `+` add tile). | ![Attach image](img/06-group-attach-image.png) |
| `block` shape + `yotsuba` theme | All radii collapse to `0px`; `+`, `ChatTextBox`, and `↑` render as separate `1px`-stroked boxes in Yotsuba cream/salmon/maroon/blue tokens automatically. | ![Block Yotsuba](img/06-group-composer-block-yotsuba.png) |
| DM floating composer + search | Same `ComposerSlot` inside draggable `FriendChat`; `SearchInput` + filter chips (`from`, `has`, `before`, `after`) above message list. | ![DM composer](img/06-dm-composer-desktop.png) |
| Error flash (zero layout shift) | Outer border turns `border-decrease`, field/pill shakes (`animate-shake`), right button swaps in-place to red `!` (`RiErrorWarningFill`) with open dark `Tooltip`. Height never changes. | ![Composer error flash](img/06-composer-error-flash.png) |
| Phone composer & `AttachMenu` (`390×844`) | `FIELD_TAP`/`FIELD_BUTTON` hit expansion, `16px` font anti-zoom, `COMPOSER_BOTTOM` safe-area dock, full-width `w-[calc(100vw-20px)]` `AttachMenu`. | ![Phone composer](img/06-phone-composer-attach.png) |
| Sidebar slim rows & `SearchInput` | Expanded `#user-panel`: `SearchInput` on top, `16px` uppercase section headers (`FRIENDS 2`, `GROUPS 1`), `34px` rows with `32×32px` thumbs and `1px` hover borders. | ![Sidebar desktop](img/06-home-sidebar-desktop.png) |
| Profile inputs (`StatusBubble`, `OptionCard`, `INPUT`) | Fixed `h-16` autosave `StatusBubble` (no save button, late counter `81` + clear `×`), `OptionCard` presence radios, `INPUT` username with `5/32` tabular count. | ![Profile inputs](img/06-settings-profile-inputs.png) |
| Appearance inputs (`OptionCard`, `HexField`, `Switch`) | Shape/theme radio cards, `PrefixField` `#` hex boxes (`border-decrease` on invalid), `Switch` (`auto`), `Button` variants. | ![Appearance controls](img/06-settings-appearance-controls.png) |
| Radio card grids (`OptionCard`) | Settings Chat tab: `1px` `border-primaryStroke` cards turning `border-primaryBlue` + `ON` corner tag when checked, zero shadow, `sr-only` radio inside `relative` `<label>`. | ![Chat radio cards](img/06-settings-chat-controls.png) |
| Dialog form (`MakeGroupDialog`) | `INPUT` rows (`name`, `badge`, `about`), `PicturePick` hover/touch overlay, `LabeledSwitch` (`public`), `secondary sm` cancel (`Button size="sm"`) + `primary` submit (`opacity-40` disabled). | ![Make group dialog](img/06-make-group-dialog.png) |

---

## 3. How to Replicate on Boards & Thread Surfaces

### Thread reply composer (Decisions 03 & 05 — mandatory reuse)
Import and compose `main`'s exact group-chat composer stack; do **not** write a parallel composer component:
1. **Shell**: `ComposerSlot` (`shared-components/ComposerSlot.tsx`) + `ComposerState` / `ComposerFlash` (`infra/composer-state.ts`) + `PILL` / `IN_PILL` / `COMPOSER_SLOT` / `FIELD_TAP` / `FIELD_BUTTON` (`shared-components/input.ts`).
2. **Text field**: `ChatTextBox` (`shared-components/ChatTextBox.tsx`) with one-word placeholder `placeholder="comment"` (or `"reply"`), `Enter` submits, `Shift+Enter` newline, `maxLines={6}`.
3. **Replying (Decision 05 & R2 — zero `>>N` text quoting)**:
   - Picking `reply` from a post's group-chat row menu (`LineActions` / `MenuButton` in `ChatLine.tsx`: `reply`, `report post`) sets the reply target (`reply_to` post id, mirroring `ChatPanel.tsx` `room.replyAtom`) and focuses `ChatTextBox`.
   - The composer renders `main`'s `#chat-replying` preview bar (`border-l-2 border-primaryBlue bg-backgroundTertiary py-0.5 pl-2 text-xs`) with **R2 (boards only)**: inside the existing truncating span after the poster name, render `quoteWords` as a visible `text-textTertiary` span instead of `sr-only`, kept to one line with an ellipsis (the `h-6` cancel button `#chat-reply-cancel` fixes the height so nothing shifts; never edit `ChatPanel.tsx` or `FriendChat.tsx` on `main`). `Escape` or `#chat-reply-cancel` clears it.
   - Sent replies embed `ReplyQuote` above the reply text (clicking jumps to the original). Delete `#50029` post-number quote buttons, `>>id` parsers, backlinks, and hover-preview popups.
4. **Attachments (`+` button)**: `AttachMenu` (`shared-components/AttachMenu.tsx`) + `AttachRow` / `AttachTile` / `ImageView` / `VoiceView` (`shared-components/AttachViews.tsx`).
   - Supports **multiple images** and **voice notes** through the exact same `+` menu pattern.
   - Image tiles show **thumbnails only** — never filename, never `WxH` dimensions/resolution, never a replace button.
   - **Decision 03 tile interaction**: the tile itself is the hover-replace hit area (hovering and clicking or dropping a file replaces it, with **no visible replace button** and no camera chip). Removing is `AttachViews.tsx`'s small top-right `×` (`absolute right-1 top-1 h-6 w-6`, `RiCloseLine size={14}`, `max-md:after:-inset-2.5` phone hit expansion): hover-only (`opacity-0` until hover or `focus-visible`) on pointers that hover, and **always painted under `@media (hover: none)`**.
5. **Drop & paste**: wrap the thread pane with `useFileDrop` + `DropTarget` (`shared-components/FileDrop.tsx`) and wire `onPaste` through `pasteFiles` (`ChatAttach.tsx`).
6. **Errors & cooldowns**: surface post/upload failures via `ComposerSlot` `flash` (`kind: 'error'`) or `NoticeDialog` — never render an error `<p>` above or below the composer. Cooldowns use `ComposerState` `until` countdown.
7. **Removed post-signature feature (Decision 02)**: do **not** include any key icon toggle, hidden signature input, or related state/copy/types anywhere.

### Catalog search, filters & new-thread form
- **Catalog search**: `SearchInput` (`shared-components/SearchInput.tsx`) with `placeholder="search"`. Never roll a custom `<input type="search">`.
- **Sort / board filter dropdowns**: `Select` (`shared-components/Select.tsx`) or `Segmented` (`shared-components/Segmented.tsx`). Never native `<select>`.
- **New-thread creation (soft rule on container)**: a new thread may open in an **inline dock** or in a **dialog** — neither fails. Either way, reuse `INPUT` (`placeholder="subject"`) plus the same `ComposerSlot` + `ChatTextBox` + `AttachMenu` stack (never a bare standalone `ChatTextBox` that forks into a second composer), `Button variant="primary"` submit, and `Button size="sm"` (`variant="secondary"`, the default) for `cancel` — per `.cursor/rules/buttons.mdc`, `variant="outline"` is reserved for forward row actions (`add`, `save`, `join`), never `cancel`.
- **Toggles**: `Switch` / `LabeledSwitch` / `Checkbox` / `OptionCard` from `shared-components/`.

### Adjacent thread surface bindings
- **Thread sidebar (Decision 01 & R1)**: match `Friends.tsx` / `FriendsSkeleton.tsx` **one-line** slim rows (`h-[calc(2rem+2px)]` desktop / `max-md:h-[calc(2.5rem+4px)]` phone, `32×32px` square thumb, `1px` hover `border-primaryStroke`, `text-sm font-semibold truncate` title, quiet counts + last-reply age or short snippet on that single row, `HEAD_PX = 16` uppercase header). **Current thread row (R1)**: keep the `Friends.tsx` row classes unchanged, swap `border-transparent` for `border-primaryBlue` at rest, set `aria-current="page"` on the link, and use **no fill** — fills fail, and `bg-primaryStroke/40` in particular fails.
- **Post image click (Decision 04)**: open `shared-components/MediaView.tsx` (`MediaView({ items, at, shown, onStep, onClose })`) with every image in the thread in post order. Fixed reserved thumbnail size (zero inline grow), zero `WxH` badge, zero expand icon.
- **Poster identity & post actions (Decision 05)**: delete hex user ids (`09fc33e1`) and post-number `#50029` quote buttons. Signed-in posters use their account identity and tapping them calls `openProfilePopup` (`ProfilePopup.tsx`; `PersonCard` is hover-only). Guest/anon posters render seeded `BuryMark` (`bury-wall.ts`: `buryMarkPal`/`buryPixels`, `ChatLine` row style) and are **not tappable for now**. Post actions live in `LineActions` / `MenuButton` (`ChatLine.tsx`: `reply`, `report post`). No reaction chips, likes, or upvotes.

---

## 4. Anti-Patterns Seen in AI-Built Surfaces

- **Hand-rolled reply box card**: a multi-row card containing a raw resizable `<textarea>`, custom icon toolbar (`image` + key toggle), inline inputs, and a text `reply` pill instead of `ComposerSlot` + `ChatTextBox` + `AttachMenu`.
- **2000s imageboard quote chrome (Decision 05)**: hex user ids (`09fc33e1`), `#50029` quote buttons with `"quote"` tooltips, `>>50039` text insertion, `>>id` regex parsers, backlink rows, and floating hover quote previews instead of `LineActions` row menus + `#chat-replying` preview + embedded `ReplyQuote` blocks.
- **Attachment metadata strip above composer**: pushing the textarea down with a bordered row showing raw filenames (`1793719845322095`), resolution (`1440×960`), and a circular **replace** button (`↻`).
- **Replace buttons anywhere**: on board attach tiles the thumbnail itself is the hover/click/drop replace hit area, with no visible button and no camera chip.
- **Inline error / helper / status lines**: `<p className="text-decrease">` or `"1 image attached"` shifting the composer or form up/down after interaction.
- **Prose placeholders & tooltips**: `"write a reply (shift+enter for newline)"`, `"optional"`, native `title=`, `(i)` info-icon tooltips, or tooltips on `+` / modal `×` / clear `×`.
- **Reaction chips, likes, emoji slots & preset suggestion chips**: unrequested reaction chips, likes/upvotes/scores, quick-pick pills, or emoji slots bolted onto posts or text fields.
- **Fat or filled sidebar rows**: `64px` thumbnails, two-line titles, tall padded cards, or any background fill on the current row (including the channel-list wash `bg-primaryStroke/40`) instead of `main`'s one-line `34px` `Friends.tsx` rows with R1's border-only `border-primaryBlue` + `aria-current="page"`.
- **Inline image expand & custom lightboxes**: growing post thumbnails inline (shifting the whole thread), rendering `220×220` badges or expand icons, or building a custom `<dialog>` lightbox instead of `MediaView`.
- **Redundant code / prop bloat**: wrapping `ComposerSlot` or `Button` in 3 layers of board-specific components with parallel state machines, custom upload queues, or unused props.
- **Any trace of the removed post-signature feature** (code, UI, mocks, CSS, tests, docs).

---

## 5. Rubric (100 Points — Pass ≥ 90)

### Automatic Fail Gates (0 / 100 regardless of partial points)
- **AF-1 (Decision 02)**: Any whole-word case-insensitive occurrence of the removed post-signature feature anywhere in tracked files, or missing CI guard.
- **AF-2 (`no-native-select.sh`)**: Any `<select>`, `<option>`, `<optgroup>`, or `<datalist>` in frontend source.
- **AF-3 (`no-box-shadow.sh`)**: Any `box-shadow`, `shadow-*`, `drop-shadow`, or `ring-*` used as a shadow outside `.sidebar-edge-shadow` / `VideoControls.tsx`.
- **AF-4 (`no-comments.mdc`)**: Any human code comments in modified/added source files (only minimal compiler/lint pragmas allowed).

### Weighted Criteria (16 Criteria = 100 Points)

| # | Criterion | Pts | Objective Code & Visual Checks |
|---|---|---:|---|
| 1 | **ComposerSlot + ChatTextBox reuse (Decision 03)** | **11** | Code: thread reply and new-thread composer (whether inline dock or dialog — both pass) import `ComposerSlot` + `ChatTextBox` + `AttachMenu` + `PILL`/`IN_PILL`/`COMPOSER_SLOT`; zero custom `<textarea>` reply card, bare standalone `ChatTextBox` fork, or parallel composer shell. Visual: identical single-row pill in `bubble`, `rounded-card` on multiline (`data-multi`), separate `1px` boxes in `block`, primary `↑` send button (`RiArrowUpLine`). |
| 2 | **AttachMenu `+`, multi-image + voice, thumbnail-only, zero replace buttons (Decision 03)** | **10** | Code: reuses `AttachMenu` + `AttachRow`/`AttachTile` (`ImageView` + `VoiceView`); supports multi-image & voice notes; zero filename strings, zero `width×height` / resolution formatting, zero visible replace button or camera chip (`RiRefreshLine` retry only on failed upload). Visual: `+` badge count, `88×88px` thumbnails only, small top-right `×` (`h-6 w-6`, `max-md:after:-inset-2.5`) shown on hover/`focus-visible` on desktop and always painted under `@media (hover: none)`, and the tile itself as the hover/click/drop replace hit area; zero attachment bar above composer. |
| 3 | **Group-chat reply target, row menu & poster identity (Decision 05 & R2)** | **8** | Code: zero hex user ids (`09fc33e1`), zero `#50029` post-number quote buttons, zero `>>id` quoting/parser/backlinks/hover-preview; reply sets `reply_to` and shows `#chat-replying` (`Esc` clears) with R2 (boards only): visible `text-textTertiary` `quoteWords` span after the name inside the truncating span, single-line ellipsis, height fixed by `h-6` cancel button, without touching `ChatPanel.tsx` or `FriendChat.tsx` on `main`; sent reply embeds `ReplyQuote` (click jumps to original); post row uses `LineActions`/`MenuButton` (`reply`, `report post`); signed-in posters open `openProfilePopup` (`PersonCard` is hover-only); guest/anon posters render `BuryMark` (`bury-wall.ts`) and are not tappable for now; zero reaction chips or likes. |
| 4 | **File drop & clipboard paste** | **4** | Code: reuses `useFileDrop` + `DropTarget` (`FileDrop.tsx`) and `pasteFiles` (`ChatAttach.tsx`); no duplicate drag counter or custom drop modal. Visual: `border-2 border-dashed border-primaryBlue rounded-[inherit]` overlay with no shadow or hardcoded z-index; pasting an image queues it into `AttachMenu`. |
| 5 | **Validation, disabled & error states — zero layout shift** | **7** | Code: wrong inputs set `aria-invalid`, `border-decrease`, `motion-safe:animate-shake`; errors use `ComposerSlot` `flash` or `NoticeDialog`; cooldowns use `ComposerState` `until`; char counters appear late (`< 50`) in reserved space. Visual: bounding boxes of composer, thread list, and form controls move `0px` on error, invalid submit, or image attach. |
| 6 | **Shared form controls (`INPUT`, `Button`, `SearchInput`, `Select`, toggles)** | **6** | Code: all text inputs use `INPUT`; all buttons use `Button`/`buttonClassName` (`active:scale-[0.97]`, `secondary sm` for cancel, `outline` reserved for forward row actions); all search boxes use `SearchInput`; all option pickers use `Select`/`Segmented`; all toggles use `Switch`/`LabeledSwitch`/`Checkbox`/`OptionCard`. Zero bare-word action buttons or one-off chips. |
| 7 | **Shape tokens, highlights, focus & multi-theme fidelity** | **5** | Code: passes `shape-audit.mjs` & `no-box-shadow.sh`; every highlight has `rounded-control`/`card`/`panel`/`avatar`; focus uses `focus-visible:border-primaryBlue` or `outline outline-2 outline-primaryBlue`; zero hardcoded hex colors. Visual: clean in `block`, `soft`, `bubble` (default) and across `dark`, `light`, `paper`, `yotsuba`. |
| 8 | **Short copy, 1-word placeholders, tooltips & zero comments** | **5** | Code: zero source comments; every UI string ≤ 8 words & lowercase; every placeholder is 1 lowercase word (`comment`, `search`, `subject`); site `Tooltip` only (zero `title=`); NO tooltip on `+` attach, modal `×`, clear `×`, or picture picks; zero `(i)` tooltips; zero explainer paragraphs or toasts. |
| 9 | **Phone ergonomics & touch targets** | **4** | Code: uses `FIELD_TAP`/`FIELD_BUTTON`/`FIELD_BUTTON_SQUARE`, `max-md:min-h-10`/`min-h-11`, `COMPOSER_BOTTOM`, `max-md:w-[calc(100vw-20px)]` attach panel, `@media (hover: none)` painted `×` on attach tiles (`max-md:after:-inset-2.5`). Visual at `390×844`: ≥ 44px touch targets, ≥ 16px input font, zero horizontal overflow or keyboard-covered composer. |
| 10 | **Zero removed post-signature feature (Decision 02)** | **4** | Code: repo-wide case-insensitive whole-word scan returns 0 matches across code, CSS, mocks, types, tests, docs, migrations; CI guard test/step present without literal token. (Any hit triggers **AF-1**.) |
| 11 | **Slim one-line thread sidebar matching `main`'s left sidebar (Decision 01 & R1)** | **5** | Code: reuses `Friends.tsx`/`FriendsSkeleton.tsx` row classes unchanged (`h-[calc(2rem+2px)]` desktop, `h-8 w-8` thumb, `1px` hover `border-primaryStroke`, `HEAD_PX = 16` uppercase header). Current row (R1): swaps `border-transparent` for `border-primaryBlue` at rest, sets `aria-current="page"` on the link, and uses **no fill** (any fill fails; `bg-primaryStroke/40` fails). Visual: strictly one-line truncated title (`truncate`, never two lines), quiet reply/image counts + context on that row, zero layout shift. |
| 12 | **Post images open `MediaView` without inline expand or resolution badges (Decision 04)** | **4** | Code: imports `MediaView` (`shared-components/MediaView.tsx`) with all thread images in post order; zero custom lightbox, zero `<dialog>` viewer, zero inline grow state, zero `WxH` badge or expand icon. Visual: fixed thumbnail size; click opens full-page `MediaView` with poster + time + download + close + arrows. |
| 13 | **Daily-use UX (fast, obvious, low-friction flow)** | **9** | Visual/interactive: picking `reply` from row menu sets `#chat-replying` and focuses `ChatTextBox`; `Enter` sends, `Shift+Enter` newline, `Esc` clears reply/menus; paste/drop attaches immediately; flipping images uses `MediaView` arrows; clicking embedded reply jumps to original; switching threads/boards is instant from slim sidebar; zero dead clicks, zero extra modals to reply, zero hunting for controls. |
| 14 | **Restraint & less code (no over-building)** | **7** | Code: net minimal LOC by reusing `main` primitives; minimal board-specific components/props/states; zero unrequested features (no reaction chips or likes, no emoji slot, no preset suggestion chips, no redundant save buttons, no duplicate controls, no custom wrappers duplicating `ComposerSlot`/`AttachMenu`/`MediaView`/`ChatLine`). Penalize if a human using `main`'s parts could build the surface in noticeably fewer lines. |
| 15 | **Refinement (alignment, rhythm, polish, zero noise)** | **6** | Visual: crisp pixel alignment (`items-end` in composer, uniform `gap-2` / `p-2` rhythm, matching control heights), `ease-out` (`cubic-bezier(0.23,1,0.32,1)`) `< 300ms` transitions on `transform`/`opacity` only, hover gated by `(hover: hover)`, zero cluttered borders, redundant counts, or visual noise. |
| 16 | **The "would Billy use this" test** | **5** | Holistic evaluation against `main` + Billy's taste log: does it feel like the same sharp, flat, fast, quiet product Billy built — something he would choose to read and post in every day — rather than 2000s imageboard chrome or generic vibe-coded UI? |

*Combined weight of Billy's daily-use UX, restraint/less code, refinement, and "would Billy use this" criteria (13–16): **27 / 100 points**.*

### Non-Gating Experiments
- **Boxed vs divider rows and the card catalog (Experiments 06 / 07)** are Billy's open A/B — **not** hard rules or gates. Never prescribe or ban boxed containers, card catalogs, or divider rows, and never fail or deduct points for either layout. (Regardless of layout, never add reaction chips, votes, likes, upvotes/downvotes, scores, or share/join pills.)
