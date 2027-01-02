# frontend/src/shared-components

the header comment of each file in `frontend/src/shared-components` and the doc comment of each export, moved here when the source lost its comments (`.cursor/rules/no-comments.mdc`). the code is the truth; these say what a file was written for at the time of the move, so check a detail against the code before trusting it.

## `frontend/src/shared-components/About.tsx`

`export function About`: Keyed on the name by the caller: another name is another page, read fresh.

## the page stands still behind a window

the page's scrollbar takes 6px on a computer. a window stops the page with `overflow: hidden`, which takes the bar and
its room away. `scrollbar-gutter: stable` does not keep that room on a Mac: the system's own bars lie over the page, so
Chrome and Safari keep 0px for them and do not count the bar drawn by `::-webkit-scrollbar`. so `bar-room.ts` measures
the page while no window is open and writes its width as `--page-width` on `html`. on Windows and Linux Chrome keeps the
6px also on a page that has no bar, such as a phone board, where only the list inside scrolls. so it measures `html`
itself, not `clientWidth`, which leaves those 6px out. it watches an empty line across the window (`window-width.ts`)
and not `html`, whose height changes with every post. the one rule in `globals.css` that
stops the page holds `html` at that width, and gives every `.fixed` part that is not in the window itself the rest as a
right margin. it is a width and not a margin on `html`, because Safari lays the page out once more before the bar is
gone, and a page that is too narrow for that moment can lose its place. the dark cover is drawn over the whole window,
so no strip is left. a phone's bar takes no room, so nothing is held there.

the 6px of `::-webkit-scrollbar` in `globals.css` are left out only where the window is under 768px and the main pointer
is a finger, by the same `(pointer: coarse)` that `bar-room.ts` asks. so a phone under 768px keeps no room for a bar,
whether its browser knows the rule or not. a tablet or touch laptop from 768px up and every computer with a mouse keep the 6px: without
them Windows would draw its own wide bar. a Windows tablet in a window under 768px may still get that one (not measured).

Safari counts the page's width without the bar in `@media`, Chrome with it. so in Safari a window that opens could also
change the layout. there the bar takes only the room left over at the widths where a layout begins: 768, 1024, 1200 and
1280px, and up to 5px above each. a new breakpoint of a page goes in that rule too.

a new fixed part needs nothing as long as it has the class `fixed`. one that is centred uses `left-1/2`.
`test/windows-keep-page.js` measures all of it.

## the scroll bar of a tab in group settings

on a computer the bar of the open tab stands in the tab's own right padding, so nothing moves sideways when it comes or
goes. Safari keeps no room for a bar that is not there, so the track is always there: 6px of bar and 26px of padding,
32px together. the track is see-through and no bar is drawn while everything fits. some browsers, like Chromium in the
tests, also keep 6px beside the padding. the empty `data-kept-bar` cell is as wide as what the browser keeps, so the
rows stay as wide as before there. it is a real element because a `::before` does not get the page's own bar. a subgrid
was tried and gives wrong widths in WebKit once the bar comes. phones hide their bars and do not use the rule.

the list of tabs on the left is always 13rem wide with a line of 1px, so its rows have that width themselves and keep it
when the bar comes. the bar then lies over the last 6px of their padding, and no room is kept for it. the padding is
0.5rem: 8px at text size 100, 6.4px at 80 and 10px at 125. a bar wider than the padding would cover the tabs, so the rows
give up what is over it and no more: their width is at most what the real bar leaves plus the padding. a 15px bar takes
7px at text size 100. the thin line above delete group, in soft and block, ends where the bar begins while the bar stands.
`test/manage-bar.js` measures the rows.

## `frontend/src/shared-components/AuthDialog.tsx`

`export function AuthDialog`: Log in or sign up over the page you are on, instead of a page of its own: the sidebar's two
words, "log in to create" on the groups page, "log in to join" in a group, and the /login and
/signup links (AuthPage.tsx lands you on their `next` with this open). Mounted by the Shell;
it renders nothing until `openAuthDialog`. A logged in form closes it and you stay where you
were. The ConfirmDialog and UserModal recipe: a native <dialog>, so the browser keeps focus
in it, closes it on escape and hands focus back to what opened it; a click on the backdrop
closes it too.

## `frontend/src/shared-components/AuthForm.tsx`

`export function AuthForm`: Log in and sign up, one form, titled "nodentity": the provider rows, "or", a name, a password,
the Turnstile widget and one button. As the name is typed (300ms debounce) it asks
`GET /api/names/{name}` (infra/name-check.ts): a taken name is an account, so the button says
"log in" and the password rules stay hidden; a free one says "sign up" and shows them; until
the answer it says "continue". infra/auth-intent.ts picks the call: log in for taken, register
for free, and a register that comes back taken (someone got there first) logs in instead. The
password goes to the api as typed, over https; the api hashes it. See docs/accounts.md. Every
log in and sign up button (sidebar, drawer, settings tabs, chat's "accounts only", /login and
/signup) opens this, in the auth dialog (AuthDialog.tsx).

## `frontend/src/shared-components/Avatar.tsx`

`export function Avatar`: Somebody's uploaded picture, or nothing when they have none.

## `frontend/src/shared-components/Badge.tsx`

`export function Badge`: A group's badge, the way discord tags a bot: the group's picture, tiny and square, then a
small solid box in the group's colour with the word in capitals, next to a name. One unit,
the height of the word's line (16px), so nothing it sits in grows. The picture's version is
the freshest the page has heard (`groupIconsAtom`), else the one the line carried, and the
colour likewise (`groupColorsAtom`); no
picture is its first letter on its colour, as `GroupMark` draws everywhere. The word is
white or black by the colour's own lightness, not the theme's, so it reads on any theme and
with any colour a group picked. With `card` it is a tab stop, and hovering or focusing it
shows the group's card instead of the browser's title.

## `frontend/src/shared-components/Button.tsx`

`export function buttonClassName`: Shared classes so a router Link can look like a button: a border and a fill, and a hover that
changes a colour. No shadow and no press movement (no-box-shadow.mdc). Disabled: dim, and
hovering changes nothing.

The words of controls cannot be highlighted: the base layer of `globals.css` turns selecting off for `button`, `summary`,
`label`, `legend` and the control roles, `buttonClassName` does it for links that look like buttons, and the small headings
of the settings (`SECTION_TITLE`, `ROLE_LABEL`, `GROUP_LABEL`) carry `select-none`. A field inside a control keeps its own
selecting. A button that holds words a person may want to copy (a message, a post, a draft, a person's name, a post number, an
error) carries `select-inherit`: it does what the element around it does, so a chat line on a phone stays unselectable.

## `frontend/src/shared-components/ChatAttach.tsx`

`export const ATTACH_ACCEPT`: What the box's file picker (`accept`), a paste and a drop take: pictures, and the two videos
the chat plays. Anything the browser calls a video may be picked, so a `.mov` hears why not.

`export function filesOf`: The files a paste or a drop carries, pictures and videos alike; none for words alone.

`export function splitFiles`: Pictures and videos apart: each goes up its own way.

`export function pasteFiles`: A box's paste: pictures and videos pasted into it go where the picker's would (`take`); other
files and a paste of words alone are the browser's as ever. A drop is `FileDrop.tsx`'s.

## `frontend/src/shared-components/ChatEmbeds.tsx`

`export interface Embed`: A video link in a line, as its card draws it.

`export const MAX_EMBEDS`: At most this many cards under one line: the first video links in it.

`export function startOf`: YouTube's `t=` (or `start=`): `90`, `90s`, `1h2m3s`. 0 for none or one it cannot read.

`export function embedOf`: The card a link makes, or null for a link that is not a video this knows. The same hosts as
`has:video` (`VIDEO_LINK` in api/src/history.rs), less Kick, whose clips have no player to
frame, Dailymotion, which refuses sites without a player id, and `.m3u8`, which only Safari plays. Twitch's player wants the page's own host as
`parent`, or it will not draw.

`export function embedsOf`: The video links of a line's words, in order, each once, at most `MAX_EMBEDS`. The links as `LinkedText` draws them.

`export function ChatEmbeds`: The players for the video links of a line (`embedsOf`), under its words and its pictures, like
discord. Nothing of the provider's loads until a click: a tile first (the picture our own
server fetched, `card`, else the provider's colour, its mark and the address), then on the click the
provider's player in a frame. A link to a file is a plain `<video>` that fetches nothing until
it is played. The frame is sandboxed without `allow-popups`, so a link inside a player cannot
open a tab past the leave-site word; the card's own `open on …` link goes through it
(`ExternalLink`). Off with the chat tab's `show embeds` (`settings.showEmbeds`).

`export function embedsIn`: The same pick for a list of addresses: the first `MAX_EMBEDS` videos, each once.

`export function EmbedTiles`: Those tiles, for a caller that has its own links; `from` is the first
sentence of the leave-site word. The posts of a thread use both (`post-embeds.tsx`).

## `frontend/src/shared-components/player-hosts.ts`

`export const PLAYERS`: The origins the players come from. The policy names the same ones (`docs/csp.md`), and a test compares them.

## `frontend/src/shared-components/ChatLine.tsx`

`export function stamp`: The clock of a line in full, in the browser's own words: its title.

`export function clock`: The clock of a line, short, where a shape shows it: `HH:MM`, the hours of the day the way a
log keeps them, so every time is five characters and the column at the left of the lines
stays one width. A line with no time on it shows none; the full stamp is the line's title.

`export function when`: The clock of a search hit, short: the time for a line said today, the day for an older one
(`8 Nov`, and the year with it when it is not this one), since hits reach back through the
whole room where the lines on screen are a stretch of one evening. The full stamp is the title.

`export interface Place`: Where a line stands in its run and its minute, from the line before it on screen (`placeOf`).

`export function placeOf`: A line's place after the line before it on screen: `prevAt` its time (none for the first on screen), `same` whether the two are one person's.

`export const BAR_BUTTON`: The action bar's buttons: an icon a little box, a thumb wide on a phone.

`export interface LineMenuItem`: A row of the action bar's `more` menu.

