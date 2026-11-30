import { expect, expectTypeOf, test } from "bun:test";
import {
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Random,
  Redacted,
  Ref,
  Schema,
  Scope,
  Stream,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { DiscordConfig, type DiscordGatewayOptions } from "@/config";
import { DiscordGateway } from "@/gateway/client";
import {
  GatewayConfigurationError,
  GatewayDiscoveryError,
  GatewayFatalClose,
} from "@/gateway/error";
import { IdentifyLimiter } from "@/gateway/identify-limiter";
import { MemoryShardStateStore } from "@/gateway/state-store";
import { type GatewayEvent, GatewayOpcode as Op } from "@/model/gateway";
import { GuildId } from "@/model/guild";
import type { MessageId } from "@/model/message";
import { DISCORD_API_URL, DiscordRest } from "@/rest/client";
import { DiscordApiError } from "@/rest/error";
import { makeCompressor } from "./compression-fixtures";
import { gatewayReady, gatewayUser, makeMockGateway } from "./fixtures";

const token = Redacted.make("sharder-test-token");
const hello = { op: Op.Hello, d: { heartbeat_interval: 40_000 } };

const presence = {
  op: Op.UpdatePresence,
  d: { since: null, activities: [], status: "online", afk: false },
} as const;

const sessionLimit = { total: 1_000, remaining: 1_000, reset_after: 900_000, max_concurrency: 2 };

const defaultDiscovery = {
  url: "wss://gateway.discord.test/",
  shards: 4,
  session_start_limit: sessionLimit,
};

const ready = (sequence: number) => ({ op: Op.Dispatch, t: "READY", s: sequence, d: gatewayReady });

const message = {
  op: Op.Dispatch,
  t: "MESSAGE_CREATE",
  s: 12,
  d: {
    id: "3",
    channel_id: "4",
    author: gatewayUser,
    content: "ping",
    timestamp: "2026-01-01T00:00:00.000Z",
    edited_timestamp: null,
    tts: false,
    mention_everyone: false,
    mentions: [],
    mention_roles: [],
    attachments: [],
    embeds: [],
    pinned: false,
    type: 0,
  },
};

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(
    Effect.scoped(effect).pipe(
      Effect.provide(TestClock.layer()),
      Effect.provideService(Random.Random, {
        nextIntUnsafe: () => 0,
        nextDoubleUnsafe: () => 0.25,
      }),
    ),
  );

const launch = (options: DiscordGatewayOptions = {}, discovery = () => defaultDiscovery) =>
  Effect.gen(function* () {
    const mock = yield* makeMockGateway;
    const discoveries = yield* Ref.make(0);

    const http = HttpClient.make((request) =>
      Ref.update(discoveries, (count) => count + 1).pipe(
        Effect.map(() => {
          expect(request.method).toBe("GET");
          expect(request.url).toBe(`${DISCORD_API_URL}/gateway/bot`);
          expect(request.headers["authorization"]).toBe("Bot sharder-test-token");

          return HttpClientResponse.fromWeb(request, Response.json(discovery()));
        }),
      ),
    );

    const rest = DiscordRest.layer(token).pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    );

    const layer = DiscordGateway.layerWithDependencies.pipe(
      Layer.provide(
        Layer.mergeAll(
          DiscordConfig.layer({ ...options, token }),
          rest,
          mock.layer,
          MemoryShardStateStore,
        ),
      ),
    );

    const services = yield* Layer.build(layer);

    return {
      connections: mock.connections,
      discoveries,
      gateway: Context.get(services, DiscordGateway),
    };
  });

const identify = (id: number, count: number) => ({ op: Op.Identify, d: { shard: [id, count] } });

test("starts identified groups in order, with distinct buckets immediately and same buckets five seconds apart", async () => {
  await run(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { gateway, connections, discoveries } = yield* Scope.provide(scope)(launch());
      expect(gateway.shardCount).toBe(4);
      expect(yield* Ref.get(discoveries)).toBe(1);
      const first = yield* Queue.take(connections);
      const second = yield* Queue.take(connections);
      expect(yield* Queue.poll(connections)).toEqual(Option.none());

      const now = yield* Clock.currentTimeMillis;
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toMatchObject(identify(0, 4));
      yield* TestClock.adjust(0);
      expect(yield* Queue.poll(connections)).toEqual(Option.none());

      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toMatchObject(identify(1, 4));
      expect(yield* Clock.currentTimeMillis).toBe(now);
      const third = yield* Queue.take(connections);
      const fourth = yield* Queue.take(connections);
      yield* third.receive(hello);
      yield* fourth.receive(hello);
      yield* TestClock.adjust(4_999);
      expect(yield* Queue.poll(third.sent)).toEqual(Option.none());
      expect(yield* Queue.poll(fourth.sent)).toEqual(Option.none());

      yield* TestClock.adjust(1);
      expect(yield* Queue.take(third.sent)).toMatchObject(identify(2, 4));
      expect(yield* Queue.take(fourth.sent)).toMatchObject(identify(3, 4));
      expect(yield* Clock.currentTimeMillis).toBe(now + 5_000);

      yield* Scope.close(scope, Exit.void);
      yield* Effect.all([first.closed, second.closed, third.closed, fourth.closed]);
      yield* TestClock.adjust("1 minute");
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
    }),
  );
});

