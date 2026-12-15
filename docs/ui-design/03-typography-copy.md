# Typography and copy

Gate for a boards or thread commit: 90 or more on the rubric below, criteria 18, 19, 20, and 21 not zero, and the automatic fail not tripped. A zero on 18, 19, 20, or 21 caps the commit at 88.

The home feed, the board list, the thread posts, and the catalog container are an open comparison (experiments 06 and 07). Boxes, divider rows, a card catalog, and a plain list all score on the type rules below. Require neither shape. Ban neither shape. Criterion 18 still judges the thread sidebar against the slim sidebar row.

Screenshots are the live main app (bubble, dark, unless the name says otherwise), mock API, desktop 1440×900 and phone 390×844.

## How it is built

Face and scale live in three files.

- `frontend/src/app/globals.css` imports Geist Variable and Geist Mono Variable. `body` is `font-sans text-[1.25rem] leading-relaxed text-textPrimary antialiased`. Computed on the home page: Geist Variable, 20px, weight 400, line-height 32.5px, `rgb(242, 243, 245)`.
- `frontend/tailwind.config.ts` sets `fontFamily.sans` to `"Geist Variable", system-ui, sans-serif` and `fontFamily.code` to `"Geist Mono Variable", ui-monospace, monospace`. There is no `fontSize` override. Tailwind steps stay the defaults: xs 12/16, sm 14/20, base 16/24, lg 18/28, xl 20/28, 2xl 24/32, 3xl 30/36. `boxShadow` is `{}`.
- `font-mono` is Tailwind's default mono (ui-monospace, Menlo, Consolas). Ids and codes use `font-code`. Names use `font-sans`.

`frontend/src/boot/theme.js` sets `html` font-size from the text-size setting (80, 90, 100, 110, 125) and `data-shape`. Default shape is bubble (`frontend/src/infra/shape.ts`, `DEFAULT_SHAPE`). Block is square. Soft stays soft. Rem sizes follow the setting. Arbitrary px sizes (`text-[15px]`, `text-[11px]`, `text-[10px]`) do not. Phone `input`, `textarea`, and `[data-composer]` are forced to `max(16px, 1rem)` so iOS does not zoom.

Themes: `frontend/src/infra/theme.ts` `PRESETS` (dark, light, paper, midnight, latte, frappe, macchiato, mocha, yotsuba, stawbury). `RETIRED_PRESETS` maps bsod to mocha. Ink is tokens (`text-textPrimary`, `text-textSecondary`, `text-textTertiary`, `text-primaryBlue`, `text-increase`, `text-decrease`, `text-caution`, `text-background`). Yotsuba is maroon `128,0,0` on cream. `text-white` is only the on-video glass pill.

Class constants to import, not restyle:

| Constant | File | What it is |
| --- | --- | --- |
| `INPUT`, `COMPOSER_SLOT`, `PILL`, `IN_PILL`, `FIELD_BUTTON`, `FIELD_BUTTON_SQUARE` | `frontend/src/shared-components/input.ts` | Field, 32px icon slot, bubble pill chrome |
| `buttonClassName` | `frontend/src/shared-components/Button.tsx` | Boxed button. `sm` is `px-3 py-1.5 text-sm font-semibold`. Primary label is `text-background` |
| `SECTION_TITLE`, `LIVE_LINE`, `OFFLINE_LINE`, `SECTION_COUNT` | `frontend/src/shared-components/section.ts` | Home section title |
| `SECTION_TITLE` | `frontend/src/shared-components/user-modal/parts.tsx` | Settings legend. Different constant, same name |
| `PageFrame` | `frontend/src/shared-components/PageFrame.tsx` | Page title, crumb, person header, shell title |
| `ChatTextBox` | `frontend/src/shared-components/ChatTextBox.tsx` | The composer field |
| `ComposerSlot` | `frontend/src/shared-components/ComposerSlot.tsx` | Field plus slots. Count overlay when under 50 left |
| `AttachMenu` | `frontend/src/shared-components/AttachMenu.tsx` | The `+` button and its menu |
| `ImageView`, `VoiceView`, `tileClass` | `frontend/src/shared-components/AttachViews.tsx` | Thumbs and voice memo |
| `PicturePick` | `frontend/src/shared-components/PicturePick.tsx` | Hover to change a picture. Phone corner chip |
| `ChatLine` `clock`, `when`, `stamp` | `frontend/src/shared-components/ChatLine.tsx` | Time |
| `ago`, `since`, `monthOf` | `frontend/src/utils/since.ts` | Relative time |
| `uptime` | `frontend/src/app/home/arrange.ts` | Card uptime (`22m`, `3h 00m`) |
| `dayWords` | `frontend/src/app/explore/mod-lists.ts` | `jan 15` |
| `compactCount`, `streamNumbers` | `frontend/src/utils/count.ts` | `1.3k`. Lowercase k and m |
| `Tooltip` | `frontend/src/shared-components/Tooltip.tsx` | `text-xs font-semibold` |
| `ROW_H`, `Head`, `GroupRow` | `frontend/src/shared-components/Friends.tsx` | Sidebar row and header |
| `MediaView` | `frontend/src/shared-components/MediaView.tsx` | Full-page picture viewer |
| `mediaOf`, `MediaItem`, `stepIn` | `frontend/src/infra/media-gallery.ts` | Items, sender, and arrow stepping |
| `LineActions`, `ReplyQuote`, `Corner` | `frontend/src/shared-components/ChatLine.tsx` | Hover action bar, reply button, embedded quote |
| `PersonCard` | `frontend/src/shared-components/PersonCard.tsx` | Hover card on a signed-in name |
| `openProfilePopup` | `frontend/src/infra/atoms/profile-popup-atoms.ts` | Tap on a signed-in poster |
| `BuryMark`, `buryMarkPal`, `buryPixels` | `frontend/src/shared-components/bury-wall.ts` | Generated face. `GroupMark` seeds it with the name |
| `Face` | `frontend/src/shared-components/Face.tsx` | Account picture on a chat row |

Copy rules, which beat any longer string already in the tree:

- `.cursor/rules/ui-copy-length.mdc`: 8 words or fewer, lowercase, no explainer under a header or control, no confirmation sentence.
- `.cursor/rules/self-explaining-labels.mdc`: the label makes sense in 6 words. Name the result. No jargon.
- `.cursor/rules/placeholders.mdc`: one lowercase word.
- `.cursor/rules/layout-stability.mdc`: a notice after an action is a modal, or a swap inside space that was already there. Nothing pushes the composer.
- `.cursor/rules/tooltips.mdc`: icon-only controls get `Tooltip`. No tooltip on the modal X, the back caret, a picture pick, or anything that repeats visible text.

`frontend/src/infra/composer-state.ts` clamps composer words at 8 (`clampWords`, `MAX_WORDS`). Room placeholder is `comment`. DM placeholder is `message`.

## How it looks

Body is 20px Geist, weight 400, relaxed leading. Titles and names are semibold (600). Weight 700 is the live badge and the fused index badges. Weight 500 is the person header only. Weight 800 is the about display face, which is not UI chrome.

Page title (`PageFrame` default and shell): `border-l-4 border-primaryBlue pl-3 text-[1.75rem] font-semibold leading-tight`. Shell truncates. The default title wraps with `[overflow-wrap:anywhere]`. Phone page title: `truncate text-xl font-semibold leading-tight`. Crumb (groups): `text-xl font-semibold leading-tight`. Modal title (`ConfirmDialog` and the same class on other dialogs): `border-l-4 border-primaryBlue pl-3 text-xl font-semibold leading-tight`. Computed on the appearance panel: 18px, weight 600, line 22.5px.

Home section title is the `section.ts` constant: `text-xl font-semibold leading-tight`, a 4px underline, and in bubble a `rounded-control` pill (`bg-backgroundTertiary px-4 py-1.5`) with an 8px square. The semibold sits on the inner span. See `docs/ui-design/img/03-home-desktop.png` (bubble) and `docs/ui-design/img/03-home-block.png` (underline, square corners). `docs/ui-design/img/03-home-yotsuba.png` is the same type on cream with maroon pills and a blue go-live. `docs/ui-design/img/03-home-phone.png` stacks the same cards under a phone title.

