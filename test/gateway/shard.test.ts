import { expect, test } from "bun:test";
import {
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
} from "effect";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";

import { GatewayFatalClose } from "@/gateway/error";
import { startShard } from "@/gateway/shard";
import { MemoryShardStateStore, ShardStateStore } from "@/gateway/state-store";
import {
  type GatewayDecodeError,
  type GatewayEvent,
  GatewayOpcode as Op,
  GatewayUrl,
  makeGatewayIntents,
} from "@/model/gateway";
import { gatewayReady, makeMockGateway, makeMockGatewayWithWriter } from "./fixtures";

const initialUrl = "wss://gateway.discord.test/";
const parsedInitialUrl = Schema.decodeSync(GatewayUrl)(initialUrl);
const gatewayQuery = "?v=10&encoding=json";
const hello = { op: Op.Hello, d: { heartbeat_interval: 40_000 } };

const startPresence = {
  op: Op.UpdatePresence,
  d: { since: null, activities: [], status: "online", afk: false },
} as const;

const ready = (sequence: number) => ({ op: Op.Dispatch, t: "READY", s: sequence, d: gatewayReady });

const launchShard = (makeGateway: typeof makeMockGateway = makeMockGateway) =>
  Effect.gen(function* () {
    const store = yield* ShardStateStore;
    const gateway = yield* makeGateway;
    const events = yield* Queue.unbounded<GatewayEvent>();
    const decodeErrors = yield* Queue.unbounded<GatewayDecodeError>();
    const identifyCalls = yield* Ref.make(0);

    const shard = yield* startShard({
      id: 0,
      count: 2,
      url: parsedInitialUrl,
      token: Redacted.make("shard-test-token"),
      intents: makeGatewayIntents("Guilds", "GuildMessages"),
      identify: (write) =>
        Ref.update(identifyCalls, (count) => count + 1).pipe(Effect.andThen(write)),
      onEvent: (event) => Queue.offer(events, event).pipe(Effect.asVoid),
      onDecodeError: (error) => Queue.offer(decodeErrors, error).pipe(Effect.asVoid),
    }).pipe(Effect.provide(gateway.layer));

    return { shard, store, connections: gateway.connections, events, decodeErrors, identifyCalls };
  });

const launch = launchShard();

const testLayers = Layer.merge(MemoryShardStateStore, TestClock.layer());

const run = <A, E>(program: Effect.Effect<A, E, Scope.Scope | ShardStateStore>) =>
  Effect.runPromise(
    Effect.scoped(program).pipe(
      Effect.provide(testLayers),
      Effect.provideService(Random.Random, {
        nextIntUnsafe: () => 0,
        nextDoubleUnsafe: () => 0.25,
      }),
    ),
  );

const identify = {
  op: Op.Identify,
  d: {
    token: "shard-test-token",
    shard: [0, 2],
    intents: (1 << 0) | (1 << 9),
    properties: { os: process.platform, browser: "effecord", device: "effecord" },
  },
};

const resume = (sequence: number) => ({
  op: Op.Resume,
  d: { token: "shard-test-token", session_id: gatewayReady.session_id, seq: sequence },
});

test("shard identifies, stores Ready, and maintains jittered and requested heartbeats", async () => {
  await run(
    Effect.gen(function* () {
      const { shard, store, connections, events, identifyCalls } = yield* launch;
      const socket = yield* Queue.take(connections);
      expect(socket.url).toBe(initialUrl + gatewayQuery);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
      expect(yield* shard.send(startPresence).pipe(Effect.flip)).toMatchObject({
        reason: "Disconnected",
      });
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);
      expect(yield* Ref.get(identifyCalls)).toBe(1);

      yield* socket.receive(ready(4));
      expect((yield* Queue.take(events))._tag).toBe("Ready");
      expect(yield* store.get(0)).toEqual(
        Option.some({
          sessionId: gatewayReady.session_id,
          resumeUrl: yield* Schema.decodeEffect(GatewayUrl)(gatewayReady.resume_gateway_url),
          sequence: 4,
        }),
      );
      yield* shard.send(startPresence);
      expect(yield* Queue.take(socket.sent)).toEqual(startPresence);

      yield* TestClock.adjust(9_999);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 4 });
      yield* socket.receive({ op: Op.HeartbeatAck });
      yield* socket.receive({ op: Op.Dispatch, t: "FUTURE", s: 5, d: {} });
      expect((yield* Queue.take(events))._tag).toBe("UnknownEvent");

      yield* TestClock.adjust(39_999);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 5 });
      yield* socket.receive({ op: Op.HeartbeatAck });
      yield* socket.receive({ op: Op.Heartbeat, d: null });
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 5 });
      expect(Option.getOrThrow(yield* store.get(0))).toMatchObject({ sequence: 5 });
    }),
  );
});

