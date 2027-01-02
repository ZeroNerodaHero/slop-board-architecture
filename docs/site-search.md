# search of the whole site

one box that finds boards, threads, groups and people, or only the threads of one board. phones have it, on the home and on a
board (`frontend/src/app/search/phone-search.tsx`), and a computer has it left of the bell on `/board`
(`frontend/src/app/search/desk-search.tsx`). both share the state (`search-state.ts`), the field
(`search-field.tsx`) and what is asked (`search-lists.tsx`, `infra/site-search.ts`). a phone draws `SearchResults.tsx`, a computer
`desk-results.tsx`. on a computer a board, its archive and the thread list beside a thread search in place, in the list the page
already has (`frontend/src/app/board/board-search.ts`, see "a board on a computer"). it never finds replies: the search inside
a thread does.

## the route

`GET /api/search/all?q=` (`api/src/site_search.rs`), for everybody, signed in or not:

```json
{
  "boards":  { "items": [{ "slug", "title", "hue" }], "more": false },
  "threads": { "items": [{ "board", "hue", "slug", "subject", "archived", "at", "line", "excerpt", "no", "text", "thumb", "video", "replies", "images", "lastPostAt" }], "more": false },
  "replies": { "items": [], "more": false },
  "groups":  { "items": [{ "name", "slug", "title", "tag", "color", "icon", "mine", "members", "line" }], "more": false },
  "people":  { "items": [{ "name", "verified", "oauth_verified", "avatar", "following", "added_you" }], "more": false }
}
```

- 20 threads and 5 of each other kind at most. `more` says there is at least one more. for groups and people
  `total` is there with it and counts all of them, a private group left out.
- `following` says you added the person, `added_you` that they added you: both are friends, one is a request. signed out both are false.
- `members` is how many are in the group.
- `replies` is always empty. it is there for pages from before 2026-12-25, which read it, and nothing looks replies up.
- `line` is the piece of the text around the first found word, 200 letters at most. a thread found by its title has
  `line: null`.
- `excerpt` is the start of the thread's first post that the board's list has too, 140 letters at most.
  it is never shown: the page checks it for hidden words. an archived thread has `excerpt: null`, because the archive
  checks the title only.
- `text` is the first 300 letters of the first post, `thumb` its picture and `video` whether that is the still of a video, as on
  the board's list. `no` is the number of the first post.
- `replies`, `images` and `lastPostAt` are the numbers on the thread's card on its board.
- 64 letters and 6 words at most, the rest is cut. without one word of two letters the answer is empty.
- never cached, because your own groups are in it.
- 180 searches a minute per ip (429), and 1.5 seconds for all the queries of one search (503 `search took too long`).

### one board

`GET /api/search/all?q=&board=tech&before=` gives the same answer with only `threads` in it: the threads of that board, open and
archived, that have every word in the title or in the first post, newest first.

- 20 at most. `before=<no of the last one>` gives the next ones.
- `archived=true` leaves the open threads out and goes in the order of the archive, newest archived first (`archived_at`, then `id`).
  `next` is there while there is more, and `cursor=<next>` gives the next ones. a page from before the cursor sends `before=` here
  too, and goes on behind that thread in the same order. a cursor that cannot be read is a 400.
- `archivedAt` says when a thread was archived, and is null for an open one.
- a board that is not there, was taken down or is hidden by the login (`board_filter_boards`) gives the same empty answer as
  words that are nowhere, so the answer does not tell which it is.
- the letters, the words, the time limit and the 180 a minute are the same, and both searches count together.

## what is found

