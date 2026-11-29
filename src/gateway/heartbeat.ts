import { Clock, Effect, Option, Random } from "effect";

import { GatewayZombieConnection } from "./error";

const make = <E>(shardId: number, send: Effect.Effect<void, E>) => {
  let pendingSince: Option.Option<number> = Option.none();

  const beat = Clock.currentTimeMillis.pipe(
    Effect.tap((now) =>
      Effect.sync(() => {
        pendingSince = Option.orElse(pendingSince, () => Option.some(now));
      }),
    ),
    Effect.andThen(send),
  );

  const ack = Effect.sync(() => {
    pendingSince = Option.none();
  });

  const run = (interval: number) =>
    Effect.gen(function* () {
      yield* Effect.sleep(Math.floor(interval * (yield* Random.next)));

      while (true) {
        const now = yield* Clock.currentTimeMillis;

        if (Option.isSome(pendingSince)) {
          const remaining = pendingSince.value + interval - now;

          if (remaining <= 0) return yield* new GatewayZombieConnection({ shardId });
          yield* Effect.sleep(remaining);
          continue;
        }

        yield* beat;
        yield* Effect.sleep(interval);
      }
    });

  return { beat, ack, run };
};

export const Heartbeat = {
  make,
};
