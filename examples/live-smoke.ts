import { Console, Duration, Effect, Layer, Option, Redacted, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { DiscordClient, DiscordGateway, DiscordRest, makeGatewayIntents } from "effecord";

const runSmoke = (token: Redacted.Redacted<string>) => {
  const live = DiscordClient.layer({
    token,
    intents: makeGatewayIntents("Guilds"),
    compression: "zlib-stream",
  }).pipe(Layer.provide(FetchHttpClient.layer));

  return Effect.scoped(
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      const gateway = yield* DiscordGateway;

      const me = yield* rest.users.getCurrent;
      yield* Console.log(`REST authenticated as ${me.username} (${me.id})`);

      yield* gateway.shardChanges(0).pipe(
        Stream.takeUntil((snapshot) => snapshot.status === "Ready"),
        Stream.runDrain,
      );

      const snapshot = yield* gateway.shardStatus(0);

      const latencyLabel = Option.match(snapshot.latency, {
        onNone: () => "pending",
        onSome: (duration) => `${Duration.toMillis(duration)}ms`,
      });

      yield* Console.log(
        `Gateway Ready: shard=${snapshot.shardId} status=${snapshot.status} latency=${latencyLabel}`,
      );
    }).pipe(Effect.timeout("15 seconds")),
  ).pipe(Effect.provide(live));
};

const tokenOption = Option.fromUndefinedOr(Bun.env.DISCORD_TOKEN).pipe(
  Option.filter((value) => value.trim().length > 0),
  Option.map((value) => Redacted.make(value)),
);

const program = Option.match(tokenOption, {
  onNone: () => Console.log("Skipping live smoke test: DISCORD_TOKEN is not set."),
  onSome: (token) => runSmoke(token),
});

await Effect.runPromise(program);
