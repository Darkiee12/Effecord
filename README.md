# effecord

Effecord is an Effect v4 client for the Discord bot API. It provides a typed REST client,
scoped Gateway connections, and an optional cache maintained by Gateway events.

**Work in progress.** The public API is subject to change.

## Run the examples

Install dependencies with `bun install`, then set `DISCORD_TOKEN` in your environment to a Discord
bot token. `DiscordConfig.fromEnv()` loads the token as an Effect `Redacted` value.

- Run `bun run examples/get-current-user.ts` to verify the authenticated user. Pass a channel ID
  as the first argument to send a greeting to that channel. [REST example](./examples/get-current-user.ts)
- Run `bun run examples/ping-bot.ts` to reply to `!ping` in a guild channel. The bot needs permission
  to send messages and the privileged Message Content intent enabled in the Discord Developer Portal.
  [Gateway and cache example](./examples/ping-bot.ts), [Discord Gateway intents](https://docs.discord.com/developers/events/gateway#gateway-intents)

## Compose the services

Use `DiscordRest.layerConfig` on its own for REST operations. Endpoints are grouped under
`gateway`, `users`, `channels`, `guilds`, and `messages` — pass uploads as `files` to
`rest.messages.create` and an optional audit log `reason` to `rest.messages.delete`.

```ts
import {
  DiscordCache,
  DiscordConfig,
  DiscordGateway,
  DiscordRest,
  makeGatewayIntents,
} from "effecord";
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

const config = DiscordConfig.fromEnv({
  intents: makeGatewayIntents("Guilds", "GuildMessages", "MessageContent"),
});
const gateway = DiscordGateway.layer.pipe(Layer.provideMerge(DiscordRest.layerConfig));
const stack = DiscordCache.layer({ maxMessagesPerChannel: 25 }).pipe(Layer.provideMerge(gateway));
const live = stack.pipe(Layer.provide(Layer.merge(config, FetchHttpClient.layer)));
```

Use `gateway` in place of `stack` when your program only needs REST and Gateway.
Provide `live` to your program with `Effect.provide`. When the scope closes, it releases
the sockets, shard fibers, and cache subscription. The ping bot closes its scope on `SIGINT` or
`SIGTERM`.

## Gateway and cache behavior

- The Gateway uses JSON frames and the shard count recommended by Discord. Use a half-open
  `shardRange: { start, end }` to run a subset of shards and set `shardCount` to override the total.
  The service starts shard groups in order and coordinates Identify pacing and session allowances within its process.
  Coordinate Identify across processes when splitting one bot across multiple shard ranges.
- Use `fromEvent("MessageCreate")` or `handleEvent("MessageCreate", handler)` for typed dispatches.
  `awaitFailure` exposes fatal shard errors. Event handlers receive live events from the time they
  subscribe. Slow subscriptions drop the oldest unread events. The indexed `dispatches` stream
  includes the shard ID and replays up to 1,024 dispatches for cache initialization and gap detection.
- `DiscordCache.layer()` opts in to the memory cache. Message and presence caching are off by
  default. Configure `maxMessagesPerChannel` for bounded message storage, `cachePresences` for
  presences, or `ttlMillis` for expiration. The cache clears its state when it detects a dispatch
  gap, then applies events as they arrive. Use `cache.readThrough` for guild, channel, and user
  lookups backed by REST, or supply custom drivers with `DiscordCache.layerWithDrivers()`.
