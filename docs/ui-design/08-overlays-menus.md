# 08 — overlays, menus and dialogs

Every floating surface on `main` uses one shared layering model, zero `box-shadow`, 1px `border-primaryStroke` edges, shape tokens (`rounded-control`, `rounded-card`, `rounded-panel`), theme tokens, Geist font, and copy at 8 words or fewer. New surfaces reuse `main`'s exact primitives (`MenuButton`, `Select`, `ConfirmDialog`, `NoticeDialog`, `MediaView`, `AttachMenu`, `PersonCard`, `ProfilePopup`, `openProfilePopup`, `Tooltip`, `SHEET_DIALOG`, `SheetGrab`, `SwipeDrawer`, `useStackedWindow`).

Hard gates (any 0 rejects the commit): criteria 3, 4, 10, 11, 12, 13. Any occurrence of the removed post-signature feature, any `box-shadow`, or any native `<select>`/`<option>`/`<optgroup>`/`<datalist>` rejects the commit immediately.

## how it is built

### layering & z-index tiers

- **< 50 (in-page chrome)**: sticky headers `z-30` (`frontend/src/shared-components/PageFrame.tsx:136`), in-container dropdowns `z-10..z-30` (`frontend/src/shared-components/EmoteComplete.tsx`, `frontend/src/shared-components/MentionComplete.tsx`, `#group-pins` in `frontend/src/app/explore/ServerRoom.tsx`), `UpdateBanner` and open desktop sidebar `z-40`.
- **50–69 (floating windows via `useStackedWindow`)**: `frontend/src/infra/window-stack.ts` (`STACK_BASE = 50`, `STACK_CEILING = 70`, 18 `STACK_IDS`) + `frontend/src/shared-components/useStackedWindow.ts`. Mount raises to top; capture `pointerdown` anywhere inside `ref` raises to top; paints inline `el.style.zIndex = String(stackZ(id))`; drops on unmount. Note: `.cursor/rules/window-stacking.mdc` still says 60 in prose, while live code and `frontend/tests/window-stack.test.ts` enforce `STACK_CEILING = 70`. Floating windows and draggable layers never hardcode `z-40`/`z-50`/`z-[60]`.
- **70 (`z-[70]` portaled transient chrome)**: `MenuButton` menus, `Select` listboxes, `Tooltip`, `ReactionPicker`, `PersonCard`, `ColorPop`, `Sources` menu. Portal target is `anchor.closest<HTMLElement>('dialog:modal') ?? document.body` (`Tooltip.tsx` also includes `[popover]:popover-open`; `AttachMenu.tsx` includes `[data-sheet-open]`) so transient overlays triggered inside a modal render inside the browser top layer instead of underneath it.
- **Browser top layer (`dialog.showModal()`)**: all modal dialogs, bottom sheets, and `MediaView` (`ConfirmDialog`, `NoticeDialog`, `UserModal`, `AuthDialog`, `ProfilePopup`, `MediaView`, `CropDialog`, `AvatarDialog`, `MakeGroupDialog`, `frontend/src/shared-components/shield/ShieldUnlockSheet.tsx`). No z-index needed.
- **Modal drag guard (`frontend/src/infra/modal-guard.ts`)**: every draggable floating window (`FriendChat`, `ChatSlot`, `CornerPlayer`, `VoicePip`, `PerfHud`, `useDialogBox`) calls `cantGrab(e)` on drag start to bail out if any `dialog:modal` or `[data-modal-layer]` is open (`frontend/tests/modal-guard.test.ts`).

### `MenuButton` & post/row menus

- **Component**: `frontend/src/shared-components/MenuButton.tsx`.
- **Trigger**: `<Tooltip content={note ?? (open || !tip ? null : label)} open={!!note} hideOnPress={hideOnPress}>` wrapping `<button aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}>`.
- **Panel (`<ul role="menu">`)**: portaled to `button.current?.closest<HTMLElement>('dialog:modal') ?? document.body`; classes `fixed left-0 top-0 z-[70] flex min-w-32 flex-col overflow-hidden rounded-panel border border-primaryStroke bg-backgroundSecondary text-sm`, plus `boxed ? 'gap-1 p-1' : 'py-1 soft:px-1 bubble:px-1'`.
- **Clamping**: `4px` viewport margin (`EDGE`), flips above trigger when `a.bottom + h > clientHeight - 4`, repositions on capture `scroll` and `resize`.
- **Items (`<button role="menuitem">`)**: `rounded-control px-3 py-1 hover:bg-primaryStroke/20 focus-visible:bg-primaryStroke/20 focus-visible:outline-none max-md:min-h-11` (`danger` adds `text-decrease`; `boxed` uses `border border-primaryStroke bg-background px-3 py-1.5 hover:border-primaryBlue hover:bg-backgroundTertiary`). Supports `icon`, `trail`, `divider`, and custom horizontal `body`.
- **Do not copy `confirm?: string` (`data-armed`)**: `MenuButton.tsx` still exposes a legacy 2-click inline arming prop (`confirm?: string`, setting `data-armed`) used by `ChatLine.tsx`'s `delete` item. **Do not use it on new surfaces**: `.cursor/rules/layout-stability.mdc` explicitly states `"Row buttons never swap to 'sure?' + 'keep' in place"` and requires destructive confirms to open `ConfirmDialog` (`closable stayOpen busy`).
- **Focus & keyboard**: focuses first `<button>` on open; `ArrowDown`/`ArrowUp` wraps; `Escape` closes and restores focus to trigger; `onMouseDown={e => e.preventDefault()}` prevents premature blur; `onBlur` closes when focus leaves menu+trigger; capture `pointerdown` outside closes.
- **Row action bar (`frontend/src/shared-components/ChatLine.tsx`)**: `LineActions` + `MoreMenu` wraps `MenuButton` with `BAR_BUTTON` (`h-7 w-7`, `max-md:h-11 max-md:w-11`, `rounded-control`), order react -> reply -> extra -> more (`data-line-action="more"`, `data-line-menu`). Hidden at `opacity-0` until hover, `:focus-within`, or 450ms touch long-press. On boards, omit `onReact` — there are no reaction chips or anything like likes.