test("shard reconnects a zombie connection after an unacknowledged heartbeat", async () => {
  await run(
    Effect.gen(function* () {
      const { connections, events } = yield* launch;
      const first = yield* Queue.take(connections);
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);
      yield* first.receive(ready(10));
      yield* Queue.take(events);

      yield* TestClock.adjust(10_000);
      expect(yield* Queue.take(first.sent)).toEqual({ op: Op.Heartbeat, d: 10 });
      yield* TestClock.adjust(39_999);
      expect(yield* Queue.poll(first.sent)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      expect(yield* Queue.take(first.sent)).toMatchObject({ code: 3000 });
      yield* first.closed;

      yield* TestClock.adjust(499);
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      const second = yield* Queue.take(connections);
      expect(second.url).toBe(gatewayReady.resume_gateway_url + gatewayQuery);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(resume(10));
    }),
  );
});

test("a heartbeat requested before the initial jitter gets its full ACK window", async () => {
  await run(
    Effect.gen(function* () {
      const { connections } = yield* launch;
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);

      yield* TestClock.adjust(5_000);
      yield* socket.receive({ op: Op.Heartbeat, d: null });
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: null });
      yield* TestClock.adjust(39_999);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      expect(yield* Queue.take(socket.sent)).toMatchObject({ code: 3000 });
    }),
  );
});

test("interrupted queued writes are skipped while the socket writer is busy", async () => {
  await run(
    Effect.gen(function* () {
      const writing = yield* Deferred.make<void>();
      const resumeWriter = yield* Deferred.make<void>();

      const gateway = makeMockGatewayWithWriter((frame) =>
        !(frame instanceof Socket.CloseEvent) && frame.op === Op.UpdatePresence
          ? Deferred.succeed(writing, undefined).pipe(Effect.andThen(Deferred.await(resumeWriter)))
          : Effect.void,
      );

      const { connections, shard, events } = yield* launchShard(gateway);
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);
      yield* socket.receive(ready(1));
      yield* Queue.take(events);

      const sending = yield* shard.send(startPresence).pipe(Effect.forkChild);
      yield* Deferred.await(writing);

      const canceled = yield* shard
        .send({
          ...startPresence,
          d: { ...startPresence.d, status: "idle" },
        })
        .pipe(Effect.forkChild);

      yield* TestClock.adjust(0);
      yield* Fiber.interrupt(canceled);
      yield* Deferred.succeed(resumeWriter, undefined);
      yield* Fiber.join(sending);

      yield* shard.send(startPresence);
      expect(yield* Queue.take(socket.sent)).toEqual(startPresence);
      expect(yield* Queue.take(socket.sent)).toEqual(startPresence);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
    }),
  );
});

