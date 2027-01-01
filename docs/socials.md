# socials

built. where to find them: a `socials` block on their about grid, at `/profile/<name>` (`about.md`) and in the profile popup, which shows the same page (`ProfilePopup.tsx`), on desktop only for somebody else (a phone draws nobody else's links), their links as icons: tiktok, youtube, twitch, kick, discord, instagram, x, threads, bluesky, facebook, snapchat, reddit, github, spotify, soundcloud, patreon, telegram, steam, and a globe for any other site. the owner picks the layout (a row that wraps, or a grid of squares) and the size (small, medium, large), and puts words of their own on a link if the platform's name is not what they want. the profile page has no links section of its own: they show where the owner put a `socials` block. one jsonb column on `users`, written only by the logged-in owner; the api checks every field at the door, the page checks again before it draws. the owner edits them in settings, profile, `links` (`ProfileTab.tsx`): `edit links` (`add links` with none) opens the editor in the list's place; `save links` keeps the draft and closes it, `cancel` drops it. `api/src/profile.rs`, `frontend/src/infra/socials.ts`, `shared-components/Socials.tsx`, `shared-components/SocialsEditor.tsx`, `shared-components/user-modal/ProfileTab.tsx`, `test/socials.js`.

```mermaid
flowchart LR
  editor["/profile/:name, my own page · the editor: rows, the squares, the cards"] -->|"PUT /api/users/:name/socials · the owner's login"| door["clean_socials · http(s) with a host, a kind off the list refused, 20 at most"]
  door -->|"one jsonb, replaced whole"| row[("users.socials")]
  row --> read["GET /api/users/:name/about-blocks · the page's read"]
  read --> page["/profile/:name · cleanSocials again, then anchors: target=_blank, rel=noopener noreferrer nofollow"]
  editor -.->|"a save lands on the page at once"| page
```

## the short answer

**a link list is one document, not a table.** `{ layout, size, links: [{ kind, url, label? }] }` on the row beside `bio`, written whole and read whole. nothing joins to it, nothing counts it, and a link has no identity anyone needs: the twentieth link is a row in an array, not a row in postgres. written only by the owner's login (`auth::may_act_as`: the cookie's account and the name are the same), and a rename carries it along for free (`ids.md`: the row keeps its id, only `name` moves).

**the kind is a label the owner picks, never a check on the host.** a `youtube` link may land on `youtu.be`, a redirector, a linktree; a host list would be maintenance with no gain, since what matters about a link does not depend on which host it is. what is checked is the url, the same way for every kind: absolute, `http` or `https`, a host, no credentials (`https://youtube.com@evil.example/` reads as youtube and lands elsewhere), 500 characters at most, through the whatwg parser (the `url` crate on the api, `new URL` on the page: the same algorithm, so they agree on what parses and how it normalizes). the page then draws the host in a tooltip on a row chip and under the word on a grid square, so a hover says where a `youtube` icon really goes.

**refused, not trimmed.** the bio loses its tail quietly; a link dropped from the middle of a list would be a save the owner cannot see. so a url that is not a link, a kind off the list, a layout or size off its list, more than twenty: 400, with the word for it, and the row untouched. the editor says it first, naming the row (`not saved: link 3 is not a url`), so a 400 is the belt and not the first thing anyone reads.

## the rules

- **the kinds are a closed list**, on both sides: `tiktok youtube twitch kick discord instagram x threads bluesky facebook snapchat reddit github spotify soundcloud patreon telegram steam web`. the api refuses a word it does not know (`bad kind`). the page reads a word *it* does not know as `web` (a newer api, a kind added since this build) so the link still shows, with the globe; the api reads a word *it* does not know off the row the same way (a kind taken off the list), so a row never breaks a profile read. `web` is any other site.
- **a url**: `clean_url` on the api (`profile.rs`), `socialHref` on the page (`socials.ts`). trimmed; the page puts `https://` in front of a bare `youtube.com/@you` before asking; then the parser; `http` or `https` and nothing else (`javascript:`, `data:`, `blob:`, a path, `ftp:` are all `bad url`); a host; no username or password; 500 characters at most before and after. kept as the parser writes it back: the scheme and the host lowercased, a control character percent-encoded (nothing a browser would read differently, and nothing postgres refuses in json).
- **a label** goes through the chat line's cleaning (`clean_text`: no control or invisible characters, no zalgo), folds to one line, and is cut at 40 characters: trimmed, not refused, like the bio. empty is left off the wire, and the page says the kind's word.
- **layout and size** are words from their lists, `row` `grid` and `small` `medium` `large`. left out of the body they are the defaults (`row`, `medium`); given wrong they are refused (`bad layout. one of row, grid`), so a typo in a client is not silently swallowed. the page reads anything off the list as the default.
- **twenty links at most** (`too many links. 20 at most`); `[]` clears. duplicates are allowed, of kind and of url: two youtube channels are both youtube, and a dedupe would be the one place the api saves fewer links than it was sent.
- **the page checks again, whoever wrote the row**: `cleanSocials` on everything the api sends, so a row written by hand with `./scripts/manage.sh --db` cannot put a `javascript:` href on anyone's page. `about.md`'s stance for its css, the same here.
- **every link leaves safely**: an `ExternalLink`, `target="_blank"` with `rel="noopener noreferrer nofollow"` (`ExternalLink.tsx`, `chat.md`), and the leave-site word first while the links setting asks (`spec.md`). `noreferrer` keeps the visitor's `/profile/<name>` url from the destination without a site-wide header; `nofollow` keeps the site from being a link farm. nothing on the page is fetched from anywhere but this origin: the icons ship with the page (remixicon), never a favicon from the service.
- **no rate limit**, the same as the bio: it replaces one column of one row the caller already owns, no row growth, nothing another user receives. a 32 kb body limit, since twenty links with the longest url and label each is under 12 kb.