### `Select` (custom listbox — zero native `<select>`)

- **Component**: `frontend/src/shared-components/Select.tsx` (enforced repo-wide by `frontend/scripts/no-native-select.sh` and `frontend/tests/select-look.test.ts`).
- **Trigger**: `<div role="combobox" tabIndex={0} aria-haspopup="listbox" aria-expanded aria-activedescendant>` with `rounded-control border border-primaryStroke bg-background px-[0.5em] py-[0.33em]`, open `border-primaryBlue`.
- **Panel (`<ul role="listbox">`)**: portaled to `closest('dialog:modal') ?? document.body`, `fixed left-0 top-0 z-[70] w-max overflow-y-auto overflow-x-hidden overscroll-contain rounded-card border border-primaryStroke bg-backgroundSecondary p-1`, max height `240px`, `4px` gap/edge, aligns option text horizontally with trigger text.
- **Options**: `rounded-control px-3 py-[0.33em] [@media(pointer:coarse)]:py-[0.75em]`, selected `text-primaryBlue` + `RiCheckLine`, active `bg-backgroundTertiary`, full arrow/Home/End navigation + 500ms type-ahead.

### `ConfirmDialog` & `NoticeDialog`

- **Components**: `frontend/src/shared-components/ConfirmDialog.tsx`, `frontend/src/shared-components/NoticeDialog.tsx` (`TextNotice`), `frontend/src/shared-components/shield/PasskeyUnsupported.tsx`, `frontend/src/shared-components/TypeToConfirm.tsx`.
- **Shell**: portaled to `ownerDocument.body`, native `<dialog data-sheet="">`, opened with `showModal()`. Desktop classes: `m-auto w-[min(420px,calc(100vw-3rem))] md:rounded-panel border border-primaryStroke bg-backgroundSecondary p-6 text-base text-textPrimary backdrop:bg-black/60` (`p-5` when `closable`), merged with `SHEET_DIALOG`.
- **Backdrop dismiss**: records `pressedBackdrop.current = e.target === e.currentTarget` on `pointerdown`, closes on `click` only if both pointerdown and click hit the backdrop. Blocked while `busy` (`onCancel` calls `preventDefault()`).
- **Header**: `<SheetGrab onDismiss={close} />`, `<h2 className="border-l-4 border-primaryBlue pl-3 text-xl font-semibold leading-tight">` (+ `pr-10` when `closable`). Close button (`closable`): `#${id}-close`, `aria-label="close"`, `RiCloseLine size={14}`, `TOOL` + `SHEET_CLOSE` (`max-md:h-11 max-md:w-11`), **no `Tooltip`, no `title=`** (`frontend/tests/close-no-tooltip.test.ts`).
- **Body centering (`MODAL_BODY` in `frontend/src/shared-components/MobileSheet.tsx`, tested by `modal-centering.test.ts` & `modal-hero-icons.test.ts`)**: `flex flex-col items-center justify-center gap-4 text-center` with `[&>:is(input,textarea,ul,ol,form,fieldset,label,table)]:self-stretch [&>:is(ul,ol,form,fieldset,label,table)]:text-left`. Text-only warnings/notices pass a Remixicon `heroIcon` (`size-11 max-md:size-24`, `heroDanger ? 'text-decrease' : 'text-textSecondary'`).
- **Errors inside modals**: `ConfirmDialog`'s `error` prop renders sr-only `role="alert"` + nested `<TextNotice id={`${id}-error-dialog`} />` — never inline error text under controls (`layout-stability.mdc`).
- **Initial focus**: focuses `#${id}-ok` (when `alone`), else `#${id}-no` (safe default), else `#${id}-yes` on desktop; blurs on mobile via `focusOnOpen` so the virtual keyboard does not pop up.

### `MediaView` (full-page image & video lightbox)

- **Component**: `frontend/src/shared-components/MediaView.tsx` + `frontend/src/infra/media-gallery.ts` (`MediaItem`, `mediaOf`, `stepIn`).
- **Shell**: native `<dialog id="chat-picture-view" tabIndex={-1}>` opened via `showModal()`, `className="fixed inset-0 m-0 hidden outline-none h-auto w-auto max-h-none max-w-none flex-col overflow-hidden border-0 bg-neutral-700/85 p-0 backdrop:bg-transparent open:flex [container-type:size]"`.
- **Chrome**: top-left `#chat-media-sender` glass `CHIP` (poster `Face` + name + `clock`), top-right `#chat-picture-count` (`at + 1 / items.length`), `#chat-media-download` (`MenuButton` `boxed` with `DOWNLOAD_FORMATS`), `#chat-picture-close` (`SHEET_CLOSE` + `ControlTip`), left/right stepping buttons (`#chat-picture-prev`, `#chat-picture-next`).
- **Controls**: `ArrowLeft`/`ArrowRight` step when `items.length > 1 && onStep`, `Escape` and click-beside (`pressedBeside` guard) close, `useSheetBack(close)` hooks mobile browser Back.
- **Trigger thumbnails**: fixed reserved box (`ChatImages` / fixed thumb), never expands inline, never shows pixel dimensions or expand/collapse icons.

### mobile bottom sheets & swipe drawers