- every word has to be there, in any order. a word of three letters or more counts anywhere, a word of one or two
  letters only at the start of a word. `%`, `_` and `\` are plain letters.
- **boards**: the slug and the name.
- **threads**: a title that starts with the words, then a title that has them, then the text of the first post. newer
  before older. archived threads count and say so.
- **groups**: name, address, title, tag, badge and about text, the fields the groups page looks at. a title that starts
  with the words first, then name, title or tag, then the rest.
- **people**: the same query as `GET /api/search` (`follows.md`), from two letters on.

## what is not

- replies.
- a removed thread: its row is gone.
- anything on a board that was taken down.
- a private group or one with nsfw content, except your own groups, as on the groups page.
- private messages, group chats, anonymous chats and news.
- who wrote a thread, named or not.

threads of a board with nsfw on are found like any other. a flagged picture comes with its blurred cover
(`thumbCover`) and is never asked for by the results. there is no way to block a person, so there is no rule for it here. hidden words are kept
in the page, so the page leaves out the threads a board leaves out.

## speed

`0012-search-indexes.sql` adds trigram indexes on the title of a thread, the text of first posts and the words of a group. its
index on the text of replies is not read any more. the group index is on one expression, and the query has to use the very same one
(`GROUP_WORDS`). boards have no index: there are a few dozen rows. postgres picks per search between the trigram
index (a rare word) and walking back from the newest post (a common one), so the queries are never kept as prepared
statements with a plan for any word.

the search of one board asks for the first 21 by title and the first 21 by text on their own and joins them, so each half can
use its index or walk back from the newest post. measured on 60,000 threads (29,000 on one board) and 720,000 replies: at most
12 ms for any word and board, where the search of the whole site took up to 25 ms with replies and 24 ms without.

## the page

- `useSiteSearch` (`frontend/src/infra/site-search.ts`) asks 200 ms after the last letter. each answer is stored under its
  words, so a late one never replaces a newer one, and the last answer stays on screen until the next is there.
- the found words are marked by `foundPieces` (`frontend/src/utils/found-words.ts`), with the server's rule for short words.
- people come after the first thread, groups after the third and boards after the fifth, or after the last thread when there are
  fewer (`between` of `ThreadCards`, `FoundStrips.tsx`). they have no headings: a person is a round face with the friend state under
  it, a group a tile with its picture framed in its colour, its `#tag` and its members, a board a `/slug/` pill. a check on the
  picture says you are in the group.
- each kind is a strip that swipes sideways. its first 16px at the left take no sideways swipe, so the browser's swipe back works.
  `+3` at the end says how many the answer left out, and leads nowhere.
- one person or group alone is a box as wide as the page. without any thread several are plain rows.
- the button under a face is beside the link, not in it: `add friend`, `request sent` (takes it back), `accept`, and `friend` is no
  button (`SMALL_FRIEND_WORDS`, `useFriendship`). its box stays the same. the stored answers are changed with it (`markFoundPerson`).
  a second tap within half a second of the last one does nothing (`follows.md`).
  a group alone has `join`. a visitor gets the log in for both.
- a thread is a card (`ThreadCards.tsx`): the
  first is as wide as the page, the next two are a pair, the rest are small in two columns. with an even number the last one is
  wide too, and one alone is taller. while a board search has more to load, an even list keeps its last thread back, so a
  card never changes its size when the next ones come.
- every picture has its box before it loads. without a picture, or when it does not load, the box shows the text of the first
  post. the text on a card is checked for hidden words too.
- a card says where the word is: in the title, or in the line of the text, which starts closer to the word on a small card.
- answers are dropped when the account changes, and the phone home's search starts empty for each account
  (`onAccountLeft`). a new name for the same account and a visitor who logs in keep the words.

## the chip

the field can hold one board as a chip (`chip` of `SearchBox`), and then only that board is searched.

- on a phone a board page and its archive open the search with their board in it. the phone home and `/board` open it empty, and a board's name between
  slashes and a space (`/tech/ `) becomes the chip (`namedBoard`), there and on a phone board. on a computer the board of a board page is not a chip that can go:
  see "a board on a computer".
- the x takes it out, and so does backspace before the first letter. the words stay, the field keeps the focus, and the same words
  are asked for the whole site at once. closing and opening brings the board's chip back.
- with a chip the field holds an invisible letter (`GUARD`) before the words, because a phone keyboard may send no key for a
  backspace in an empty field. deleting it is what takes the chip out. the caret is kept behind it, and it is never part of the
  words.