## the document

```ts
type SocialKind = 'tiktok' | 'youtube' | 'twitch' | 'kick' | 'discord' | 'instagram' | 'x' | 'threads' | 'bluesky' | 'facebook' | 'snapchat' | 'reddit' | 'github' | 'spotify' | 'soundcloud' | 'patreon' | 'telegram' | 'steam' | 'web';
interface SocialLink { kind: SocialKind; url: string; label: string }   // '' for the kind's own word; left off the wire then
interface Socials { layout: 'row' | 'grid'; size: 'small' | 'medium' | 'large'; links: SocialLink[] }
```

the empty document, `{ layout: 'row', size: 'medium', links: [] }`, is what a name with no links has, on the read and in the column's default; never `null`, never a missing field, so no page branches on it.

## database

one column on `users`, `socials jsonb NOT NULL`, with the empty document as its default (`api/migrations/0001-baseline.sql`).

the first jsonb on `users` (`chat_lines.badges` is the precedent). why not a `socials` table: the whole document is read on every profile read and every about page read, and written whole from an editor that holds the whole thing; a table would be a join on the two hottest profile reads to answer a question nobody asks of a link alone. a rename keeps it (the row keeps its id); a free row taken by a rename goes whole, its links with it (`auth.rs` `take_free_row`: a delete, no merge, as for the bio).

## api