Settings legend is the other `SECTION_TITLE`: `text-xs font-semibold uppercase tracking-wider text-textTertiary`. Computed: 12px, weight 600, tracking 0.6px, uppercase. Source strings stay lowercase. The CSS uppercases them. Field label: `text-sm font-semibold text-textSecondary`. Hint: `text-sm text-textTertiary`. See `docs/ui-design/img/03-settings-appearance.png` and `docs/ui-design/img/03-settings-paper.png`.

Sidebar row (`GroupRow`): height `ROW_H` = `h-[calc(2rem+2px)]` (34px), phone `h-[calc(2.5rem+4px)]`. Mark `h-8 w-8 rounded-control` (32px), phone `h-10 w-10`. Link: `flex min-w-0 flex-1 items-center gap-2 rounded-control border border-transparent hover:border-primaryStroke focus-visible:border-primaryBlue`. Title: `truncate font-semibold` inside `text-sm leading-tight`. Tag on the same baseline: `shrink-0 text-xs text-textTertiary`. Header (`Head`, `HEAD_PX` 16): `text-xs font-semibold uppercase leading-none tracking-wider`, and the word and the count are one span (`{word} {count}`). A current row, when a list needs one, is that same box with `border-primaryBlue` and no fill. Channel rows in a room (`ServerRoom`, `text-sm leading-7`) are a different list: current `bg-primaryStroke/40`, others `hover:bg-primaryStroke/20`. The thread list copies the app sidebar, not that wash.

Chat (`ChatPanel` scroller): `text-sm` with `leading-snug` for blocks and `leading-tight` for bubbles. Names `font-semibold`. Gutter clock: `text-[10px] leading-none tabular-nums text-textTertiary`, hidden until hover. Bubble clock: `text-xs tabular-nums`. Reply quote: `text-xs leading-4`, name semibold, body truncated. The bar above the field says `replying to` plus the name. Composer field is `INPUT` overridden to `text-sm`. Count, when under 50 left, sits inside the field: `text-xs tabular-nums text-textTertiary`, `text-decrease font-semibold` when negative. Empty state is `text-center text-textTertiary`, one short line. `docs/ui-design/img/03-group-room.png` is the room: uppercase `text-xs` channel heads, semibold names, `text-sm` lines, placeholder one word.

The `+` is `AttachMenu`: `aria-label="attach"`, `RiAddLine`, menu rows `text-sm` (`image`, `voice message`, `emotes`). A count badge on the button is the fused `text-[10px] font-semibold tabular-nums` exception. Image tiles (`tileClass`): 88×88, phone 80×80, `object-cover`, no caption. Voice is the wide tile (220px, phone 200) with the audio bar. Cap is `MAX_CHAT_IMAGES` (10) in `frontend/src/infra/chat-attach.ts`. Send is the square primary `Button`, tooltip `send`, `aria-label="send"`, `RiArrowUpLine` at 18. While waiting it shows the short wait words in `tabular-nums`. The field placeholder in a room is `comment`.

Time words, all lowercase in the source:

- `clock`: `HH:MM`, 23-hour. Empty if there is no timestamp.
- `when`: `clock` today, otherwise short month and day, year if not this year.
- `stamp`: `toLocaleString()`, tooltip on the short clock only.
- `ago`: `just now`, `N min ago`, `N hr ago`, `N day ago` / `N days ago`.
- `uptime` on cards: `now`, `22m`, `3h 00m`, `Nd Nh`. Some live pills uppercase that with `text-xs font-bold uppercase tracking-wide`. That is the live badge, not a new label style.
- `dayWords`: `jan 15` or `jan 15 2026`.

Counts: `compactCount` (`Intl` compact, en, one fraction digit, then `toLowerCase()`). `1 follower` / `1.3k followers`. `tabular-nums` on clocks, counts, member chips. `frontend/src/infra/about-blocks.ts` has a second `compactCount` that emits uppercase K and M for about-page content. UI chrome uses `utils/count.ts`.

Truncation: `truncate` plus `min-w-0` on one-line names, titles, urls. Bios: `line-clamp-2` and `[overflow-wrap:anywhere]`. Chat body wraps. It does not ellipsize. Recovery words never truncate. Phone titles always truncate. People cards truncate long names (`docs/ui-design/img/03-people.png`).

