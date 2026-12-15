# 10 — Responsive, States & Motion

Reference guide for `main` (`frontend/`). Covers breakpoints, phone vs desktop layout, touch targets, sheets vs modals, interactive states, motion, loading/empty states, keyboard behavior, daily-use UX, restraint, and refinement.

## 1. How It Is Built on `main`

### Breakpoints & Responsive Primitives
- Primary split: **`md` = `768px`**. JS hooks in `frontend/src/infra/mobile.ts:4-34`:
  - `MOBILE_QUERY = '(max-width: 767.98px)'` -> `useIsMobile()`
  - `TOUCH_CHAT_QUERY = '${MOBILE_QUERY}, (hover: none) and (pointer: coarse)'` -> `useTouchChat()`
- Secondary splits:
  - `sm` (`640px`): settings tab strip -> left `w-56` rail (`UserModal.tsx`), 1-col -> 2-col card grid (`ModLists.tsx`).
  - `lg` / custom `beside:` variant (`1024px` or `[data-chat="beside"]` in `tailwind.config.ts:154-160`, `BESIDE_MIN = 928` ResizeObserver in `WatchPage.tsx`): side-by-side chat vs stacked.
  - `min-[1100px]`: Home grid `md:grid-cols-[3fr_7fr]` -> `min-[1100px]:grid-cols-[1fr_2fr]` (`HomePage.tsx`).
  - `xl` (`1280px`): `LiveWall` mosaic row height (`52px` phone, `56px` desktop, `70px` xl).
- Phone viewport & virtual keyboard engine (`frontend/src/infra/keyboard.ts`, `frontend/src/infra/mobile.ts:1-60`, `frontend/src/app/globals.css:101-131`):
  - `installMobileKeyboard()` maps `visualViewport` to `--vvh`, `--vvt`, `--kbh`, `html[data-keyboard]`, and `html[data-kbd-lock]`.
  - `usePinnedPage(mobile)` locks document scroll on full-bleed phone chat views (`ServerRoom.tsx`, `WatchPage.tsx`).
  - `keepFocus` on `onPointerDown` prevents send/action taps from dismissing the soft keyboard (`ChatPanel.tsx:1596`, `ComposerSlot.tsx:99,179`).
  - Shared layout tokens (`infra/mobile.ts`): `PHONE_LAYER`, `PHONE_SHELL`, `CHAT_MOBILE`, `COMPOSER_BOTTOM`, `keyboardStrip()`.
  - `globals.css` enforces `font-size: max(16px, 1rem) !important` on phone inputs/textareas/`[data-composer]` to stop iOS auto-zoom, plus `overflow: hidden` via `html:has(dialog:modal)`, `html:has([data-drawer-open])`, `html:has([data-sheet-open])`.
  - `index.html` sets `viewport-fit=cover`; sheets and bottom bars pad with `env(safe-area-inset-bottom)`.

