import {
  DiscordCache,
  DiscordConfig,
  DiscordGateway,
  DiscordRest,
  makeGatewayIntents,
} from "effecord";
import { Effect, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";

const config = DiscordConfig.fromEnv({
  intents: makeGatewayIntents("Guilds", "GuildMessages", "MessageContent"),
});

const rest = DiscordRest.layerConfig;
const gateway = DiscordGateway.layer.pipe(Layer.provideMerge(rest));

const live = DiscordCache.layer().pipe(
  Layer.provideMerge(gateway),
  Layer.provide(Layer.merge(config, FetchHttpClient.layer)),
);

const program = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;
  const cache = yield* DiscordCache;
  const rest = yield* DiscordRest;

  const respond = gateway.handleEvent("MessageCreate", ({ data: message }) =>
    Effect.gen(function* () {
      if (message.author.bot === true || message.content !== "!ping") return;

      const author = Option.getOrElse(
        yield* cache.getUser(message.author.id),
        () => message.author,
      );

      yield* Effect.logInfo(`Received a ping from ${author.username}`);
      yield* rest.messages.create({ channelId: message.channelId, body: { content: "Pong!" } });
    }),
  );

  yield* Effect.raceAllFirst([gateway.awaitFailure, cache.awaitFailure, respond]);
});

const stop = new AbortController();
const shutdown = () => stop.abort();

process.once("SIGINT", shutdown);

process.once("SIGTERM", shutdown);

try {
  await Effect.runPromise(program.pipe(Effect.provide(live)), { signal: stop.signal });
} catch (error) {
  if (!stop.signal.aborted) throw error;
} finally {
  process.off("SIGINT", shutdown);
  process.off("SIGTERM", shutdown);
}