Other pages: `docs/ui-design/img/03-groups-desktop.png` and `03-groups-phone.png` (crumb, featured card, `1.3k members`, empty `no groups yet`). `docs/ui-design/img/03-login.png` (dialog title with the blue bar, placeholders `username` and `password`). `docs/ui-design/img/03-not-found.png` (`not here` at 1.75rem, `that page does not exist.`). `docs/ui-design/img/03-watch-desktop.png` and `03-watch-phone.png` are the crash title (`something broke`, decrease bar) because the mock about payload was empty. The person header Billy likes is `PageFrame` person mode: `truncate text-base font-medium leading-tight`, sub line `truncate text-xs leading-4 text-textSecondary` (`PageFrame.tsx` around the watch header).

## How to replicate

Catalog, thread, post row, and both composers are assembled from the constants above. Do not declare a new text size, a new clock, or a new quote grammar.

Catalog and thread page:

- `PageFrame` for the title. The title is words (`groups`, `people`), the board's own words, with the blue bar. A slash-wrapped board code is a different voice.
- Section heads on a home-like surface use `section.ts` `SECTION_TITLE`. A list head inside a sidebar uses `Friends` `Head`.
- Empty: one centered line, `text-textTertiary`, 8 words or fewer. No "be the first" sentence.
- The catalog container stays in the open comparison. A card catalog and a flat list both pass this section. On either one, a one-line subject is `truncate text-sm font-semibold` with `min-w-0`. Counts are `text-xs text-textTertiary tabular-nums` via `compactCount`. Time is `ago` or `when`. `line-clamp-2` is the bios-length snippet live cards already use. It does not decide that the catalog is a card grid. A sidebar row stays one line.
- No reaction chips, likes, votes, or a score on a catalog row or a post.

Post row, at chat scale:

- Body: `text-sm leading-snug`, wrap with `[overflow-wrap:anywhere]`. Not `text-[15px] leading-relaxed`.
- Meta is the chat name row: a face, then `truncate font-semibold` (sans), then time via `when` or `ago` with `stamp` as the tooltip. No hex id. No post number. `font-code` is for codes elsewhere, not for a person's name.
- Closed is not a new block under the posts. A status that appears after render goes in a modal or a fixed slot that was there from the first paint. The composer stays put.

Post image (hard, criterion 20):

Clicking a post image opens `MediaView`. It does not grow the picture in the post. `PostImageView`, `imageBox` sizes that change, an expand icon, and a `220×220` badge are deleted, not restyled.

- Call `MediaView({ items, at, shown, onStep, onClose })` from `frontend/src/shared-components/MediaView.tsx`, the same component `MediaGallery` and `ChatPanel` render. No second lightbox, no board `<dialog>` viewer, no inline expand.
- `items` is every image in the thread, post order. Each item is a `MediaItem`: `{ kind: 'picture', id, sender }` with `sender` `{ from, avatar, at }` the way `mediaOf` builds it (`frontend/src/infra/media-gallery.ts`). `at` is the clicked index. `onStep` walks the list with wrap, the same as `stepIn` or the gallery's `(cur.at + by + length) % length`. Arrows, the `n / total` count, download, and close are already inside `MediaView`. Do not draw them again.
- Header, already in `MediaView`: `Face` 28px, name `truncate` in the glass chip (`text-sm font-semibold text-white`), time `clock` at `text-xs font-normal tabular-nums text-white/70`. Download is the menu (`png`, `jpg`, `webp`, `original`). Close is `aria-label="close"`. `text-white` here is the glass chip, the same exception as the live pill. No resolution in the header or on the thumb.
- The thumb in the post is one fixed box from the first paint, the way a chat image button does not change size when the viewer opens (`ChatPanel` picture grid, aria `open image`). Clicking does not change width, height, or aspect. No expand icon, no collapse icon, no `w×h` text, no `text-[11px]` badge. Label is `open image`, not `expand image`.

Poster and reply (hard, criterion 21):

A post is a person talking in a group, not a numbered board line. Decision 05 shots `05a-hex-userid.png`, `05b-quote-button.png`, and `05c-greater-than-quote.png` are the miss.

