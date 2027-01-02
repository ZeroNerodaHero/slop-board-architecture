# link previews

A chat line (a group channel, a DM) whose text has an `http(s)` link gets a preview card under it: the site's name, the page's title (a link to the page), up to four lines of its description, and its picture. Only the first link of a line counts. A link the chat already plays inline (`ChatEmbeds`: youtube, vimeo, twitch, streamable, tiktok, a `.mp4`/`.webm`/`.mov` file) gets no card, only a picture for its player's tile ("a video's picture" below).

## how a card is made

1. The line is said as before (`chat::accept`, `dms::send`). Nothing waits on the page.
2. If the sayer is logged in and the line's first link passes the url guard (`unfurl::wanted`), a job goes on the redis list `unfurl:jobs` (`LPUSH`, kept to 1000, an hour's ttl). The chat service has no s3 and no moderation, so it only queues.
3. The api runs the worker (`unfurl::spawn_worker`, started in `main`): `BRPOP` on its own redis connection, four jobs at once, 30 s each at most, a job older than two minutes is dropped.
4. The page: redis cache `unfurl:page:<sha256 of the url>` (24 h; a miss or a failure is cached as `-` for 1 h). On a cache miss the sayer's `rl:unfurl:<id>` counts, 20 a minute; over it the line gets no card. Then `ssrf::fetch` and `og::parse`.
   A post on reddit (`/r/<name>/comments/<id>`, `/user/` or `/u/` too, `/comments/<id>`, and the short link `redd.it/<id>`) or on x (`/<name>/status/<id>`, twitter.com as well) is read from the site's public oembed address instead (`oembed.rs`: `www.reddit.com/oembed`, `publish.x.com/oembed`; no key, same guard and user agent), because reddit refuses the page itself with a 403 and x answers a page without words. It gives the title or the words, the author and the site, and no picture. The two forms without a subreddit are asked as `/r/all/comments/<id>/`, which reddit answers with the right post, and `redd.it` itself is never fetched. If it fails, reddit's page is tried as for any link; `redd.it` and x get no card.
   A wikipedia article (`https://<lang>.wikipedia.org/wiki/<Title>`, or the `<lang>.m.` host; not `Special:`, `Talk:`, `File:` and the other namespaces, not `/w/index.php`) is read from the Wikimedia REST summary instead (`wiki::summary_url`: `https://<lang>.wikipedia.org/api/rest_v1/page/summary/<Title>`, through the same guard, caps and user agent): the title (`displaytitle` stripped of tags, else `title`), the lead `extract` as the description, `thumbnail.source` (else `originalimage.source`) as the picture, and `Wikipedia` as the site. If that fails the page itself is read as for any other link.
