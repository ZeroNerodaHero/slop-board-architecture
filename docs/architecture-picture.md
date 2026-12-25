# architecture, in pictures

this file is written by `node scripts/architecture.mjs write` from `api/src/architecture.json`, the same file the architecture view on the stats page shows. change that file, not this one. last checked 2026-12-25 at v1423.

the words are in `architecture.md`.

## what runs where

```mermaid
flowchart TB
  subgraph people["people"]
    b0["browsers"]
    b1["desktop app"]
  end
  subgraph front["in front of everything"]
    b2["Cloudflare"]
  end
  subgraph edge["the edge machine"]
    b3["front door"]
    b4["saved answers"]
    b5["page files"]
    b6["certificate maker"]
    b7["calls"]
    b8["preview lock"]
    b9["traffic control"]
    b10["stats page"]
    b11["stats' own door"]
    b12["deploy runner"]
    b13["nightly backup"]
    b14["meter (edge)"]
  end
  subgraph home["the home machine"]
    b17["main server"]
    b18["live line and chat"]
    b19["old live line"]
    b20["database"]
    b21["short memory"]
    b22["file store"]
    b23["admin pages"]
    b24["admin server"]
    b25["blog pages"]
    b26["blog server"]
    b27["beta"]
    b28["alpha"]
    b29["charlie"]
    b30["meter (home)"]
    b31["meter's window"]
    b32["container remote"]
    b33["remote's window"]
    b34["database copy"]
    b35["short memory copy"]
  end
  subgraph between["on both machines"]
    b15["private tunnel"]
    b16["Docker"]
  end
  subgraph outside["outside services"]
    b36["GitHub"]
    b37["OpenAI"]
    b38["Google, Discord, Twitch, Kick"]
    b39["VPN lists"]
    b40["linked websites"]
  end
```

## open the site

```mermaid
flowchart LR
  subgraph people["people"]
    b0["browsers"]
  end
  subgraph front["in front of everything"]
    b2["Cloudflare"]
  end
  subgraph edge["the edge machine"]
    b3["front door"]
    b5["page files"]
    b4["saved answers"]
  end
  subgraph home["the home machine"]
    b17["main server"]
    b20["database"]
    b18["live line and chat"]
  end
  b0 -->|1| b2
  b2 -->|2| b3
  b3 -->|3| b5
  b3 -->|4| b4
  b3 -->|5| b17
  b17 -->|6| b20
  b3 -->|7| b18
```

1. The browser asks Cloudflare for the page.
2. Cloudflare asks our front door for what it has no copy of.
3. The front door sends the page files from its own disk.
4. Signed out: questions go to the saved answers first.
5. Signed in: questions go straight to the main server at home.
6. The main server looks up who you are and what to show.
7. The tab opens its live line, so new things show up by themselves.

## post a picture or video

```mermaid
flowchart LR
  subgraph people["people"]
    b0["browsers"]
  end
  subgraph front["in front of everything"]
    b2["Cloudflare"]
  end
  subgraph edge["the edge machine"]
    b3["front door"]
  end
  subgraph home["the home machine"]
    b17["main server"]
    b22["file store"]
    b20["database"]
    b21["short memory"]
    b18["live line and chat"]
  end
  subgraph outside["outside services"]
    b37["OpenAI"]
  end
  b0 -->|1| b2
  b2 -->|2| b3
  b3 -->|3| b17
  b17 -->|4| b37
  b17 -->|5| b22
  b17 -->|6| b20
  b17 -->|7| b21
  b21 -->|8| b18
  b18 -->|9| b3
```

1. The browser sends each file, then the post.
2. Cloudflare passes them on.
3. The main server gets the file.
4. OpenAI checks it, while picture checks are on.
5. A picture becomes a small WebP. A video becomes one clean file and a still picture. Both go to the file store.
6. The thread is saved. A file nobody posts is deleted after 30 minutes.
7. The main server leaves the news: there is a new thread.
8. Chat reads the news.
9. Everybody looking at the board sees it without a reload.

