# chats

two ways a person writes to other people. this file is the map: which chat is which, where it shows up, who may write, and what is kept. the rules of each one live in its own file.

```mermaid
flowchart LR
  person[a person]
  person -->|a room they joined| group["a group's channel<br/>/groups/name/channel · groups.md"]
  person -->|one friend| dm["a direct message<br/>the window by the sidebar · dms.md"]
```

| | a group's channel | a direct message |
|---|---|---|
| what it is | one channel inside a group | one thread between two friends |
| where | `/groups/<name>`, and each channel under it | the window beside the sidebar, on every page |
| who may read | anyone, including the history | the two of them |
| who may write | a login that has joined the group | a login, and only a friend (each follows the other) |
| how a line goes out | one websocket for the whole server, the line naming its channel | `POST`, then the events socket tells both sides |
| kept | the last 500 in redis; older ones in postgres only with `CHAT_PERSIST` | every line, in postgres |
| what is new | nothing counted in the room (the header tells a screen reader how many sockets are in it); the newest line in each channel is a row under each other member's bell, unless they muted the channel | a count per thread, on the sidebar, and a row under the bell |
| the deep file | `groups.md`, and `chat.md` for the socket | `dms.md` |

## a group's channel

built. a group is a server (`groups.md`). it starts with one channel, `general`. a member can add more, 20 at most, and `general` cannot be deleted. each channel is its own chat room: one panel, one redis key shape, one set of limits, the speaker's badges. the room is `server/channel`; a single channel's socket is `wss://<host>/chat/<server>/<channel>`, and the room page opens `wss://<host>/chat/<server>/*`, every channel of the server on one socket, each line tagged with its channel (`chat.md`). the page loads the room and the last 100 lines of every channel once, from the api, and then follows the events socket; changing channels asks nothing of anyone.

the last 500 lines of a channel live in a redis stream, one key per room, gone a week after the last line. with `CHAT_PERSIST` the older ones stay in postgres and the room can be searched and scrolled to one line. off, search says `history is not kept`.

reading a public group is open: a guest, and a login that has not joined, sees the lines, the history, and the pictures, videos, voice messages and link cards in them (`chat.md`, "who sees a picture or a video"). a private group's are for its members (`groups.md`). a line is accepted only from a login that has joined that server; anyone else hears `join the group first` and the line is not kept. a channel that is not there says `no such channel` and the panel stops. the words `before`, `search`, `by` and `around` are not channel names, because those are the history routes.

home shows them under trending groups. the heading opens `/groups`, which searches yours and the public ones and creates from a modal beside the search (`name`, `badge`, a colour, `about`, public or private). the same name can be made twice: four digits tell them apart, and the address is the name plus those digits. on the group, the owner switches public and private under manage. that page is a server: a banner and a picture, a channel list, and a chat of blocks (the face, the name, then the text) with the channel in the header. other channels are `/groups/<name>/<channel>`. adding a channel takes the channels power; who made the channel, or someone with that power, deletes one, after a yes or no. deleting the group asks the same way. the maker is the owner. on the room and on a channel, a person who has not joined is told they can read it, with `join` (or `log in to join`). `/explore` still opens `/groups`.

making the group, joining it, the badge and the colour are the groups api (`POST /api/groups`, `join`, `leave`, `DELETE`). the channels are three more routes on the same groups (`GET /api/explore`, `POST /api/groups/:group/channels`, `DELETE` one).

what a channel is not: a thread. there is no unread count in the room (the bell holds one row a channel for the newest line, read by opening the channel, and a channel can be muted: `notifications.md`), and no friends check. leaving the group stops you writing; the lines stay, and you can still read them.

## a direct message

built. a line from a login to one friend: someone it follows who follows it back. the lines are kept. the window beside the sidebar (`FriendChat.tsx`) is a tab per friend, a grid to pick one, dragged and resized. the sidebar counts what is new on each friend's chat button. the newest line from a friend is also a row under the bell (`notifications.md`); reading the thread reads that row.

a write is `POST /api/dm/:name`. the row is in postgres. redis only carries the fact, and the events socket (`status.md`) pushes the line to every open tab of both people. a thread still reads after an unfollow; a new line is refused until both follows are back. a stranger, yourself, and a name with no account are refused.

there is no websocket per friend. a thread is a few lines an hour, and one socket per browser already knows which login it is. the whole of it is `dms.md`.

## what they share, and what they do not

`chat` is its own container (`api chat` on `:4100`). caddy sends `/chat/*` there. one task per room tails that room's redis stream and pushes to the sockets in it. a direct message never goes through that container: the api writes the table, and `events` (`/events`, one socket per browser, already open on every page) delivers the line.

the cleaning is one function. a channel line and a direct message both go through `chat::clean_text`: trim, control characters and the invisible format characters out, at most two newlines between visible ones, a run of combining marks cut at four, 1 to 500 characters left.

badges (`groups.md`) are a channel thing. a verified line wears the speaker's groups, read once when the socket says hello, kept on the line. a direct message has no badges.

replies are both's (`chat.md` "replies", `dms.md`): every line has the same action bar (react, reply, `more`), a reply carries a quote of the line it answers and draws it over itself, and a click on the quote goes to that line. a room's quote is kept with the line (redis `r`, the row's `reply`); a direct message keeps the id (`reply_to`) and joins the quote as it is read.

reactions are both's too (`chat.md` "reactions", `dms.md`): the same 32 emoji, once per emoji per person, 20 different on a line at most, the same picker from the action bar's smiley and the same chips under the line. a room's go over its socket (`react`, fanned out through the room's `chatr:` stream) and a thread's over http (`PUT /api/dm/:name/react`, a `dm_react` frame); both are rows (`chat_reactions`, `dm_reactions`), read with the lines whenever they go out.

a logout drops the direct-message window. a channel keeps going: the next hello is a nick, or the new login.

## not a chat

- **the bell.** an inbox of the last 30 things (`notifications.md`): a new follower, a friend's line, the newest line in a channel of a group you are in. the line is a copy for the list. the thread is still the direct message, and the room is still the channel.
- **posts.** a plan (`posts.md`). a short post on a feed, not a room and not a thread.