- **Constants (`frontend/src/shared-components/MobileSheet.tsx`)**:
  - `SHEET_DIALOG`: bottom-docked on `max-md`, `max-md:mx-0 max-md:rounded-t-panel max-md:mt-auto max-md:w-full max-md:max-w-none max-md:max-h-[min(90dvh,calc(var(--vvh,100dvh)-24px))] max-md:overflow-y-auto max-md:overscroll-contain max-md:border-x-0 max-md:border-b-0 max-md:pt-0 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))]`, lifts above virtual keyboard via `--kbh` / `--vvt`.
  - `SHEET_TALL`: 60dvh default, expands to 92dvh via `data-sheet-size="tall"` (`frontend/src/shared-components/ProfilePopup.tsx`).
  - `PAGE_DIALOG`: fullscreen mobile sheet using `--vvt` / `--vvh` (`frontend/src/shared-components/UserModal.tsx`).
  - `SHEET_CLOSE`: `max-md:h-11 max-md:w-11` (44px tap target).
  - `SHEET_PINNED` + `SHEET_ACTIONS`: pins action buttons low above safe-area padding while hero icon (`FaceIdHero` 128px or `heroIcon` `max-md:size-24`) centers in `flex-1` free space (`modal-centering.mdc`).
  - Multi-view sheets keep one fixed height across views using `open:flex flex-col` — never bare `flex` on `<dialog>` (`frontend/src/shared-components/shield/ShieldUnlockSheet.tsx`).
  - Motion: `@media (max-width: 767.98px) and (prefers-reduced-motion: no-preference) { dialog[data-sheet][open] { animation: sheet-up 200ms theme('transitionTimingFunction.out'); } }` (`globals.css`).
- **Gestures & history**: `<SheetGrab onDismiss={close} />` (`h-1 w-10 rounded-control bg-primaryStroke`, `md:hidden`, `touch-none select-none`, `SHEET_SNAP = 0.3`, `SHEET_FLICK = 0.5`, `SHEET_MS = 200`). `useSheetBack(dismiss, up)` pushes a `history.state.mobileSheet` entry so mobile Back closes the sheet.
- **`SwipeDrawer` (`frontend/src/shared-components/SwipeDrawer.tsx`)**: edge swipe drawer (`w-[90%]`, `z-50`, `data-drawer-open`, `SLIDE_MS = 200`, `SNAP = 0.4`, `FLICK = 0.5`, `DIM = 0.6`, `inert={!shown}`, `useSheetBack`, focus restored on close).

### popovers, hover cards & composer attachments

- **`AttachMenu` (`frontend/src/shared-components/AttachMenu.tsx` + `frontend/src/shared-components/AttachViews.tsx`)**: `+` composer popover, portaled to `closest('dialog:modal, [data-sheet-open]') ?? document.body`, stacked via `useStackedWindow(pop, 'attach', shown)`, `motion-safe:animate-attach-in` (120ms ease-out), `w-[11.5rem] p-1` menu (`image`, `voice message`, `emotes`), `w-80` subviews (`max-md:w-[calc(100vw-20px)]`), Escape steps back from subview to menu then closes and returns focus to trigger.
  - `ImageView`: up to `MAX_CHAT_IMAGES` (10) `88×88px` (`max-md:h-20 max-md:w-20`) `rounded-card` `object-cover` thumbnail tiles. Zero filename, zero dimensions, zero visible replace button. On `main`, `Remove` (`AttachViews.tsx:182-190`) is painted at rest (`absolute right-1 top-1 h-6 w-6`, `RiCloseLine size={14}`, `TILE_ICON` with `max-md:after:absolute max-md:after:-inset-2.5` 44px phone hit target); on boards (Decision 03), the `×` is a small hover `×` on desktop (`opacity-0` until hover or `focus-visible`) and stays painted under `@media (hover: none)`, while the tile itself is the hover-replace hit area with no visible button and no camera chip. Failed uploads keep `Retry` (`aria-label="retry"`), not replace.
  - `VoiceView`: records and previews one voice note via `frontend/src/shared-components/useVoiceRecorder.ts`, `frontend/src/shared-components/ChatVoice.tsx` (`LiveBars`), and `AudioPlayer` (`frontend/src/shared-components/ChatAudioPlayer.tsx`).
- **`Notifications` (`frontend/src/shared-components/Notifications.tsx`)**: non-modal `<dialog>` (`dialog.show()`) with `useStackedWindow(dialogRef, 'notifications', !mobile)` on desktop; converts to a bottom sheet (`z-50` + `#notifications-dim` `data-sheet-open=""`) with `SheetGrab` on mobile.
- **`PersonCard` (`frontend/src/shared-components/PersonCard.tsx` + `frontend/src/shared-components/peek.ts`)**: `fixed z-[70]` portaled **hover/focus peek card only** (`CARD_W = 260`, `LINGER_MS = 180`), `rounded-panel border border-primaryStroke bg-backgroundSecondary p-3`, suppresses while `#profile-popup` is open, Tab enters card actions, Escape returns focus to trigger row. Never use `PersonCard` as a click/tap target.
- **`ProfilePopup` (`frontend/src/shared-components/ProfilePopup.tsx`) & `openProfilePopup` (`frontend/src/infra/atoms/profile-popup-atoms.ts`)**: `<dialog id="profile-popup">` modal using `SHEET_DIALOG` + `SHEET_TALL` + `SheetGrab tall`. Tapping a signed-in poster calls `openProfilePopup` (as in `frontend/src/shared-components/ProfileLink.tsx` and `ChatPanel.tsx:171`).
- **Other popovers**: `ReactionPicker` (`frontend/src/shared-components/Reactions.tsx`, `fixed z-[70]` `role="dialog"`, 2D arrow-key grid — chat/DMs only, never on boards), `ColorPop` (`z-[70]`), `EmoteComplete` / `MentionComplete` (`PICK_PANEL`/`PICK_ROW` in `frontend/src/utils/match.ts`, `z-30` inside composer), `#group-pins` (`frontend/src/app/explore/ServerRoom.tsx`, `z-30`).
- **Non-`<dialog>` modal layers**: `frontend/src/shared-components/about/BlockModal.tsx` and `frontend/src/shared-components/about/AboutPreview.tsx` set `data-modal-layer=""`, register with `useStackedWindow`, and install a manual Tab focus trap + Escape close.

### `Tooltip` & `ControlTip`

