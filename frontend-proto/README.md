# boards frontend proto

A standalone preview of nodentity as an anonymous board site. It does not write to production.

## run

```sh
cd frontend-proto
npm install
npm run dev
```

The dev server binds **port 63891** with `strictPort`. `npm start` is the same command. `npm run build` typechecks and builds. `npm run preview` serves the build on the same port.

## real reads

`GET` and `HEAD` under `/api` are proxied to `https://nodentity.xyz`. The preview uses those reads for trending groups, explore, a group, its messages and members, a person, and about blocks.

Any other method is refused by the dev server and by the page itself, before it can leave the machine. Sockets are not opened. Follows, joins, posts, and messages stay in the browser.

If a read needs a login or fails, that part of the page uses mock data. In dev, **mock off / mock on** forces every read onto the mock path.

## mocked

Boards, threads, posts, the live home feed, anon ids, tripcodes, anon requests, anon chats, news, diary, notifications, and direct messages.

The home feed adds a post on a timer. **Pause**, or hover the list, holds new posts in a counter and releases them together.

## contracts

One module per future endpoint lives in `src/contracts/`. Each file names the method and path and exports the typed call the page uses. The in-memory store is `src/mocks/world.ts`, seeded from `src/mocks/seed.ts`. Swap a contract function for a `GET` or a local write when the backend exists. Do not point those writes at production.

## routes

`/live` and `/active` go home. `/watch/:name` and `/about-me/:name` go to `/profile/:name`. `/profile/ghost-mira-4k2x` is the erased-name mock.