test("pauses fresh identifies when allowance is exhausted and refreshes session limits at reset", async () => {
  await run(
    Effect.gen(function* () {
      let discovery = {
        ...defaultDiscovery,
        shards: 1,
        session_start_limit: { ...sessionLimit, remaining: 0, reset_after: 2_000 },
      };

      const { connections, discoveries } = yield* launch({}, () => discovery);
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      yield* TestClock.adjust(1_999);
      expect(yield* Ref.get(discoveries)).toBe(1);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());

      discovery = { ...discovery, session_start_limit: { ...sessionLimit, remaining: 4 } };
      yield* TestClock.adjust(1);
      expect(yield* Queue.take(socket.sent)).toMatchObject(identify(0, 1));
      expect(yield* Ref.get(discoveries)).toBe(2);
    }),
  );
});

test("shards share a failed discovery refresh without retrying in a burst", async () => {
  await run(
    Effect.gen(function* () {
      const initial = { total: 2, remaining: 0, resetAfter: 1_000, maxConcurrency: 2 };
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const refreshes = yield* Ref.make(0);

      const failure = new GatewayDiscoveryError({
        cause: new DiscordApiError({
          status: 503,
          method: "GET",
          route: "GatewayBot",
          body: { message: "unavailable" },
        }),
      });

      const identify = yield* IdentifyLimiter.make(
        initial,
        Effect.gen(function* () {
          yield* Ref.update(refreshes, (count) => count + 1);
          yield* Deferred.succeed(entered, undefined);
          yield* Deferred.await(release);

          return yield* failure;
        }),
      );

      const first = yield* identify(0, Effect.void).pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(1_000);
      yield* Deferred.await(entered);
      const second = yield* identify(1, Effect.void).pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(refreshes)).toBe(1);
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(first)).toBe(failure);
      expect(yield* Fiber.join(second)).toBe(failure);
      expect(yield* identify(2, Effect.void).pipe(Effect.flip)).toBe(failure);
      expect(yield* Ref.get(refreshes)).toBe(1);
    }),
  );
});