test("reconnects and resumes with the latest sequence after a rejected dispatch", async () => {
  await run(
    Effect.gen(function* () {
      const { connections, events, decodeErrors, store, identifyCalls } = yield* launch;
      const first = yield* Queue.take(connections);
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);
      yield* first.receive(ready(0));
      yield* Queue.take(events);

      yield* first.receive({ op: Op.Dispatch, t: "MESSAGE_CREATE", s: 1, d: {} });
      expect(yield* Queue.take(decodeErrors)).toMatchObject({ eventName: "MESSAGE_CREATE" });
      expect(Option.getOrThrow(yield* store.get(0))).toMatchObject({ sequence: 1 });
      expect(yield* Queue.poll(events)).toEqual(Option.none());

      yield* first.receive({ op: Op.Reconnect });
      expect(yield* Queue.take(first.sent)).toBeInstanceOf(Socket.CloseEvent);
      yield* first.closed;
      const second = yield* Queue.take(connections);
      expect(second.url).toBe(gatewayReady.resume_gateway_url + gatewayQuery);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(resume(1));
      yield* second.receive({ op: Op.Dispatch, t: "RESUMED", s: 2, d: {} });
      expect((yield* Queue.take(events))._tag).toBe("Resumed");

      yield* second.receive({ op: Op.InvalidSession, d: true });
      yield* second.closed;
      yield* TestClock.adjust(1_999);
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      const third = yield* Queue.take(connections);
      expect(third.url).toBe(gatewayReady.resume_gateway_url + gatewayQuery);
      yield* third.receive(hello);
      expect(yield* Queue.take(third.sent)).toEqual(resume(2));
      expect(yield* Ref.get(identifyCalls)).toBe(1);
    }),
  );
});

test.each([
  ["non-resumable invalid session", undefined, 2_000],
  ["invalid sequence", 4007, 2_000],
  ["expired session", 4009, 2_000],
] as const)("re-identifies after %s", async (_label, code, delay) => {
  await run(
    Effect.gen(function* () {
      const { connections, events, store, identifyCalls } = yield* launch;
      const first = yield* Queue.take(connections);
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);
      yield* first.receive(ready(1));
      yield* Queue.take(events);

      if (code === undefined) {
        yield* first.receive({ op: Op.InvalidSession, d: false });
      } else {
        yield* first.close(code);
      }

      yield* first.closed;
      yield* TestClock.adjust(delay - 1);
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
      expect(yield* store.get(0)).toEqual(Option.none());

      yield* TestClock.adjust(1);
      const second = yield* Queue.take(connections);
      expect(second.url).toBe(initialUrl + gatewayQuery);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(identify);
      expect(yield* Ref.get(identifyCalls)).toBe(2);
    }),
  );
});

test.each([4004, 4014])("fatal Gateway close %i stops the shard", async (code) => {
  await run(
    Effect.gen(function* () {
      const { connections, shard } = yield* launch;
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);
      yield* socket.close(code);
      const failure = yield* shard.awaitFailure.pipe(Effect.flip);
      expect(failure).toBeInstanceOf(GatewayFatalClose);
      expect(failure).toMatchObject({ code, shardId: 0 });
      yield* socket.closed;
      yield* TestClock.adjust("1 minute");
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
    }),
  );
});

test("closing the shard scope releases the live socket and stops heartbeat and reconnect work", async () => {
  await run(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const writing = yield* Deferred.make<void>();

      const mock = makeMockGatewayWithWriter((frame) =>
        !(frame instanceof Socket.CloseEvent) && frame.op === Op.UpdatePresence
          ? Deferred.succeed(writing, undefined).pipe(Effect.andThen(Effect.never))
          : Effect.void,
      );

      const { connections, shard, events } = yield* Scope.provide(scope)(launchShard(mock));
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);
      yield* socket.receive(ready(1));
      yield* Queue.take(events);

      const send = shard.send(startPresence).pipe(Effect.flip);
      const inFlight = yield* send.pipe(Effect.forkChild);
      yield* Deferred.await(writing);
      const queued = yield* send.pipe(Effect.forkChild);
      yield* TestClock.adjust(0);
      const joined = yield* shard.awaitFailure.pipe(Effect.forkChild);
      yield* Scope.close(scope, Exit.void);
      yield* socket.closed;
      yield* Fiber.join(joined);
      expect(yield* Fiber.join(inFlight)).toMatchObject({ reason: "Disconnected" });
      expect(yield* Fiber.join(queued)).toMatchObject({ reason: "Disconnected" });
      expect(yield* shard.send(startPresence).pipe(Effect.flip)).toMatchObject({
        reason: "Disconnected",
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
    }),
  );
});