| | route | does |
|---|---|---|
| PUT | `/api/users/:name/socials` | body `{ layout?, size?, links: [{ kind, url, label? }] }`, replaced whole. the rules above; the first thing wrong is the answer: 400 `bad url. http or https, 500 characters at most`, `bad kind`, `bad layout. one of row, grid`, `bad size. one of small, medium, large`, `too many links. 20 at most`, `bad json body` for a body of another shape. 401 `not logged in`, 403 `that is not your name`. → `{ name, socials }` as kept (the struct, not the row's json: postgres orders keys its own way, and the three readers must agree byte for byte) |
| GET | `/api/users/:name` | gains `socials`, the document. the profile popup's read |
| GET | `/api/users/:name/about-blocks` | carries `socials`. the page's read, and the editor's seed |

the people, the search, the following list and the chats do not carry it (`follows.rs`, `dms.rs` run their own selects): a link is a thing on the person's page, not a thing beside their face in a list.

## pages

**the page (retired).** `/profile/<name>` used to read `GET /api/users/<name>/about-blocks`, which carries `socials`. under the about page, `#socials` (`Socials.tsx`) with `data-layout` and `data-size` on the box. a `socials` block in the about page draws them there instead and the list is left out, so the links show once. a row: a chip per link, the icon and the word side by side, in a line that wraps, the host in a tooltip. a grid: `repeat(auto-fill, minmax(…))` of squares, the icon over the word over the host. a host that does not fit is cut at its beginning, so its end always shows (`SiteAddress.tsx`, `link-previews.md`). three sizes: the icon at 16, 28 or 40, the chip's padding and type with it. the word is the label, else the kind. no links and no about page: the empty face, `nothing here yet`.

**the editor.** in settings, profile, `links` (`#profile-links` lists them), logged in as that name. `#socials-edit` reads `edit links`, or `add links` with none, and opens `#socials-editor` (`SocialsEditor.tsx`) in the list's place, seeded from the saved links; the draft is the editor's own, so nothing outlives it. top to bottom: the rows (`#socials-list`, a left drag handle that also moves by keyboard, the kind's icon, the url box, the label box, ×), the kinds to add (`#socials-add-<kind>`, `n of 20` under them), the layout cards and the size cards.

**the save model.** one document, one button: `save links` (`#socials-save`, or ctrl/cmd+s while the draft differs) checks every row first (`not saved: link 3 is not a url`, in a notice, the editor stays), reads the newest links, lays what was done in this editor over them, puts the whole document, and closes the editor on the kept one, which the page shows at once; a second press while one is on its way sends the words that are there at that press once the first is answered, and nothing when they are the same; the editor closes after the last one, and a draft changed since the last press stays open. closed and opened again before the answer, settings shows the links that were sent; after a refusal, the saved ones. links that another device added, removed, changed or moved meanwhile stay that way; where both changed the same link, this press wins; with nothing changed here nothing is sent. when the newest links cannot be read, nothing is sent and the notice says `not saved`. more than twenty together: the api's 400, and nothing is lost on either side. between that read and the put, about one round trip (up to 2 seconds more where an api reads profiles from a replica, `fleet.md`), another device can still be overtaken. `frontend-infra.md` has the rules (`socials-merge.ts`). `cancel` (`#socials-cancel`) closes it, asking `discard changes?` first when the draft differs (`ConfirmDialog`), and the next `edit links` starts again from the page.

## cost

no new query: the column rides the profile read and the about page read that already run, one jsonb a row, a few hundred bytes. one `UPDATE` per save, on the owner's own row. the `url` crate was in the lock already (reqwest, redis, sqlx and tower-http pull it): nothing new compiles.

## tests

`test/socials.js`, after `presence` in `./scripts/test.sh`. two signups per run (`soc<run>`, `nos<run>`), a viewer context and an owner context.

1. a name with no links: the empty document on the profile read, not a missing field.
2. the login puts a document: 200, the document as kept (an empty label left off the wire), and the profile read carries it, byte for byte.
3. bad input, 400 each with its word, the kept document untouched.
4. not yours: nobody 401, another login 403 `that is not your name`, neither changed it.
5. a viewer on `/profile/<name>`: no `#socials`, `#socials-edit` or `#about-edit`, the links still in the profile read, and not one request left this origin.
6. the owner: `/profile/<name>` has `#about-edit` and no links section; settings, profile lists `#profile-links` with `data-layout` and `data-size`, the hrefs, `data-kind`, `target="_blank"`, `rel` with all three words, the words.
7. a link out asks first: a click, a cmd/ctrl click and a middle click each open `#leave-site`, and no tab opens.
8. the owner in settings: `edit links` opens the editor on the saved links; a github row, moved up by keyboard, grid and large, `save links`: 200, the editor closes, the list and the profile read both have it.
9. `cancel` asks `discard changes?` and drops the draft: the next `edit links` opens on the saved links.
10. a row that is not a url: not saved, a notice, the editor stays, the document untouched.
11. the owner empties it with `{ links: [] }`: 200, the defaults, and the profile read has no links.

## not this

- **a table of links.** read and written whole, by one editor, on two reads that already run; a link has no identity anyone needs.
- **a handle instead of a url.** `@you` on youtube, `you` on github, a server invite on discord, a profile path on bluesky: every platform's address has a different shape, and the page would be building urls for nineteen services and fixing them when they change. a url is what the owner has in the address bar, and the one thing the api can check the same way for all of them.
- **host checks per kind.** a `youtube` link on `youtu.be` or a linktree is legitimate; a check buys maintenance and no safety. the host beside the word on the page is the honest version.
- **oembed, follower counts, a check that the handle exists.** a request to every service on every page load, from the api or from every viewer. the page is the owner's word.
- **favicons or uploaded icons.** `about.md`'s media rule: nothing on a person's page loads from another origin, and an uploaded icon is a picture pipeline for a 28px square. the kinds ship with the page; `web` is a globe.
- **saving on every change.** twenty rows saved per keystroke would be a `PUT` per arrow press, and the presence revert pattern does not scale to a list. one document, one button, like the status.
- **a form to add a link** (pick a kind, type, press add). the row is the form: a square adds a row with the box focused, and the row's drag handle and × are the only other controls. one less thing.
- **the links in the html card for preview bots.** no og property holds them, the card is replaced the moment react boots, and `escape()` is not a link validator. if a search engine should know them, that is a `schema.org/Person` `sameAs` block in the head: additive, later, not a card placeholder.

## later

- the links on the person card and the sidebar's peek: six more selects and six more json literals (`follows.rs`, `dms.rs`), for a 260px tooltip that is not clickable. when a card wants it.
- the row's own icon as a way to change a kind in place. for now: × and a square.

## open questions

1. **a free name's links.** settled: only the logged-in owner writes them (`auth::may_act_as`), so an anonymous writer cannot put a link on a page.
2. **how many kinds.** nineteen squares is two rows in the editor. (recommendation: as built; a kind is three lines on each side when one is asked for, and the globe covers the rest meanwhile.)