- a chip is only drawn for a board of the board list that the login does not hide. without one the whole site is searched.
- with nothing typed it is "your threads", with and without a chip, so on a phone board the last threads of every board are there. on a
  phone, a board whose visitor has been on no thread yet keeps its own list under the chip (see "your threads").
- a card has no board name while there is a chip. the next 20 threads come near the end of the list. when they do not load, a
  button in the same row asks again.
- each page keeps its own search (`searchesAtom`, by place: the home, a board, an archive) while a thread is open, with the
  chip, the words, the loaded rows and the scroll place.

## your threads

with nothing to search yet, the open search shows the last 10 threads this person was on, from all boards, as the same cards as
found threads. each card has the name of its board, also under the chip of a board.

- the rule is `recentOf` in `frontend/src/infra/my-threads.ts`: the opened threads, the newest visit first and each once. opening
  one puts it first and the 11th falls out. threads only posted in fill the places that are free, below the opened ones and the
  newest own post first, so a new browser is not empty and an answer never moves the opened ones.
- `useRecentThreads` (`SearchResults.tsx`) leaves out hidden words and hidden boards before it counts to 10.
- on a phone board and its archive the threads lie over the board's list, which stays as it is under them. with no thread to show
  the board's own list stays and can be used. an answer that finds some within 300 ms still puts them there, a later one waits for
  the next press on search or the next time the words are deleted, so the list never goes away under a finger.

- `GET /api/me/threads?opened=tech/one,random/two` (`api/src/my_threads.rs`) answers
  `{ "posted": [thread], "opened": [thread] }`, a thread being `board`, `hue`, `slug`, `subject`, `archived`, `excerpt`,
  `no`, `text`, `thumb`, `video`, `replies`, `images`, `lastPostAt` and `at`. it is `private, no-store`, 180 a minute per ip.
- `posted` is for the login only: 20 threads at most, by its newest own post, found in its newest 1000 posts. it asks by
  `poster_hash`, which `board_posts_poster_idx` has, so there is no index on `author_id`. signed out it is empty, and no
  other answer says who posted.
- `opened` says which of the asked threads (20 at most) are still there. `at` is null: the time is on the device.
- a thread of a board that was taken down, a board or thread the login hides, and a deleted thread are in neither. hidden
  words are checked in the page, as for the results.
- the page keeps the last 10 opened threads and the last `posted` answer under `threads:mine:<account id or guest>`
  (`frontend/src/infra/my-threads.ts`). every account's list goes when it is sure that nobody is signed in
  (`onNobody` in `auth-atoms.ts`: a log out here or in another tab, a session that ended, also when the page opens later), another login
  drops every other one, and a visitor who logs in keeps what they opened. an api that does not answer drops nothing.
- the kept rows show at once. an answer within 300 ms, before a touch, may still put a posted thread in its place; a later one
  leaves the rows on screen in their order and adds the new ones below, and it waits while a finger is on the list. the next
  opening sorts all.
- opening a thread from the list and coming back finds the search open with the same list at the same place.
- the home on a computer shows the same threads as small pictures (`frontend-app.md`, "recent threads on the computer home").
- with favorites (`frontend-app.md`, "favorite threads"), the 4 last starred stand above them as two rows of small cards, under
  "favorites" and "recent". hidden words and boards count there too, and a late answer never pushes the rows on screen down.

## all boards on a computer

`DeskSearch` is the `search` of `PageFrame` on `/board`: 300px wide, and under 1200px it shrinks to 176px before the title is cut.

- while the search is on, the results (`DeskPage`, `desk-results.tsx`) take the place of the list of boards, under a short title
  (`recent threads`, `12 threads`, `20+ threads`). nothing hangs over the page and the header stays where it is.
- the results are loaded when somebody first focuses the field. they are a board's own cards (`CatalogTile`) in a board's own grid
  (`CATALOG_GRID`). a card has its board's name when the results can be from several boards, `archive` for an archived thread, and
  the found line in place of the first words.
- they show threads only. the boards, groups and people of the same answer are left out.
- a click, a letter or arrow down opens it, tab alone does not. with nothing typed it has "your threads" of all boards, also while
  there is a chip. with none the page stays.