- Delete the hex id from the post. Nobody sees it.
- Each poster gets a face. Signed-in posters use their account picture, the way a chat row uses `Face`. Everyone else gets a bury face: `buryMarkPal(seed)` and `buryPixels`, rendered by `BuryMark`, seeded per poster, the same generator `GroupMark` uses. Size and placement match the chat row face, not a new badge.
- A signed-in poster: hover on the name opens `PersonCard` (the peek inside `Speaker`). A tap on the name or the face calls `openProfilePopup` (`useSpeakerPress` in `ChatPanel.tsx`). Befriend and the rest live in that profile dialog. Do not build a second card, and do not wire the tap to `PersonCard`.
- A guest poster is not tappable. The bury face and the name stay plain. They do not call `openProfilePopup` and they do not open `PersonCard`.
- Actions are `LineActions` in `Corner` (`data-line-actions`): the reply button (`label="reply"`, `RiReplyLine`) and the more menu. Report is a menu item, label `report`. More mod actions land in that same `menu` list later. Not a custom toolbar, and not a `#50029` button. Post numbers are not UI.
- Reply matches group chat. Picking reply sets the reply target. The composer shows `#chat-replying`: `replying to` plus the name, `text-xs`, and the preview of the quoted post (`quoteWords`). Escape clears it (`ChatPanel` Escape on the field, `room.setReply(null)`).
- The sent reply renders `ReplyQuote`: `text-xs leading-4`, small face, name semibold, body truncated, click jumps to the original (`aria-label` starts `go to`). A missing original is `original message was deleted`. Delete the `>>` number parser, backlinks, and any hover preview of a post number.
- The body stores no quote markup. The reply carries `reply_to` (the post id on the wire). The page does not scan the text for arrows and digits.

Thread list (hard, criterion 18):

- One row per thread, `Friends` `GroupRow` metrics. `ROW_H`. Thumb `h-8 w-8 rounded-control` (phone `h-10 w-10`). Subject `truncate text-sm font-semibold` on one line. Counts and a short age sit on that same baseline as `text-xs text-textTertiary tabular-nums`. Reply count and image count stay on that line. No second line.
- Hover `border-primaryStroke`. Focus `border-primaryBlue`. The current row is that same box with `border-primaryBlue` and no fill. Not `bg-primaryStroke/40`, not `hover:bg-primaryStroke/20`, not `bg-primaryBlue/10`, not `rounded-card`, not `p-1.5`, not a 48×64 thumb, not `line-clamp-2`, not `text-[11px]`.
- Header is `Head`: 16px, `text-xs font-semibold uppercase leading-none tracking-wider`, the board word and the count in that same line. Not a `text-sm` back link with the count off to the side.

Reply composer (hard, criterion 19):

The reply composer is the group chat composer. Import `ComposerSlot`, `ChatTextBox`, and `AttachMenu`. Pass `images` and `voice` the way `ChatPanel` does (`ChatPanel.tsx` footer, the `ComposerSlot` whose id is `chat`). Same look, same `+` menu, same send.

- Field: `ChatTextBox` with `INPUT` at `text-sm`, placeholder `comment`, sr-only label `your message`. No second textarea, no card around the field, no helper line under it.
- Send: the square primary button, tooltip `send`, `aria-label="send"`, arrow icon. Enter sends the way `isSendKey` does. The button does not say `reply`.
- Attach: one `+` (`aria-label="attach"`). Menu rows `image` and `voice message`. Images go through `ImageView` tiles (88px, phone 80px, `object-cover`) up to `MAX_CHAT_IMAGES`. Voice goes through `VoiceView`. A count on the `+` is the fused 10px badge.
- Thumbs only. No filename, no resolution, no `1440×960`, no dimension chip.
- No replace button anywhere on a board surface: no label, tooltip, or aria string `replace`, and no refresh icon that swaps the file. Hovering the thumb replaces it. Click and drop while hovered both swap the file. That overlay is `PicturePick`: `opacity-0` until hover or `focus-visible`, and `[@media(hover:none)]:opacity-100` so a phone shows the corner chip. The chip changes the picture. It is not the remove control.
- Remove on an attached image or voice note is `Remove` in `AttachViews.tsx` (`ImageView`, `VoiceView`). It is painted at rest: `absolute right-1 top-1 h-6 w-6`, tooltip `remove`, aria `remove image` or `remove voice message`. It does not wait for hover. `ChatCode`'s corner button fades in on hover. Do not copy that fade onto the attach x.
- The `+` menu is where a second image and a voice note come from. Do not add an image icon and a second icon beside the field.
- The field is the dock at the bottom of the thread, the way the room footer is `data-dock`. Posts do not push it. A quote inserts the `replying to` bar, which is already in that dock.