- **`Tooltip` (`frontend/src/shared-components/Tooltip.tsx`)**: `className="contents"` wrapper, portals `<span role="tooltip">` to `closest('dialog:modal, [popover]:popover-open') ?? document.body`.
  - Visual tokens (`TIP_CARD`): `overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary px-2 py-1 text-xs font-semibold text-textPrimary` + `pointer-events-none fixed left-0 top-0 z-[70] whitespace-nowrap motion-safe:transition-opacity motion-safe:duration-150 motion-safe:[@starting-style]:opacity-0`.
  - Timing & input: `TIP_DELAY_MS = 400`, `TIP_SKIP_MS = 300` (warm skip), ignores `pointerType === 'touch'`, keyboard `:focus-visible` only when last input was keyboard, `GAP = 8`, `EDGE = 4`, defaults `at="top"`, flips to `OPPOSITE[at]` when clipped, `Escape` hides, `content={null}` suppresses. `beside` mode gives hover cards `CARD_LINGER_MS = 250` + `pointer-events-auto`.
- **`ControlTip` (`frontend/src/shared-components/VideoControls.tsx`)**: dark glass tooltip ONLY over video/media (`rounded-card border border-white/10 bg-black/90 px-2 py-1 text-xs font-semibold text-white`, `delay-300` hover, `delay-0` focus-visible).
- **Mandatory rules**:
  - Never use native HTML `title=`.
  - Every icon-only button gets `aria-label` + `<Tooltip>` above — **except** the explicit no-tooltip list:
    1. Modal top-right `×` close button (`frontend/tests/close-no-tooltip.test.ts`).
    2. Back caret (`HomeLink`).
    3. Picture picks / image previews.
    4. Anything whose tooltip only restates visible text.
    5. `(i)` info-icon tooltips (rejected by Billy; legacy `Info` in `frontend/src/shared-components/user-modal/parts.tsx` must not be copied).

### toasts, feedback & focus handling

