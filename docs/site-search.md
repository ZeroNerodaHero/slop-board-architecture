# search of the whole site

one box that finds boards, threads, replies, groups and people. today only the phone home has it
(`frontend/src/app/home/phone-search.tsx`); the results list is its own part
(`frontend/src/app/search/SearchResults.tsx`), so a desktop box can use it later.

## the route

`GET /api/search/all?q=` (`api/src/site_search.rs`), for everybody, signed in or not:

```json
{
  "boards":  { "items": [{ "slug", "title", "hue" }], "more": false },
  "threads": { "items": [{ "board", "hue", "slug", "subject", "archived", "at", "line", "excerpt" }], "more": false },
  "replies": { "items": [{ "board", "hue", "slug", "subject", "archived", "id", "at", "line", "excerpt" }], "more": true },
  "groups":  { "items": [{ "name", "slug", "title", "tag", "color", "icon", "mine", "line" }], "more": false },
  "people":  { "items": [{ "name", "verified", "oauth_verified", "avatar", "following" }], "more": false }
}
```

- 5 of each kind at most. `more` says there is at least one more.
- `line` is the piece of the text around the first found word, 200 letters at most. a thread found by its title has
  `line: null`.
- `excerpt` is the start of the thread's first post that the board's list has too, 140 letters at most, also on a reply.
  it is never shown: the page checks it for hidden words. an archived thread has `excerpt: null`, because the archive
  checks the title only.
- 64 letters and 6 words at most, the rest is cut. without one word of two letters the answer is empty.
- never cached, because your own groups are in it.
- 180 searches a minute per ip (429), and 1.5 seconds for all the queries of one search (503 `search took too long`).

## what is found

- every word has to be there, in any order. a word of three letters or more counts anywhere, a word of one or two
  letters only at the start of a word. `%`, `_` and `\` are plain letters.
- **boards**: the slug and the name.
- **threads**: a title that starts with the words, then a title that has them, then the text of the first post. newer
  before older. archived threads count and say so.
- **replies**: the text, newest first.
- **groups**: name, address, title, tag, badge and about text, the fields the groups page looks at. a title that starts
  with the words first, then name, title or tag, then the rest.
- **people**: the same query as `GET /api/search` (`follows.md`), from two letters on.

## what is not

- a removed post or thread: its row is gone.
- anything on a board that was taken down.
- a private group or one with nsfw content, except your own groups, as on the groups page.
- private messages, group chats, anonymous chats and news.
- who wrote a thread or a reply, named or not.

the site has no nsfw boards and no way to block a person, so there is no rule for them here. hidden words are kept
in the page, so the page leaves out the threads a board leaves out with their replies, and replies whose line has such a
word.

## speed

`0012-search-indexes.sql` adds trigram indexes on the title of a thread, the text of first posts, the text of replies and
the words of a group. the group index is on one expression, and the query has to use the very same one
(`GROUP_WORDS`). boards have no index: there are a few dozen rows. postgres picks per search between the trigram
index (a rare word) and walking back from the newest post (a common one), so the queries are never kept as prepared
statements with a plan for any word.

## the page

- `useSiteSearch` (`frontend/src/infra/site-search.ts`) asks 200 ms after the last letter. each answer is stored under its
  words, so a late one never replaces a newer one, and the last answer stays on screen until the next is there.
- the found words are marked by `foundPieces` (`frontend/src/utils/found-words.ts`), with the server's rule for short words.
- answers are dropped when the account changes, and the phone home's search starts empty for each account
  (`onAccountLeft`). a new name for the same account and a visitor who logs in keep the words.