5. The picture (`og:image`, else `og:image:url`/`og:image:secure_url`, else `twitter:image`): fetched through the same guard (png, jpeg, webp or gif, 4 MB at most, refused past that), decoded with size limits, shrunk to 864 px on its long side, re-encoded as a still jpeg (or a lossless webp when it is see-through) of 256 KB at most, and stored with `chat_images::store`: the chat picture path, so it is the same s3 key scheme, the same `chat_images` row and the same moderation (`moderate::check`, counted on the sayer). A picture flagged nsfw or graphic, or unchecked while checks are on, is discarded and the card goes without one. It is marked posted to the line's place, so it is seen by exactly who sees the line (`/api/chat-images/<id>`). It is cached per place, a group's channel each on its own, so a channel kept to roles never lends its copy to an open one: `unfurl:img:<place>:<sha256 of the picture url>`. A cached picture that was closed since (`posted_channel` is no longer the channel's key: its line was deleted or its card hidden, `chat.md`) goes on no new card: it is fetched again, counted on the sayer's 20 a minute, and kept as a new picture, while the old one stays closed. One a moderator took down is not fetched again.
6. The card is stored and sent live:
   - a room line: a row in `chat_embeds (channel, line_id, embed, hidden)`, then an entry `emb=<id>, e=<json>` on the room's `chatr:<room>` stream, which the chat reader turns into an `embed` frame (`{ type: "embed", id, embed }`, with `channel` on a group socket and `topic` on rt).
   - a DM: `dms.embed`, then a `dm_embed` fact to both (`{ type: "dm_embed", id, from, to, embed }`).
   The newest lines live in the redis stream and `chat_lines` is written a moment later, so a room line's card sits beside it in its own table, as reactions do (`chat_reactions`); every place that hands out lines with reactions hands out their cards too (`unfurl::with_embeds`: pages, history, search, the fill after a reconnect, pins).

## a video's picture

A line whose first link the chat plays (`og::poster`) goes on the same queue, and its card holds the picture and nothing else. For youtube the picture is `i.ytimg.com/vi/<id>/hqdefault.jpg`, since a watch page's tags sit past the 512 KB read here; for vimeo, twitch, streamable and tiktok it is the page's `og:image`. The picture goes through steps 4 to 6 like any other: the sayer's 20 a minute, the guard, the shrinking and the moderation. `ChatEmbeds` shows it before the press. With no picture nothing is stored and the tile stays plain; twitch videos and clips and tiktok give none in their pages today. A video file, and a page on those sites that is not a video, get nothing.

A sealed line never gets one: the page does not ask `/api/shield/unfurl` about a video link, dailymotion's included, and the api answers 204 for one the chat plays.

All text in a card is plain text: entities decoded, tags stripped, control and invisible characters out, white space collapsed, the title cut at 200 characters, the description at 500, the site at 80. `color` is the page's `theme-color` when it is `#rgb` or `#rrggbb`.

## cards in threads

A board post, the first of a thread or a comment, gets the same card from the same worker code (`board_cards.rs`). Each of the first 16 different links of a post gets its own, in a row of its own in `board_post_cards (post_id, part, card, image_id, hidden)`. A link that appears twice counts once, also when only the part after `#` differs. A link to a video file takes one of the 16 places and gets nothing. Past 16 a link is only its words. `part` is one of:

- `card`: the first link of the post that has no player. Links are the plain addresses in the text, as the page draws them: `post_links.rs` is the rust side of `postLinks` in `post-format.ts`, and both are checked against `frontend/tests/post-link-cases.json`.
- `still`: the first video link (`og::poster`, "a video's picture" above): its picture, and its title where the site gives it cheaply. Youtube is asked at its public oembed address (`oembed::of_a_video`, cached like a page), the other sites have the title on the page that is read for the picture anyway.
- `link:<hash>`: every other link, a video as `still`, any other page as `card`. The hash is the first 32 hex letters of the sha256 of the address, so the row stays with its link.

`card` and `still` are the first of their kind in the whole post, as they were when they were the only two, so a card past the 16th link is still made. An older page and an older api know only those two. The table is the same on purpose: an older api that deletes a post, sweeps (`board_cards::sweep`) or asks if a picture is in use looks at all rows of a post whatever their `part`, so it takes these pictures along and never lets one go too early. It answers a row it does not know as a field `link:<hash>` of the post, which no page reads.

1. The post is stored and told as before. Then a job `{ post, at }` goes on the redis list `unfurl:post-jobs`, 300 at most. It names the post and nobody. The api that takes it reads the links from the post itself.
2. The worker does two board jobs at once, beside the chat's four, so a busy board takes no place from chat.
3. The page cache, the guard, the shrinking and the moderation are the chat's. The picture is checked as `board_card`, which names nobody, and one that is sexual, graphic, known as bad, or not checked while checks are on is left out: a card then stays without it, a still is not kept.
4. A job takes one turn: 4 links side by side, `card` and `still` first, then the others in their order. Each is stored and told as soon as it is ready, so a slow site holds no other link back. When links are left the post goes to the end of the list for its next turn, with its own 30 seconds, and other posts come in between. 16 links are 4 turns.
5. A card goes out on the thread's own topic as `{ type: "board_post_card", board, slug, postId, part, at, url, card }`. `part` is `card`, `still` or `link`, `url` the address of the link, `at` its place among the different links of the post, from 0 (null for a `card` past the 16th link). `card: null` means hidden.

A thread page answers `card` and `still` on the post as before, and `links`, all that is there in the order of the post:

```json
"links": [
  { "at": 0, "url": "https://youtu.be/…", "title": "…", "image": { "id": "…", "width": 480, "height": 360 } },
  { "at": 2, "url": "https://news.example.com/…", "site": "…", "title": "…", "description": "…", "image": { }, "color": "#rrggbb" },
  { "at": 3, "url": "https://…", "hidden": true }
]
```

A link that gave nothing, or whose card is not there yet, is left out and its `at` stays free, so a page can put a late one in its place. `card` and `still` are in `links` too.

Limits, all a minute: 20 posts with a link per address (`rl:unfurl:board:ip:<address>`), 20 parts per poster (`rl:unfurl:board:who:<poster hash>`), 60 for all boards together (`rl:unfurl:boards`). Those two count `card` and `still`. The other links have a count of their own, 20 per poster (`rl:unfurl:board:more:<poster hash>`) and 60 for all boards (`rl:unfurl:boards:more`), so a post of 16 links costs everybody's minute 2 parts at most, and fits in its poster's minute. Over one of the last four the post keeps what it has and may be tried again a minute later, for what it misses.

Older posts: when somebody opens a thread (the view the page sends, never the read itself), up to 3 posts that miss one of their links and were not tried in the last day are queued, once in 10 seconds per thread, the oldest first. The posts are not changed.

`unfurl:post-links:<id>` is the mark that a post was tried (`unfurl:post:<id>` is the one of versions that made only `card` and `still`, so a post they tried gets its other links when its thread is next opened). `unfurl:post-links-none:<id>` holds the links that gave nothing, for a day, so a second turn or a second try asks only for the others, and never for a link that has its row. While its job waits and runs the mark lasts 5 minutes, set anew for each turn, longer than a job can live (2 minutes in the list, 30 seconds of work), so two apis never read the same link side by side. Once every link is stored or gave none, the mark lasts a day, so a page that gives nothing is asked once a day at most. A site that is still being read after 25 seconds counts as one that gave none. A job that is lost on the way (the database refused, the 30 seconds passed, the api stopped) leaves the short mark, and the post is tried again when its thread is next opened after that. `unfurl:post-asked:<id>` counts those tries: the fourth within a day sets the long mark at once, so a page that stops the api each time is not read every 5 minutes.

An api that was told to stop takes no new job from either list. They wait for another api, or for the next one.

The picture is public as long as its post is there. Deleting a post takes its rows and pictures along in one step and marks them `media_removed`. The table has no foreign key, so a version of the api that does not know it can still delete a post, and every api takes off what such a delete left every 10 minutes (`board_cards::sweep`), without the lease of the chat pictures' sweep, which an older version may hold. An older version also skips the event and never reads the list `unfurl:post-jobs`. Closed threads stay in the archive with their pictures and cards. A moderator who takes a picture down leaves the card without it.

`POST /api/boards/{board}/threads/{thread}/posts/{id}/card/hide`: who may delete a post, a site admin. It hides `card`. `POST .../posts/{id}/links/hide` with `{ "url": "…" }` hides the card of that link only, `card` and `still` too; an address that is not in the post is a 404. It is a path of its own, so an older api refuses it instead of hiding another card. The row stays as `hidden` without its card, so a late job brings nothing back. The other links stay. `GET .../mine` says in `hidesCards` if the page shows the `×`.

## sites without a card

Reddit's subreddit and user pages, x profiles, and the new york times refuse or say nothing to a plain fetch that names itself. They get no card, here and in chat.

The links of reddit's share button (`reddit.com/r/<name>/s/<code>`) get none either. The code says nothing about the post, reddit answers it with a 403 and no address to our user agent, and its oembed does not take it (400; both seen on 2026-12-31). So the worker does not ask at all (`oembed::says_nothing`).

## hiding a card

- `POST /api/groups/{group}/channels/{channel}/messages/{id}/embed/hide`: whoever may delete the line (`group_mod::removable`).
- `POST /api/dm/{name}/embed/hide` with `{ id }`: only the line's sender.

A hidden card is kept as `hidden` (a room line) or `embed_hidden` (a DM), so a late worker never puts it back, and the same `embed`/`dm_embed` frame goes out with `embed: null`.

## the url guard (`ssrf.rs`)

- `http` and `https` only, port 80 or 443 (written or not), no user or password, 2048 characters at most.
- the host is read after `url` parses it, so `2130706433`, `0x7f000001`, `0177.0.0.1` and `127.1` are all `127.0.0.1`. An ip host must be public. A name must have a dot and must not be `localhost` or end in `.localhost`, `.local`, `.internal`, `.intranet`, `.lan`, `.home.arpa` or `.localdomain`.
- the client resolves names itself (`Pinned`, a reqwest dns resolver) and refuses the name if any address it got is not public: v4 `0/8`, `10/8`, `100.64/10`, `127/8`, `169.254/16`, `172.16/12`, `192.0.0/24`, `192.0.2/24`, `192.31.196/24`, `192.52.193/24`, `192.88.99/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/3` (multicast, reserved, broadcast); v6 anything outside `2000::/3`, plus `2001::/23`, `2001:db8::/32`, `3fff::/20`; `::ffff:a.b.c.d`, `::a.b.c.d`, `64:ff9b::/96` and `2002::/16` are judged by the v4 inside. reqwest connects only to the addresses that resolver handed back, so a name cannot change between the check and the connect.
- no proxy, no cookies, no automatic redirects: at most three are followed by hand, each new url going through the whole guard again.
- 5 s for the whole fetch, 2 s to connect, `User-Agent: slop-unfurl/1.0 (+https://nodentity.xyz)`. A page must be `text/html` or `application/xhtml+xml` and is read up to 512 KB, then reading stops.

## turning it off

`UNFURL=off` (or `0`, `false`, `no`) on the api stops the worker, and on the chat service stops the queueing. It is on when unset. The api needs a route out to the internet and working dns; nothing else.

## the card in the app

`LinkEmbed` (`shared-components/LinkEmbed.tsx`) sits under the line's pictures, video, voice message and players in every chat: a group's (`ChatPanel`'s `ChatRow`), a DM (`FriendChat`'s `DmRow`, the phone's too) and a group's pins list (no hide button there). Its text is text nodes only. The title is an `ExternalLink`, so the leave-site word covers it. The picture is lazy and sits in a box with the stored width and height as its aspect ratio (320 px tall at most), so nothing moves when it loads; a picture that fails is dropped and the card stays. The card is 27rem wide at most and the whole width on a phone; in a bubble it loses its own border and fill and takes the bubble's width. A `color` is a 2px left edge. A card with neither title nor description, a link the chat plays inline, or the `show embeds` setting off draws nothing. The address at the bottom right always shows its end, the part that says which site it is: one that does not fit is cut at its beginning, with the dots on the left. It gets its room first, and the chip with the page's own name shrinks to its globe and a few letters before the address is cut. `SiteAddress.tsx` draws it, here and in the link tiles (`socials.md`), with CSS only: an address too wide for its line wraps onto a second line, which is not seen, and the first line then shows the dots and a copy of its end. The copy is no text of the page, so what is copied or read aloud is the address once. The line is as high as it is written in `em`, and at least `1lh`: `1lh` follows a browser's minimum font size and a reader's own line height, the `em` holds for Safari's text zoom and for browsers without the `lh` unit.

On a card without a picture the words leave room for the `×`, only where there is one. The `×` (a boxed button, tooltip `hide embed`) shows for the line's sayer and for whoever may remove the line: `ChatPanel`'s `embedMod` (a group passes it when `lineModItems` has `delete`). It hides at once and puts the card back with the api's words if the api says no.

`infra/link-embed.ts` reads a card off the wire (`linkEmbedOf`, through `fromWire` and the DM `lineOf`) and finds a line's first link (`firstLink`); `tests/link-embed.test.ts` covers both.

Hooks for a browser test: the card is `[data-link-embed]` (its value is the host), inside the line's `[data-id="<line id>"]`; then `[data-embed-site]`, `a[data-embed-title]`, `[data-embed-description]`, `[data-embed-image] img`, and `button[data-embed-hide][aria-label="hide embed"]`. In the pins list it is inside `[data-pin-embed="<line id>"]`.