### Sidebar & Drawer Architecture (`UserPanel.tsx`, `Friends.tsx`, `ServerRoom.tsx`, `SwipeDrawer.tsx`)
- Desktop left rail (`UserPanel.tsx:30-42`): `COLLAPSED = 'w-14'` (`56px`) expands on hover/focus-visible to `EXPANDED = 'w-[min(300px,calc(100vw-12rem))]'` with `WIDEN = 'transition-[width] duration-100 ease-out motion-reduce:transition-none'`, `LEAVE_GRACE_MS = 100`. Left-edge `.sidebar-edge-shadow` (`globals.css`, desktop only) is the sole allowed `box-shadow` on a box.
- Sidebar row density standard (`Friends.tsx:52-58, 191-215, 444-486`, `FriendsSkeleton.tsx:7-14`):
  - Row height: `ROW_H = 'relative h-[calc(2rem+2px)] max-md:h-[calc(2.5rem+4px)]'` (`34px` desktop, `44px` phone), strictly **one line**.
  - Thumb/avatar: `RAIL_FACE = 'h-8 w-8 text-sm max-md:h-10 max-md:w-10 max-md:text-lg'` (`32×32px` desktop, `40×40px` phone); square `GroupMark` uses `h-8 w-8 rounded-control border border-primaryStroke max-md:h-10 max-md:w-10`.
  - Row inset & gap: `INSET.left = 'pl-[calc(0.75rem-1px)] pr-2 max-md:pl-[calc(1.25rem-1px)]'`, `gap-2`, vertical gap `MIN_GAP = 4` (`4px`).
  - Section header (`Friends.tsx:280-320`): `HEAD_PX = 16` (`16px`), `text-xs font-semibold uppercase leading-none tracking-wider text-textTertiary`, hover `hover:text-textPrimary`.
  - Row hover/focus/current: `rounded-control border border-transparent outline-none hover:border-primaryStroke focus-visible:border-primaryBlue` (`Friends.tsx:199,451`); a current row uses `border-primaryBlue` on that same box (no background wash — do **not** copy `ServerRoom.tsx:1600` `ChannelList`'s `bg-primaryStroke/40` wash for a thread list).
- Phone drawer (`SwipeDrawer.tsx`): `w-[90%]`, black scrim `DIM = 0.6`, edge/drag gesture with `LOCK_PX = 10`, `SNAP = 0.4`, `FLICK = 0.5`, `SLIDE_MS = 200`, `useSheetBack`.

### Touch Targets & Non-Hover Parity
- Phone minimum **effective** hit area: **`44×44px`** (either via explicit `h-11 w-11` / `min-h-11` box OR via a compact visual box plus invisible pseudo-element hit slop totaling >= `44×44px`).
  - Explicit 44px on phone: `Button size="sm"` (`max-md:min-h-11`), `SHEET_CLOSE = 'max-md:h-11 max-md:w-11'`, `BAR_BUTTON` (`h-7 w-7 max-md:h-11 max-md:w-11`), `CONTROL_HEIGHT = 'h-7 max-md:h-11'`, `DrawerOpener` / `MobileHomeLink` / `MenuButton` rows (`max-md:min-h-11`), `AttachMenu` rows (`h-9 max-md:h-11`), `Select` options (`[@media(pointer:coarse)]:py-[0.75em]`).
  - Compact visual box + invisible pseudo-element hit slop: `FIELD_BUTTON` / `FIELD_BUTTON_SQUARE` (`input.ts:20,25`, `max-md:h-10` 40px + `after:-inset-0.5` = 44px; `bubble:max-md:h-8` 32px + `after:-inset-1.5` = 44px), `FIELD_TAP` (`input.ts:17`), `AttachViews.tsx:56,185` `TILE_ICON` (`h-6 w-6` corner `×` + `max-md:after:-inset-2.5` = 44px; on a board tile the `×` is hover-only and painted under `@media (hover: none)`), `CRUMB_HOME` (`max-md:after:-inset-[5px]`), `PinSheet` actions (`before:-inset-x-[3px] before:-inset-y-2.5`), `ChatLatestButton` (`before:-inset-[5px]`).
- Non-hover parity (`@media (hover: hover)` via `tailwind.config.ts` `future: { hoverOnlyWhenSupported: true }`):
  - Hover-only controls reveal permanently on touch via `[@media(hover:none)]:opacity-100` (`ServerRoom.tsx:225`, `Notifications`, `EmotesSection`).
  - Profile and banner replace (`PicturePick.tsx:39-52`): desktop shows full-bleed `bg-black/50` centered camera overlay on hover/focus; phone (`[@media(hover:none)]`) renders an opaque bottom-right `bg-black/60 p-1` camera chip. A board attach tile does not use this chip.
  - Row actions in chat (`ChatLine.tsx:117-155, 251-315`): desktop shows floating `LineActions` bar on row hover/focus-within; touch opens it via `useLongPress()` (`450ms` hold, `10px` slop, `600ms` ghost-click guard).
  - Hover preview cards (`peek.ts`, `PersonCard.tsx`): mouse/keyboard only (`peeking()` skips touch/pen), `PEEK_MS = 200`, `LINGER_MS = 180`.

### Sheets, Modals & Window Stacking
- Native `<dialog>` + `showModal()` everywhere (`ConfirmDialog.tsx`, `NoticeDialog.tsx`, `ProfilePopup.tsx`, `UserModal.tsx`, `MediaView.tsx`, `MobileSheet.tsx`), backdrop dismissal guarded by `pressedBackdrop` (`pointerdown` + `click` on `e.currentTarget`).
- Responsive modal -> phone sheet (`MobileSheet.tsx`):
  - `data-sheet=""` + `SHEET_DIALOG` + `<SheetGrab onDismiss={...} />` (`SHEET_SNAP = 0.3`, `SHEET_FLICK = 0.5`, `SHEET_MS = 200`, CSS `sheet-up` 200ms `EASE_OUT`).
  - `SHEET_TALL` + `<SheetGrab tall />`: two-detent `60dvh` -> `92dvh` (`ProfilePopup.tsx`, `AboutSheet.tsx`).
  - `PAGE_DIALOG` / `UserModal.tsx`: full-viewport `h-[var(--vvh,100dvh)] w-full border-0` on phone, centered panel on desktop.
  - `useSheetBack(onClose)` pushes `{ mobileSheet: true }` history state so phone back closes the sheet instead of leaving the route.
  - `focusOnOpen(dialog, selector)` skips autofocus on phones so the virtual keyboard does not pop up unexpectedly.
- Modal body centering (`.cursor/rules/modal-centering.mdc`):
  - Desktop: `MODAL_BODY` centers body content H+V between left-aligned accent-bar title and footer. Text-only warnings/notices take `heroIcon` (+ `heroDanger`).
  - Phone sheets: hero icon centered big in `flex-1` free space; actions + helper copy pinned near bottom (`SHEET_ACTIONS`, `SHEET_PINNED`). Multi-view sheets keep fixed height (`open:flex flex-col h-[25rem] max-md:h-[33rem]`, `ShieldUnlockSheet.tsx`).
- Floating desktop windows (`FriendChat.tsx`, `Notifications.tsx`, `AttachMenu.tsx`, `VoicePip.tsx`, `MiniPlayer.tsx`): register via `useStackedWindow(ref, id, open)` (`STACK_BASE = 50`, `STACK_CEILING = 70`), `cantGrab` blocks drag under a modal (`infra/modal-guard.ts`), portaled menus/tooltips sit at `z-[70]`. Never hardcode `z-50`/`z-[60]` on floating layers.

### Interactive States & Shaped Highlights
- Shape tokens (`globals.css`, `infra/shape.ts`): `block` (`0px`), `soft` (`6px`), `bubble` (default: `14px` panel, `999px` control, `12px` card, `50%` avatar). Every element with hover/focus/active/selected background, border, or outline carries a shape token (`rounded-control`, `rounded-card`, `rounded-panel`, `rounded-avatar`, `rounded-bubble`, `rounded-emote`, `rounded-[inherit]`), verified by `frontend/scripts/shape-audit.mjs`.
- Focus style: never the browser ring (`ring-*` forbidden).
  - Boxed controls: `border border-transparent focus-visible:border-primaryBlue focus-visible:outline-none`.
  - Unboxed links/items: `focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue` (always with bare `outline`).
- Buttons (`Button.tsx`): 6 variants (`primary`, `secondary`, `success`, `danger`, `outline`, `outline-danger`), 2 sizes (`md` = `px-5 py-3 disabled:opacity-40`, `sm` = `px-3 py-1.5 text-sm max-md:min-h-11 disabled:opacity-50`), `DISABLED_HOVER` neutralizes hover when disabled, `active:scale-[0.97] motion-reduce:active:scale-100`. Every clickable action is boxed via `Button`/`buttonClassName` (inline link only inside a sentence).
- Invalid & error states (`.cursor/rules/layout-stability.mdc`):
  - Input shows `aria-invalid`, `border-decrease focus:border-decrease`, `motion-safe:animate-shake` — zero inline error lines below the control.
  - Errors/notices open `NoticeDialog`/`TextNotice` (`ConfirmDialog` shell with `closable alone`), or swap inside a pre-reserved fixed slot (`ComposerSlot.tsx:173-192` right-slot `!` button + `Tooltip open`).
- Busy state: `aria-busy`, `disabled`, centered `RiLoader4Line` with `motion-safe:animate-spin` over `invisible` label so button width never changes (`ConfirmDialog.tsx`, `ComposerSlot.tsx:85-87`).
- Tooltips (`Tooltip.tsx`, `VideoControls.tsx` `ControlTip`): never native `title=`. Icon-only controls get `aria-label` + matching `Tooltip` above. **No tooltip** on modal top-right close `×`, back caret (`HomeLink`), `PicturePick`, info `(i)`, or anything restating visible text.

### Motion Conventions (`frontend/src/infra/motion.ts`, `tailwind.config.ts`, `globals.css`)
- Curves: `EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'` (default for all enter/exit/state transitions), `EASE_MOVE = 'cubic-bezier(0.77, 0, 0.175, 1)'` (in-place sliding). **Zero `ease-in`**, **zero `transition-all`**, **zero `animate-bounce`/`animate-ping`**.
- Properties: animate `transform`, `opacity`, and color/border state changes only (rare explicit width/height only where measured, e.g. `UserPanel` `transition-[width] duration-100`).
- Durations (enter/exit/state transitions `<= 300ms`):
  - `100ms`: press scale (`active:scale-[0.97]`), buttons, sidebar rows, `UserPanel` widen, `AttachMenu` rows.
  - `120ms`: `attach-in` (`4px` Y + opacity), keyboard save press flash (`PRESS_MS`).
  - `150ms`: default transition (colors, borders, opacity, `Segmented` thumb, `MediaBox` fade-in, `Tooltip`, `ChatLine` flash start).
  - `200ms`: `SwipeDrawer`, `MobileSheet` (`sheet-up`), `VideoControls` reveal.
  - `300ms`: stream/group card hover zoom (`scale-105`), chat column collapse.
  - Feedback-decay exceptions already on `main`: `400ms` (`0.4s`) `shake` (`tailwind.config.ts`) and `700ms` `FLASH_FADE_MS` jump-to-reply highlight decay (`ChatLine.tsx:387,422-458`).
- Reduced motion: every transition/animation pairs with `motion-reduce:transition-none`, `motion-reduce:active:scale-100`, `motion-safe:animate-shake`, `motion-safe:animate-spin`, or JS `matchMedia('(prefers-reduced-motion: reduce)')`.

### Loading, Empty States & Layout Stability
- Skeletons (`Skeleton.tsx`): `aria-busy="true"` + `Bone` (`animate-pulse rounded-control bg-backgroundTertiary motion-reduce:animate-none`). Flat pulse only — **no shimmer gradients** (`media-skeleton.test.ts`). Count memory in `localStorage` (`RECENT_COUNT_KEY`, `GROUPS_COUNT_KEY`) + `ChatSkeleton` `ResizeObserver` match exact final height.
- Images (`MediaBox.tsx`, `infra/picture-size.ts`, `infra/media-cache.ts`): fixed reserved aspect-ratio box from `boxStyle` (4:3 fallback), skips skeleton when `wasLoaded(src)` (400-entry LRU), `150ms` `opacity-0` -> `opacity-100` fade, centered `RiFileDamageLine` on error.
- Empty states (`EmptyBand.tsx`, `ChatPanel.tsx`, `Friends.tsx:698-701`, `ModLists.tsx`): centered Remixicon (`size={32}` or `40`, `text-textTertiary`) + short lowercase line (`<= 8` words, e.g. `nobody is live`, `no groups yet`, `nothing yet. say something.`) + optional single `Button`. Zero explainer paragraphs, zero post-action confirmation text or toasts.

### Keyboard Behavior
- Global & form: `useSaveShortcut` (`Cmd+S`/`Ctrl+S`, IME-safe, top modal layer, 120ms `data-pressed`), `useSlashFocus` (`/` focuses search), `clearOnEscape`.
- Composite widgets: `roveTabs` (Arrow/Home/End roving tabindex on `role="tablist"`), `Segmented` (`role="radiogroup"`), `Select` (`role="combobox"` + `listbox`, Arrows/PageUp/PageDown/Home/End/Escape + 500ms type-ahead), `MenuButton` & `AttachMenu` (wrapping Arrows, Escape steps back subview then closes & restores trigger focus), `Reorderable` (Space/Enter pick/drop, Arrows move, Escape cancel, `aria-live`).
- Chat & media: `ChatTextBox` `isSendKey` (IME-safe `Enter` sends, `Shift+Enter` newline, `Escape` cancels `#chat-replying` or closes DM), `ChatPausedBar` `End` jumps to latest, `MediaView` `ArrowLeft`/`ArrowRight` steps gallery, `Space`/`k` toggles video, `Escape` closes `<dialog>`, `Tooltip` shows on `:focus-visible` only after keyboard input (`typed.last`) and hides on `Escape`.

## 2. How It Looks on `main` (Verified Captures)

| Desktop (1440×900) | Phone (390×844) |
|---|---|
| ![Home desktop](img/10-home-desktop.png) | ![Home phone](img/10-home-phone.png) |
| ![Expanded sidebar desktop](img/10-sidebar-expanded-desktop.png) | ![SwipeDrawer phone](img/10-drawer-phone.png) |
| ![Group room desktop](img/10-group-desktop.png) | ![Group room phone](img/10-group-phone.png) |
| ![DM floating window desktop](img/10-dm-window-desktop.png) | ![DM bottom sheet phone](img/10-dm-sheet-phone.png) |
| ![Profile modal desktop](img/10-profile-modal-desktop.png) | ![Profile tall sheet phone](img/10-profile-sheet-phone.png) |
| ![Settings modal desktop](img/10-settings-desktop.png) | ![Settings page dialog phone](img/10-settings-phone.png) |

Additional state captures:
- `AttachMenu` (`+` popover at `z-[70]`, `rounded-panel`, `rounded-control` rows) + `ComposerSlot` zero-shift error state: ![AttachMenu desktop](img/10-attach-menu-desktop.png)
- Watch page desktop beside-chat (`beside:` / `lg` split): ![Watch desktop](img/10-watch-desktop.png)
- Empty states (`EmptyBand`, centered icon + short lowercase copy + single `Button`): ![Empty states](img/10-empty-states-desktop.png)
- Loading skeletons (`Skeleton`/`Bone`, flat `animate-pulse`, exact card heights, zero shimmer): ![Skeleton desktop](img/10-skeleton-desktop.png)

## 3. How to Replicate on Boards (Board Page, Thread Page, Sidebar, Post Row, Composer)

### Board Page & Home Feed
- **Open A/B (not decided):** boxed vs flat divider rows and card catalog vs list rows are Billy's open A/B — do not prescribe or ban either layout. Whichever layout is used must follow `PageFrame`, `MediaBox` fixed reserved thumbnails (`wasLoaded` cache, flat `Bone` skeleton, `150ms` fade), shaped hover/focus highlights (`rounded-control` or `rounded-card`, `transition-[border-color,background-color,transform] duration-100`, `focus-visible:border-primaryBlue focus-visible:outline-none`, `active:scale-[0.97] motion-reduce:active:scale-100`), and **no reaction chips, votes, likes, or upvotes**.
- Prefetch thread data on press (`usePrefetchOnPointerDown`). Preserve scroll on back (`trackScroll` / `useScrollMemory`); never `window.scrollTo({ top: 0 })` unconditionally.
- Empty/filtered state: centered Remixicon + `<= 8`-word lowercase line (e.g. `no threads here`) + optional single `Button`; flat `Skeleton`/`Bone` placeholders matching loaded geometry while loading.
- Board tiles on Home must use theme-safe colors/contrast across all 10 themes (`dark`, `light`, `paper`, `midnight`, `latte`, `frappe`, `macchiato`, `mocha`, `yotsuba`, `stawbury`) and all 3 shapes (`block`, `soft`, `bubble`).

### Thread Sidebar (Decision 01 — Match `main`'s App Left Sidebar)
- Match `Friends.tsx` (`Row`, `GroupRow`, `Head`) exactly — NOT fat cards and NOT `ServerRoom.tsx`'s `ChannelList` wash:
  - Panel: `rounded-panel border border-primaryStroke bg-backgroundSecondary p-1 bubble:border-transparent`.
  - Header (`< /board/  N`): exact `Friends.tsx:280-320` `Head` (`HEAD_PX = 16`, `16px` height, `text-xs font-semibold uppercase leading-none tracking-wider text-textTertiary`, `INSET.left`, hover `hover:text-textPrimary`), never a tall padded banner.
  - Row height: strictly **one line** at `ROW_H = 'relative h-[calc(2rem+2px)] max-md:h-[calc(2.5rem+4px)]'` (**`34px`** desktop, **`44px`** phone), `gap-2`, `INSET.left`. No two-line rows, no inner padding, no `rounded-card`.
  - Thumbnail: small square **`h-8 w-8`** (`32×32px` desktop) / **`max-md:h-10 max-md:w-10`** (`40×40px` phone) `rounded-control border border-primaryStroke`, never `48×64px` or `64×64px`.
  - One-line content: truncated `text-sm font-semibold` subject + quiet `text-xs tabular-nums text-textTertiary` reply/image counts + inline truncated OP snippet or last-reply age on that same baseline.
  - Hover/focus/current state: `rounded-control border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue` (`Friends.tsx:199,451`); current row uses `border-primaryBlue` on that same box (never `bg-primaryBlue/10`, never the channel-list wash `bg-primaryStroke/40`).
  - Phone thread switcher: `SwipeDrawer` or `MobileSheet` (`SHEET_DIALOG`, `<SheetGrab>`, `useSheetBack`, `focusOnOpen`, `SHEET_CLOSE` 44×44 `×` with no tooltip).

### Post Row, Poster Identity & Replies (Decisions 04 & 05)
- Poster identity: **zero hex user IDs**. Seed a guest bury pfp via `frontend/src/shared-components/bury-wall.ts` (`BuryMark` / `buryMarkPal` / `buryPixels` like `GroupMark`) rendered at `FACE_SIZE` (`infra/chat-face.ts`); signed-in posters use their account `Face` and identity.
- Tapping a **signed-in** poster's face/name calls **`openProfilePopup`** (`infra/atoms/profile-popup-atoms.ts`, as `ChatPanel.tsx:175,182` does); **`PersonCard` is strictly the desktop hover/focus peek card** (`usePeek`). **Guest posters are not tappable for now** (matching `ChatPanel.tsx:182` `pressable: popup && (line.verified || line.streamer)`).
- Row actions: reuse `ChatLine.tsx` `LineActions` + `MenuButton` (`reply`, `report post`; future mod actions slot straight into the same menu). On desktop reveal on row hover/focus-within; on touch reveal via `useLongPress()`. **Delete `#postId` quote buttons, quote tooltips, and post numbers as UI. No reaction chips or likes.**
- Replies: **zero `>>id` text quoting or regex parsers**. Clicking `reply` sets the reply target and shows `#chat-replying` (`ChatPanel.tsx:1458-1485`, `Escape` clears). Sent replies embed the quoted post (`ReplyQuote` / `data-reply-quote`, `ChatLine.tsx:332-375`) above the reply body; clicking the quote scrolls to the original (honoring `prefers-reduced-motion`) and triggers the `FLASH_FADE_MS = 700ms` `bg-primaryBlue/15` highlight fade (`ChatLine.tsx:387,422-458`).
- Post images (Decision 04): fixed reserved-size `MediaBox` thumbnail (zero inline expand, zero layout shift, **zero resolution badge, zero expand icon**). Clicking any post image opens `frontend/src/shared-components/MediaView.tsx` (`MediaView({ items, at, shown, onStep, onClose })`) where `items` is every image in the thread in post order, supporting `ArrowLeft`/`ArrowRight`, download `MenuButton`, poster + time chip, `useSheetBack`, and `SHEET_CLOSE`.

### Reply & New-Thread Composer (Decision 03)
- Reply composer **IS** `main`'s group chat composer (`ComposerSlot` + `ChatTextBox` + `AttachMenu` `+` button + `AttachViews` `ImageView` & `VoiceView` + `useVoiceRecorder` + `ChatAttach` `pasteFiles` + `FileDrop`).
- Same pill chrome (`PILL`, `IN_PILL`, `FIELD_BUTTON`, `COMPOSER_BOTTOM`), same `isSendKey` (`Enter` sends, `Shift+Enter` newline, IME-safe), same `keepFocus` on touch, same fixed-slot error/spinner swap (`ComposerSlot` with `motion-safe:animate-shake` + tooltip — zero inline error lines).
- Attachments: support multiple images (up to `MAX_CHAT_IMAGES`) and voice notes via `+` `AttachMenu` (`ImageView` / `VoiceView`). Image previews are **thumbnails only** (`88×88px` desktop / `80×80px` phone `rounded-card`) — **never show filename, dimensions, or resolution, and never render a replace button anywhere**.
- Replace and remove: the board tile is the hit area. Hover, then click or drop, replaces that file. There is no visible button and no camera chip. The `×` (`h-6 w-6`, `absolute right-1 top-1`) is `opacity-0` until hover or `focus-visible` on a pointer that hovers, and painted under `@media (hover: none)`. `max-md:after:-inset-2.5` keeps the phone hit at 44px.

## 4. Anti-Patterns Seen in AI-Built Surfaces

- **Rebuilding chat primitives from scratch:** a 500-line custom `<textarea resize-y>` form instead of reusing `ComposerSlot`, `ChatTextBox`, `AttachMenu`, and `AttachViews`.
- **2000s imageboard & social-media cargo-culting:** raw hex user IDs (`09fc33e1`), `#50029` quote buttons, `>>50039` text parsers, reaction chips / likes / upvotes, inline click-to-grow images that shift the whole thread, and the removed post-signature feature.
- **Metadata bloat & replace buttons:** attachment cards showing filenames (`1793719845322095`), `1440×960` / `220×220` resolution badges, expand icons, and circular `RiRefreshLine` replace buttons.
- **Fat sidebar cards & wrong highlight:** two-line or padded `48×64px` blue-bordered cards taking 250px for 2 rows, tall padded headers, or copying `ChannelList`'s `bg-primaryStroke/40` wash instead of `Friends.tsx`'s slim one-line `ROW_H` + `border-primaryBlue` highlight.
- **Layout-shifting inline controls/errors:** toggling a secret input inline that shoves sibling buttons sideways, or rendering an attachment card / error `<p>` that pushes the composer or thread around.
- **Broken touch & reduced-motion hygiene:** `h-5 w-5` / `max-md:h-10` phone buttons lacking hit slop (<44px effective target), `aria-invalid:animate-shake` without `motion-safe:`, `transition-transform` without `motion-reduce:`, `scrollIntoView({ behavior: 'smooth' })` ignoring reduced motion, hardcoded `z-[60]` hover overlays, and dark-only `hsl(... 28%)` tiles with `text-textPrimary` that go unreadable in light/paper/Yotsuba themes.

## 5. Rubric (100 Points + Auto-Fail Gates)

### Automatic-Fail Gates (Any Violation = Automatic Fail)
- **AF1 (Decision 02):** Any occurrence of the removed post-signature feature (word, stem, identifier, UI control, contract field, seed data, or test) in tracked files.
- **AF2 (Repo hard rules):** Any `box-shadow`/`shadow-*`/`drop-shadow`/`ring-*` (outside `.sidebar-edge-shadow` & `VideoControls`), native `<select>`/`<option>`/`<optgroup>`/`<datalist>`, code comments, non-Geist font, HTML `title=` attribute, unboxed bare-word button, or any "replace" button on media anywhere.

### Weighted Criteria (15 Criteria, 100 Points Total)

| # | Criterion | Pts | Verification |
|---|---|---:|---|
| 1 | **Breakpoints, phone shell & keyboard stability** — Clean `md` (768px) phone/desktop split; uses `PHONE_SHELL`/`COMPOSER_BOTTOM`/`usePinnedPage`/`keepFocus`/`--vvh` on phone composers; zero horizontal overflow at `390×844` and `1440×900`; `16px` phone input font prevents iOS zoom. | 7 | Inspect `390×844`, `768×1024`, `1440×900`; check `scrollWidth <= clientWidth`; verify `keepFocus` & `--vvh` usage on phone composer/sheet. |
| 2 | **Touch targets & non-hover parity** — Every phone interactive control has an **effective** hit area >= `44×44px` (explicit `max-md:h-11` / `min-h-11`, OR a compact visual box plus invisible pseudo-element hit slop matching `FIELD_BUTTON` `max-md:h-10` / `bubble:max-md:h-8` + `after:-inset-*` or `TILE_ICON` `h-6 w-6` + `max-md:after:-inset-2.5`); hover-only controls have `[@media(hover:none)]` or `useLongPress()` equivalents. | 7 | Measure effective hit rects (element box + `::before`/`::after` hit slop) of all interactive elements at `390×844`; verify no hover-trapped controls under `(hover: none)`. |
| 3 | **Sheets, modals & window stacking** — Uses `<dialog>` + `showModal()` + `pressedBackdrop`; phone modals use `SHEET_DIALOG` + `<SheetGrab>` + `useSheetBack` + `focusOnOpen` + `SHEET_CLOSE` (no tooltip on close `×`); desktop `MODAL_BODY` centered vs phone actions pinned low; floating layers use `useStackedWindow` (no hardcoded `z-50`/`z-[60]`). | 6 | Grep `<dialog`, `useSheetBack`, `focusOnOpen`, `useStackedWindow`, `z-\[`; open every dialog/sheet at desktop & `390×844`. |
| 4 | **Sidebar density & parity with `main` (Hard Gate — Decision 01)** — Thread sidebar matches `Friends.tsx` (`Row`, `GroupRow`, `Head`): strictly **one-line** rows at `ROW_H` (`34px` desktop, `44px` phone), `32×32px` (`40px` phone) square `rounded-control` thumbs, 1-line truncated `text-sm font-semibold` subject + quiet counts + inline OP snippet or last-reply age, `16px` (`HEAD_PX`) uppercase tracked header, app-sidebar border highlight (`hover:border-primaryStroke`, current `border-primaryBlue`, never `bg-primaryStroke/40` or `bg-primaryBlue/10`), `bubble:border-transparent`, zero fat cards. | 8 | Compare desktop & phone sidebar metrics (`height`, thumb `w/h`, `16px` header, 1-line row, highlight classes) directly against `Friends.tsx`. |
| 5 | **Reply composer & attachments (Hard Gate — Decision 03)** — Reuses `ComposerSlot` + `ChatTextBox` + `AttachMenu` (`+` button) with voice notes + multi-image; previews are thumbnails only (`AttachViews`), zero filename/dimensions/resolution, zero replace buttons anywhere, the tile is the replace hit area (no visible button, no camera chip) and the corner `×` is hover-only on a pointer that hovers, painted under `@media (hover: none)`, with `max-md:after:-inset-2.5` hit slop. | 8 | Verify imports of `ComposerSlot`, `ChatTextBox`, `AttachMenu`, `AttachViews`; grep for `replace`, `×` dimensions, `image.alt` filenames, `<textarea`. |
| 6 | **Image viewing & fixed thumbnails (Hard Gate — Decision 04)** — Post image clicks open `main`'s `MediaView` across all thread images in post order (arrows, poster + time, download, close); post thumbnail stays fixed reserved size (`MediaBox`), zero inline expand, zero resolution badge, zero expand icon. | 7 | Verify `MediaView` import and thread-wide `items` wiring; click post image and assert zero post height delta and `ArrowLeft`/`ArrowRight` stepping. |
| 7 | **Poster identity, row menu & group-style replies (Hard Gate — Decision 05)** — Zero hex user IDs; guest bury pfps via `bury-wall.ts` + account `Face` when signed in; tapping a signed-in poster opens `openProfilePopup` (`PersonCard` is hover-only; guest posters are not tappable for now); `ChatLine`/`LineActions` row menu (`reply`, `report post`); zero `#id` quote buttons, `>>id` parsers, or reaction chips/likes; `#chat-replying` preview + embedded `ReplyQuote` click-to-jump + 700ms flash. | 7 | Verify `bury-wall.ts`, `openProfilePopup` (signed-in only), `LineActions`/`MenuButton`, `#chat-replying`, `ReplyQuote`; grep for `>>`, `post.anon`, `#${post.id}`, reaction/vote controls. |
| 8 | **Interactive states & shaped highlights** — Distinct hover/focus/active/disabled/invalid/busy states; all highlights carry shape tokens passing `shape-audit.mjs`; explicit `focus-visible:border-primaryBlue` or `outline`; invalid uses `aria-invalid` + `border-decrease` + `motion-safe:animate-shake` with zero inline error text. | 5 | Run `shape-audit.mjs` logic; tab through every control verifying focus styling, disabled hover neutralization, and invalid/busy states. |
| 9 | **Motion craft & reduced-motion compliance** — Only `EASE_OUT`/`EASE_MOVE`; enter/exit/state transitions `<= 300ms` (feedback-decay exceptions on `main`: `400ms` `shake`, `700ms` `FLASH_FADE_MS` reply-jump decay); zero `ease-in`/`transition-all`/`animate-bounce`/`animate-ping`; press motion is `active:scale-[0.97]`; animates only `transform`/`opacity`/colors; every animation/transition honors `prefers-reduced-motion` (including JS `scrollIntoView`). | 5 | Grep `transition-`, `animate-`, `duration-`, `ease-`, `scrollIntoView`; verify `motion-safe:`/`motion-reduce:` and reduced-motion JS checks. |
| 10 | **Loading, empty states & layout stability** — Flat `Skeleton`/`Bone` (no shimmer) matching loaded geometry; `MediaBox` fixed aspect + `wasLoaded` cache; centered icon + `<= 8`-word lowercase empty state (including filtered-to-zero); zero post-render shifts, zero inline status/confirmation text. | 5 | Test slow load, empty board, filtered-empty board, and error submit; assert `CLS = 0` and copy `<= 8` words lowercase. |
| 11 | **Keyboard navigation & shortcuts** — Full Tab order, Escape dismiss + focus restore (including clearing `#chat-replying`), roving Arrows on tabs/menus, IME-safe `isSendKey` (`Enter` send / `Shift+Enter` newline), `MediaView` `ArrowLeft`/`ArrowRight`, `/` search focus, `End` jump-to-latest in long threads. | 5 | Exercise full keyboard-only pass: open board -> thread -> reply -> Escape -> open image -> ArrowRight -> Escape -> switch thread. |
| 12 | **Daily-use UX (Billy pillar)** — Reading a long thread, replying, quoting, viewing/flipping images, and jumping between threads & boards are each fast, obvious, and low-friction: zero dead clicks, zero extra modals, zero hunting for controls, scroll memory preserved on back, prefetch on press. | 10 | Walk all 5 daily loops on desktop & phone; count clicks, modals, scroll resets, and dead/ambiguous affordances. |
| 13 | **Restraint & less code (Billy pillar)** — Reuses `main` primitives instead of re-implementing modals, composers, viewers, drop/paste helpers, or sidebars; minimal components, props, and state; zero unrequested features; line count competitive with a 5-hour hand-build on `main`. | 8 | Measure total lines, component/state count, and duplicate primitives vs `main`; penalize every hand-rolled wrapper duplicating `shared-components/`. |
| 14 | **Refinement (Billy pillar)** — Tight alignment, vertical rhythm, consistent control/type/padding scale, crisp hover/focus/transition micro-interactions, clean rendering in all 3 shapes (`block`/`soft`/`bubble`) and all 10 themes (including light/paper/Yotsuba contrast), zero visual noise or clutter. | 6 | Inspect `bubble`/`soft`/`block` and `dark`/`light`/`yotsuba`; audit spacing scale, contrast on tinted tiles/chips, border alignment, and clutter. |
| 15 | **The "would Billy use this" test (Billy pillar)** — Honest verdict on whether Billy would choose to read and post here daily vs dismissing it as generic vibe-coded 2000s UI. | 6 | Holistic end-to-end judgment combining UX speed, visual restraint, native `main` cohesion, and craft; cite concrete blockers to daily use. |

*(Billy follow-up pillars #12–#15 total **30 / 100 points**; hard-gate Decisions 01 & 03–05 total **30 / 100 points**; Decision 02 is **Auto-Fail AF1**.)*