`export function LineActions`: A line's action bar, discord's: react, reply, the caller's own buttons (`extra`: a group line's
pin), and `more` with the rest (reply again, `copy text`, the caller's `menu`). Up at the line's
top right on hover or focus, or after a long press on a phone (`ChatLineShape`'s `actions`).
`onReact`: the smiley opens the reaction picker (Reactions.tsx) over the line's `reactions`, `me`'s
lit. Absent, `reactOff` says why (a nick: `log in to react`) on a dimmed smiley, and with neither
there is no smiley (a pinned copy of a line). `onReply` absent: no reply (a pinned copy of a line,
which is not where a conversation goes on).

`export interface Quoted`: What a reply answers, as the line carries it (chat.rs `Reply`, dms.rs `quote_json`). `gone`: the line is not there any more.

`export function quoteWords`: A quote's words: the start of the line on one line (an emote as its `:name:`), or its pictures (or its video) when it had no words.

`export function ReplyQuote`: The line a reply answers, over the reply (discord's): in `log` and `blocks` a thin spine curling
from the face's column (the time's in a log) up into the quote, then the speaker's tiny face,
their name in bold and one line of their words, cut to fit; in `bubbles` the same quote at the
top of the box, a stroke at its left. A click goes to the line (`onJump`), which lights up there
or says it is not to be found; a line that is gone says so and goes nowhere. `color`: the name's,
their role's in a group's channel (ChatPanel.tsx `useRoleColors`); the text's otherwise.

`export function ChatLineShape`: One line of any chat, in the shape this browser picked (settings.chatStyle; the chat tab's
cards): a group channel's (ChatPanel.tsx) and a chat with a friend's
(FriendChat.tsx) are drawn by this alone, so the three shapes are the same three everywhere.
The time stands at the left in every shape, one column. `log`: the time, the name, the
words, one line; the words wrap under the name, not under the time. `bubbles`: the words in
a box of their own, yours on the right in the blue stroke and theirs on the left in the
grey one, the lines of one minute together with the time at the left once; a room's box
that is not yours wears the name on the first of a run (`crowd`), a thread's sides say who,
and the name is there for a reader whenever it is not drawn. `blocks`: the first line of a
run wears the writer's face, their name and the time over the words, and the lines after it
in the run stand under, the time at the left as the minute turns. The same `<p>` whatever
the shape, the caller's `attrs` on it and the full stamp as its title. The pictures stand
under the words in every shape (inside the box in `bubbles`). The text size is the list's:
`text-sm` in both, the panel and the window. A reply's quote (`quote`) stands over the line;
the action bar (`actions`) floats at its top right; a `side` column, if any, stands in the
line's row at its right, beside the words, never over them.

## `frontend/src/shared-components/ChatSearch.tsx`

`export type FilterKey`: A filter's key, as it stands before the colon in the query (`channel` is also read as `in`).

`export interface Filter`: A filter button under a search box: the key, its glyph, and what it does, as its tooltip.

`export interface SearchPerson`: Somebody `from:` can offer: the name, and their picture's version (null for the letter their name makes).

`export interface Chip`: A filter taken out of the words into a chip in the box: `from:bob` as bob's face and name.

`export interface Suggestion`: What the word under the caret could be completed to: a filter and one of its values.

`export const SEARCH_MAX_CHARS`: The box, in characters: the api's (history.rs `SEARCH_CHARS`), which refuses a longer one.

`export function useChatSearch`: The words of a search, and the filters on them, for a box the caller draws (`SearchField`):
the group room's over the roster (for a member and a guest alike), the direct message
window's under its header. `input` is that box, for the focus a filter hands back to it and
the caret a pick puts in it. Submitting asks the room on screen (`searchRoom`), or whatever
`ask` says (the window asks its thread, `searchDm`); the hits are the caller's
`SearchResults` pane, laid over its lines (the chat panel's, for a group).

The filters are chips in the box, not words (Discord's way): `from:` as the person's face and
name, `has:` as its kind's glyph, the days as a calendar and the day. A filter word typed out
becomes a chip once a space follows it, or when one of its values is picked from what the box
offers under the word: `options.people` for `from:`, each with their face, the three kinds for
`has:`, a group's channels for `channel:` (`options.channels`, which also puts `channel` among
the filters), a day picker for `before:` and `after:`. The query sent is the same words as
ever, the chips first (`from:bob has:image hello`).

`export function SearchField`: The search box: the shared `SearchInput` with the chips in a row and the input after them, wrapping
when they are many, and under it what the word under the caret could become: the list
(`SearchSuggestions`) or the day picker (`SearchDay`). A press on the box's empty part puts
the focus in the input. While the day picker is up, the down arrow or tab in the box goes into
it, and enter takes a whole day typed after the colon (`before:2026-10-30`), or goes into it.

`export function SearchFilters`: The filter buttons under the box: each its glyph and its key, a click starts the filter in the
box (its list, or the day picker, comes up), its tooltip what it does. Blue while it has a chip
in the box. The press leaves the focus where it is, so a box that shows these only while it has
the focus (the group room's) keeps them through the click.

`export function SearchSuggestions`: What the word under the caret could become, under the box: a list in a box of its own (a
stroke, no shadow), one row a suggestion, the one the arrow keys rest on in blue. A `from:`
row wears the person's face before the name, a `has:` row its kind's glyph, a channel's `#`.
A press on a row leaves the focus in the box; the click makes the chip. Nothing while there is
nothing to offer.

`export function SearchResults`: The hits of a search where the lines were, the whole of their place: a row at the top with
what they are for, how many, and `close`; then the hits, a row each (`SearchHit`), or
`nothing`. The caller lays it over its lines (`absolute inset-0` in the lines' box), which
keep their place under it as `invisible`, so their scroll, their refs and their listeners
hold, and a line coming meanwhile still lands at the bottom; `close`, or a hit picked, takes
the pane away and the lines are as they were. The room chat's (ChatPanel.tsx, `#chat-results`)
and the direct message window's (FriendChat.tsx, `#friend-chat-results`) are this one.

`export function SearchHit`: One hit in the pane: the clock at the left, then the name and the words, wrapped in full, and
the picture mark with a count for pictures. The whole row is the click (the button's `after`
covers the row, the clock with it), and a pointer or the focus on it tints the row.

## `frontend/src/shared-components/ConfirmDialog.tsx`

`export function ConfirmDialog`: A yes or no before something that cannot be undone.
Mounted = asked, the way UserModal is mounted = shown: a native <dialog> opened
modal on mount, so the browser keeps focus in it, closes it on escape and hands focus back
to the button that asked. Every way out goes through the element's `close`, which says
which answer it was. It is portalled onto the page's body,
and not inside another dialog: a modal inside a modal closes the outer one with it. "no"
has focus to begin with: a stray enter changes nothing. With a small icon in the title (`icon`, every notice without a big one)
a word too long for its line, such as a group name of 32 letters, breaks at any letter, and the icon stands at the first line.
A notice opens at its top, with "ok" focused and nothing scrolled (`noticeWords`, given only by `NoticeDialog`, switches this on; `window-fit.ts`).
A question does the same with the focus on "no": every `ConfirmDialog` with a "no" that is not `alone`, without a word from its caller. The network ban window (`ip-banned`) is left out by name.
In a window too low for it, the empty room around the sign and the reason goes first, then the room above and below the sign down to 8px, then the sign
gets smaller, down to one line of the heading, each only as far as needed. If it is still too tall, the buttons are reached by scrolling. Only the sign of `heroIcon` gives way; a window with a field, a list or a sign of its own opens at its top and keeps every size. It is measured when it opens, when it comes to
the front from beside the typing, when the window changes and when its words change, and at no other moment, so nothing grows when a phone keyboard goes down.
A question is measured once more: asked while a field has the focus, it opens in the low room above the keyboard, and its sign grows back when that room does, unless something was pressed first.
The words of a question are its title and message where they are strings; a title or message that is no string has no large sign beside it, so there is nothing to measure again.
A window that fits gets no size written on it. Safari scrolls to the focused button just after `showModal`, so the place is set to the top once more in the first frame and after it.
A notice (`NoticeDialog`, `TextNotice`) never takes the focus from somebody who types. It has that by itself
(`infra/notice-focus.ts`, the one rule for all of them). While a field has the focus the notice looks the same but is not
modal: its room (`data-notice-room`) is a popover in the top layer, a screen reader hears its words (`role="alert"`),
every key goes to the field, and a press in or beside it closes it with the cursor left where it is. Escape closes it a
second after the last key; sooner it only gives the notice the focus. When the field is left or goes away, the notice becomes
modal and takes the focus. It lies in the modal window the field is in, since anything outside that is dead to a press.
The late refusal of an earlier press is such a notice too (`about-preset-error`, `profile-status-error`): what counts is where
the cursor is when it comes, not what asked for it. With the cursor in no field it is modal at once, as after any press.
The one exception (`infra/late-notice.ts`): an enter or a press in the same form or window as the field, with no letter since,
and the notice is the answer to it, so it takes the focus (a wrong password). A window with a question in it is no notice and takes the
focus, unless it has `late="typing"`: then it stands beside somebody who has typed since their last press or enter, like the unlock sheet and the vpn, offline, network ban, call, last device and board error windows. A notice that brings its own `keeps`
(`useUnreadSheet`, to watch presses from before it shows) only looks at the cursor. A window with its own `<dialog>` takes
the same three pieces from `NoticeRoom.tsx`: `useNoticePlace`, `useBeside` and the room itself. A chat that opens by itself asks
`typesElsewhere` before it puts the cursor in its box.
In the profile part of settings typing does not take such a notice away. A press does, and for the bio and the links a save that
goes through. The one of the bio (`ProfileNotices.tsx`, mounted once in the shell, so it also comes after settings is closed), once closed,
does not come again for the same reason while the person types on. When they leave the field or settings with other words that
are not saved, it comes once more. The same mount tells a refusal of the links, the username, the presence or the picture
that comes when the profile part of settings is gone (`atoms/profile-refusals.ts`), titled `links not saved` and so on.
The notice of the bio is titled `status not saved` when it comes up with that part of settings gone, and keeps its title until it is
closed; at the field it says `not saved`. A status picked on the profile page says `presence not saved`. Both give the word to `TextNotice` as `what`.
Any number of them can stand at once. They are kept in the order they came up, which is the order they are drawn in, and only the
last one, the one on top, answers: one escape, or one step back on a phone, gives the focus to or closes that one alone. Those behind stay
beside the field. When the front one goes, the next has its turn, and its second of quiet starts then, since it was covered until now.
When a notice takes the focus from a field, `takesFront` remembers the field with its caret or pick, and puts both back when the
notice is closed: the browser gives back only the focus, and Safari then puts the caret of a block at its start. Until then
`givesBackTo(element)` says that the focus comes back into that element. A place that folds or empties itself when the focus
leaves asks it first, as the side panel (`UserPanel.tsx`) does for the friends search.
A screen reader is told each thing once. A notice with the focus is told by the focus (its title and message name it) and by no live
region. One beside the typing puts its words into `<id>-said` (`role="alert"`) when it comes. When the one over it is closed and it
stays beside the field, `standBeside` calls `again` and the words move to `<id>-again` (`role="status"`, so it cuts nothing off),
once for each time. A notice that only moves to another window says nothing. A crop window that waits says its title and `is waiting`
in `crop-said`, politely: the line is there first and its words come 100 ms later, because a polite region that arrives with its words
can stay silent. A place that shows a refusal through a notice has no live line of its own: its hidden line (`Status` with `quiet`,
`profile-bio-status`, `<id>-error`) is plain text, and on a phone `about-draft` is `aria-live="off"` while `about-status-notice` stands.
An escape that is held down counts once, for every window, menu and field: `installOneEscape` (`infra/window-escape.ts`, called
in `main.tsx`) stops the repeats before anything hears them, except those of a word being composed.
While `busy` it refuses back, the drag, escape, a press outside, the cross and "no", for at most ten
seconds (`useWindowHold`). After that they work again and the yes stays off until the answer comes. Leaving does not
cancel the request, so what runs after the answer must check the window is still up (`useWindowUp`, or a compare with
what the window was asked about) before it closes something or changes the page, and must say an error on the page when the
window is gone. Work asked for on a page and not in a window asks `samePage` (`infra/same-page.ts`) instead. A "no" with work of its own (`onNoClick`) stays off with the yes.

## `frontend/src/shared-components/CropDialog.tsx`

`export function CropDialog`: The crop dialog (infra/picture.ts): every picture the pages put up passes through it. Mounted
by the Shell; it renders nothing until `cropPicture` asks, and remounts per request. A native
<dialog> opened modal on mount, the way ConfirmDialog is: the browser keeps focus in it, closes
it on escape and hands focus back to the button that picked the file. Over the user modal it
sits on top, in the top layer.
It can come late (the picture or its own code was still loading) while somebody types on. Then it shows at once and works,
but the cursor stays in the field (`standBeside` with `untilRest`): it becomes modal and takes the focus a second after the
last key, never in the middle of a composed word, or at once with a press, a tap or when the field is left. Escape, back and
a press outside close it as ever. Inside the window the box does not take the focus from the name of an emote.
A notice over it changes nothing of this: once the notice is closed the window waits on for a quiet second. For a second after
a window over it closed (`justUncovered`), escape and back never close the crop window: they only bring it to the front.
The quiet second counts from the last key and starts anew when the cursor moves to another field, also one in another window
(settings): the move itself never brings the crop window to the front. While it lies under such a window, escape is that window's.
`test/notice-typing.js` (`ONLY='crop window'`) covers it.

## `frontend/src/shared-components/Emote.tsx`

`export function Emote`: One emote token drawn (docs/chat.md "emotes"): its picture, with `:name:` and its group in the
tooltip and `:name:` for a reader (and a copy). `info` is what the api said the id is: undefined
while it is being asked (the picture is drawn already, under the token's name), null for one
that is gone, which is the plain `:name:` it was written as. A picture that will not load is
that too.

## `frontend/src/shared-components/EmoteComplete.tsx`

`export interface EmoteCompleteBox`: What a composer's box spreads on itself for the list: its keys, its caret, and the combobox words for a reader.

`export function useEmoteComplete`: The composer's emote list (docs/chat.md "emotes"): `:` and two or more letters of a name just
before the caret open a drop-up over the box with the login's emotes that match (the picture,
`:name:` and the group), the names that start with the letters first. The arrows walk it, enter
or tab puts the one lit in, escape shuts it until the letters change, and a click picks too.
The pick goes in as `:name:`, which the send writes as the emote's token (emotes.ts
`encodeEmotes`), and the box keeps the caret after it.

Every composer has it: a group's channel (ChatPanel.tsx), a direct message
(FriendChat.tsx). `box` is spread on the `<input>`, whose own key handler calls `onKeyDown`
first and stops when it says it took the key; `list` goes in the box's row, which is `relative`.

## `frontend/src/shared-components/ExternalLink.tsx`

`export const EXTERNAL_REL`: What every link out of this origin wears: a new tab that gets nothing of this page (about.md's rule for a link).

`export function siteOf`: The site a link goes to, for the words: its host, without a `www.`.

`export function useExternalLink`: The one way a link leaves this site (.cursor/rules/external-links.mdc): while the links
setting asks for it (the chat tab, `settings.linkWarning`), a click on it, a cmd/ctrl/shift
click or a middle click included, shows the word first (`LeaveDialog`) in place of the tab. A
link on this origin is let through as it is. `from` is who put the link there, the word's
first sentence. Spread the handlers on the `<a>` and draw `dialog` beside it; or take
`ExternalLink`, which does both.

`export function ExternalLink`: An `<a>` to another site: a new tab with `EXTERNAL_REL`, through the word while the links setting asks. `ugc` adds `ugc` to the rel, for a link a poster wrote (board posts).

`export function LeaveDialog`: The word before a link out: which site it goes to, the whole address, and the way on or back.
On the page's body, not inside whatever drew the link (a modal inside a modal closes the outer
one with it). The way on is the link itself, so the browser opens the tab the way it opens any link;
`don't ask again` turns the links setting off as it goes through, and the chat tab turns it
back on.

On a phone it is a bottom sheet: who put the link there, the site's name big, the whole address
(two lines, then `show all`), and one row with `don't show again` and an arrow that goes. Staying is
the dimmed page, the grab bar, the back gesture or Escape; `stay` is there for screen readers only.
The big name comes from `siteName` (`utils/site-name.ts`): a subdomain is split off only for the
sites in `WHOLE_SITES`, where no subdomain serves what its users make. Any other host is shown whole, port
and punycode included, so a lookalike cannot hide. `test/leave-sheet.js` checks it in a browser.

## `frontend/src/shared-components/Face.tsx`

`export function Face`: Somebody's picture, or the letter their name makes when they have none. One shape wherever a face goes.

## `frontend/src/shared-components/FileDrop.tsx`

Files dragged in from the computer drop where the box's picker would put them (Billy, 2026-12-09: "if i drag an image to
a server or a text body automatically treat it as an upload").

`export function useFileDrop`: The drag handlers for an area that takes files (`take`; null where uploading is off:
logged out, no nick yet, the chat mode says no, a standing hold, a voice message recording). A drag that carries files
(`isFileDrag`) and may hold a picture or a video (`carriesMedia`) sets `over`; a drag of words, a link or an about
block's move is left alone. The drop keeps pictures and videos (`mediaFiles`) and hands them to `take`, so the limits,
progress and errors are the picker's own.

`export function DropTarget`: What `over` draws: a 2px dashed `border-primaryBlue` over the area, its radius the
area's shape token (`rounded-[inherit]`, or a class), a faint `bg-background/70` and `drop to upload`. No shadow, no
ring, no z-index: it is the area's last child and lets every pointer through.

`export const DropSinkContext`: A group's page takes a drop anywhere on its room (`#group-drop`, the target
`#group-drop-target`): the channel's `ChatPanel` offers its `take` up through `useOfferDrop` and then draws no target
of its own. A chat panel with no sink over it (`#chat-drop`) and a direct message thread (`#friend-chat-drop`) are their own areas; a
picture block in the about editor takes one picture (`#about-drop-<block>`).

## `frontend/src/shared-components/FollowButton.tsx`

`export function FollowButton`: for a login, `send friend request` (`add friend` where there is no room or their side is
not known, `accept request` when they follow you) with the add glyph in the blue fill, or, for a name the login follows,
`request sent` or `friends` with the check glyph in the green fill, which turns to `cancel request` or `unfriend` with the
cross glyph, in red, while pointed at, so the word says what the click does. The words are `infra/friend-words.ts`
(docs/follows.md, "the words on the buttons"); a guest keeps `follow`, `following` and `unfollow`. The same box in every state: a
follow does not turn the button into bare words. A guest's follow is this browser's own
(follow-atoms.ts): kept here and told to nobody, so it is not one of the name's followers
and `onChange` is not told. See docs/follows.md.

## `frontend/src/shared-components/FriendChat.tsx`

`export function FriendChat`: Direct chats with friends (docs/dms.md), opened from the sidebar: one window, a tab per
friend down its side, dragged by its header, resized from a corner. The lines are the
api's: a page on opening a thread, older pages as you scroll up, new ones as they come on
the events socket, from either side and from your other devices. A thread keeps its
half-typed draft, and the pictures picked for its next line, while another tab is shown. The
header is the name alone, the glass and the ×: the glass opens a search box under it
(`#friend-chat-search`, the room chat's words and filter chips, `ChatSearch.tsx`) that asks
the thread on screen (`searchDm`); the hits take the lines' whole place (`#friend-chat-results`,
`SearchResults`, the lines kept under it unseen), and one clicked puts the lines back with
it in view, the pages back to it loaded as needed (`openDmLine`); `close` puts them back as
they were. The ×
hides the window and keeps everything; a friend's chat button in the sidebar brings it back. With no tab
shown, the friends to pick from are where the thread would be, under `no chat` when there
are no tabs at all (a phone's sheet: under `friends`, as a list, and its back button and the
browser's back come to it from a chat). The lines take the shape the chat tab picked for every chat
(settings.chatStyle, drawn by ChatLine.tsx as the rooms' are): a log, bubbles, or blocks;
the log carries it as `data-style`, and your name is the blue one. A line may carry
pictures, the room chat's way: the picture button beside the box (`#friend-chat-picture`)
picks files, each is shrunk and put up at once and waits in a strip over the box with its ×
until the line goes; a line may be pictures alone.

## `frontend/src/shared-components/Friends.tsx`

`export function RailFace`: The picture and the presence square in its bottom right corner, the way the closed panel
shows everyone (PresenceSquare.tsx): grey, green, or do not disturb's struck square. Closed, the
column has no words; the word is in the row's label, and the square says it on hover.

`export function Friends`: The body of the sidebar (docs/follows.md), in both of its states: the search box, then the
lists, each under its icon with a line between one and the next: friends and the groups you are in, in the order settings put them and only the ones it switched
on (settings.sidebarLists). Closed, each is a square in one column (the box is its icon, the
icons stand alone); open, the same squares stay where they are and the words and buttons
come out beside them, so what you were pointing at is still under the pointer. The whole
column is one stack with one gap between everything, sized (`measure`) so that the lists,
cut at whole rows, spend the room exactly; the lines between them, which drag, say how the
rows are shared, and the caret before each icon folds its list to the icon line, this
browser's choice (settings.sidebarFolds). The site's one search: letters in the box put what they find where the
lists were, the groups first (yours, then the public ones; a group is matched here, from the
explorer's answer), then the people (the api's answer to the letters as they stand, asked a
beat after the last one and kept a short while, `setSearchQuery`), each row with the buttons
its list would give it, a follow button for a name you do not follow; closing the panel
empties it. Every open asks `GET /api/following` again, and `GET /api/explore` for the
groups while they are shown, so the words are now; the first letter asks the explorer too
unless that open just did (nobody's too: the public groups are theirs to find). A guest has
no list: the names this browser keeps (follow-atoms.ts) show on the follow buttons and in the
search alone, and the friends and groups are a login's.

## `frontend/src/shared-components/FriendsSkeleton.tsx`

`export const RAIL_FACE`: A face in the column: 2rem, 2.5rem on a phone.

## `frontend/src/shared-components/GeneratedAvatar.tsx`

`export function colorOf`: The colour a name gets. The hue comes from the hash; lightness and chroma are fixed (oklch,
so a yellow is as bright as a blue), which keeps every one readable under white text on the
dark theme.

`export function GeneratedAvatar`: A stand-in picture made from the name alone, the way discord fills in a default avatar: a
64x64 pixel-art face drawn on a `<canvas>` (`image-rendering: pixelated`), the same every time
for the same name and different for a different one. The name, trimmed and lowercased, is
hashed (FNV-1a, the same `hash` as `colorOf`), and four 4-bit slices of the hash pick the skin,
hair, clothes and background from 16 colours each: 65,536 combinations. Case does not count
(the chat treats `Billy` and `billy` as one name), so neither does it here. An empty name is a
`?` tile.

`paletteFor` (not exported) maps each region char of the map to its colour for this name: `0`
`OUTLINE`, `1` `SKIN[h & 0xf]`, `2` `HAIR[(h >> 4) & 0xf]`, `3` `WHITE`, `4` `BOW`, `5`
`CLOTHES[(h >> 8) & 0xf]`, `6` `BG[(h >> 12) & 0xf]`.

## `frontend/src/shared-components/avatar-data.ts`

Generated, not written by hand: the avatar data for the default avatars (version 6). Regenerate
it rather than editing it. No generator script is in the repo.

- `AVATAR_SIZE`: 256 (the admin copy, `admin/web/src/avatar-data.ts`, is a 128x128 map packed the same way).
- `REGION_MAP`: the 256x256 region map, one string of 65536 chars, row by row from the top left, unpacked at load from `REGION_RUNS` (each run is a region letter a-g for 0-6 and a count).
  each char names a region: `0` outline, `1` skin, `2` hair, `3` highlight, `4` bow, `5`
  clothes, `6` background.
- `SKIN`, `HAIR`, `CLOTHES`, `BG`: 16 hex colours each, the slots the name's hash picks from.
- `OUTLINE`, `WHITE` (the highlight), `BOW`: the fixed colours.

## `frontend/src/shared-components/GroupColorPick.tsx`

`export const GROUP_SWATCHES`: The colours a group picks from, by name (the tooltip says the colour, not its hex): discord's blurple, then seven more. The colour box takes any other.

`export function GroupColorPick`: A group's colour: the swatches, then a square of the colour that is the browser's own picker
for any other. 24px squares, laid into the caller's flex row; the create dialog's and the
manage dialog's `color` section. `id` is the picker's.

## `frontend/src/shared-components/GroupMark.tsx`

`export function GroupMark`: The group's picture, or the first letter of its name on its colour. `name` is the address
(`gaming-0042`), which the picture's url is built from; its first letter is the title's.
`src` is a picture not up yet (the create dialog's preview, an object url), shown instead.

## `frontend/src/shared-components/GroupMod.tsx`

`export interface ModAsk`: A moderation asked for, waiting on its yes. `line` for a delete.

`export const modAskAtom`: The question up, null for none.

`export const memberInfoAtom`: Whose info is up, null for none.

`export const TIMEOUT_PICKS`: How long a timeout runs, the picks (seconds): the api takes ten seconds to a week.

`export function useCardMod`: The buttons on `name`'s card (PersonCard.tsx `actions`), for the room on the page: mute or unmute
and disconnect while they are in voice, then kick, time out and ban (red), then their info.
Null when this login may do none of it. `close` takes the card away as a button opens its question.

`export function lineModItems`: A channel line's moderation, for its `more` menu: `delete message` on your own line, or anyone's
with the kick power (an owner's never, the page's rule); then, past a divider, kick, timeout
and ban on its author, red. None for a line nobody here may touch.

`export function GroupModHost`: The one question and the one member's info the page has up, for the room on it.

## `frontend/src/shared-components/GroupSquare.tsx`

`export const GROUP_SQUARE_BOX`: The square's box: its size, stroke and fill. A stand-in square takes the same, so the two cannot drift.

`export function GroupSquareFace`: What a square shows, inside a box that is `relative overflow-hidden` and a `group`: the banner
or its colour, the picture, the name and the members. `corner` goes at the top right. `compact`:
a smaller picture and padding on a phone, for a grid of two across a narrow pane.

`export function GroupSquare`: One group as a square: the banner or its colour, the picture, the name.

## `frontend/src/shared-components/Inspector.tsx`

`export function Inspector`: The messages inspector (docs/status.md): the frames this browser sent and got on its three
sockets, the last 1000, newest at the bottom, with a filter and the direction toggles. A
`<dialog>` opened with `show()`, not `showModal()`: the frames worth watching are made by
using the page, and a modal would freeze it. Floats over every page (mounted by the Shell),
dragged by its header, resized from its corner. Renders nothing until `openInspector`.

## `frontend/src/shared-components/LinkedText.tsx`

`export const TALK_FROM`: Who put a link in a line, for the word before it.

`export function hrefOf`: Where the link goes, or null for one the browser would not take as http(s). A `www.` link is
https. Null too for a match the trim left without its `https://` or `www.` (`www..` → `www`):
`linkHref` would take that as a path on this site. And null for this origin with a path that
starts `//` (`https://<site>//evil.example/`; `\\`, `/\` and `/..//` parse to the same).

`export function splitLinks`: The words apart from their links, in order. Plain words when there is none.

`export function LinkedText`: The words of a line with its links drawn as links and its emote tokens as their pictures
(`Emote.tsx`, docs/chat.md "emotes"; bigger on a line of emotes alone). Nothing else is read
into the words: no markdown, no mentions. A link on this origin is a router link; any other
opens in a new tab through `ExternalLink`, which while the links setting asks for it first
says which site you are leaving for. A link that opens another host than the typed one
(`https://example.com%2eevil.com`, `https://example.com@evil.com`) has the real host behind it in the dim colour
(`realHost` in `utils/real-host.ts`). In a line with direction marks each link stands apart (`LinkWords.tsx`), so a mark in
an address turns neither the host nor the words behind the link. The chat's lines and a direct message's are drawn
through this.

## `frontend/src/shared-components/LinkWords.tsx`

`export function LinkWords`: The words of a link and the real host behind them, each in an isolate of its own, so that a direction mark
in the words cannot turn or move the host. What the words leave open or close too much is balanced in `::before` and
`::after`, which a copy does not take along. Post links, the preview of the new thread box and chat links are drawn with it.

## `frontend/src/shared-components/text-bound.ts`

`export function textBound`: What a text needs so that drawing it cannot freeze the reader, or null for the texts people
write, which are drawn as ever. `PostText` (`quotes.tsx`) and `LinkedText` each ask it once, so it covers
board posts, direct messages and group channels. Five things:

- A text that costs a lot is laid out only when it comes near the screen
  (`content-visibility: auto`), its height a guess in lines until then. The cost (`runCost`) is the square of
  the letters in each unbroken run, plus a fixed cost for each letter outside latin, greek and
  cyrillic, plus one for each line. Runs up to 40 letters cost nothing, nor do runs up to 400 in thai, lao,
  khmer or burmese, which have no spaces between words. An address of 700 letters stays under it.
- A text that switches between left-to-right and right-to-left inside one unbroken run costs Safari the most. Its cost is
  the estimate of the about pages (`costOf` in `about/drawing-cost.ts`, docs/about.md) for a column of 300 px. Over
  `NEAR_MOST` the text waits like the others. Over `BLOCK_MOST` its lines may also break anywhere (`line-break: anywhere`),
  which makes it cheap. A glued list of 200 items in hebrew, arabic or persian stays under that and keeps its lines. The order
  of the letters is never changed, and nothing is added to the text, so a copy of it is what was written.
- An ordinary text of words in two directions is not estimated at all (`few-turns.ts`).
- A text with more than `SIGNS_MOST` signs that stay slow (`lateSigns`, `about/sign-font.ts`) waits like the others. In Safari it is a text
  with more than 100 tibetan dots or signs that forbid a line break (`GLUE`). Only posts and chat lines wait for that; rows and
  previews keep their layout. What waits is clipped at its edge and stands on
  a whole pixel, so such a text stops waiting as soon as it is drawn (`drawnWhole`).
- `drawnWhole` also keeps the height a waiting text was drawn at (the last 300 texts), and the same text built again waits at that
  height instead of the guess, so a row that comes back into the chat's list does not move it again.
- 30 burmese letters stacked on one another (no word stacks more than a few) are followed by a zero width space.
  Chromium takes 300 ms to lay out 2 000 of them without a place to break, 2 ms with.

No text is cut into pieces here (`markedPieces` does that when it is drawn): a post has 2 000 letters at most, under the `RUN_MAX` of the about pages.

`export function wordsBound`: the same for a place that shows a whole text inside a row of other words. A text of
latin letters alone is left to flow there, since a long run of them costs next to nothing. `BoundText.tsx` draws it: search
results of both chats, pinned messages, and the messages in a member's window. A run that switches direction is judged by the
estimate alone (`ROW_MOST`), so a list of 62 items stays behind the name.

`export function previewBound`: the same for a place that shows a few lines of a text, the board's list on a computer
(`thread-row.tsx`) and on a phone (`OpText` in `catalog.tsx`). A line clamp hides the rest of a text but the browser
still lays all of it out, so a text over the bound gives only its first 800 letters, with a zero width space after every 40 letters
without a gap: Safari takes seconds to break a run with arabic letters into wide lines, and next to nothing with
places to break. A start that still switches direction for more than `PREVIEW_MOST` may break anywhere too.

## `frontend/src/shared-components/direction-marks.ts`

`export function markedPieces`: A text with more than 200 direction marks (the invisible override and isolate characters) in
pieces of 40 to 80 letters, any other text as `shortPieces` gives it. React draws the pieces as text nodes side by side: Safari takes half a
second for 2 000 letters with such marks in one node, 1 ms in pieces, and a copy has the same letters. Long posts, chats, search results, quotes and news go through this.

`export function signPieces`: Only the emoji part of `markedPieces`, for the short texts that are not cut otherwise: subjects, bios,
topics, notes, titles.

A text whose look takes from the time of the page (`steadySigns` gives null) is drawn by the small component `Standing`, without an element of its own: it
asks `signsIn` once for the place and the text, so the text keeps its look however often the page around it is drawn again. A caller that
draws one text in several pieces asks `useSigns` once and hands the answer to all of them. Never call `signsIn` in a render without one of the two.

`export function openers`: An isolate for each closing mark (U+2069) a text has without its opening one, so that such a mark cannot
end the isolate around the text.

`export function hasMarks`: Whether a text holds a direction mark.

`export function closers`: The marks that close what a text leaves open in its last line. `ClosedText.tsx` puts them behind the text as
css content, which is never copied, so an override in one text cannot turn the words behind it.

## `frontend/src/shared-components/about/sign-font.ts`

The font of the signs in a text. A plain sign is one whose font the browser picks by itself: an emoji without its colour
sign, or a part of an emoji on its own. Hearts, tones on hands, whole flags, families and keycaps in colour are not, so a text with any
number of them is drawn as ever.

`export function signsIn`: What a text needs. `as ever` up to `SIGNS_MOST` plain signs. Over it, a text that a name leaves the same to the pixel is
drawn whole with one of `FACES`: the font it stands in, whichever that is, with a name behind it (`@font-face` in `globals.css`, and in the admin's
`index.css`) for the emoji font of the computer. Every `font-…` class sets these lists beside its font (`infra/signed-fonts.ts`). The font itself and the
system's come first, so a sign they draw stays that one, and a computer without the emoji font draws the text as it did. No sign is put in
a box of its own, so no word moves.

- `named` (`Signs`, `--signed`): coloured emoji only.
- `wide` (`Wide Signs`, `--wide`): hearts, suns, arrows and the like too. The browser colours such a sign, though it has no colour sign, when it stands
  behind a plain sign with nothing between that starts anew: a new line, a coloured emoji, a hand, a flag, another alphabet. `hues` reads
  which of them are coloured. All are: `wide`. None is: `named`.
- `named in sans` and `wide in sans` (`--signed-sans`, `--wide-sans`): the arrows and others that Geist or the system's font draws itself would come out
  two ways in the other fonts, so only a text in `font-sans` is named.
- `late`: no name keeps every pixel, so the text is drawn as ever. Hearts of both kinds in one text, hearts in a text with letters or marks that `hues`
  does not know (`KNOWN`), a tone that is not right after another sign (unless the text has no other plain sign and it is the first), and
  letters whose font the browser picks by what stands beside them: rare ones (`RARE`), a mark without a letter of its own alphabet before it, and korean with
  east asian punctuation.

- `parts`: a `late` text whose signs change their font again and again, once the page has spent its time on such texts. Chromium looks for a font anew at
  each stretch between two coloured signs, line ends or alphabets that holds a plain sign, so the cost is the number of those stretches (`slowStretches`),
  not of the signs: a row in one stretch is quick, however long, and is never in parts. A stretch with a mark of one alphabet on a sign costs nothing, one of a
  sign shown as text costs `TEXT_LOOK`, also in a short text (`mayTurn`). A text with a loose tone after anything but a sign or a new
  line, or with a joiner or a mark that is not on a letter, is never in parts (`oddlyJoined`), unless each of them sits on a sign: one joiner,
  one circle or keycap around an emoji that is not a loose tone, or marks of one kind on an emoji (`sitsOnSign`), and all marks are of one kind. A circle or keycap beside a square letter with a tone keeps a text out too. A mark of another alphabet on a letter keeps a text out as well. Letters with marks
  of their own alphabet count like other letters (`OWN_ALPHABET`). A row that draws fast keeps its look and costs nothing (`NO_FONT`, `MARKED_SQUARE`, `TEXT_AFTER_TEXT`). A text with more than `SIGNS_MOST` stretches takes from the time of the page
  (`PAGE_MS` in each `PAGE_WHILE`) once for each place where it is drawn new, copies too, and keeps its look there until the text changes or leaves the page. Over that, it is drawn like a `named` text, with the marks on its signs
  and the hearts that the browser colours in small boxes of their own (`signParts`, `wrapSigns` for html). A sign can look plain or coloured where it was the
  other before, so the same text can look a little different on a page with many of them. This is the only case where a pixel may change. A text once in parts
  stays so until the page is loaded again.

In Safari only marks on a wide space count, and only for the about pages.

`export function lateSigns`: How many signs stay slow, for `textBound` and the about pages, which let such a text wait until it is near. A text
in parts does not wait.

## `frontend/src/shared-components/short-pieces.ts`

`export function shortPieces`: A text whose long unbroken stretches cost a browser a lot, in text nodes of 32 to 64 letters
side by side, any other text as it is. A stretch counts from 90 letters without a place to break, in any script. Its letters,
marks and changes of script are added up with the weight the engine gives them, Safari's more than Chromium's, and from `MOST`
it is cut between whole letters. Safari shapes each node alone, so from 32 letters the cut falls at the first place where nothing
joins across (`STANDS_FREE`): after a sign, a zero width non-joiner, or a letter that does not join the next one, like alef, dal or
waw, with its marks. Only a stretch without such a place is cut at 64 between letters that join. Nothing is added: no new place for
a line to end, and a copy has the same letters. Thai, lao, khmer and burmese words are left alone while the browser's word list
knows them.

## `frontend/src/shared-components/few-turns.ts`

`export function fewTurns`: A quick yes for an ordinary text in two directions, so `textBound` does not weigh it letter by letter.
It may only say yes when the estimate would stay under the limit; any doubt is a no.

## `frontend/src/shared-components/MakeGroupDialog.tsx`

`export function MakeGroupDialog`: The dialog that makes a group (docs/groups.md): the name, the word on the badge, a colour,
a line about it, public or private, and the banner and the picture, each through the crop
dialog and shown here as they will sit on the group. `create` posts the group, puts the
pictures on it, and goes to the new room. Home and `/groups` open it, for a login under the
cap on owned groups (`groups_per_owner`, the api's); past it the api says so here. Closed before the group is made,
it goes nowhere: the group is made all the same and `/groups` lists it. A refusal, or a picture that did not go up,
is then said on that page (`onLateError`).

## `frontend/src/shared-components/late-error.ts`

`export function useLateError`: For a part of `manage` that shows its own errors. Taken when a change starts, it answers
false while the part is still up, so the part shows the error itself. Once the part is gone it hands the error to `run`
and answers true. An account that changed meanwhile is told nothing.

## `frontend/src/shared-components/window-hold.ts`

`export function useWindowHold`: Whether a working window still refuses to close: true from the start of `busy` until
`LET_GO_MS` (10 s) without a break, or without a change of `progress` (a picture upload that still moves keeps its
window). A window opened while older work still runs is never held. ConfirmDialog, LinkDialog and AvatarDialog use it.

`export function useWindowUp`: A ref that says if the window is still up, for an answer that comes late.

## `frontend/src/shared-components/MobileSheet.tsx`

`export const SHEET_SNAP`: Let go past this share of its height and a sheet shuts.

`export const SHEET_FLICK`: A flick down this fast (px per ms) shuts it, however short.

`export const SHEET_MS`: The slide, up or down. Matches `sheet-up` in globals.css.

`export const SHEET_DIALOG`: A native `<dialog>` as a phone's sheet: the browser's centring and size caps go, it sits on the
foot of the window at its full width, no taller than 90% of it, its top edge the one stroke.
Paired with `data-sheet` (the slide up, globals.css) and a `SheetGrab` first inside it. With the
keyboard up it sits on the keyboard (`--kbh`, keyboard.ts), no taller than what it leaves less
24px of the dim page to tap it shut, and the keyboard covers the home bar, so no safe area under
its last row. The box in use is scrolled into sight inside it (keyboard.ts, `reveal`).

`export const PAGE_DIALOG`: A native `<dialog>` as a phone's page over the page: the whole of what the keyboard leaves of
the window (`--vvt`, `--vvh`, keyboard.ts; the whole window without one), no margins, no caps,
no stroke. Its close is `SHEET_CLOSE`.

`export const SHEET_CLOSE`: A close in a dialog's corner, on a phone: a finger's 44px square.

`export function SheetGrab`: The bar a sheet is pulled down by, first thing in it, a phone's only: the sheet follows the
finger (its own transform, no render per move), and let go past `SHEET_SNAP` of its height,
or flicked, it slides the rest of the way out and `onDismiss` takes it off. Anything less and
it springs back. With `busy` (the window's hold, `useWindowHold`) it does not move. The sheet is the nearest `[data-sheet]` up from the bar.

`export function useSheetBack`: The browser's back button shuts this sheet or page while it is up, on a phone, instead of
leaving the page under it. `dismiss` is how it shuts any other way (a dialog's `close()`). A `dismiss` that
answers `false` could not shut (a confirm that is working): the sheet stays the first one back asks. With `throughTurns` it keeps its step when
the phone is turned to the computer layout. The history part is
`frontend/src/infra/sheet-back.ts`, installed in `main.tsx`: a reload with a sheet open shows the page without the sheet and steps off the sheet's history entry, so the next back leaves the page.
A sheet's history entry is a marked copy of its page's entry. When the router replaces the address while a sheet is up,
the copy keeps its mark and the page's own entry gets the new address on the step back to it, so no old page is left
behind. `watchSheetPages()` runs right before the router is made: chromium runs window listeners in the order they were
added, and the router has to read the corrected address. Forward passes over the entry of a closed sheet when a page was
opened from that sheet.
A browser skips an entry that a script wrote without a recent touch, and the page it was written on: one back would then
close the sheet and leave the page (safari after ten seconds without a touch). So the entry is written once, with the touch that opens
the first sheet. After a back that closes the top one of several, and after a turn there and back, the page steps
forward onto that same entry instead of writing a new one; what the page's address became meanwhile is put on it before
the router reads it. If that step does not land within a second, the entry is written as before.
`history.back()` in a script never skips, so only the browser's own back shows this.
A window drawn once its code file came holds its place a moment after it shows, when react runs its effects. It says so in the
same step that draws it (`sheetComes`), and a back that lands in between counts it in first, so that back closes the
window just drawn. Before, react let it hold in the middle of that step back: it wrote a new entry over the step, and the
press did nothing. This counts only over a sheet that is up already: with none, the page has no sheet entry yet and that
back leaves it.
The last sheet to close steps back off its entry, and the browser takes that step a moment later. A page opened in that
moment would be stepped off again, so `movesAfterSheets(router)` lets `router.navigate` wait for the step (one second at
most). A replace does not wait: it is put right on the step back, as above. With no step on its way the router moves
at once. A desktop window has no entry of its own, so closing one never makes a page wait.

`export function focusOnOpen`: A dialog just opened with `showModal()`: the caret goes in its first box (`selector`) on a
desktop. On a phone it does not: that raises the keyboard while the sheet is still sliding up,
and iOS pans the page to the box, so the sheet reads as a box floating mid-window, a desktop's
modal, until the keyboard goes. There the keyboard comes when a box is tapped, so a box that
`showModal()` focused on its own is let go too. Read straight from the window, for the layout
effect that opens the dialog.

## `frontend/src/shared-components/Notifications.tsx`

`export function Notifications`: The list under the bell. Renders nothing until the bell is pressed.

## `frontend/src/shared-components/NotificationsBell.tsx`

`export const COUNT`: The number on the bell: the sidebar's blue square, as its counts have it.

`export function NotificationsBell`: The bell at the right end of every page's title row: the login's inbox
(docs/notifications.md), with how many are new on its corner. A click opens the list under
it (Notifications, mounted by the Shell) and closes it again.

## `frontend/src/shared-components/OAuthButtons.tsx`

`export function ProviderIcon`: The provider's mark, or a plain one for a provider this build has no icon for (infra/oauth.ts).

`export function OAuthButtons`: the provider logins: brand-filled google / discord / twitch / kick rows, mark then name, 2×2, 40px tall (44px on a phone), the same in the dialog, /oauth and settings. Only the providers the
api turned on (their env vars are set); none, and this is nothing at all. Plain links: the
browser goes to the provider and comes back to /oauth (OAuthPage.tsx), then to the page it
left. A provider login nobody here has asks for a name first; a known one logs straight in.

## `frontend/src/shared-components/OAuthMark.tsx`

`export const OAUTH_MARK_WORDS`: What the mark means, in the tooltip and the security tab. Any provider counts (api/src/oauth.rs `linked_sql!`).

`export function OAuthMark`: The verified mark: the account has an outside login linked (Google, Discord, any provider the
api adds later). Beside the ✓, which says only that the name has an account. Blue, a badge,
so the two never read as one.

## `frontend/src/shared-components/WindowKeeper.tsx`

`export function WindowKeeper`: Draws windows for buttons that crossing 768 px takes away, so the window and what was picked in it stay. It
goes round a whole page (`ProfilePage`, `HomePage` for the profile tab of the phone home). A button inside it calls
`useContext(KeptWindow)(id, window)` to open one and `(id, null)` to close it: `MyPicture` does for change picture and for a status that
was not saved. They go when the page goes or when the name logged in changes.

## `frontend/src/shared-components/MediaGallery.tsx`

The picture and video window (`MediaView`) of a chat is not drawn in the message it was opened from, because crossing 768 px draws the
messages anew. `test/picture-turn.js` checks it.

`export function MediaKeeper`: Goes round what is drawn anew (`ServerPage`, `FriendChat`) and draws the open window beside it, so it is the same
window before and after a turn: a video plays on. It holds the message's sealed parts while it is open.

`export function MediaPlace`: The chat inside it. `name` is the chat, the visit and the account, and `stays` answers whether a message is still
there. The window closes when the name changes, when `stays` says no, and when no place is drawn any more. A message that is only out of the
drawn part of the chat counts as there, so new messages that push it away do not close the window.

`export function MediaGallery`: One message. A press on one of its pictures or its video opens the window with all of that message.

`MediaView` gives `useSheetBack` its last argument, so once the phone layout was on screen back closes the window in the computer layout too.

## `frontend/src/shared-components/MediaSlide.tsx`

`export function MediaSlide`: One picture or video of the viewer with the room around it. `MediaView` draws one on a computer and, on a
touch screen, one before and one after the open one too, never more than three. A neighbour is `inert`, so no key, press or screen reader
gets to it.

- Before the first touch the track and the slide are `display: contents`, so a computer lays out and draws the picture as if they were not
  there. The first touch draws the neighbours at once (`flushSync`), before the glide reads the width.
- A slide is keyed by its place in the row and not by its picture, so the neighbour that comes in is the element that stays, already loaded
  and decoded.
- It has its last size before it comes in: from the sizes of the message or the post (`ratio` of a `MediaItem`), else from its small
  version. Until the picture is decoded a tile of that size stands there, with the small version where there is one (boards).
- A sensitive neighbour is the same cover as the open one, and its picture is not asked for past the refusal of the api. One that is gone
  is its note.
- A video beside is its thumbnail with a play mark and empty room for the controls. The `<video>` is made when the glide has landed
  (`moving`), under the thumbnail, which goes at the first frame. An open one pauses when a swipe begins, stays until the glide away from it
  has landed, and goes on when the finger comes back.

## `frontend/src/shared-components/PageFrame.tsx`

Crossing 768 px (a turned phone, a window made narrow) draws another tree, so what is inside `PageFrame` starts anew. A window with typed
words is drawn beside it (`ExplorePage`, `ServerPage`, `BoardStage`), and a page with a form in it gives its one child a `key`
(`LinkPage`, `AdminPage`, `ServerPage`), which carries it over. A window opened from a button in the bar goes through `WindowKeeper`.
`test/page-turn.js` checks all three.

The swap happens in the `resize` event. Chromium has listed the pictures with a width based `srcset` by then, tells them the new size a
moment later, and a picture that has just left the page goes back on that list for good and holds its whole old page. So one step after a
turn `forgetLeftPictures` (`frontend/src/infra/left-pictures.ts`) puts what left into an empty fragment and takes it out again, which drops
it from the list. The swap itself may not wait for that step: a listener of the old page that hears the new size first would save it, as the
messages window does with its box. `test/turn-keeps-nothing.js` counts what stays behind.

`export function HomeLink`: Back (where the back trail says, or home), to the left of a page's title: a caret alone, named for
screen readers and for nobody else. The one icon without a tooltip (tooltips.mdc): the row
is pinned to the window's top edge, so above the caret there is no room for one, and under
it is the page. A crash reloads the document, because the router may be what broke. The
tests click `header a[href="/"]`. `square`: a 40px box, the size of the face beside it in a
person's row (`person`).

`export function PageFrame`: The page's title row and its width. One row: back and the title on the left, the bell on the right, and with `search` (the boards pages, `site-search.md`) that field left of the bell, giving up its width (down to `searchMin`) before the title is cut, and `aside` left of the field. Sticky: the row stays at the top of the window while the page scrolls
under it (the page's own colour, so what scrolls under is hidden). The row is 4rem, and more
when the title and the actions do not fit on one line (a phone, a tablet with a long title,
a laptop at a larger text size): its height is measured into `--title-row` on <html>, which
globals.css makes the page's `scroll-padding-top`, so scrolled-to things land under the row
and not behind it, and which the room page sizes itself by (ServerRoom.tsx). Without a title
(home) the row is the bell alone, exactly 4rem (the variable is not set; 4rem is
its fallback), and the page starts at the row's top rather than under it: home's part
headings are sticky and 4rem tall too (HomePage.tsx), so the one for the part you are in
stands at the row's left end, and the next part's pushes it out. Who you are is not here:
the sidebar is mounted once by the router's Shell, beside this column.

A phone's row is its own (below 768px, mobile.ts): the menu (the sidebar's drawer) at the left
on every page, `mobileStart` beside it, then where you are on one line, cut with an ellipsis
when it is long: `mobileTitle` or the title, or on home the part you have scrolled to
(`useCurrentPart`), whose headings then scroll with the page under the row; with `mobileSub`
the title is smaller and that line sits under it, in the same height. Then home (every
page but home) at the right end, or just left of `mobileEnd` (a group's pins and drawer opener), as a back caret. No bell: a phone's is in the sidebar's drawer, beside the gear
(UserPanel.tsx). Always measured into `--title-row`, home's too: the page starts under it.
`bleed` takes the page's padding away, so what is under the row reaches the window's edges.

## `frontend/src/shared-components/Panel.tsx`

`export function panelClassName`: The one look every box has: a 1px stroke on the secondary background, no shadow. The chat, the status section, the
friend chat window. `interactive` turns the stroke blue on hover and keyboard focus for a
box that is a link.

## `frontend/src/shared-components/peek.ts`

`export interface CardAction`: A button in the moderator's box on the card (GroupMod.tsx `useCardMod`): an icon, its name the tooltip, red when it removes someone.

`export interface PeekHold`: The card's side of `usePeek`: while the pointer or the keyboard is on it, or something on it is held, it stays.

`export interface CardPerson`: Enough of somebody for the card. The sidebar's rows and the chat window's tabs hold all of
it; a chat line holds the name, the ✓ and the picture, a group's roster those and the word,
and the card asks the api for the rest.

`export interface CardSpot`: Where the card goes: level with the row pointed at, beside the column the row is in.

`export function usePeek`: The hover and focus bookkeeping for the card over one row. `show` measures and shows after
`delay` (a panel that widens on hover has settled by then, and a pointer crossing rows does
not flash a card per row). The card can be pointed at: it stays while the pointer is on the
row or on it, and goes `LINGER_MS` after it has left both (time to cross the gap), and stays
whatever the pointer does while something on it is held (`hold.pin`: a slider dragged). The
keyboard reaches it too: tab from the row goes into its buttons, tab off either end comes
back, and escape on either closes it. Only a mouse's hover or a focus that no tap left shows
it (`peeking`): a phone's tap opens the profile sheet, as before.

## `frontend/src/shared-components/PersonCard.tsx`

`export function PersonCard`: Somebody, beside the column their row is in, while the pointer or the focus is on the row:
the face with the presence square on its corner, and beside it, as tall as the face, the name
(cut short with an ellipsis) along its top and along its bottom their group's badge (the
primary group, else the first joined; none for no group). With
no badge the bottom is empty and the name stays at the top. The sidebar's rows, the chat window's tabs, a chat line's
speaker and a group's roster (ServerRoom.tsx) all show it. A row (the friends list, a
search's hits, the open chats) holds the word and the presence, so those are up at once; a
chat line holds the name, the ✓ and the picture alone, a roster's row those and the word. The
rest (the badge, what a row lacks) comes from one `GET /api/users/:name`
asked whenever the card shows (follow-atoms keeps the answer a while, so hovering the same
name again asks nothing). Until it answers, or when it does not, what came from the row is
all there is: a chat line's card has no square. The pointer can cross onto
it and the keyboard tab into it (usePeek), for a moderator's box and `below`. Drawn into the body
(no list clips it, and a window's transform does not move it), it goes out on the side away
from the edge, kept on screen, and hangs down from the row in the top half of the screen and
up from it in the bottom half.

## `frontend/src/shared-components/PersonRow.tsx`

`export function Who`: A name, its ✓ when it has an account, the verified mark when the account has a provider linked.

`export function Marks`: Those marks alone, for a name drawn another way (ProfilePopup.tsx).

`export function Word`: The square and the word, the colours of docs/status.md. `square={false}`: the word alone, where the face beside it already carries the square.

`export function PersonRow`: Somebody, as a link to their page (`/profile/<name>`): the face with the presence square on its corner,
the name with its marks, the word beside it. One shape wherever a person is listed (the
people page, the explorer).

## `frontend/src/shared-components/PicturePick.tsx`

`export function PicturePick`: The way to a new picture, on the picture itself: the whole picture is the click. Sits over a
picture in a `relative` parent with a named group (`group/x`). With the pointer over it
(`reveal`: the parent's `group-hover/x:opacity-100`), or the input in keyboard focus, the
picture greys and a camera sits in the middle of it. A screen with no hover gets the camera
small in the corner instead, all the time, and no grey (`icon` is the camera's size: smaller
on a small face, so it does not cover it). `label` is the input's name and the tooltip. The
crop dialog takes the file from here. The group's pictures and your own picture are changed this way; a remove, where there is one, is a word beside the picture.

## `frontend/src/shared-components/PresenceSquare.tsx`

`export type PresenceStatus`: What the square shows. The three presence words; `presenceStatus` maps a choice onto them.

`export function presenceStatus`: A choice as others see it: `invisible` is `offline` to everyone but its chooser.

`export function PresenceSquare`: Every presence indicator on the site (.cursor/rules/presence.mdc). One square per state, no icon:
only the colour says which, so nothing beside it moves when the word changes. Do not disturb is
amber with a line across it; nothing in it moves.

## `frontend/src/shared-components/ProfileLink.tsx`

`export const profilePath`: Their page, `/profile/<name>` (ProfilePage.tsx).

`export function useShowProfile`: Somebody, from something that is not a link (a chat window's tab): them over the page
(ProfilePopup.tsx) while this browser's setting says so (settings.profilePopup), else their
page. `popup` is the setting, for an `aria-haspopup`; with it off, the thing spreads
`usePrefetchOnPointerDown(profilePath(name))` on itself, the way a link to the page is
prefetched (infra/prefetch.ts).

`export function ProfileLink`: A link to somebody's page (a group's roster, a direct chat's name). A click on it shows them
over the page instead (ProfilePopup.tsx), unless this browser turned that off
(settings.profilePopup): then the click is the link's, as is a click with a key held either
way (the browser's own: their page in a tab of its own).

## `frontend/src/shared-components/ProfilePopup.tsx`

`export function ProfilePopup`: The profile popup (docs/follows.md): somebody's page over the page you are on, discord's
way. A click on a member of a group's roster, or on a name in a chat, opens it while this
browser's setting says so (settings.profilePopup, the chat tab's `people` cards: on unless
turned off, and then the click does what it did before). Mounted by the Shell; it renders
nothing until `openProfilePopup`. The name and the picture in its head both lead to the
person's page; only the name is a tab stop.

## `frontend/src/shared-components/Reactions.tsx`

`export function ReactionPicker`: The button that opens the reaction picker, and the picker: a quick row of the first `QUICK`
emoji, then the whole grid (reaction-list.ts `EMOJIS`, the api's list). Drawn into the body (or the
open `<dialog>`), under the button or over it when the window's foot is too near, the `more`
menu's way (ChatLine.tsx `MoreMenu`). The arrows walk the grid, escape closes it, a pick closes
it. An emoji already yours is lit, and picking it takes it off; with `MAX_KINDS` different on the
line, the ones not there yet are out of reach and the picker says why. `trigger` is the button's
look: the action bar's icon (`className`) or the chip row's add chip.

`export function ReactionChips`: The reactions under a line, discord's chips: the emoji and how many, lit (`outline`, the blue)
where one is yours. A click puts yours on or takes it off; the tooltip says who reacted. `onReact`
absent (a nick): the chips still say who, and a click asks to log in through
`onBlocked`. The last chip is the picker again, there while the line is pointed at (always on a
screen with no hover).

## `frontend/src/shared-components/Reorderable.tsx`

`export function movedTo`: `order` with `key` taken out and put back at `to`, stopped at the two ends. The same array when nothing moves.

`export function useReorder`: A list reordered by a drag handle at each row's left end (reorder.mdc). The pointer drags a
row (mouse and touch alike: the handle is `touch-action: none`, so a finger on it does not
scroll the page), and the keyboard does the same on the handle: space picks the row up, the
up and down arrows move it, space drops it, escape puts it back where it was. A polite live
region says where it is. The list element takes `list`, each row `item(key)`, each handle
`<DragHandle {...handle(key)} />`, and `status` goes beside the list in a `relative` parent.

The list holds the pointer, not the handle: a dragged row is taken out of the document and
put back by the reorder, and the browser lets go of a node that leaves. The drag ends with
the capture, whatever ends it. One drag at a time, by the pointer that began it.

`grip(key)`, spread on a tile, makes the whole tile draggable beside its handle: a mouse after 4px of
movement, a finger after a 300ms still hold, so a press still presses and a swipe still scrolls. The click that
would follow a drag is swallowed. With `glide` the held tile follows the pointer and the others slide to their places, and on
release it slides from under the pointer into the place it shows (no slide with reduced motion). A sideways list
(`axis: 'x'`) scrolls by itself while the pointer is at its edge.

With `lift` (a group's text and voice channels) a vertical list's held row comes off the list and stays under the pointer;
`infra/lift-row.ts` does the moving (frontend-infra.md). The rows are drawn in the new order only at the drop, in the
same commit as the new order, so the old one is never seen. A drag that was stopped, or a list changed by somebody else
in the middle of one, calls no `onMove`. After a drop, an order that comes back (a failed save) slides back. The keyboard
way is the same as in every other list.

`export function DragHandle`: The handle at a reorderable row's left end (reorder.mdc): `useReorder`'s `handle(key)`, spread on.

## `frontend/src/shared-components/SearchInput.tsx`

`export function SearchInput`: Every search box on the site, one look: a bordered box (the control radius, so it follows block, soft
and bubble), the glass on its left as a mark (16px, muted, presses go through it to the box),
then the input with the one word `search`, 32px tall and `text-sm` (40px and 16px on a phone,
so a phone does not zoom), and the border blue while the focus is in it. No shadow or ring.
`chips` go in the row before the input and wrap (the chat search's filters, `SearchField`),
and `bare` drops the word while they are there. With `onClear`, a boxed `×` (tooltip `clear`)
shows on the right while there is something to clear, and empties it with the focus kept in
the box. `folded` is the sidebar's closed rail: the glass alone, centred in the column.
`mirrored` puts the glass on the right, for the sidebar on the right. The callers keep their
own handlers: the groups page's search (`#groups-search`), the sidebar's (`#friends-search`),
the group room's (`#group-search`) and the
direct message window's (`#friend-chat-search`).

## `frontend/src/shared-components/Select.tsx`

`export interface SelectOption`: One thing to pick: what a pick says, and the words for it.

`export function Select`: A box that picks one of a few options: the one that is on, and a list of them all that opens
under it. The site's own, drawn by the page, so it is the same box in every browser. The
browser's select is not used anywhere: its open list is the operating system's, round and
glossy on a mac, another thing again in each browser, and no css reaches it
(.cursor/skills/no-native-select).

A click opens and shuts it. So do the keys, the way a select's do: enter, space or an arrow
opens it on the option that is on, the arrows, home, end and the page keys walk it (past
what cannot be picked, stopping at the ends), enter or space picks, escape shuts it and
changes nothing (a dialog it is in stays open), tab picks and moves on, and letters typed
go to the option that starts with them. A press anywhere else, or the focus leaving, shuts
it unchanged. The option that is on is blue and ticked.

The keyboard's focus stays on the box the whole time (`aria-activedescendant` says where the
keys are), so nothing in the list is focused and no pane scrolls to it. The box is a `div`
that takes the focus, not a `button`: safari leaves a button out of the tab order unless a
setting is changed, and does not focus one on a click, and a select has neither fault.

The list is drawn into the body, `fixed`, so no pane clips it and it sits over every panel,
and it follows its box through a scroll or a resize; inside a modal dialog it is drawn into
the dialog instead, since nothing in the body reaches the top layer (the tooltips' way). It
goes under the box, or over it where there is more room, is as wide as the box at the least
and as its longest option at the most, and scrolls past 240px. It wears the box's type size.

## `frontend/src/shared-components/Skeleton.tsx`

`export const BONE`: The grey a thing is before it has arrived: the tertiary background, breathing. Hard edges,
like every box here, and still under reduced motion. On a block, never on a border: a stroke
that fades reads as the box going, not as what is in it coming.

`export function Bone`: One grey block the size and shape of what is coming: give it the height and the width.

`export function Skeleton`: What stands where a thing will stand while it is asked for: the same box, the same grid,
grey. So the page has its shape from the first paint and nothing moves when the answer
lands. Marked busy, and named, so a screen reader knows what the grey is.

## `frontend/src/shared-components/Socials.tsx`

`export const SOCIAL_ICON`: The icon for each kind: the brand's mark, filled, the way it is recognised small; a globe for any other site.

`export const SOCIAL_ICON_PX`: The icon at each size. 16 and 28 are the scale the rest of the page uses; 40 is the one size past it.

`export function Socials`: Where else to find them (docs/socials.md): their links as icons, in a line that wraps or as
a grid of squares, at the size they picked. Every link leaves this origin through
`ExternalLink` (a new tab, the word first while the links setting asks); in a row the host is
in a tooltip, so a hover says where a `youtube` icon really goes. On `/profile/<name>` and in the
profile popup. `data-layout` and `data-size` are for the tests.

## `frontend/src/shared-components/SocialsEditor.tsx`

`export function SocialsEditor`: The links' editor (docs/socials.md), in settings, profile, `links` (`ProfileTab.tsx`) in the list's place: the
rows (a left drag handle that moves by keyboard too, the url, the label, ×), a square per kind
to add one (its row appears with the url box focused), the layout and size cards, `save links`
and `cancel`. The draft is its own state, seeded each time it opens from the links that are on their way
(`sendingSocialsAtom`), else from the saved ones. When a save lands while it is open, a draft nobody touched
follows what is saved, a touched one stays. Refused links stay in it as a draft that is not saved. A save goes through
`saveMySocials` and closes it. Pressed again (the button or the save keys) with other words before the answer, it
sends those next and closes after the last answer; only a refusal of the last one is told.

## `frontend/src/shared-components/SwipeDrawer.tsx`

`export function SwipeDrawer`: A phone's drawer (below 768px, mobile.ts): a panel 90% of the window's width that slides in
from one side over the page, the 10% left over the page dimmed. A button opens it (your
picture at the right of the title row opens the account page from the right, a group's menu button at the left the group's from the left), never a swipe in from the edge: the
left one is the browser's back swipe. A tap on the dim sliver shuts it, and so do Escape and a swipe back toward its edge: the panel follows the finger and, let
go, shuts once it has come `SNAP` of the way (or was flicked). A swipe that starts mostly
down is a scroll and is left alone. The page under it does not scroll (globals.css,
`data-drawer-open`). The safe areas are the panel's padding: the top, the foot and the outer
side. Drawn into the body, over the page's sticky row and the friend chat (z-50,
later in the document); a tooltip is over it (z-[60]). `stack` names its place in the window stack (`account` or
`group`). The component that owns the open state holds that place (`useStackPlace`), so it outlasts a turn, where the
drawer itself is not drawn. Beside a chat, the notifications, a block, the about preview or a debug window the drawer is painted by that
place, and Escape, `inert` and the back step (`useSheetBack`'s third argument) follow the same order.

`strip` is the account page's look: the panel leaves 12% of the window's width, never under 32px, and the page shows
there, sharp and in its place, under a light shade. The shade (`data-drawer-shade`) is black at 35% in every theme. It
lies still over the whole screen behind the panel and only its opacity changes, with the slide and with the finger, so
nothing travels with the panel and there is no bar halfway. It is not a blur of the page, which would be made again on
every frame of the slide (`motion.md`). Its colour is see-through to begin with, not black faded by opacity: Safari
tints its bars by the colour and does not look at the opacity. It reaches under the panel's 1px border, so no light
column shows where the two meet between two pixels. A tap on it shuts the drawer. A closed drawer, with
`strip` or without, is drawn and takes the presses until its slide is over (`afterSlide` in `infra/after-slide.ts`, the end of the movement itself, so a slow phone sees it too), so it slides out and nothing behind it is pressed by chance. While the drawer is open the page
under it (`#page`, router.tsx) is `inert`; the page is given back before the focus is, or the button that opened the
drawer could not take it. Nobody reads a chat by 12% of its width, so an open drawer with `strip` counts as covering
the whole page (`data-covers`, lines-covered.ts), however wide the strip is: a line that comes under it stays unread.
Without `strip` nothing changes.

## `frontend/src/shared-components/TapReason.tsx`

`export function TapReason`: The reason a control is off (`why`, null when it is on), for a mouse, a keyboard and a finger. It is a
`Tooltip` that also opens on a tap on a touch device (`hover: none` and `pointer: coarse`), because a finger never opens a tooltip.
It goes after 3 seconds, on a scroll of what holds the control, on a press elsewhere, and when the control is on again or out of
sight. A second tap starts the time again. A button inside that works does not open it. `id` puts the words in a hidden element for
the control's `aria-describedby`; leave it out where the control already has the words as its name. `tip` is what a mouse and a
keyboard are told instead, `tapAt` the place of the tapped label alone (a list of sides starts it at the control's left edge,), `named` keeps the tapped label from a screen reader that has it as the name, and
`className` and `tapClassName` the looks of both and of the tapped label alone. The state is in this piece
alone, so a tap does not draw the room or the window again.

## `frontend/src/shared-components/Tooltip.tsx`

`export type TooltipAt`: Which side of the children the tooltip goes on.

`export function Tooltip`: A tooltip: `content` beside the children while the pointer rests on them or the keyboard
focus is in them (not the focus a click leaves behind), 8px off, above unless `at` says
another side. When that side has no room in the window it goes on the opposite one instead
(the title row is pinned to the window's top edge, so above its bell there is none, and the
bell's goes under), and then it is pushed back in from the edges whatever the side.
Words are on one line where that line is inside the window. Where it would leave it they go on
in more lines from the left, at most as wide as the window less 4px on each side, and a word
breaks inside only where it does not fit otherwise; the line comes back when there is room
again. A label whose own classes wrap it keeps its own widest size where that is less than the
window less 4px on each side, and takes that where it is more. A card placed `beside` keeps its
own width.
Escape hides it. The children are laid out as if it were not there. The box is drawn into
the body, `fixed`, so no scrolling list clips it and it sits over every panel, and it follows
the children through a scroll or a resize; inside a modal <dialog> it is drawn into the
dialog instead, since nothing in the body reaches the top layer. While a phone's drawer is
drawn, a label of what lies under it goes under it too (drawers.ts). Where this is used the
native `title` goes: two tooltips for one button is one too many. For the name of an
icon-only button on the page (the sidebar's chat and ×); over a video, VideoControls'
ControlTip is the one that reads on the picture.

`sides` lists the sides to try in order instead, lined up with the start of the children: the first one with room is
taken. Inside an element with `data-tip-clip` such a tooltip is hidden while its children are scrolled out of it.
`alone` is for tooltips that lie close together: showing one hides the last one, and Escape hides it wherever the
focus is.

## `frontend/src/shared-components/ThreadPreviewCard.tsx`

`export function ThreadPreviewCard`: The preview of a thread or a post on hover and keyboard focus, on `Tooltip`: the title, a quoted line in grey
if there is one (two lines at most), and the start of the text (`OpText`, five lines at most). `most` is the number of characters the text was
cut at by whoever gave it. `place` is `below` (under the children, else right or left of them) or `beside` (right of them, else over or under).
The words are drawn as text, take no clicks, and are only made while the card is shown. Without any words there is no card, nor while `off`.

## `frontend/src/shared-components/Turnstile.tsx`

`export const turnstileConfigAtom`: What the api said, `undefined` until it answered. A blip reads as off.

`export function useTurnstileOn`: Whether the widget is drawn, so a form waits for its token. False until the api answered.

`export function useTurnstile`: A form's side of it: the widget to draw, the token to send (undefined while off), whether the
submit may go (always, while off), and `spent` to call after each submit.

## `frontend/src/shared-components/TypeToConfirm.tsx`

`export function TypeToConfirm`: ConfirmDialog for the worst of them (deleting a group): the yes stays off until two random
words are typed back. The words are new on every open and cannot be copied or pasted, so
the yes takes reading them. Mounted = asked, portalled onto the page like ConfirmDialog: a
modal inside a modal closes the outer one with it.

## `frontend/src/shared-components/PhoneTabs.tsx`

The tabs of settings and of a group's manage dialog on a phone, one look for both; nothing in it scrolls sideways.
`PhoneHead` is the 52px header: the title on the list, or back, the open tab's name and the x, which stays in one place.
The name is a plain heading, not a button; it takes the focus when a tab opens from the list.
`PhoneTabList` is the page of rows and `PhoneRail` the column of icons beside an open tab: the two ways to change tabs.
`danger` adds delete group at the bottom of both. The phone's back goes from a tab to the list, then closes the dialog;
a tab opened straight from elsewhere (edit profile, the gear on notifications) closes with one back.

## `frontend/src/shared-components/UserModal.tsx`

`export function UserModal`: The user modal: who you are and how this browser shows things, the way discord does its
settings. A rail of tabs down the left (the account: profile, groups, security,
notifications; this browser: appearance, chat, voice, sidebar, advanced; a phone has no advanced,
`tabsFor`), the open one's pane on the right. A phone (under 768px) opens on a list of the tabs, and a tab picked
there leaves its icons as a 52px rail beside the pane (`PhoneTabs.tsx`). Mounted by the Shell; it renders nothing until `openUserModal`, and the page
behind follows every change at once, so the layout and theme cards are their own preview.
A native <dialog>: the browser keeps focus in it, closes it on escape and hands focus back
to what opened it; a click on the backdrop closes it too.

## `frontend/src/shared-components/UserPanel.tsx`

`export function UserPanel`: A column beside every page (left, or the right from settings). Collapsed it is only as wide as
the pictures, and the page uses the rest: the search box as its icon, then friends and the groups you are in, a line between them, in the order settings put
them (Friends.tsx), you at the bottom. Hover or keyboard focus widens it (focus a window gives back after a mouse press does not: the last press is remembered, because a browser can call that focus `:focus-visible` too)
over the page (the page does not move, and neither do the pictures): the box, and beside
each picture the name, how they are, unfollow, chat for a friend, and your actions. Logged
in: your account name and a ✓, and under it the badge you picked (`#you-badge`, your primary group's), none if you picked none. Not logged in: a name box (localstorage,
used in chat) that reads as plain text until you point at it, with
sign up and log in under it. Nobody has to. At the far end of your row, boxed icons: a phone's bell, the gear, and log out. The picture, and a login's name, are the way to
your own page, `/profile/<you>`: your status, your about page, your links as everyone sees them (the links are written there too); the
gear is the way to the user modal (profile, groups,
security, notifications; appearance, chat, voice, sidebar, advanced). The friend chat window opens
from a friend's chat button on their row (Friends.tsx).
The ids are the ones the tests key on; `data-open` says which state the panel is in.

## `frontend/src/shared-components/VideoControls.tsx`

`export const CHIP`: A control over the video.

`export const CHIP_BUTTON`: A chip that is itself the button: blue stroke and blue glyph on hover, like every button on the site, over solid black.

`export function ControlTip`: The hover name of an icon-only control. `group/control relative` is the control it hangs off.

`export function IconButton`: A 32px square chip with a glyph in it.

## `frontend/src/shared-components/VisibilityToggle.tsx`

`export function VisibilityToggle`: Public or private, as one on/off switch (`role="switch"`, `aria-checked` on for private,
the id is the second of `ids`). A 104x34 track (112x40 on phone) with the word inside it opposite the knob: a green knob
with a globe and a light track for public, a lock on a light knob and a dark track for private. The track and knob take
`rounded-control`, so they follow block, soft and bubble. The knob slides in 150ms; the press is the 0.97 scale. The
make-a-group dialog and the room's manage dialog (listing) use it.

## `frontend/src/shared-components/VoiceLevel.tsx`

`export function useHeardUid`: `name`'s user id while you and they are in the same voice channel of the room on the page (and they are not you): the one whose level you can set. Else null.

`export function useHeardLevel`: `uid`'s level as you keep it (voice-atoms.ts `voiceHeardAtom`).

`export function HeardMutedMark`: The mark on a voice channel's row for someone you muted for yourself: nobody else hears a difference.

`export function VoiceLevel`: Your own level for `name`, someone in your voice channel: mute them for yourself, and their
volume from 0 to 200% (100 as they come), the percent beside it. Only what you hear: it is
applied to their line on the call as it moves (voice-atoms.ts `applyHeard`) and kept in this
browser by their id, so a rejoin and a reload keep it. At the foot of their hover card
(PersonCard.tsx `below`) and in a phone's profile sheet. `pin`: the card's hold, so it stays
while the slider is dragged.

## `frontend/src/shared-components/input.ts`

`export const INPUT`: A box to type in, everywhere: 30px tall (16px text on a snug line, 3px above and below), on the
page colour so it stands off a pane. A phone keeps the 16px text (globals.css): ios zooms in on
a smaller box when it takes focus. Add width extras with cn(INPUT, 'min-w-0 flex-1').

`export const INPUT_BUTTON`: A button in a row beside an INPUT (search, send, join): the same 30px, so the row stays flush.

## `frontend/src/shared-components/Collapsible.tsx`

`export const ICON_BUTTON`: A small icon-only button in a panel's header or row: a square that gets the blue stroke on hover.

## `frontend/src/shared-components/reaction-list.ts`

Reactions (docs/chat.md "reactions"): the emoji a line may wear, and what the pages do with the
frames that change them. The api allows these and no others, in this order (api/src/reactions.rs
`EMOJIS`; a test there reads this list), so the picker never offers one it would refuse. A
reaction may also be a group's custom emote, by its id (emotes.ts `isEmoteId`), for a reactor
in that group; the picker offers the login's own (Reactions.tsx).

`export const EMOJIS`: The picker's grid, the first `QUICK` of them its quick row.

`export const EMOJI_NAMES`: Each emoji's name: its button's label and tooltip, and the words a chip's reader hears.

`export const QUICK`: How many of `EMOJIS` stand in the picker's quick row.

`export const MAX_KINDS`: Different emoji on one line, at most (reactions.rs `MAX_KINDS`): the picker says so past it.

`export interface Reaction`: One emoji on a line: how many put it there, and the first of them by name (25 at most, reactions.rs `NAMES_SHOWN`), in the order they came.

`export function reactionsOf`: A line's reactions as the wire had them: only well-formed ones.

`export function applyReaction`: `who` put `emoji` on a line, or took it off (`on`): the line's reactions after it. Said twice, the
second is no change (a reaction between a history and its socket's first frame comes in both). A
name past the first 25 is not in `who`; its count still moves. `me` is the login reading: their
own change sets the reaction's `me`, and their own twice is known by it even past the 25.

`export function whoReacted`: Who put `r` there, in words, for its chip's tooltip: `you, bob and 3 others reacted with 🔥`.
You first when you are one, then the names in the order they came, then how many past those.
`glyph` is how the reaction reads: the emoji, or a custom emote's `:name:`.

`export function reacted`: Whether `me` is among those who put `r` there: the api's word for it, or their name among the shown.

## `frontend/src/shared-components/user-modal/AdvancedTab.tsx`

`export function AdvancedTab`: The rest of this browser's settings: the ones for looking under the hood. The messages
inspector (docs/status.md): the frames this browser gets, in the browser. A shared worker's
socket does not show in a tab's devtools, and a phone has no devtools.

## `frontend/src/shared-components/user-modal/AppearanceTab.tsx`

`export function AppearanceTab`: The theme: a preset, or colours of their own. Picking applies and keeps at once, so the page
behind is the preview; the derivation keeps the text readable whatever the picks, and dark
is one click away. And the size: how big the whole page is, in five steps. Kept in this
browser, like the layout.

## `frontend/src/shared-components/user-modal/ChatTab.tsx`

`export function ChatTab`: This browser's settings for the chat: the shape of the lines in
every chat (a group channel's, a friend's), what a click on somebody in a chat or
in a group's roster does, whether a link asks before it opens, whether a video link gets a
player. The chat behind the modal
follows every change at once, so the cards are their own preview.

## `frontend/src/shared-components/user-modal/GroupsTab.tsx`

`export function GroupsTab`: Groups: the ones I am in, as home's squares. A click makes one my primary (my name then wears
its badge alone), a second click unsets it. On a desktop a hovered or focused square has an x
to leave; a phone leaves from the group's page. Joining, making, deleting and the public or
private switch are the groups pages' (MakeGroupDialog.tsx, ServerRoom.tsx). Every change says hello to the open chat again, so the badges follow at once.

## `frontend/src/shared-components/user-modal/NotificationsTab.tsx`

`export function NotificationsTab`: Which kinds go in the inbox (docs/notifications.md): four switches, kept with the account
through the api, so every device agrees. The bell at the top right of every page is the
inbox itself; this tab is only what is put in it. Nobody sees the pointer to an account.
A switch stays disabled until this login's settings have been applied, so a click cannot
save the default. A channel is muted one at a time on the room page; the switch here is
every group's channels at once.

## `frontend/src/shared-components/user-modal/ProfileTab.tsx`

`export function ProfileTab`: Who I am, as others see it: the picture, the name, the status. For a login the name is the
account's and fixed; for a guest it is the nick, kept in this browser, and changing it is
becoming somebody else (the old name keeps its status and picture). Everything saves under the
name I am now, through the api's one rule: a free name is anyone's, a claimed one its login's.
The links are not here: they are edited on my own `/profile/<name>`, where they show
(SocialsEditor.tsx).

## `frontend/src/shared-components/user-modal/SecurityTab.tsx`

`export function SecurityTab`: The account. Nobody has to have one; with one the name is yours. Logged out: log in or sign
up, right here (the /login and /signup pages are the same form with a place to go after).
Logged in: a new password (or a first one, for an account made with a provider), the linked
Google / Discord logins (which make the account verified), and the ways out. No email reset
yet: the words say so. The tab starts anew when the account changes (`accountAtom`), so nothing
typed or told is left for the next account; an own rename keeps it.

## `frontend/src/shared-components/user-modal/PasswordRow.tsx`

`export function PasswordRow`: The password box on a phone: one 50px row, and the bottom sheet it opens. The sheet is one
form with a page each for current, new, again and done, slid sideways, and never changes height.
The pages off screen stay real inputs (hidden from readers and out of the tab order, not `inert`),
so a password manager can still fill new and again together. A wrong current password goes back to
the first page; any other failure stays where it is, ready to press again. It does not close while
it saves until `useWindowHold` lets go; an answer after that shows on the row or in a notice.
When the row is gone too (the phone was turned, settings were closed) the notice waits in
`passwordStatusAtom`: the tab clears it when it goes, not when it comes, so the next open shows it.
It is for the account that asked (`passwordTeller`) and goes with it.

A save whose answer is lost may have gone through (`askPassword`, auth-atoms.ts, the desktop form
too). It asks once, with the new password as the current one: a yes is the done page. No answer to
that either is only remembered as "unsure", never the password itself, until the new field is typed
in again, and the next "wrong password" asks once more. A right password clears the login counter,
so the question costs a try only when nothing was saved, two at most for one lost answer.

## `frontend/src/shared-components/user-modal/SidebarTab.tsx`

`export function SidebarTab`: This browser's settings for the column beside every page (Friends.tsx, docs/follows.md):
which side it sits on, and which of its lists it shows in what order. The column behind the
modal follows every change at once, so the cards are their own preview.

## `frontend/src/shared-components/user-modal/VoiceTab.tsx`

`export function VoiceTab`: The devices a call uses: the mic it talks with, the speakers it plays through, and the camera
it shows (voice-video.ts); then what is done to the mic (isolation, echo cancellation, auto
gain) and how it opens (voice activity's gate, or push to talk). Everything applies at once,
to a call that is on too, and keeps in this browser (voice-atoms.ts). The mic's level shows
live while the tab is open: the tab holds the one mic a call would use (the call's own while
in one), and lets go of it when it shuts.

## `frontend/src/shared-components/user-modal/parts.tsx`

`export const SECTION_TITLE`: The small label every block starts with.

`export const FIELDSET`: A block of a tab that is one set of choices: a fieldset, its legend the small title. The legend
floats, so it no longer sits on the rule `divide-y` draws above the block and cut a gap in it.

`export const BUTTON`: The buttons in a pane: a size down from the page's.

`export function Checkbox`: A square to tick: the theme's box, blue when on.

`export function Section`: One block of a pane. The parent is `divide-y divide-primaryStroke`, which draws the rule between blocks.

`export function Info`: An ⓘ that says the rest of what a title means, on hover and focus.

`export function Block`: One block of a settings tab: the small title, an ⓘ for the rest, the controls. The parent is `divide-y divide-primaryStroke`.

`export function Field`: A label over a control, a hint under it. The control carries `id`, and `aria-describedby={`${id}-hint`}` when there is a hint.

`export function PasswordInput`: A password box with an eye inside to show or hide it. The security tab's and the profile tab's.

`export function Status`: What the last action did, read aloud. Always rendered: a live region announces only text that arrives after it exists.

`export function OptionCard`: A radio as a card: the chosen one has the blue stroke (no shadow) and says so in words too.
`relative`, so the sr-only radio (position absolute) is placed inside the card. Without it the
input's containing block is the pane wrapper outside the scrolling tabpanel: a card low in the
pane puts its 1px input past the dialog's bottom edge, and the click that focuses it scrolls
the overflow-hidden dialog down to it, taking the rail and the pane out of view.

## `frontend/src/shared-components/ChatPanel.tsx`

`export function ChatImages`: The pictures on a line, under the words. One is drawn as it is, at most five lines tall. Two
sit side by side. More make two rows, the first with the odd one out, and the pictures of a
row share its width, cropped to fill their cells: three are two over one across the whole row,
five are three over two, eight are four over four. A click on any puts it over the whole page
(`PictureView`).
A direct message's pictures are drawn by the same (FriendChat.tsx), and so are a pinned line's in
a group channel's pins list (ServerRoom.tsx), `small` there: rows 4rem tall, one picture at most
5rem, to sit in the narrow list.

## `frontend/src/shared-components/ChatVideoPlayer.tsx`

`export function ChatVideoPlayer`: The video on a line (docs/chat.md "videos"): the browser's own player, its poster the frame the
sender's page grabbed, no bytes asked for until a press on play (`preload="none"`), never
playing on its own. As tall as a picture is at most, five lines (`max-h-[7.5rem]`), or the
pins list's `small` row. Every chat draws it: a group channel's, a direct message.
One an admin took down (its poster goes with it) says "removed" instead; one this viewer may not
see says so.

## `frontend/src/shared-components/Motion.tsx`

The spinner and the shake for files that may not animate on their own (the board's tests forbid
`animate-` in `compose.tsx`). `BusySpinner` is the loader icon that turns (held still under
reduced motion). `SHAKE` is the class for a wrong field; `shake(el)` replays it on the next wrong
press.

## The phone's friends and chats

Below 768px (mobile.ts) only; desktop keeps the panel, the chat window and the friend manager.

- `lazy-part.tsx`: every part loaded on first use goes through `lazyPart` (a sheet, a window, a tab) or `lazyPage` (a page, inside the shell or outside it), never React's `lazy`. A file that fails is asked for once more; offline the site is not reloaded. A sheet or a page shows the "you're offline" dialog with "try again", a tab or a list shows the same words in its own place, and a `'quiet'` part shows nothing. The `online` event or "try again" loads it with nothing else on the page touched. Safari keeps a file that failed as failed, and also every file that needs it, so `mendPart` fetches the failed ones past the browser's cache and opens the part through its `<part>.again.js`, a small file the build makes for every part (`partDoors` in `vite.config.mts`). `test/offline-press.js` checks it in a browser with connections that really drop. Closing the dialog closes the sheet, or goes back to the page before. A file that is gone after a deploy still reaches the crash page, which reloads once. `PartGate` stands in for `Suspense` around the pages and the friends list: React holds a part back for up to 300ms after its placeholder, so the gate redraws itself when a file arrives while its placeholder is up. A part's `load` asks for its file ahead; one that is here before the first draw is drawn with no placeholder.
- `PhoneAccount.tsx`: the account page, a drawer that slides in from the right and leaves a strip of the page, lightly shaded, at the left (`SwipeDrawer`'s `strip`). The bar's back, a tap on the strip, a swipe, escape and the phone's back close it; it has no x. You, one flat row with three counts (friend requests, unread dms, notifications) and your shield, search, the lists, and notifications, settings and log out at the foot. The columns of that row and of the foot are as wide as their words need, in fixed shares, so the words fit beside the strip at 320 wide and a new count moves no line. The row is 48px at text size 100 and never under 44px; its words are short (`requests`, `dms`), the whole ones are the buttons' names. The shield cell reads `shieldMarkAtom` (`shield-state.ts`) and nothing else: green and filled with `shielded` only while the shield is open on this device, an outline with `shield` when there is none and with `locked` when this device is locked. Until that is known the cell is empty in its place, so it never turns from grey to green; an account that can have no shield has the three counts alone. A press opens the security settings over the page. The first two counts open the chat sheet over the page, which stays open under it and takes no focus meanwhile: requests first from one, chats first from the other (`openDmList`), and only until that sheet closes. While the search box is in use everything but the bar, the box and the results is hidden, so the results stay above the keyboard; the bar's back leaves the search, and an empty box that loses focus or its keyboard gives the page back. A list that was scrolled stays where it was when that happens, as far as the page is long enough; a page that fits the screen shows whole. A tapped heading stays under the finger, in or out of a search: the list is given just the height that needs, less of it with every scroll up and none once a chat opens or the page closes. That height is only good for the layout it was measured in. When the phone turns, the window, the keyboard or the text size changes, the list comes back longer or shorter, or a strip comes or goes, it is let go at once and stays gone, so there is never blank to scroll into. It goes only once `--vvh` has the new height of the screen, a frame after the resize event, because a page cut before that ends too high; the heading is then put back as near to where it was tapped as the page allows, on the screen also when the phone is turned. The page remembers where it put itself, so only a scroll by the person changes the place the heading is kept at: a turn that brings the width before the height, or a bar that takes room after it, ends like a turn in one step, and turned back the page is where it was. The one exception is the keyboard that closes because of the tap itself however late a slow phone draws it: the page grows by just what the keyboard gave back, the height is measured again and the heading stays. It moves only to stay whole above the tools, by the smallest amount, and so does a tapped row. The page goes to the top when a search starts, is cleared or is left with the bar's back. Closing the page clears the search here, not in the lazy `PhoneFriends`, so it also works before that code has arrived. Signed out it has sign up and log in instead, and while friend requests wait for the guest a row with their count sits above settings. The row is outside the scrolling part, so a late answer moves nothing, and it steps aside while searching.
- `PhoneFriends.tsx`: the lists on that page: friends and joined groups, in the order and with the folds the sidebar settings keep. A friend's row opens the chat, a request sent is in the chat sheet, not here. At its end is `ChatMark`: a chat bubble, with a small green shield on it when that chat is shielded (`shieldOn` in `dmsAtom`, no ask of its own), after the unread number if there is one. The search results here have the same mark on their chat button (`phone` on `Results`); the computer keeps its plain bubble. Dms with people who are not friends are in the chat sheet.
- `PhoneRows.tsx`: the section, face, words and count those lists share, and `useChats`, the dms newest first.
- `ChatList.tsx`: friend requests, requests sent (`sentRequestsAtom` and the ones to a post, each with cancel) and recent chats, the half-height view of the chat sheet. `openChats` (dm-atoms.ts) opens it with no chat picked, so nothing is marked read. `openFriendManager` on a phone lands here.
- The sheet itself is `MobileSheet` in `FriendChat.tsx`: the list is half height, a chat is full. Dragging up or tapping the handle on the list opens the newest chat; dragging down or tapping the handle on a chat closes the sheet, and so does dragging down on the list. A short drag springs back. Back on the phone goes from a chat picked in the list to the list, and closes a chat opened from anywhere else.
- `app/profile/PhoneProfileBar.tsx`: the profile's bar, 56px in every state at text size 100, and it grows with the text size setting, name and bio included: back, the picture with the status square, the name over the bio and, on your own page, edit, on somebody else's the friend and message icons. There is no bell: a phone's notifications are on the account page. While editing it lends its slots to the about editor; what the editor puts in the last one hangs under the whole bar, the call bar included. The picture is shared with the desktop header (`ProfileHeader.tsx`); your own opens a menu for the picture and the status. When the bio line is cut, the name and bio open the whole bio in a small stacked panel (`app/profile/PhoneBio.tsx`, window id `profile-bio`); a bio that fits is plain text.
- `app/profile/PhoneProfileActions.tsx`: the two icons (`#profile-actions`) at the right of somebody else's bar, 44px each at every text size. The friend icon has a shape for each state of `friend-words.ts`: a plus to add, a filled person with an arrow for a request to accept, a clock for one you sent, a check for friends. A press adds, or asks before unfriending or cancelling. The message icon is only there for a friend. The room is always as wide as both, so the name keeps its cut when an answer arrives or the two become friends; until the state is known it is empty. The phone preview of the about editor (`PhoneProfileSample.tsx`) draws the same room with the plus.
- `app/profile/PhoneProfile.tsx`: the about, right under the bar, or under the words of the phone home. The room around the first block is 12px, the same as at the sides. The loading shapes (`PhoneProfileLoading`, and `ProfileBones` in `app/home/phone-profile-tab.tsx` until the file is there) have the same places, and draw nothing under the bar until it is known whose page it is. There are no tabs: a phone shows nobody else's socials or groups.
