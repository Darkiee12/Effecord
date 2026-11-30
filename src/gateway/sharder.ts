import { Context, Effect, Layer, Option, PubSub, Schema, Semaphore, Stream } from "effect";

import { DiscordConfig } from "@/config";
import type { GuildId } from "@/model/guild";
import { LargeThreshold, type GatewayCommand, type GatewayEvent } from "@/model/gateway";
import { DiscordRest } from "@/rest/client";
import { GatewayConfigurationError, GatewayDiscoveryError, GatewaySendError } from "./error";
import { IdentifyLimiter } from "./identify-limiter";
import { startShard, type Shard } from "./shard";

type EventTag = GatewayEvent["_tag"];

type EventOf<Tag extends EventTag> = Extract<GatewayEvent, { readonly _tag: Tag }>;

export interface GatewayDispatch {
  readonly index: number;
  readonly shardId: number;
  readonly event: GatewayEvent;
}

const makeEventBus = Effect.gen(function* () {
  const dispatches = yield* PubSub.sliding<GatewayDispatch>({ capacity: 1_024, replay: 1_024 });
  const live = yield* PubSub.sliding<GatewayEvent>(1_024);
  yield* Effect.addFinalizer(() =>
    Effect.all([PubSub.shutdown(dispatches), PubSub.shutdown(live)], { discard: true }),
  );

  const publishLock = yield* Semaphore.make(1);
  let index = 0;

  const publish = (shardId: number, event: GatewayEvent) =>
    publishLock.withPermit(
      Effect.suspend(() => PubSub.publish(dispatches, { index: index++, shardId, event })).pipe(
        Effect.andThen(PubSub.publish(live, event)),
        Effect.asVoid,
        Effect.uninterruptible,
      ),
    );

  const dispatchStream = Stream.fromPubSub(dispatches);
  const events = Stream.fromPubSub(live);

  const fromEvent = <Tag extends EventTag>(tag: Tag) =>
    events.pipe(Stream.filter((event): event is EventOf<Tag> => event._tag === tag));

  const handleEvent = <Tag extends EventTag, A, E, R>(
    tag: Tag,
    handler: (event: EventOf<Tag>) => Effect.Effect<A, E, R>,
  ) => Stream.runForEach(fromEvent(tag), handler);

  const subscribe = PubSub.subscribe(live);

  return { dispatches: dispatchStream, events, fromEvent, handleEvent, publish, subscribe };
});

export class GatewayEventBus extends Context.Service<
  GatewayEventBus,
  Effect.Success<typeof makeEventBus>
>()("effecord/GatewayEventBus") {
  static readonly layer = Layer.effect(GatewayEventBus, makeEventBus);
}

export const shardForGuild = (guildId: GuildId, shardCount: number): number =>
  Number((guildId >> 22n) % BigInt(shardCount));

const makeSharder = Effect.gen(function* () {
  const bus = yield* GatewayEventBus;
  const config = yield* DiscordConfig;
  const rest = yield* DiscordRest;

  const discover = rest.gateway.getBot.pipe(
    Effect.mapError((cause) => new GatewayDiscoveryError({ cause })),
  );

  const info = yield* discover;
  const count = Option.getOrElse(config.shardCount, () => info.shards);

  const start = Option.match(config.shardRange, {
    onNone: () => 0,
    onSome: (range) => range.start,
  });

  const end = Option.match(config.shardRange, {
    onNone: () => count,
    onSome: (range) => range.end,
  });

  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end <= start ||
    end > count
  ) {
    return yield* new GatewayConfigurationError({ reason: "Invalid shard count or range" });
  }

  if (
    Option.isSome(config.largeThreshold) &&
    !Schema.is(LargeThreshold)(config.largeThreshold.value)
  ) {
    return yield* new GatewayConfigurationError({
      reason: "largeThreshold must be an integer between 50 and 250",
    });
  }

  const identify = yield* IdentifyLimiter.make(
    info.sessionStartLimit,
    discover.pipe(Effect.map((current) => current.sessionStartLimit)),
  );

  const shards = new Map<number, Shard>();
  const concurrency = info.sessionStartLimit.maxConcurrency;
  let previousGroup = Effect.void;
  let group: Array<Effect.Effect<void>> = [];

  for (let id = start; id < end; id++) {
    if (id !== start && id % concurrency === 0) {
      previousGroup = Effect.all(group, { concurrency: "unbounded", discard: true });
      group = [];
    }

    const shard = yield* startShard({
      id,
      count,
      url: info.url,
      token: config.token,
      intents: config.intents,
      compression: config.compression,
      ...Option.match(config.presence, {
        onNone: () => ({}),
        onSome: (presence) => ({ presence }),
      }),
      ...Option.match(config.largeThreshold, {
        onNone: () => ({}),
        onSome: (largeThreshold) => ({ largeThreshold }),
      }),
      ...Option.match(config.onDecodeError, {
        onNone: () => ({}),
        onSome: (onDecodeError) => ({ onDecodeError }),
      }),
      identify: (write) => identify(id, write),
      startAfter: previousGroup,
      onEvent: (event) => bus.publish(id, event),
    });

    group.push(shard.started);
    shards.set(id, shard);
  }

  const send = (shardId: number, command: GatewayCommand) =>
    shards.get(shardId)?.send(command) ??
    Effect.fail(new GatewaySendError({ shardId, reason: "UnknownShard" }));

  const sendForGuild = (guildId: GuildId, command: GatewayCommand) =>
    send(shardForGuild(guildId, count), command);

  return {
    shardCount: count,
    send,
    sendForGuild,
    awaitFailure: Effect.raceAllFirst(Array.from(shards.values(), (shard) => shard.awaitFailure)),
  };
});

export class GatewaySharder extends Context.Service<
  GatewaySharder,
  Effect.Success<typeof makeSharder>
>()("effecord/GatewaySharder") {
  static readonly layer = Layer.effect(GatewaySharder, makeSharder);
}
