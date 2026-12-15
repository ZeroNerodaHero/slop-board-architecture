# Audit: Area 02 — Color, Theme & Surfaces vs `origin/boards-v4`

Audited branch: `origin/boards-v4` (`2afde117`), `frontend-proto/src/` diffed against `main` (`frontend/src/`).
Rubric: [`docs/ui-design/02-color-surfaces.md`](../02-color-surfaces.md) (18 criteria, 100 points, Billy decisions 01–05 + taste notes).

## Verdict

- **Overall Result**: **AUTO-FAIL** (Decision 02 automatic fail gate triggered; all four hard decision gates — Decisions 01, 03, 04, 05 — fail).
- **Raw Rubric Score**: **34 / 100** (Core Color/Theme/Surfaces: 29/51 | Billy Decisions 01, 03, 04, 05: 0/24 | Billy Daily-Use / Restraint / Refinement / Would-Use: 5/25).
- **Scope Inspected**: 21 added/modified files in `frontend-proto/src/` (**2,392 total boards-specific lines**: `app/board/*` [9 files], `app/home/boards-feed.tsx`, `contracts/*` [11 files], plus diffs in `HomePage.tsx`, `PageFrame.tsx`, `router.tsx`, `main.tsx`).

### Automated Rule Checks on `frontend-proto/`

| Check | Result | Notes |
|---|---|---|
| `sh frontend/scripts/no-box-shadow.sh` | PASS | 0 violations across `frontend-proto/src/`. |
| `sh frontend/scripts/no-native-select.sh` | PASS | 0 `<select>`/`<option>`/`<datalist>` tags. |
| `node frontend/scripts/shape-audit.mjs` | PASS (boards) | 0 violations in `app/board/*` or `boards-feed.tsx`. |
| Code comments (`.cursor/rules/no-comments.mdc`) | PASS | 0 comments in boards files. |
| Removed post-signature feature (Billy decision 02) | **AUTO-FAIL** | **39 occurrences across 6 files**. |

---

## Per-Criterion Score Breakdown