test("rebucketing after refreshed concurrency keeps the existing five-second spacing", async () => {
  await run(
    Effect.gen(function* () {
      const refreshes = yield* Ref.make(0);
      const initial = { total: 3, remaining: 1, resetAfter: 3_000, maxConcurrency: 2 };

      const permit = yield* IdentifyLimiter.make(
        initial,
        Ref.update(refreshes, (count) => count + 1).pipe(
          Effect.as({ total: 3, remaining: 2, resetAfter: 60_000, maxConcurrency: 1 }),
        ),
      );

      yield* permit(0, Effect.void);
      const pending = yield* permit(1, Effect.void).pipe(Effect.forkChild);
      yield* TestClock.adjust(3_000);
      expect(yield* Ref.get(refreshes)).toBe(1);
      expect(yield* Fiber.await(pending).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* TestClock.adjust(1_999);
      expect(yield* Fiber.await(pending).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* TestClock.adjust(1);
      yield* Fiber.join(pending);
      expect(yield* Ref.get(refreshes)).toBe(1);
    }),
  );
});

test("an in-progress identify holds its bucket until five seconds after the write", async () => {
  await run(
    Effect.gen(function* () {
      const limits = { total: 3, remaining: 3, resetAfter: 60_000, maxConcurrency: 2 };
      const identify = yield* IdentifyLimiter.make(limits, Effect.succeed(limits));
      const writing = yield* Deferred.make<void>();
      const written = yield* Deferred.make<void>();

      const first = yield* identify(
        0,
        Deferred.succeed(writing, undefined).pipe(Effect.andThen(Deferred.await(written))),
      ).pipe(Effect.forkChild);

      yield* Deferred.await(writing);
      yield* identify(1, Effect.void);
      const sameBucket = yield* identify(2, Effect.void).pipe(Effect.forkChild);
      yield* TestClock.adjust(2_000);
      expect(yield* Fiber.await(sameBucket).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* Deferred.succeed(written, undefined);
      yield* Fiber.join(first);

      yield* TestClock.adjust(4_999);
      expect(yield* Fiber.await(sameBucket).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* TestClock.adjust(1);
      yield* Fiber.join(sameBucket);
    }),
  );
});

test("routes a large guild snowflake into the configured shard range", async () => {
  const guildOnShard3 = Schema.decodeSync(GuildId)(((1n << 61n) | (3n << 22n) | 15n).toString());
  const guildOnShard1 = Schema.decodeSync(GuildId)((1n << 22n).toString());
  await run(
    Effect.gen(function* () {
      const { gateway, connections } = yield* launch({
        shardCount: 4,
        shardRange: { start: 2, end: 4 },
      });

      const first = yield* Queue.take(connections);
      const second = yield* Queue.take(connections);
      yield* first.receive(hello);
      yield* second.receive(hello);
      expect(yield* Queue.take(first.sent)).toMatchObject(identify(2, 4));
      expect(yield* Queue.take(second.sent)).toMatchObject(identify(3, 4));
      yield* first.receive(ready(1));
      yield* second.receive(ready(1));
      const dispatches = yield* gateway.dispatches.pipe(Stream.take(2), Stream.runCollect);
      expect(dispatches.map(({ shardId }) => shardId).toSorted((a, b) => a - b)).toEqual([2, 3]);

      yield* gateway.sendForGuild(guildOnShard3, presence);
      expect(yield* Queue.take(second.sent)).toEqual(presence);
      expect(yield* Queue.poll(first.sent)).toEqual(Option.none());
      expect(yield* gateway.sendForGuild(guildOnShard1, presence).pipe(Effect.flip)).toMatchObject({
        reason: "UnknownShard",
        shardId: 1,
      });
    }),
  );
});

class HandlerBarrier extends Context.Service<
  HandlerBarrier,
  {
    readonly entered: Deferred.Deferred<MessageId>;
    readonly release: Deferred.Deferred<void>;
  }
>()("test/HandlerBarrier") {}

test("narrowed streams and blocked typed handlers leave shard heartbeats live", async () => {
  await run(
    Effect.gen(function* () {
      const { connections, gateway } = yield* launch({ shardCount: 1 });
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      yield* Queue.take(socket.sent);
      yield* socket.receive(ready(1));

      const messages = gateway.fromEvent("MessageCreate");

      type Created = Extract<GatewayEvent, { readonly _tag: "MessageCreate" }>;

      expectTypeOf(messages).toEqualTypeOf<Stream.Stream<Created>>();
      const entered = yield* Deferred.make<MessageId>();
      const release = yield* Deferred.make<void>();

      const slow = gateway.handleEvent("MessageCreate", (event) =>
        Effect.gen(function* () {
          expectTypeOf(event).toEqualTypeOf<Created>();
          const barrier = yield* HandlerBarrier;
          yield* Deferred.succeed(barrier.entered, event.data.id);
          yield* Deferred.await(barrier.release);

          return yield* Effect.fail("handler-failed" as const);
        }),
      );

      expectTypeOf<Effect.Error<typeof slow>>().toEqualTypeOf<"handler-failed">();
      expectTypeOf<Effect.Services<typeof slow>>().toEqualTypeOf<HandlerBarrier>();

      const handler = yield* slow.pipe(
        Effect.provideService(HandlerBarrier, { entered, release }),
        Effect.flip,
        Effect.forkChild,
      );

      yield* TestClock.adjust(0);
      yield* socket.receive(message);
      expect((yield* Deferred.await(entered)).toString()).toBe("3");

      const late = yield* messages.pipe(Stream.runHead, Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(yield* Fiber.await(late).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* socket.receive({ ...message, s: 13, d: { ...message.d, content: "next" } });
      expect(Option.getOrThrow(yield* Fiber.join(late)).data.content).toBe("next");

      const marker = gateway.fromEvent("UnknownEvent").pipe(
        Stream.filter((event) => event.eventName === "END_OF_BURST"),
        Stream.runHead,
      );

      const fast = yield* marker.pipe(Effect.forkChild);
      yield* TestClock.adjust(0);

      for (let sequence = 14; sequence < 1_100; sequence++) {
        yield* socket.receive({ op: Op.Dispatch, t: "BURST_EVENT", s: sequence, d: null });
      }

      yield* socket.receive({ op: Op.Dispatch, t: "END_OF_BURST", s: 1_100, d: null });
      expect(Option.getOrThrow(yield* Fiber.join(fast)).eventName).toBe("END_OF_BURST");
      yield* TestClock.adjust(10_000);
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 1_100 });
      yield* socket.receive({ op: Op.HeartbeatAck });
      yield* socket.receive({ op: Op.Heartbeat, d: null });
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 1_100 });
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(handler)).toBe("handler-failed");

      yield* socket.close(4014);
      const fatal = yield* gateway.awaitFailure.pipe(Effect.flip);
      expect(fatal).toBeInstanceOf(GatewayFatalClose);
      expect(fatal).toMatchObject({ code: 4014, shardId: 0 });
    }),
  );
});

test("outbound burst leaves room for heartbeat traffic and expires after sixty seconds", async () => {
  await run(
    Effect.gen(function* () {
      const { connections, gateway } = yield* launch({ shardCount: 1 });
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      yield* Queue.take(socket.sent);
      const connected = yield* gateway.fromEvent("Ready").pipe(Stream.runHead, Effect.forkChild);
      yield* TestClock.adjust(0);
      yield* socket.receive(ready(2));
      yield* Fiber.join(connected);

      for (let i = 0; i < 115; i++) {
        yield* gateway.send(0, presence);
        expect(yield* Queue.take(socket.sent)).toEqual(presence);
      }

      expect(yield* gateway.send(0, presence).pipe(Effect.flip)).toMatchObject({
        reason: "RateLimited",
      });

      yield* TestClock.adjust(10_000);
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 2 });
      yield* socket.receive({ op: Op.HeartbeatAck });
      yield* TestClock.adjust(40_000);
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 2 });
      yield* socket.receive({ op: Op.HeartbeatAck });
      yield* TestClock.adjust(9_999);
      expect(yield* gateway.send(0, presence).pipe(Effect.flip)).toMatchObject({
        reason: "RateLimited",
      });
      yield* TestClock.adjust(1);
      yield* gateway.send(0, presence);
      expect(yield* Queue.take(socket.sent)).toEqual(presence);
    }),
  );
});

