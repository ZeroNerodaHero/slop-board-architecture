# architecture

this file is written by `node scripts/architecture.mjs write` from `api/src/architecture.json`, the same file the architecture view on the stats page shows. change that file, not this one. last checked 2026-12-25 at v1423.

what runs, where, and what breaks without it. the pictures are in `architecture-picture.md`.

## copies of the site

- **live**: The site everybody uses. It gets a version once beta has been healthy on it for a minute. Calls are only updated by hand.
- **beta**: Gets every new version by itself, as soon as it is built.
- **alpha**: Changed by hand from the deploys tab.
- **charlie**: Changed by hand from the deploys tab.

## people

### browsers

Everybody with the site open. A tab loads the pages, then keeps one line open for live updates. A call opens a second one.

- when it is down: Only that person is affected.
- used by: everything
- talks to: Cloudflare (every visit)

### desktop app

A window for Mac and Windows that opens the live site itself, so it changes with every deploy. Only the window around it needs its own release.

- when it is down: The site still works in a browser.
- used by: everything, in its own window
- talks to: Cloudflare (every visit), GitHub (app updates)

## in front of everything

### Cloudflare

Every visit to the site, the stats page, the admin site and the blog goes through it first. It keeps copies of page files close to people, and its human check guards sign up, log in and posting without an account.