| # | Criterion | Score | Max | Gate | Key Finding |
|---|---|---:|---:|---|---|
| 1 | **Token-only color palette** | 4 | 6 | — | Clean semantic tokens on most surfaces, but `boards-feed.tsx:33` injects raw `hsl(${board.hue} 42% 28%)`. |
| 2 | **Zero box-shadow / ring-shadow** | 6 | 6 | AUTO-FAIL (PASS) | `no-box-shadow.sh` clean; zero `shadow-*`, `ring-*`, or `drop-shadow`. |
| 3 | **Three-tier surface hierarchy** | 4 | 6 | — | Image slots use `bg-background` instead of `bg-backgroundTertiary`; `compose.tsx:477` inverts layer nesting; `BoardPage.tsx:63` uses `bg-backgroundSecondary/50`. |
| 4 | **Border & divider discipline (incl. bubble shift)** | 3 | 6 | — | Zero `bubble:border-transparent` on board containers; `border-l-4` on `rounded-card` OP card (`ThreadPage.tsx:114`) pinches `bubble` corners. |
| 5 | **Shape-token highlights & focus outlines** | 5 | 5 | — | `shape-audit.mjs` passes; boxed controls use `focus-visible:border-primaryBlue focus-visible:outline-none`, links use solid `outline-2`. |
| 6 | **Multi-theme parity (all 10 presets + custom)** | 2 | 6 | — | All 5 light presets (`light`, `paper`, `latte`, `yotsuba`, `stawbury`) render dark `text-textPrimary` on dark `hsl(... 28%)` tiles (~1.1–1.8:1 contrast). |
| 7 | **Primary accent & semantic status discipline** | 3 | 4 | — | `Button` primary tokens clean, but `text-caution` sits directly on `bg-black/75` (`BoardPage.tsx:91`) and inline (`ThreadSidebar.tsx:56`). |
| 8 | **Hover, active & media-scrim opacity conventions** | 2 | 4 | — | Uses `bg-black/75` without `backdrop-blur-sm` instead of `PILL` (`bg-black/70 backdrop-blur-sm`); heavy `border-primaryBlue bg-primaryBlue/10` active sidebar row; hardcoded `z-[60]` (`boards-feed.tsx:157`). |
| 9 | **Board/group hue & contrast safety** | 0 | 4 | — | Raw `hsl(${board.hue} 42% 28%)` directly behind `text-textPrimary` with no `groupInk`, `ensureContrast`, `light-dark(color-mix(...))`, or `from-backgroundSecondary/85` veil. |
| 10 | **Hard repo rules, primitives & banned-feature gate** | 0 | 4 | **AUTO-FAIL** | **39 hits of the removed post-signature feature**; hides `#go-live` on `/` (`PageFrame.tsx:125`); tooltips on `×` icons (`compose.tsx:318,502`); silent drop-failure shake without `ConfirmDialog`; fixed `"boards mock"` corner badge (`boards-feed.tsx:257-262`). |
| 11 | **Thread sidebar parity with `main` app sidebar (Billy decision 01)** | 0 | 6 | **HARD FAIL** | Fat `w-[280px]` panel, `h-12 w-16` (48×64px) thumb cards, 2-line titles, loud `border-primaryBlue` active box, no OP snippet/age, non-`Head` header, hand-rolled `<dialog>` sheet. |
| 12 | **Thread reply composer & attachments parity (Billy decision 03)** | 0 | 6 | **HARD FAIL** | Bespoke 196-line `ReplyComposer` textarea card (single image, no voice); attachment strips show filename + `{w}×{h}` + explicit replace buttons in both `ReplyComposer` and `NewThreadDialog`. |
| 13 | **Post images open `MediaView` full-page viewer (Billy decision 04)** | 0 | 6 | **HARD FAIL** | `PostImageView` (`compose.tsx:68-102`) grows inline (shifting layout) and stamps `RiExpandDiagonalLine` + `{w}×{h}` pill on every image instead of reusing `MediaView.tsx`. |
| 14 | **Posters, row actions & group-style replies (Billy decision 05)** | 0 | 6 | **HARD FAIL** | Displays hex IDs (`post.anon`), clickable `#id` quote button with `"quote"` tooltip, and `>>id` text quoting/parser instead of bury avatars, `openProfilePopup` on signed-in posters, `ChatLine` `LineActions` menu, `#chat-replying`, and `ReplyQuote`. |
| 15 | **Daily-use UX (Billy follow-up)** | 2 | 7 | — | Navigation and drag-drop work, but replying dumps raw `>>id` text, images can't flip in a viewer, no voice/multi-image replies, no poster cards, and `#go-live` disappears on `/`. |
| 16 | **Restraint & less code (Billy follow-up)** | 1 | 6 | — | 2,392 lines across 21 files: rebuilds composer, image viewer, sidebar, and sheet instead of reusing `main`, plus 324 lines of unasked-for watch/word-filter UI (`prefs.tsx`, `board-filters.ts`, `board-watch.ts`). |
| 17 | **Surface refinement & visual rhythm (Billy follow-up)** | 2 | 6 | — | Good Geist typography and `tabular-nums`, but cluttered by `{w}×{h}` badges, filename/replace strips, pinched `bubble` OP corners, 64px sidebar cards beside `main`'s 34px rail, and `z-[60]` hover preview. |
| 18 | **The "Would Billy use this?" test (Billy follow-up)** | 0 | 6 | — | Retains the 2000s imageboard UI Billy explicitly rejected across decisions 01–05, breaks all 5 light themes on `/`, hides `#go-live`, and ships bloat instead of reusing `main`. |
| | **TOTAL** | **34** | **100** | **AUTO-FAIL** | |

---

## Concrete Fixes Required (File, Line, `main` Reuse Target)

Delete code before adding. Every fix below names the exact `frontend-proto/src/` location to remove or replace and the existing `main` component/token to reuse.

### 1. Remove the Banned Post-Signature Feature Completely (Decision 02 — AUTO-FAIL)

- **Delete from**:
  - `frontend-proto/src/app/board/compose.tsx:104-171, 191, 247, 384, 409, 457, 462, 567` (delete the entire hook, popover, state, and form props).
  - `frontend-proto/src/app/board/ThreadPage.tsx:119` (delete the badge render).
  - `frontend-proto/src/app/board/store.ts:30, 40, 77-79, 188, 276, 293, 325, 404, 421, 427, 431` (delete hash helpers, fields, and storage).
  - `frontend-proto/src/contracts/model.ts:30`, `contracts/open-thread.ts:11-12, 20`, `contracts/post-reply.ts:10-11, 19` (delete contract fields).
- **Verify**: repo-wide case-insensitive search returns zero matches.

### 2. Fix Light-Theme Contrast & Board Hue Tokens (Criteria 1, 6, 9)