- **No toasts on new surfaces** (Billy's binding rule):
  - Success feedback is the updated UI state itself (never "saved" / "copied" / "posted" confirmation toasts or banners).
  - Errors/notices after an action open `ConfirmDialog` / `NoticeDialog` (`TextNotice`) or trigger `ComposerSlot`'s `flash` (border-decrease + `motion-safe:animate-shake` + error tooltip on the `!` button) — zero inline text added beneath controls (`layout-stability.mdc`).
  - Fixed-size in-place swap (e.g. `w-20` button flipping label to `<RiCheckLine />`) is allowed only when width/height never shift.
  - Legacy exceptions in `main` (`frontend/src/shared-components/shield/ShieldToast.tsx` logout notice, `frontend/src/shared-components/MediaView.tsx` download fallback chip, `frontend/src/shared-components/ChatLine.tsx` `MenuButton` `note` prop) are historical exceptions — do not introduce new toasts.
- **Scroll lock (`frontend/src/app/globals.css:105-108`)**: `html:has(dialog:modal)`, `html:has([data-drawer-open])`, `html:has([data-sheet-open]) { overflow: hidden; }`.
- **Focus**: `focusOnOpen(dialog, selector)` (`frontend/src/shared-components/MobileSheet.tsx`) focuses desktop target and blurs mobile auto-focus; closing any dialog, sheet, menu, or popover restores focus to its trigger; `Escape` dismisses only the topmost layer; file inputs use `className="hidden"` (never `sr-only` inside scroll containers — prevents scroll-escape bugs).

## how it looks

- **Non-modal panel + Tooltip**: `docs/ui-design/img/08-notifications-tooltip-desktop.png` — `#notifications-panel` non-modal `<dialog>` with 1px `border-primaryStroke`, `rounded-panel`, zero shadow, and `<Tooltip content="which kinds are kept">` (`rounded-card`, `z-[70]`) anchored above the gear button.
- **Settings `<dialog>` shell**: `docs/ui-design/img/08-settings-modal-desktop.png` — `#user-modal` top-layer modal over dimmed blurred backdrop, left accent bar title (`border-l-4 border-primaryBlue`), top-right `×` with no tooltip.
- **`Select` inside top-layer `<dialog>`**: `docs/ui-design/img/08-select-portal-desktop.png` — custom `role="listbox"` portaled into `closest('dialog:modal')`, aligned to combobox text, blue check on active item.
- **Nested `ConfirmDialog` with `heroIcon` + `heroDanger`**: `docs/ui-design/img/08-confirm-dialog-desktop.png` — top-layer confirm stacked cleanly over `#user-modal`, centered `MODAL_BODY`, red danger icon, safe `no` + danger `yes` footer.
- **Window stacking (`useStackedWindow`)**: `docs/ui-design/img/08-stacked-windows-desktop.png` — `#friend-chat` (`zIndex: 51`) and `#notifications-panel` (`zIndex: 52`) coexisting cleanly; clicking either raises it above the other without ever touching `z-[70]` tooltips/menus.
- **`PersonCard` hover popover + slim main sidebar**: `docs/ui-design/img/08-person-card-popover-desktop.png` — portaled `z-[70]` `PersonCard` hover peek beside `Friends.tsx` slim rows (`ROW_H` 34px, `RAIL_FACE` 32px, 16px uppercase `Head` with inline count).
- **`ProfilePopup` user card modal**: `docs/ui-design/img/08-profile-popup-desktop.png` — standard user profile & actions `<dialog>` opened via `openProfilePopup` when tapping a signed-in poster.
- **`MenuButton` on message row (dark/bubble vs yotsuba/block)**: `docs/ui-design/img/08-menubutton-desktop.png` and `docs/ui-design/img/08-menubutton-yotsuba-block.png` — `LineActions` hover bar (`BAR_BUTTON`) + `MoreMenu` (`copy text`, danger `delete`) adapting cleanly across bubble (`rounded-panel`/`rounded-control`) and block (`0px`) + Yotsuba palette.
- **`AttachMenu` popover on composer**: `docs/ui-design/img/08-attach-popover-desktop.png` — `+` button opening portaled `AttachMenu` (`image`, `voice message`, `emotes`) above `ComposerSlot` with zero layout shift.
- **In-container `#group-pins` popover**: `docs/ui-design/img/08-group-pins-popover-desktop.png` — `z-30` anchored popover inside the room header.
- **`MediaView` full-page viewer**: `docs/ui-design/img/08-mediaview-desktop.png` — `#chat-picture-view` top-layer `<dialog>`, top-left sender+time `CHIP`, top-right `1 / 2` + download `MenuButton` + close `×`, left/right step buttons.
- **Mobile `SwipeDrawer` & bottom sheet**: `docs/ui-design/img/08-swipe-drawer-phone.png` and `docs/ui-design/img/08-notifications-sheet-phone.png` — 390px touch drawer and bottom-docked sheet with `SheetGrab` pill handle and dimmed backdrop.

## how to replicate on a new surface (boards & threads)

**Open A/B note (not decided)**: whether feed/thread rows are **boxed vs. divider rows** and whether the board index uses an **image-grid card catalog** are Billy's open A/B experiments. Do not prescribe or ban either layout here — every overlay, menu, dialog, and interaction rule below applies identically across both variants.

### 1. home `"new posts"` feed & board index (feed / list / catalog)

- **No unportaled / hardcoded-z hover image previews**: never mount a `fixed z-[60]` preview inside a feed row (`z-50..69` belongs exclusively to `useStackedWindow`). Clicking a thumbnail goes straight into the thread (or opens `MediaView`). If a feed/catalog row ever needs hover preview chrome, it must portal to `document.body` at `z-[70]` with viewport clamping, linger delay, keyboard focus support, and `Escape` dismiss (e.g. `Tooltip` `beside` mode).
- **Row actions & zero likes/reactions**: if a feed or catalog item offers overflow actions, use `MenuButton` (`rounded-control` trigger, portaled `z-[70]`, `report post` / mod items). Never add reaction chips (`ReactionChips` / `ReactionPicker`), upvotes, likes, or scores to feed rows, catalog cards, or posts.
- **Thumbnails & surfaces**: thumbnails occupy fixed reserved dimensions with zero hover `scale-*` (`active:scale-[0.97]` press-only), zero `{w}×{h}` resolution chips, and theme tokens only (no `bg-black/75` or hardcoded `hsl(...)` pills that break light/paper/yotsuba themes).
- **New-thread composer (inline dock or dialog)**: a new thread may be created in either an **inline dock** or a **`<dialog>`** — neither fails. Either way, it must reuse `ComposerSlot` + `ChatTextBox` + `AttachMenu`. If it uses a modal (`NewThreadDialog`), build it on native `<dialog data-sheet="">` with `open:flex`, `SHEET_DIALOG`, `SheetGrab`, `useSheetBack`, `focusOnOpen`, `SHEET_CLOSE` (`max-md:h-11 max-md:w-11`, no tooltip on `×`), and `dialog.close()` lifecycle. Report bad/unreadable files via `NoticeDialog` (`TextNotice`) or `ComposerSlot` flash, never silent inline error text. Do not import `TOOL` from `frontend/src/shared-components/about/BlockTools.tsx`, and omit unasked-for board utility modals (`BoardMenu` / `HideWordsDialog`).

### 2. thread page: post menus, poster identity & reply model (Decision 05)

- **Post row chrome**: render posts with `ChatLineShape` (`frontend/src/shared-components/ChatLine.tsx`) and attach `LineActions` + `MoreMenu` (`MenuButton`) in the exact group-chat position with `reply` and `report post` (extensible for mod actions). Omit `onReact` — **no reaction chips or anything like likes** on boards.
- **Signed-in vs. guest posters**:
  - Signed-in posters render `Face` + account name. **Tapping a signed-in poster calls `openProfilePopup`** (`frontend/src/infra/atoms/profile-popup-atoms.ts`), opening `<dialog id="profile-popup">` (`ProfilePopup.tsx`). Hover/focus may show `PersonCard` (`usePeek`, `fixed z-[70]`) — `PersonCard` is strictly the hover card, never the tap modal.
  - Guest posters render a seeded bury face from `buryMarkPal` / `buryPixels` (`frontend/src/shared-components/bury-wall.ts`) at `FACE_SIZE`. **Guest posters aren't tappable for now** (no `openProfilePopup`, no `PersonCard`, no interactive button wrapper).
- **Replying & quoting (R2 — boards only)**: clicking `reply` sets the reply target in `#chat-replying` above the composer (`Escape` clears it). Inside `#chat-replying`'s existing truncating span (`frontend/src/shared-components/ChatPanel.tsx:1463-1469`), render `quoteWords` right after the name as a **visible `text-textTertiary` span** (replacing the `sr-only` span), kept to **one line with an ellipsis**; the `h-6` cancel button sets the strip height so nothing shifts. Never edit `ChatPanel.tsx` or `FriendChat.tsx` on `main`. Sent replies embed `ReplyQuote` (clicking jumps to the quoted post). Delete all hex anon IDs, literal `(you)` tags, `#50029` post-number quote buttons, `"quote"` tooltips, and `>>id` quote parsers or hover-preview popovers.

### 3. post images & `MediaView` lightbox (Decision 04)

- Render fixed reserved-size thumbnails in posts (no layout shift, no resolution badge, no expand/collapse icon).
- Clicking any post image opens `MediaView` (`frontend/src/shared-components/MediaView.tsx`) with `items` = all images across the entire thread in post order (each with `sender: { from, avatar, at }`), `at`, `onStep`, and `onClose`. Delete all inline-expand (`expanded` / `cursor-zoom-in`) or bespoke board lightbox code.

### 4. reply & new-thread composer (Decision 03)

- Reuse `ComposerSlot` + `ChatTextBox` + `AttachMenu` (`+` lead button, up-arrow `Button` send, Enter sends, one-word placeholder `comment`). A new thread may live in an **inline dock or a `<dialog>`** (neither fails) as long as it uses `ComposerSlot` + `ChatTextBox` + `AttachMenu`.
- Images use `AttachViews.tsx`'s `ImageView` tiles (up to `MAX_CHAT_IMAGES` = 10, thumbnails only, zero filename/dimensions). The tile itself is the hover-replace hit area (clicking or dropping while hovered replaces the file) with **no visible replace button and no camera chip**. The small `Remove` `×` (`h-6 w-6` top-right, `TILE_ICON` with `max-md:after:absolute max-md:after:-inset-2.5` 44px phone hit target) is hover-only on desktop (`opacity-0` until hover or `focus-visible`) and painted under `@media (hover: none)`.
- Voice notes use `VoiceView` + `useVoiceRecorder` inside the same `+` `AttachMenu`.
- File `<input type="file">` uses `className="hidden"` (never `sr-only` inside a scroll container). Attach/send errors use `ComposerSlot` flash or `NoticeDialog`.

### 5. thread sidebar & mobile switcher (Decision 01 & R1)

- **Slim one-line rows matching `Friends.tsx`**: pin every thread row to **one line** (`ROW_H` = `h-[calc(2rem+2px)]` 34px desktop, `max-md:h-[calc(2.5rem+4px)]` 44px phone) with a square `RAIL_FACE` thumb (`h-8 w-8 max-md:h-10 max-md:w-10`), truncated `text-sm font-semibold` subject, quiet `text-xs text-textTertiary` reply/image counts, and at most one compact context token (short OP snippet or last-reply age) fitting on that same line.
- **Current-row highlight (R1)**: keep the `Friends.tsx:199,451` row classes unchanged (`flex min-w-0 flex-1 items-center gap-2 rounded-control border ... outline-none hover:border-primaryStroke focus-visible:border-primaryBlue`), **swapping `border-transparent` for `border-primaryBlue` at rest** with **no background fill**, and set **`aria-current="page"`** on the link (`border-primaryStroke` stays the hover color; `TAB_ON` in `frontend/src/utils/tabs.ts:20` already uses `border-primaryBlue` for selected; the 1px border is always present so nothing shifts). **Any background fill fails, and `bg-primaryStroke/40` in particular fails.**
- **Header**: match `Head` (`Friends.tsx:280`): `16px` height, `text-xs font-semibold uppercase tracking-wider text-textTertiary`, inline count.
- **Mobile switcher**: if a mobile thread sheet is rendered, use `SHEET_DIALOG`, `SheetGrab`, `useSheetBack`, `focusOnOpen`, and `SHEET_CLOSE` (`max-md:h-11 max-md:w-11`, no tooltip on `×`).

### 6. confirms, errors & stacking discipline

- Destructive confirms always open `ConfirmDialog` (`closable stayOpen busy`, `heroIcon` + `heroDanger`); never copy `MenuButton`'s legacy `confirm?: string` (`data-armed`) inline arming.
- Notices and post-action errors open `NoticeDialog` (`TextNotice`); never add inline status/error lines under controls.
- Never import `TOOL` from `frontend/src/shared-components/about/BlockTools.tsx` into another feature; use `ConfirmDialog` or shared `MobileSheet` / `buttonClassName` helpers.
- Register every floating non-modal panel with `useStackedWindow` (`50..69`) or portal transient chrome to `closest('dialog:modal') ?? document.body` at `z-[70]`.

## anti-patterns

- **Hand-rolled `<dialog>` shells** duplicating backdrop pointerdown/click, Escape, focus restore, or missing `SHEET_CLOSE` / `open:flex` / `useSheetBack` / `focusOnOpen`.
- **Copying `MenuButton`'s legacy `confirm?: string` (`data-armed`) inline arming** for destructive actions on new surfaces instead of opening `ConfirmDialog` (violates `layout-stability.mdc`).
- **Hardcoded `z-[60]` / `z-50` unportaled floating overlays** (e.g. `fixed z-[60]` feed hover preview) that collide with `useStackedWindow` windows (`50..69`) or clip inside transformed containers.
- **Inline image expand / custom lightbox** ("4chan grow in place" with `expanded` state, `cursor-zoom-in`, `{w}×{h}` badge, expand icon) instead of `MediaView`.
- **Custom reply form / attachment row** with raw `<textarea>`, pop-in preview bar showing filename + dimensions, a `×` that stays hidden where hover is absent, a camera chip, **visible replace button** (`RiRefreshLine` + `"replace"` tooltip), or separate image/key toolbar buttons instead of `ComposerSlot` + `AttachMenu`.
- **Any mention or control for the removed post-signature feature** (key toggle, password input, tooltip, model/store field) — automatic fail.
- **2000s imageboard row chrome & reactions/likes**: hex anon ID, `(you)` text, `#50029` post-number quote button + `"quote"` tooltip, `>>id` text quoting or hover-preview popovers, reaction chips / likes / upvotes on boards, missing `LineActions` / `MoreMenu`, tapping a poster to open `PersonCard` instead of `openProfilePopup`, or making guest posters tappable.
- **Fat card thread sidebar or any current-row background fill**: ~64px thumbnails, 2-line titles, split header bar, filled blue card, `ServerRoom.tsx`'s `bg-primaryStroke/40` channel wash, or missing `border-primaryBlue` / `aria-current="page"` at rest on the current row (R1).
- **Toasts, inline error paragraphs, or growing modal bodies** that shift layout after first render.
- **Native `<select>`, `title=` attributes, `box-shadow`/`ring-*`, hover `scale-*`, tooltips on modal `×` close or `(i)` icons, hardcoded `bg-black/75` / `hsl(...)` on themed UI, or `sr-only` file inputs inside scroll containers**.
- **Code comments** of any kind (`.cursor/rules/no-comments.mdc`).

## 100-point rubric

Automated checks (`npm run lint`, `shape-audit.mjs`, `no-box-shadow.sh`, `no-native-select.sh`, `no-post-signature.test.ts`, `window-stack.test.ts`, `modal-centering.test.ts`, `close-no-tooltip.test.ts`, `modal-guard.test.ts`) must pass alongside this rubric. Neither boxed vs. divider rows nor the card catalog layout is penalized or required here (Billy's open A/B).

| # | Criterion | Max | Gate |
|---|---|---:|---|
| 1 | Native `<dialog>` + `ConfirmDialog`/`NoticeDialog` reuse & top-layer modals | 6 | |
| 2 | Desktop modal centering (`MODAL_BODY`, `heroIcon`) & phone sheet geometry (`SHEET_DIALOG`, `SheetGrab`, `useSheetBack`, `SHEET_CLOSE`) | 6 | |
| 3 | `MenuButton` & `LineActions` post menus (no reactions/likes) + `openProfilePopup`/untappable guests + group reply model (Decision 05) | 7 | Hard gate |
| 4 | `Select` custom listbox & zero native `<select>`/`<option>`/`<optgroup>`/`<datalist>` | 3 | Auto-fail |
| 5 | Window stacking (`useStackedWindow`, 50–69 / `z-[70]` / top-layer) & `cantGrab` guard | 6 | |
| 6 | Popovers & hover cards (`AttachMenu`, `PersonCard` hover-only, `ProfilePopup`, no unportaled/unregistered `fixed` overlays) | 5 | |
| 7 | `Tooltip` discipline (`Tooltip`/`ControlTip`, never `title=`, no-tooltip exclusions, no `(i)` icons) | 5 | |
| 8 | Zero toasts & layout-stable feedback (errors via `NoticeDialog`/`ComposerSlot` flash, `ConfirmDialog` for destructive confirms, zero pop-in shifts) | 5 | |
| 9 | Focus management, Escape layering, scroll lock & zero `sr-only` scroll-escape | 4 | |
| 10 | Hard visual/code invariants: zero `box-shadow`, theme tokens + Geist, 3 shapes, ≤8-word lowercase copy, press-only motion, zero comments, zero removed post-signature feature (Decision 02) | 6 | Auto-fail |
| 11 | Post images open `MediaView` across thread in post order; fixed thumb, zero inline expand or resolution badge (Decision 04) | 8 | Hard gate |
| 12 | Reply & thread composer is `ComposerSlot` + `ChatTextBox` + `AttachMenu`: thumb-only multi-image, voice, hover `×` (`@media (hover: none)` painted), tile hover-replace with zero visible replace buttons (Decision 03) | 8 | Hard gate |
| 13 | Thread sidebar matches `Friends.tsx` 1-line slim rows (`ROW_H`, `RAIL_FACE`, R1 `border-primaryBlue` + `aria-current="page"`, no fill / no `bg-primaryStroke/40`) & `Head` header (Decision 01) | 5 | Hard gate |
| 14 | **Daily-use UX** (fast thread reading, replying, quoting, flipping images, switching threads/boards; zero dead clicks, extra modals, or hunting) | 9 | Craft (26 pts group) |
| 15 | **Restraint & less code** (reuses `main` primitives, fewest components/props/states, zero unasked-for features; penalized if a human using `main` parts builds it noticeably leaner) | 7 | Craft (26 pts group) |
| 16 | **Refinement** (alignment, rhythm, consistent spacing/sizes, crisp hover/focus/transition details, zero visual clutter) | 5 | Craft (26 pts group) |
| 17 | **The "would Billy use this" test** (honest judgment of whether Billy would choose to spend time on this page daily) | 5 | Craft (26 pts group) |
| | **Total** | **100** | |

### scoring definitions

1. **Native `<dialog>` + `ConfirmDialog`/`NoticeDialog` reuse (6)**: 6 if all confirms/notices use `ConfirmDialog`/`NoticeDialog` and any custom `<dialog>` uses `showModal()`, `open:flex`/`open:block`, `pressedBackdrop` guard, and `dialog.close()`; 3 if custom `<dialog>` duplicates boilerplate cleanly; 0 if non-dialog backdrop div or broken close/backdrop lifecycle.
2. **Modal centering & phone bottom sheets (6)**: 6 if desktop message modals use `MODAL_BODY` + fitting `heroIcon` (`heroDanger` for danger), phone sheets use `SHEET_DIALOG`, `SheetGrab`, `useSheetBack`, `SHEET_CLOSE` (44px close), hero centered in free space + actions pinned low, and fixed-height multi-view sheets; subtract 2 per missing phone requirement (`SHEET_CLOSE`, `useSheetBack`, `focusOnOpen`, centered hero/pinned actions); 0 if phone sheet clips or lacks bottom-sheet adaptation.
3. **`MenuButton` & `LineActions` post menus + Decision 05 & R2 (7 — Hard gate)**: 7 if posts use `ChatLineShape` + `LineActions`/`MoreMenu` (`MenuButton`) with `reply` and `report post` and **no reaction chips or likes**, signed-in posters tap to `openProfilePopup` (with `PersonCard` strictly hover-only), guest posters use seeded bury faces (`buryMarkPal`/`buryPixels`) and aren't tappable for now, replies use `#chat-replying` (R2, boards only: visible single-line truncated `text-textTertiary` `quoteWords` after the name in place of `sr-only`, never editing `ChatPanel.tsx`/`FriendChat.tsx` on `main`, Esc clears) + `ReplyQuote` (click jumps), and every menu portals to `closest('dialog:modal') ?? document.body`, clamps, and wraps arrow keys. **0 (hard gate fail)** if `#postId` quote button, `"quote"` tooltip, hex anon ID, `>>id` quoting, or reaction chips/likes remain, or posts lack the standard `MenuButton` row menu.
4. **`Select` custom listbox (3 — Auto-fail)**: 3 if every option picker uses `Select.tsx` (or none needed) and `no-native-select.sh` passes; **0 (auto-fail)** on any `<select>`, `<option>`, `<optgroup>`, or `<datalist>`.
5. **Window stacking & modal guard (6)**: 6 if zero floating windows/overlays hardcode z-index (`50..69` via `useStackedWindow`, transient portaled chrome at `z-[70]`, modals in top layer) and all draggable windows call `cantGrab(e)`; subtract 3 for any unregistered hardcoded floating `z-[60]`/`z-50` overlay; 0 if stacking collides with `FriendChat`/`Notifications`/modals.
6. **Popovers & hover cards (5)**: 5 if popovers reuse `AttachMenu`/`PersonCard` (hover-only)/`ProfilePopup` (`openProfilePopup`)/`ColorPop` with proper portal target, viewport clamping, Esc + outside-click close, and keyboard access; subtract 2 per unportaled or mouse-only hover overlay; 0 if hover previews clip, trap pointer, or duplicate `PersonCard`/`ProfilePopup`.
7. **`Tooltip` discipline (5)**: 5 if all tooltips use `Tooltip` (or `ControlTip` over dark media only), zero `title=`, icon-only buttons have `aria-label` + `Tooltip` above, and zero tooltips appear on modal `×` close, back caret, picture picks, redundant labels, or `(i)` icons; subtract 2 per violation; 0 if `title=` used or tooltips placed on banned controls/replace buttons/removed features.
8. **Zero toasts & layout-stable feedback (5)**: 5 if zero new toasts, zero inline error/status/notice text added after render, destructive confirms use `ConfirmDialog` (never `MenuButton` `confirm?: string` inline arming), errors open `NoticeDialog` or use `ComposerSlot` flash, and modals/containers never shift height on action; subtract 2 per layout-shifting preview bar, inline arming confirm, or growing dialog slot; 0 if new toast or inline error/confirmation shift exists.
9. **Focus, Escape & scroll lock (4)**: 4 if `focusOnOpen` handles desktop/mobile cleanly, Escape closes only the topmost overlay and restores trigger focus, scroll locks via `html:has(dialog:modal|[data-drawer-open]|[data-sheet-open])`, and zero `sr-only` file inputs sit inside scroll containers; subtract 1 per gap.
10. **Hard visual & code invariants (6 — Auto-fail)**: 6 if zero `box-shadow`, Geist + theme tokens only (no hardcoded `bg-black/75` or `hsl(...)` on themed UI), all 3 shapes (`rounded-control/card/panel`) respected on every highlight, all UI copy ≤8 words lowercase with no explainers, press-only motion (`active:scale-[0.97]`, `motion-safe:`, no hover `scale-*`), zero code comments, and zero occurrences of the removed post-signature feature. **0 (auto-fail)** on any removed post-signature feature occurrence, `box-shadow`, or native `<select>`.
11. **Post images open `MediaView` (8 — Hard gate, Decision 04)**: 8 if clicking any post image opens `MediaView` (`frontend/src/shared-components/MediaView.tsx`) with `items` = all thread images in post order (`sender` populated), `onStep` wired for >1 image, fixed reserved thumbnail, zero inline expand state (`expanded`/`aria-expanded`/`cursor-zoom-*`), zero `{w}×{h}` badge, zero expand icon, and custom viewer code deleted. **0 (hard gate fail)** on any miss.
12. **Reply & new-thread composer is `ComposerSlot` + `ChatTextBox` + `AttachMenu` (8 — Hard gate, Decision 03)**: 8 if reply and new-thread composers (whether new thread is an inline dock or a `<dialog>` — neither fails) reuse `ComposerSlot`, `ChatTextBox`, and `AttachMenu` (`+` lead, up-arrow send, Enter sends, `comment` placeholder), support multi-image `ImageView` thumbnails (no filename/dimensions) + `VoiceView` voice notes, a small hover `×` on desktop (`opacity-0` until hover or `focus-visible`) that stays painted under `@media (hover: none)` with `TILE_ICON`'s phone hit area (`max-md:after:-inset-2.5`), and use the tile itself as the hover-replace hit area (click or drop) with **zero visible replace buttons and no camera chip**. **0 (hard gate fail)** on any custom textarea form, file metadata row, visible replace button, camera chip, or a `×` that stays hidden where hover is absent.
13. **Thread sidebar matches `Friends.tsx` 1-line slim rows & `Head` (5 — Hard gate, Decision 01 & R1)**: 5 if rows are pinned to **one line** matching `ROW_H` (34px desktop / 44px phone), `RAIL_FACE` (`h-8 w-8` / `h-10 w-10` square thumb), truncated `text-sm font-semibold` subject, quiet `text-xs text-textTertiary` reply+image counts + one context token (snippet or age), current row keeping `Friends.tsx:199,451` classes with `border-primaryBlue` at rest (no fill) and `aria-current="page"` on the link (`TAB_ON` convention), and `Head` 16px uppercase header with inline count. **0 (hard gate fail)** on fat card rows, multi-line rows, any current-row fill (including `bg-primaryStroke/40` channel wash), missing `border-primaryBlue` / `aria-current="page"`, wide ~64px thumbs, or split header bars.
14. **Daily-use UX (9 — Craft)**: 9 if reading long threads, hitting reply, quoting via `#chat-replying`, flipping through thread images in `MediaView`, and jumping threads/boards feel effortless, fast, and obvious with zero dead clicks, extra modals, or hunting; 5 if workable but slowed by extra clicks (Ctrl+Enter, modal hops, inline zoom); 0–3 if sluggish or fights chat muscle memory.
15. **Restraint & less code (7 — Craft)**: 7 if surface composes `main`'s existing shared components with minimal glue code, few props/states, and zero unasked-for features (no extra word-filter chrome, duplicate dialogs, or bespoke toolbars); 3–4 if moderate duplication; 0–2 if a human using `main` parts could cut half the lines cleanly.
16. **Refinement (5 — Craft)**: 5 if alignment, vertical rhythm, spacing, border weights, radii across all 3 shapes, hover/focus borders, and touch targets feel intentionally crafted and clutter-free; 2–3 if rough edges or mismatched paddings/icon sizes; 0–1 if noisy, boxy, or visually sloppy.
17. **The "would Billy use this" test (5 — Craft)**: 5 if it feels like a sharp, fast daily-driver extension of `main`'s group chat that Billy would genuinely prefer using every day; 2–3 if close but still has prototype seams; 0–1 if it feels like generic vibe-coded 2000s imageboard UI he could beat in 5 hours with less code.