- when it is down: Nobody can open the site. If only the human check is down, sign up, log in and posting without an account are refused.
- used by: everything, sign up, log in, posting without an account
- talks to: front door (visits it can't answer itself)

## the edge machine

Rented, in a data center. Everybody connects to this one.

### front door

in the code: `frontend`

The first program on our side (Caddy). It hands out the page files and sends every other request to the right program. If no main server answers, it shows the maintenance page.

- when it is down: The whole site is down, with stats, admin, the blog and the previews.
- used by: everything
- talks to: page files (page files), certificate maker (certificate), saved answers (public questions, signed out), main server (questions, signed in), live line and chat (the live line), old live line (old live line), calls (joining a call), meter (edge) (numbers for stats), stats page (the stats page), admin pages (the admin site), blog pages (the blog), preview lock (may this person see a preview?), beta (the beta copy), alpha (the alpha copy), charlie (the charlie copy)

### saved answers

in the code: `cache`

Keeps public answers for a few seconds, up to five minutes, so signed-out visitors don't each ask the main server. It can hand out an older copy while the home machine is away.

- when it is down: Signed-out visitors can't load boards, groups or profiles. Signed-in people don't go through it.
- used by: boards, groups, profiles, link cards in other apps
- talks to: front door (questions it has no answer to)

### page files

in the code: `pages`

The built website: its code, styles and icons. It copies the files for the front door and stops, so stopped is normal.

- when it is down: The files already copied keep working. A new version of the pages would not arrive.
- used by: every page

### certificate maker

in the code: `certs`

Makes the certificate that encrypts traffic between Cloudflare and the front door, then stops. Stopped is normal.

- when it is down: Nothing, until the certificate has to be made again.
- used by: every page

### calls

in the code: `voice`

Takes the sound, camera and screen of each person in a call and copies them to the others. It doesn't record or change them.

- when it is down: Calls drop and nobody can join one. The rest of the site works.
- used by: group voice channels, calls in direct messages
- talks to: browsers (sound, camera and screen), main server (may this person join?)

### preview lock

in the code: `slot-gate`

Asks for a GitHub sign-in before anyone can open the beta, alpha or charlie copy. Only the people on the admin list get in.

- when it is down: Nobody can open a preview. Live keeps working.
- used by: beta, alpha, charlie
- talks to: short memory (preview sign-ins)

### traffic control

in the code: `fleet`

Checks every 2 seconds which copies of the main server and chat are healthy, and tells the front door where to send people. In a deploy it takes one copy out at a time. It also turns the maintenance page on and off.

- when it is down: The site keeps running on the last known routes, but a broken copy is no longer taken out and deploys stop.
- used by: deploys, the maintenance page, the fleet control page
- talks to: front door (where to send people), main server (are you healthy?), live line and chat (are you healthy?), old live line (are you healthy?), container remote (start, stop, restart), database (who may use it, what was done)

### stats page

in the code: `monitor`

This site. It checks every machine every 15 seconds, collects numbers and page errors, and decides when beta, live and itself move to a new version. It also shows the time of the last good backup.

- when it is down: You can't see what is going on, and new versions stop going out by themselves. The site keeps working.
- used by: stats, deploys
- talks to: front door (is the site up?), traffic control (which machines are there?), beta (is beta healthy?), admin server (who may use the mod tab?), GitHub (is there a new version?), deploy runner (put this version there), nightly backup (when was the last good one?)

### stats' own door

in the code: `monitor-caddy`. a spare, not part of the normal setup

A second way in to the stats page that doesn't use the front door. It only runs when it is given a port of its own.

- when it is down: The stats page is still there through the front door.
- used by: stats

### deploy runner

Does the deploys. Stats tells it which version goes where. It fetches the images and swaps the programs on both machines. It doesn't build anything, GitHub does that.

- when it is down: Nothing new can go out, by itself or by hand from stats. The site keeps working.
- used by: deploys
- talks to: GitHub (fetch the version), beta (swap the version), alpha (swap the version), charlie (swap the version), front door (new pages and routes), saved answers (new settings), traffic control (swap the version), main server (one copy at a time), live line and chat (one copy at a time), old live line (one copy at a time), admin server (build and swap), blog server (build and swap), stats page (swap the stats page), Cloudflare (forget the old pages)

### nightly backup

Every night it copies the databases, the uploaded files and the admin log from the home machine to the edge machine, and keeps 14 days. The settings and passwords, the short memory and the stats history are not in it.

- when it is down: The site keeps working, but there is no new copy to go back to. Stats marks the backup as old after 26 hours.
- used by: getting data back after a loss
- talks to: database (copy everything), file store (copy every file), admin server (copy the admin log)

### meter (edge)

in the code: `agent`

Measures this machine and its programs every 15 seconds: processor, memory, disk, network and speed.

- when it is down: The graphs for the edge machine stop. The site keeps working.
- used by: stats
- talks to: Docker (which programs run?), calls (how fast is it?)

## the home machine

At home. Everything that has to be kept is here.

### main server

in the code: `api`

Does most of the work: accounts, boards, groups, direct messages, notifications, uploads and who may join a call. It also turns videos and pictures into their final files, and makes link previews. More than one copy can run side by side.

- when it is down: If every copy is down, the site shows the maintenance page. If one is down, the others take over.
- used by: boards, groups, direct messages, profiles, uploads, log in, notifications
- talks to: database (reads and saves), short memory (news, limits, who is in a call), file store (uploaded files), calls (kick, mute and count), OpenAI (is this picture allowed?), Google, Discord, Twitch, Kick (sign in with another account), VPN lists (is this a VPN?), linked websites (link previews), Cloudflare (human check, forget this file)

### live line and chat

in the code: `chat`

Holds the one live line each browser keeps open. Chat messages, new posts, notifications and who is online all arrive through it. It also takes in group chat messages.

- when it is down: Nothing updates by itself and nobody can send in group chat. Pages still load, and a reload shows what is new.
- used by: group chat, direct messages arriving, new posts on boards, who is online, the bell
- talks to: VPN lists (is this a VPN?), short memory (messages and news), database (who is this, may they talk?)

### old live line

in the code: `events`

The live line pages used before chat took it over. The pages of today don't open it.

- when it is down: People on the current pages notice nothing.
- used by: nothing on the current pages
- talks to: short memory (news), database (who is this?)

### database

in the code: `database`

The permanent store (Postgres): accounts, logins, boards and posts, groups, direct messages, notifications and group settings. A second database in it holds the page errors.

- when it is down: The whole site stops working.
- used by: everything

### short memory

in the code: `redis`

A fast store that is never written to disk (Redis). It holds group chat messages, who is online, who is in a call, the limits on how often you can do something, and the news that goes to open pages. On the live site group chat is kept only here: the newest 500 messages of a channel, gone a week after its last one.

- when it is down: Chat, calls and live updates stop. A restart loses the group chat messages. Accounts, posts and direct messages are safe.
- used by: group chat, who is online, calls, live updates, limits

### file store

in the code: `s3`

Holds every uploaded file: pictures, videos, voice clips, PDFs, profile pictures, emotes and the blog's pictures (SeaweedFS).

- when it is down: Pictures and videos don't load and uploads fail. Text still works.
- used by: pictures, videos, profile pictures, emotes, uploads

### admin pages

in the code: `admin-web`

The pages of the admin site. It passes every question on to the admin server.

- when it is down: The admin site doesn't open. The main site keeps working.
- used by: the admin site
- talks to: admin server (every question)

### admin server

in the code: `admin-api`

Finds people and groups, changes how many groups someone may own, manages address bans, board work and the blog, and keeps a log of what was done. It also knows who may use the stats page's mod tab and the previews.

- when it is down: The admin site doesn't work, and nobody new can sign in to a preview.
- used by: the admin site, the mod tab here, preview sign-in
- talks to: database (people, groups, bans), short memory (who is online, sign-ins), main server (board work), blog server (writing posts), calls (people in calls), stats page (who may sign in), GitHub (GitHub sign-in)

### blog pages

in the code: `blog-web`

The pages of the blog.

- when it is down: The blog is down. The main site keeps working.
- used by: the blog
- talks to: blog server (posts and pictures)

### blog server

in the code: `blog-api`

Keeps the blog's posts and pictures. It has its own database and its own space in the file store. Posts are written on the admin site.

- when it is down: The blog has no posts, and none can be written.
- used by: the blog, writing posts on the admin site
- talks to: database (posts), file store (pictures)

### beta

in the code: `beta`

The newest version, a minute or so before live gets it. It uses the same accounts, posts and files as live, so what you do here is real. Only its short memory is its own.

- when it is down: Live is fine, but new versions stop reaching it, because every version has to be healthy here first.
- used by: trying a version before live
- talks to: database (live's own accounts and posts), short memory (its own corner of the short memory), file store (live's own files)

### alpha

in the code: `alpha`

A spare copy to try any version by hand. It uses the same accounts, posts and files as live, so what you do here is real.

- when it is down: Nothing else is affected.
- used by: trying a version by hand
- talks to: database (live's own accounts and posts), short memory (its own corner of the short memory), file store (live's own files)

### charlie

in the code: `charlie`

A second spare copy, the same as alpha.

- when it is down: Nothing else is affected.
- used by: trying a version by hand
- talks to: database (live's own accounts and posts), short memory (its own corner of the short memory), file store (live's own files)

### meter (home)

in the code: `agent`

Measures this machine and its programs every 15 seconds and sends the numbers to stats.

- when it is down: The graphs for the home machine stop. The site keeps working.
- used by: stats
- talks to: meter's window (which programs run?), main server (how fast is it?), live line and chat (how fast is it?), old live line (how fast is it?), stats page (numbers, every 15 seconds)

### meter's window

in the code: `agent-docker`

Lets the meter look at the programs in Docker, without being able to change them.

- when it is down: The meter can't see the programs. The site keeps working.
- used by: stats
- talks to: Docker (which programs run?)

### container remote

in the code: `node-ctl`

Lets the fleet control page start, stop and restart programs on this machine. It also keeps the machine on traffic control's list.

- when it is down: The fleet control page can't change anything here. The site keeps working.
- used by: the fleet control page
- talks to: traffic control (this machine is here), remote's window (start, stop, restart)

### remote's window

in the code: `ctl-docker`

Lets the container remote start and stop programs in Docker, and nothing more.

- when it is down: The container remote can't do anything. The site keeps working.
- used by: the fleet control page
- talks to: Docker (start, stop, restart)

### database copy

in the code: `database-replica`. a spare, not part of the normal setup

A live copy of the database for a second home machine. The home machine's own setup doesn't start it.

- when it is down: Nothing. Profiles are read from the main database instead.
- used by: profiles, on a second machine

### short memory copy

in the code: `redis-replica`. a spare, not part of the normal setup

A live copy of the short memory for a second home machine. No program reads it yet.

- when it is down: Nothing.
- used by: nothing yet

## on both machines

### private tunnel

An encrypted line between the two machines. Everything they say to each other goes through it. The home machine opens it from inside, so the home router lets nobody in.

- when it is down: The edge can't reach the main server, so the site shows the maintenance page.
- used by: everything except the page files

### Docker

The program on both machines that starts all the others and starts them again when they crash.

- when it is down: Programs already running may go on, but nothing can be started, stopped or deployed.
- used by: every program here

## outside services

### GitHub

Keeps the code. Every merge that touches a program makes GitHub build the images, which are the packed programs, and store them. It is also how people sign in to stats, admin and the previews, and where the desktop app gets its updates.

- when it is down: No new versions, and no new sign-ins to stats or the previews. The site keeps working.
- used by: deploys, signing in to stats, admin and previews, desktop app updates
- talks to: stats page (a new version is ready)

### OpenAI

Looks at uploaded pictures, video frames and PDF pages for sexual or violent content. Only used while picture checks are switched on.

- when it is down: While checks are on, uploads are refused until it is back. Text still works.
- used by: uploads, profile pictures, emotes

### Google, Discord, Twitch, Kick

Lets people sign in with an account they already have.

- when it is down: That one button stops working. A name and password still work.
- used by: log in, sign up

### VPN lists

Public lists of VPN and Tor addresses, and a lookup service (proxycheck.io), to tell whether a visitor hides behind one.

- when it is down: People are let through without the check.
- used by: posting without an account, sending messages

### linked websites

Any website somebody links to. The main server opens it once to read its title and picture.

- when it is down: That link shows without a preview.
- used by: link previews