## send a chat message

```mermaid
flowchart LR
  subgraph people["people"]
    b0["browsers"]
  end
  subgraph front["in front of everything"]
    b2["Cloudflare"]
  end
  subgraph edge["the edge machine"]
    b3["front door"]
  end
  subgraph home["the home machine"]
    b18["live line and chat"]
    b20["database"]
    b21["short memory"]
  end
  b0 -->|1| b2
  b2 -->|2| b3
  b3 -->|3| b18
  b18 -->|4| b20
  b18 -->|5| b21
  b21 -->|6| b18
  b18 -->|7| b3
```

1. The message goes over the line the tab already has open.
2. Cloudflare passes it on.
3. The front door passes it to chat.
4. Chat checks who you are and whether you may talk here.
5. The message goes into the short memory, and is saved for good in the permanent store right after.
6. Every copy of chat reads it back, in the same order.
7. It goes out to everybody in the channel, you too.

## send a direct message

```mermaid
flowchart LR
  subgraph people["people"]
    b0["browsers"]
  end
  subgraph front["in front of everything"]
    b2["Cloudflare"]
  end
  subgraph edge["the edge machine"]
    b3["front door"]
  end
  subgraph home["the home machine"]
    b17["main server"]
    b20["database"]
    b21["short memory"]
    b18["live line and chat"]
  end
  b0 -->|1| b2
  b2 -->|2| b3
  b3 -->|3| b17
  b17 -->|4| b20
  b17 -->|5| b21
  b21 -->|6| b18
  b18 -->|7| b3
```

1. The browser sends the message.
2. Cloudflare passes it on.
3. It goes to the main server, not to chat.
4. The message is saved for good.
5. The main server leaves the news: there is a message.
6. Chat reads the news.
7. It goes to both people, and the bell rings.

## join a voice call

```mermaid
flowchart LR
  subgraph people["people"]
    b0["browsers"]
  end
  subgraph front["in front of everything"]
    b2["Cloudflare"]
  end
  subgraph edge["the edge machine"]
    b3["front door"]
    b7["calls"]
  end
  subgraph home["the home machine"]
    b17["main server"]
    b21["short memory"]
  end
  b0 -->|1| b2
  b2 -->|2| b3
  b3 -->|3| b17
  b17 -->|4| b21
  b3 -->|5| b7
  b7 -->|6| b17
  b7 -->|7| b0
```

1. The browser asks to join.
2. Cloudflare passes it on.
3. The main server checks whether you may join.
4. It writes a one-time ticket, good for 30 seconds.
5. The browser takes the ticket to the call server.
6. The call server asks whether the ticket is real.
7. Sound, camera and screen go straight between you and the call server.

## deploy a new version

```mermaid
flowchart LR
  subgraph edge["the edge machine"]
    b10["stats page"]
    b12["deploy runner"]
    b3["front door"]
  end
  subgraph home["the home machine"]
    b27["beta"]
    b17["main server"]
    b24["admin server"]
  end
  subgraph outside["outside services"]
    b36["GitHub"]
  end
  b36 -->|1| b10
  b10 -->|2| b12
  b12 -->|3| b36
  b12 -->|4| b27
  b10 -->|5| b27
  b12 -->|6| b3
  b12 -->|7| b17
  b10 -->|8| b3
  b12 -->|9| b24
  b12 -->|10| b10
```

1. After a merge, GitHub builds the images and tells stats.
2. Stats orders the new version for beta.
3. The deploy runner fetches it.
4. Beta is swapped to it.
5. Stats watches beta. It has to stay healthy for a minute.
6. Live is next: the new pages go in.
7. Then the main server and chat, one copy at a time.
8. Stats checks live. If it is broken, live goes back to the old version.
9. Admin and the blog go along, only when they changed.
10. Stats goes last, only when it changed.