A new thread uses this same dock, inline, on the catalog or the empty thread. It is a dialog only if Billy asks for one. A subject, when the page has one, is one field in that dock with a one-word placeholder. The picture is an `ImageView` thumb with the always-painted remove x. `drop, paste, or pick` is an explainer. The button label is enough.

## Anti-patterns

From main, do not copy these leaks: the long private-group sentence in `ServerRoom`, crash copy over 8 words, info-icon tooltips, placeholders that are not one word. The gate is the rule.

From AI boards and threads:

- A new text scale (`text-[11px]`, `text-[13px]`, `text-[15px]`), a second clock hook, or a quote splitter on `>>` digits.
- Greentext, arrow quotes as the type system, post numbers as the headline, slash-wrapped board codes as the page title.
- An explainer under a button. A confirmation sentence. A toast.
- A sidebar row that is a card, a second line, or the channel wash. See the decision 01 shot: tall rows, a wide thumb, a two-line title, counts on a second line, a blue selected card. The current row is `border-primaryBlue` with no fill.
- A reaction chip, a like, a vote, or a score on a post or a catalog row.
- A tap on a poster that opens `PersonCard`, or any tap on a guest. Hover is `PersonCard`. The tap is `openProfilePopup`.
- A reply card that is not the chat composer. The decision 03 shots (`03a-reply-box.png`, `03b-reply-box-with-image.png`, `03c-image-attachment-row.png` in the feedback store) are the miss: a textarea card, an image button and a key field beside it, then a row with a filename, `1440×960`, a replace button, and a remove button.
- A post image that grows in place, with an expand icon and a resolution badge. Decision 04 shots: `04a-thread-image-inline.png` is the miss, `04b-group-mediaview-reference.png` is the viewer. The full-page glass header (name, clock, download, close, arrows) is the target.
- A hex id where a name should be, a `#` post number as a button, or `>>` plus digits in the body. Decision 05 shots `05a`, `05b`, and `05c`. The name is sans semibold next to a face. The quote is `ReplyQuote`.
- The removed post-signature feature, under any name. See the automatic fail.
- `box-shadow`, a browser focus ring, a hardcoded z-index, a native select, a serif or greentext face. UI stays Geist.
- Uppercase tracking on anything that is not the settings legend, the sidebar `Head`, or the live badge.
- `text-white` off the glass pill. A tile painted with raw `hsl()` so Yotsuba maroon sits on an arbitrary dark fill.
- Showing the same fact twice. A label that restates the control. An unused control in the composer row.

## Automatic fail

The removed post-signature feature must not appear in a boards commit. Any whole-word hit, including the short name, the snake form, the camel form, or a "hash" label for it, scores the commit 0. It does not land, whatever the rubric says.

The guard is `frontend/tests/no-post-signature.test.ts`. `npm test` runs it. It builds the stem from parts, so the test source does not contain the name. A journey phrase (`round` plus the stem, with a space, a hyphen, or nothing, including when the line break falls between them) and a longer word such as `strip` are not hits. Anything else is.

Do not rename the feature. Delete the control, the field, the hook, the stored value, and the tests that mention it.

## Rubric

100 points. Verify in code and, where it says visual, on the running page in bubble and in one other theme (paper or yotsuba). Daily-use items 13 to 17 are 25 points.

