import { DiscordConfig, DiscordRest } from "effecord";
import { ChannelId } from "effecord/model";
import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient } from "effect/http";

const live = DiscordRest.layerConfig.pipe(
  Layer.provide(Layer.merge(DiscordConfig.fromEnv(), FetchHttpClient.layer)),
);

const program = Effect.gen(function* () {
  const rest = yield* DiscordRest;
  const user = yield* rest.users.getCurrent;
  yield* Effect.logInfo(`Authenticated as ${user.username} (${user.id})`);

  const channel = process.argv[2];

  if (channel !== undefined) {
    const channelId = yield* Schema.decodeEffect(ChannelId)(channel);
    yield* rest.messages.create({ channelId, body: { content: `Hello from ${user.username}` } });
  }
});

await Effect.runPromise(program.pipe(Effect.provide(live)));