test("startup presence, largeThreshold, and onDecodeError forward from DiscordConfig", async () => {
  await run(
    Effect.gen(function* () {
      const decodeErrors = yield* Ref.make<Array<string>>([]);

      const startupPresence = {
        since: null,
        activities: [{ name: "Effecord", type: 0 }],
        status: "dnd",
        afk: false,
      } as const;

      const { connections } = yield* launch({
        shardCount: 1,
        presence: startupPresence,
        largeThreshold: 120,
        onDecodeError: (error) => Ref.update(decodeErrors, (list) => [...list, error._tag]),
      });

      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      const identify = yield* Queue.take(socket.sent);

      expect(identify).toMatchObject({
        op: Op.Identify,
        d: {
          large_threshold: 120,
          presence: startupPresence,
        },
      });

      yield* socket.receive({ op: Op.Dispatch, t: "READY", s: 1, d: { broken: true } });
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(decodeErrors)).toEqual(["GatewayDecodeError"]);
    }),
  );
});

test("invalid largeThreshold fails fast with GatewayConfigurationError", async () => {
  await run(
    Effect.gen(function* () {
      const tooLow = yield* launch({ shardCount: 1, largeThreshold: 49 }).pipe(Effect.flip);
      expect(tooLow).toBeInstanceOf(GatewayConfigurationError);

      const tooHigh = yield* launch({ shardCount: 1, largeThreshold: 251 }).pipe(Effect.flip);
      expect(tooHigh).toBeInstanceOf(GatewayConfigurationError);
    }),
  );
});

const gatewayQuery = "?v=10&encoding=json";

test.each([
  ["default config", {}, "zlib-stream"],
  ["explicit zlib-stream", { compression: "zlib-stream" }, "zlib-stream"],
  ["explicit zstd-stream", { compression: "zstd-stream" }, "zstd-stream"],
] as const)(
  "%s negotiates compression and decodes compressed Hello, Ready, and Dispatch frames",
  async (_label, options, kind) => {
    await run(
      Effect.gen(function* () {
        const { connections, gateway } = yield* launch({ shardCount: 1, ...options });
        const socket = yield* Queue.take(connections);
        expect(socket.url).toBe(`${defaultDiscovery.url}${gatewayQuery}&compress=${kind}`);

        const compressor = yield* makeCompressor(kind);
        yield* socket.receiveFrame(yield* compressor.encode(JSON.stringify(hello)));
        expect(yield* Queue.take(socket.sent)).toMatchObject(identify(0, 1));

        const incoming = yield* gateway
          .fromEvent("MessageCreate")
          .pipe(Stream.runHead, Effect.forkChild);

        yield* TestClock.adjust(0);
        yield* socket.receiveFrame(yield* compressor.encode(JSON.stringify(ready(1))));
        yield* socket.receiveFrame(yield* compressor.encode(JSON.stringify(message)));

        const published = Option.getOrThrow(yield* Fiber.join(incoming));
        expect(published.data.content).toBe("ping");
        yield* gateway.send(0, presence);
        expect(yield* Queue.take(socket.sent)).toEqual(presence);
      }),
    );
  },
);

test("explicit none compression omits compress= from the shard URL", async () => {
  await run(
    Effect.gen(function* () {
      const { connections } = yield* launch({ shardCount: 1, compression: "none" });
      const socket = yield* Queue.take(connections);
      expect(socket.url).toBe(defaultDiscovery.url + gatewayQuery);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toMatchObject(identify(0, 1));
    }),
  );
});