- **`frontend-proto/src/app/home/boards-feed.tsx:18-36`**:
  - Remove inline `style={{ backgroundColor: hsl(${board.hue} 42% 28%) }}` on `TILE`.
  - Reuse `main`'s contrast-safe group pattern: render tiles on `bg-backgroundSecondary` (`bubble:border-transparent`) with either a `light-dark(color-mix(in srgb, <accent> 16%, transparent), color-mix(in srgb, <accent> 22%, transparent))` tint (matching `frontend/src/infra/theme.ts` `toCssVars`) or `groupInk` (`frontend/src/infra/theme.ts:199-216`) / `ensureContrast` (`theme.ts:163-197`) for the `/slug/` label so all 10 presets (`light`, `paper`, `latte`, `yotsuba`, `stawbury`, `dark`, `midnight`, `frappe`, `macchiato`, `mocha`) hit >=4.5:1 contrast.

### 3. Rebuild Thread Sidebar to Match `main`'s App Left Sidebar (Decision 01 — HARD)

- **`frontend-proto/src/app/board/ThreadSidebar.tsx:10-210`**:
  - Delete the fat `h-12 w-16` `rounded-card` row layout (`lines 10-63`), the heavy `border-primaryBlue bg-primaryBlue/10` selected box (`line 30`), and the hand-rolled 63-line `<dialog>` `ThreadListSheet` (`lines 146-209`).
  - Match `frontend/src/shared-components/Friends.tsx` (`ROW_H` = 1-line 34px desktop / 44px phone, 32px square thumb matching `RAIL_FACE` / `GroupMark`, `Head` header style, app sidebar highlight `rounded-control border border-transparent hover:border-primaryStroke` with `border-primaryStroke` on the active row — **never** `ChannelList`'s `bg-primaryStroke/40` wash, plus `bubble:border-transparent` on the panel).
  - Each single-line row: 32px square thumb (`bg-backgroundTertiary`), 1-line truncated subject (`truncate`), quiet inline reply/image count + OP snippet or last-reply age (`ago`).
  - On mobile, reuse `main`'s sheet drawer pattern (`MobileSheet.tsx` / `UserPanel` mobile drawer) instead of a bespoke `<dialog>`.

### 4. Replace Bespoke Reply Composer & Attachment Chrome with `main`'s Group Chat Composer (Decision 03 — HARD)

- **`frontend-proto/src/app/board/compose.tsx:379-575`**:
  - Delete `ReplyComposer` (`textarea resize-y`, `#reply-image-preview`, `#reply-image-replace`, `#reply-image-pick`) and its duplicate attachment chrome in `NewThreadDialog` (`compose.tsx:295-329`).
  - Reuse `main`'s group chat composer stack directly (wired like `frontend/src/shared-components/ChatPanel.tsx:1487-1565`):
    - `ComposerSlot` (`frontend/src/shared-components/ComposerSlot.tsx`) for zero-shift error messaging.
    - `ChatTextBox` (`frontend/src/shared-components/ChatTextBox.tsx`) with `PILL` / `IN_PILL` / `COMPOSER_SLOT` (`frontend/src/shared-components/input.ts`).
    - `AttachMenu` (`frontend/src/shared-components/AttachMenu.tsx`) `+` button supporting multiple images and voice notes (`VoiceRecorder`).
    - `AttachViews` (`frontend/src/shared-components/AttachViews.tsx` `AttachTile` 88×88 / 80×80, `bg-backgroundTertiary`): **thumbnails only** — zero filename, zero `{w}×{h}` dimensions, zero replace buttons anywhere (in either reply composer or new-thread modal). Hovering/clicking or dropping onto a thumbnail replaces it (`PicturePick.tsx`, with its `[@media(hover:none)]` corner affordance on phones); top-right `×` removes it (always painted as in `AttachViews.tsx:182-190`).

### 5. Replace Inline Image Expand with `main`'s `MediaView` (Decision 04 — HARD)

- **`frontend-proto/src/app/board/compose.tsx:68-102` & `frontend-proto/src/app/board/ThreadPage.tsx:58, 140-147`**:
  - Delete `PostImageView`'s `expanded` toggle state, inline grow-expand sizing (`960×720`), `RiExpandDiagonalLine`/`RiCollapseDiagonalLine`, and `{image.w}×{image.h}` pill overlay.
  - Render post thumbnails in fixed reserved-size boxes (`bg-backgroundTertiary`, `rounded-card`) so posts never shift layout.
  - Clicking any post image opens `MediaView({ items, at, shown, onStep, onClose })` (`frontend/src/shared-components/MediaView.tsx`) with `items` populated from every image in the thread in post order (giving poster + timestamp, download, close, and keyboard/arrow stepping for free).

### 6. Replace 2000s Imageboard Posters, `#id` Quotes & `>>id` Parser with Group Chat Primitives (Decision 05 — HARD)

- **Poster identity (`frontend-proto/src/app/board/ThreadPage.tsx:117-125`)**:
  - Delete hex `{post.anon}` rendering (`line 118`).
  - Render each poster with a seeded bury avatar reusing `frontend/src/shared-components/bury-wall.ts` (`buryMarkPal(seed)` / `buryPixels` / `BuryMark`, as `GroupMark` uses it) inside `main`'s avatar/row layout (`ChatLine.tsx` / `Face`), falling back to signed-in account identity when authenticated.
  - Tapping a signed-in poster calls **`openProfilePopup`** (`frontend/src/infra/atoms/profile-popup-atoms.ts:14`, matching `ChatPanel.tsx:175` / `ProfileLink.tsx`; `PersonCard` is only the hover/focus peek card). **Guest posters are not tappable for now** (`ChatPanel.tsx:182`).
- **Post actions (`ThreadPage.tsx:126-138`)**:
  - Delete the `#post.id` button and its `<Tooltip content="quote">` (`lines 126-138`); post numbers are not shown as UI.
  - Reuse `ChatLine.tsx`'s `LineActions` / `MoreMenu` (`frontend/src/shared-components/ChatLine.tsx:200-310`, `rounded-control border border-primaryStroke bg-backgroundSecondary`) with `reply` and `report post` — omit `onReact` and `ReactionChips` (**no reaction chips or anything like likes**).
- **Replying / quoting (`ThreadPage.tsx:18-48`, `compose.tsx:412-421`, `store.ts:212-219`, `boards-feed.tsx:132`)**:
  - Delete `PostBody`'s `/(>>\d+)/g` regex splitter, `quoteRef`, and `>>id` string injection.
  - Clicking reply sets a `replyTo` post target; show `ChatPanel.tsx:1458-1485`'s `#chat-replying` preview strip (`border-l-2 border-primaryBlue bg-backgroundTertiary py-0.5 pl-2 text-xs`, cleared on `Esc`).
  - Render sent replies with `ReplyQuote` (`frontend/src/shared-components/ChatLine.tsx:332-375`, `border-l-2 border-primaryStroke pl-1.5 text-xs`) embedded above the reply body; clicking jumps to the original post (respecting `prefers-reduced-motion` instead of unconditional `behavior: 'smooth'` at `ThreadPage.tsx:36`).

### 7. Fix Surface Layers, Bubble Borders, Chrome & Unrequested Bloat (Criteria 3, 4, 7, 8, 10, 16, 17)

- **`frontend-proto/src/shared-components/PageFrame.tsx:120-125`**: revert the `!onHome` check so `#go-live` stays in the top bar on `/` (Billy's "bell and go live never move").
- **Bubble border parity**: add `bubble:border-transparent` to card/panel containers matching `main`'s `CARD_LINK` (`frontend/src/shared-components/RoomCard.tsx:18`) across `BoardPage.tsx:78,124`, `ThreadPage.tsx:113,153`, `ThreadSidebar.tsx:128`, `boards-feed.tsx:19,120`. Remove `border-l-4 border-l-primaryBlue` from the `rounded-card` OP box (`ThreadPage.tsx:114`).
- **Surface tiers & media scrims**:
  - Change image placeholder/well backgrounds from `bg-background` to `bg-backgroundTertiary` (`BoardPage.tsx:80,126`, `ThreadSidebar.tsx:34`, `boards-feed.tsx:136`).
  - Replace `bg-black/75` pills (`BoardPage.tsx:91,95`) with `main`'s `PILL` token (`bg-black/70 backdrop-blur-sm border-white/10 text-white`); replace `text-caution` on dark pills with high-contrast `text-white` or a `bg-backgroundTertiary text-textSecondary` chip off the image.
  - Remove `hover:bg-backgroundSecondary/50` (`BoardPage.tsx:63`) in favor of `hover:bg-backgroundSecondary` or `hover:bg-primaryStroke/15`.
- **Errors, tooltips, z-index & mock badge**:
  - Open `ConfirmDialog` (`alone` + `closable`, `frontend/src/shared-components/ConfirmDialog.tsx`) or `ComposerSlot` error slot on failed image drop instead of silent shake (`BoardPage.tsx:65`, `compose.tsx:238,448`).
  - Delete `<Tooltip content="remove">` from `×` buttons (`compose.tsx:318,502`) and delete inline helper copy (`"drop or pick"`, `"drop, paste, or pick"`).
  - Delete the hardcoded `z-[60]` hover image overlay (`boards-feed.tsx:157`) and the fixed `"boards mock"` corner badge (`boards-feed.tsx:257-262`).
- **Cut unrequested bloat (324 lines)**: delete `app/board/prefs.tsx`, `contracts/board-filters.ts`, and `contracts/board-watch.ts` (`WatchButton`, `HideWordsDialog`, `BoardMenu`) unless explicitly requested.