1. **Geist only** (2). UI text is `font-sans` or `font-code`. No third face, no `font-mono`, no serif. A person's name is sans semibold, not mono. Verify: computed `font-family` on a title, a name, and a button.
2. **Type scale** (3). Sizes are the Tailwind steps or an existing exception (`text-[1.75rem]` page title, `text-[10px]` fused badge and gutter clock, `text-[0.9em]` inline code). No new `text-[11px]`, `text-[13px]`, or `text-[15px]`. A size a person can change in settings is rem, not a hardcoded px. Verify: search the boards surface for `text-[`.
3. **Weights** (3). Semibold for titles, names, and buttons. Normal for meta. Bold only the live badge and fused index badges. Medium only the person header. Verify: computed `font-weight` on a title, a name, a timestamp, and a button.
4. **Line height** (2). Titles `leading-tight`. Chat and post body `leading-snug` (bubbles `leading-tight`). Inputs `leading-[1.125]`. `leading-relaxed` is the body default, not a one-off post size. Verify: computed line-height on a post and on the composer.
5. **Color tokens** (2). Ink is a token. `text-white` only on the established glass chip (live pill, `MediaView` header) or a primary button that already uses it. No raw `hsl()` or hex behind text. Verify: Yotsuba or paper, title and meta still readable, no hardcoded grey.
6. **Lowercase, eight words** (3). Every UI string (label, empty, tooltip, aria, placeholder, button) is lowercase and 8 words or fewer. User content is exempt. The live badge and the settings legend may be uppercased by CSS. Verify: read every string on the catalog, the thread, the composer, and the sidebar.
7. **No explainers** (2). Nothing under a header or a control explains it. No confirmation sentence. No toast. Empty is one short line. A status that appears later is a modal or a fixed slot. Verify: click post, fail a post, open an empty board. Layout does not grow a line.
8. **One-word placeholder** (3). Placeholder is one lowercase word (`comment` on the reply field). A hint, if any, is a character rule and never sits under the composer. Verify: the empty composer and the new-thread fields.
9. **Self-explaining labels** (2). Each control names its result in words a new person knows. No jargon, no insider board words, no product name for the removed post-signature feature. Reply is the chat reply button. The picture control says `open image`. A post number is not a label. Verify: read each button and tooltip with the control covered.
10. **Time words** (2). Times use `clock`, `when`, `ago`, `dayWords`, or `uptime`. The viewer clock is `clock`. `tabular-nums`. Full stamp only as a tooltip. No local `toLocaleDateString` helper. Verify: a post from today, one from another day, a catalog card, the open viewer.
11. **Counts** (1). `compactCount` for anything that can reach four digits. `tabular-nums`. Singular and plural (`1 reply`, `2 replies`). The viewer count is `n / total` from `MediaView`. Verify: a count over 999 and a count of 1.
12. **Truncation** (2). One-line names and titles use `truncate` and `min-w-0`. The viewer name truncates inside the chip. Bios use `line-clamp-2` and `[overflow-wrap:anywhere]`. A catalog subject on one line uses `truncate`. `line-clamp-2` does not decide that the catalog is a card grid. Post body wraps. The embedded quote truncates. The thread-list subject is one line. Verify: a long subject, a long name, a long post, a long quote.
13. **Daily-use reading and reply** (6). A long thread is chat scale (`text-sm leading-snug`). Meta is one short row (face, name, time). The composer is the dock and never moves. No extra modal to find the box. Who replies, and how the quote looks, is criterion 21. Verify: read 30 posts and confirm the composer did not jump.
14. **Daily-use jumping** (3). Moving between threads and boards uses `Link` or `Button`, a truncated name, 8 words or fewer. No dead text that looks clickable. Opening a picture is criterion 20. Verify: go to the next thread and back without hunting.
15. **Restraint** (6). No copy and no text style main does not already have. Catalog row, post row, composer, picture viewer, face, name card, and reply come from `PageFrame`, `Button`, `INPUT`, `ChatTextBox`, `ComposerSlot`, `AttachMenu`, `MediaView`, `LineActions`, `ReplyQuote`, `PersonCard` (hover), `openProfilePopup` (tap), `BuryMark`, `ChatLine`, `compactCount`, `ago` or `when`. A parallel text system, a second clock, a second viewer, a second person card, a reaction chip, a like, a vote, or a score is a miss. Verify: the thread file wires those components. It does not define them.
16. **Refinement** (5). One size rhythm. Meta columns align. Hover and focus are `border-primaryBlue` or the site outline. No new uppercase tracking labels. No helper line, no parenthetical badge, no second meta size. The thumb does not change size when opened. Verify: align the meta row against a chat line, then open a picture and check the post did not move.
17. **Would Billy use this** (5). The words sound like the rest of the app (short, lowercase, the same buttons). Score 0 when the page reads as an imageboard clone: greentext, arrow quotes, post numbers as the headline, a hex id instead of a name, slash-wrapped titles as the voice, a composer he rejected, a picture that grows in the post, or reaction chips, likes, votes, or a score. Verify: put the thread next to `03-group-room.png`, the open picture next to `04b-group-mediaview-reference.png`, and a reply next to a group-chat quote.
18. **Sidebar rows match main** (12, hard). Judge the thread list against `Friends.tsx` `GroupRow` and `Head`. One line. Hover `border-primaryStroke`. The current row is `border-primaryBlue` with no fill, the same box as the app sidebar. Score 0 if rows are cards, thumbs are bigger than 32px (40px on phones), the subject wraps or takes a second line, counts sit on their own line, the current row uses `bg-primaryStroke/40`, `hover:bg-primaryStroke/20`, or `bg-primaryBlue/10`, or the header is a `text-sm` back link instead of the 16px uppercase head with the count on that line. A 0 caps the commit at 88. Verify: measure a row against a groups row in the left sidebar. Desktop and phone.
19. **Group chat composer** (12, hard). The reply composer and the new-thread composer are `ComposerSlot` + `ChatTextBox` + `AttachMenu`, reused, not recreated, and docked inline. Same `+` menu, same send, voice notes, and up to `MAX_CHAT_IMAGES` images. Thumbs only. Hover or drop on a thumb replaces it via `PicturePick` (phone corner chip from `[@media(hover:none)]`). Remove is `AttachViews` `Remove`, painted at rest, not a hover-only x. A new thread is that dock. A dialog for it scores 0 unless Billy asked for one. Score 0 if any of these is true: a textarea or a card stands in for `ChatTextBox`; attach is an icon row instead of the `+` menu; send is a word button; a filename, a resolution, or dimensions are shown; any replace button exists anywhere on the board surface; the remove x is hidden until hover; voice or a second image is missing or uses a different pattern. A 0 caps the commit at 88. Verify: compare the reply dock to a group room composer, attach two images and a voice note, and confirm the x is visible before hover and that no replace control exists. Desktop and phone.
20. **Post images open the group viewer** (12, hard). A click opens `MediaView` with every image in the thread, in post order, `sender` set so the header shows the poster and `clock`, and `onStep` so the arrows move through those images. The thumb stays the same box. Score 0 if any of these is true: the picture grows inline; a board-specific lightbox or `<dialog>` viewer exists; an expand or collapse icon is on the thumb; a resolution, dimension, or `w×h` badge is shown; `items` is only the clicked picture when the thread has more; the header omits poster or time. A 0 caps the commit at 88. Verify: click a thumb, step with both arrows across two posts' images, read the header against a group-chat viewer, and confirm the post layout did not change. Desktop and phone.
21. **Posters are people, replies are group replies** (12, hard). The poster is a face plus a sans semibold name. Signed-in people use their account face. Everyone else uses `BuryMark` seeded per poster (`buryMarkPal` / `buryPixels`, the `GroupMark` generator). Hover on a signed-in name opens `PersonCard`. A tap on that name or face calls `openProfilePopup`. A guest is not tappable and opens neither. Actions are `LineActions` in `Corner`: reply, and report in the more menu. Reply sets the chat reply target, shows `#chat-replying` (`replying to` plus the name), and Escape clears it. The sent reply is `ReplyQuote` (`text-xs leading-4`, name semibold, body truncated) and a click jumps to the original. The wire field is `reply_to`. No reaction chips, likes, votes, or a score. Score 0 if any of these is true: a hex id is shown; a post number is shown, including as a `#` button; the body parses or renders `>>` plus digits; backlinks or a number hover-preview remain; the face is missing or is not the bury or account face; a signed-in tap opens `PersonCard` or fails to call `openProfilePopup`; a guest tap opens either; actions are a custom toolbar; the composer does not show the replying-to bar; the sent reply does not embed `ReplyQuote`. A 0 caps the commit at 88. Verify: read a post against `05a`, `05b`, and `05c` (those are the miss), hover a signed-in name, tap it, tap a guest, reply, send, click the quote, press Escape. Desktop and phone.