- a typed `/tech/` makes a chip that can be taken away.
- the first answer leaves what is on the screen until it is there, and a later one the answer before it.
- escape clears the words, then closes. the x in the field closes at once. with nothing typed a click outside the field and the cards
  closes too, with words it does not. it is a click and not a press down, so a tap never lands on what comes back under it.
- arrow down goes from the field to the first card, the arrows go through the grid, and up from the first row is the field again
  (`search-keys.ts`). the number of threads is told (`role="status"`).
- each entry of the browser's history keeps its own search (`desk:<key>` in `searchesAtom`, the last 20), so back from a thread shows
  the same results at the same place.
- the list's scroll place is kept with the search of the history entry (`under` in `keptAt`), so closing puts the list back also
  after a result and back. while the field has the focus on `/board`, the page has no `scroll-padding-top`: with it the browser
  takes the caret in the sticky header for hidden and scrolls the list a bit for every letter.

## a board on a computer

a board and its archive have the same field at the same place (`BoardField`), with the board's name as a plain label. under 1200px
it shrinks to 212px, so a long name and the search still fit. the filter button and the + are left of it. a press on it does nothing
but put the cursor there. words take the threads that do not match out of the list. the order, the view, the cards and everything
else on the page stay.

- the words are kept per board and per archive (`useBoardQuery`), so an opened thread and back shows the same words, the same
  threads and the same place. leaving the board or the account forgets them.
- `useBoardCards` narrows the list in memory with every letter. every word has to be in the title or anywhere in the first post,
  whatever its length, so one more letter only takes threads away. found words are marked. when the word is not in the
  start of the text that a card shows, the card shows the line with the word (`lineOf`).
- the list of a board has the whole first post of each thread (`opText`), so nothing is asked and `no threads found` shows at once. only a
  thread that came in live is cut (280 letters, `FEED_CHARS`) until the list is read again. while there is one, the server is
  asked too, and `no threads found` waits for it.
- the archive is loaded in pages. a search in it narrows the loaded ones at once and asks for the others with `archived=true`, 20
  at a time as the end comes near. they come in the order of the archive (`archivedAt`), so a later page goes below the ones before it. one letter alone only looks at the loaded ones.
- a thread that only the server found (deep in an archived first post, or in a live one that was cut) is in the list only while
  the answer is for the very words in the field (`foundCards`). an answer for other words shows only what the page finds itself.
- 100 threads are drawn, and 100 more as the end comes near (`useDrawnCards`). a search counts from 100 again.
- the threads of the board that were drawn stay in the page while a search hides them (`hidden`), so clearing the words draws no picture again.
- every letter filters the whole list at once, and the first paint has all the cards that fit in the window (`usePainted`). cards below that had to be built, and the marks on them, follow in the next frame. clearing the words is one step, so the scroll place is right at once.
  the scroll place from before the search comes back with them.
- with words the list starts under the banner, or stays where it is when the banner is in sight. the scrollbar stays or stays away as it was, so
  nothing moves sideways.
- escape or the x clears the words. the arrows go through the found cards as above.

the header of an open thread has no search. the thread list beside it has one in its top row (`SideSearch`): the search button is left of
the hidden words button, and pressed it becomes a field from the left edge up to that button, which does not move. it holds the
words of the board, so a thread opened from a search has the list as it was on the board. the open thread always stays in the list.
escape clears, then closes. the x closes. an empty field closes with a press elsewhere. in a window under 1024px there is no
list beside a thread, and the search is on the board.

## the bar

`useSearchTurn` (`frontend/src/shared-components/search-turn.ts`) moves the round button into the bar and back, for every
header that uses `PhoneSearchButton` and `PhoneSearchRow`: `PhoneBar` runs it by itself, the phone home on its own header.
the field is at its final place from the first frame, so the focus and the keyboard come from the tap. what grows is a
`clip-path`, measured once from where the button stands. things marked `data-search-away` fade out and `data-search-comes`
fade in, and the words and the chip (`data-search-words`) once the glass has passed them. 200 ms to open, 150 ms to close, from wherever it is when pressed again, and nothing moves with reduced motion.
