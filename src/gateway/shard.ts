import {
  Array as Arr,
  Clock,
  Data,
  Deferred,
  Effect,
  FiberHandle,
  Match,
  Option,
  Predicate,
  Queue,
  Random,
  Redacted,
  Schema,
  Semaphore,
} from "effect";
import { Socket } from "effect/socket";

import {
  GatewayDecodeError,
  GatewayFrameJson,
  GatewayOpcode as Op,
  GatewayOutboundJson,
  classifyCloseCode,
  decodeGatewayEvent,
  type GatewayCommand,
  type GatewayEvent,
  type GatewayIntentBitSet,
  type GatewayOutbound,
  type GatewayUrl,
  type PresenceData,
} from "@/model/gateway";
import { makeGatewayDecompressor, type GatewayCompression } from "./compression";
import {
  type GatewayDiscoveryError,
  GatewayFatalClose,
  GatewaySendError,
  GatewaySocketError,
} from "./error";
import { Heartbeat } from "./heartbeat";
import { ShardStateStore, type ShardSession } from "./state-store";
import { GatewayTransport, formatGatewayUrl, socketError } from "./transport";

class Reconnect extends Data.TaggedError("Reconnect")<{
  readonly resume: boolean;
  readonly invalidSession: boolean;
}> {}

export interface ShardOptions {
  readonly id: number;
  readonly count: number;
  readonly url: GatewayUrl;
  readonly token: Redacted.Redacted<string>;
  readonly intents: GatewayIntentBitSet;
  readonly presence?: PresenceData;
  readonly largeThreshold?: number;
  readonly compression?: GatewayCompression;
  readonly identify: (
    write: Effect.Effect<void, SendFailure>,
  ) => Effect.Effect<void, SendFailure | GatewayDiscoveryError>;
  readonly startAfter?: Effect.Effect<void>;
  readonly onEvent: (event: GatewayEvent) => Effect.Effect<void>;
  readonly onDecodeError?: (error: GatewayDecodeError) => Effect.Effect<void>;
}

type SendFailure = GatewaySendError | GatewaySocketError;

interface PendingCommand {
  readonly command: GatewayCommand;
  readonly reply: Deferred.Deferred<void, SendFailure>;
}

const OUTBOUND_LIMIT = 120;
const OUTBOUND_WINDOW = 60_000;
const encoder = new TextEncoder();
const encodeOutbound = Schema.encodeEffect(GatewayOutboundJson);
const decodeFrame = Schema.decodeEffect(GatewayFrameJson);

const makeWriter = Effect.fnUntraced(function* (id: number, writer: Socket.Writer) {
  const lock = yield* Semaphore.make(1);
  let sent: ReadonlyArray<number> = [];

  return (command: GatewayOutbound, reserved = 0) =>
    Effect.gen(function* () {
      const text = yield* encodeOutbound(command).pipe(
        Effect.mapError(() => new GatewaySendError({ shardId: id, reason: "InvalidPayload" })),
      );

      if (encoder.encode(text).length > 4096) {
        return yield* new GatewaySendError({ shardId: id, reason: "InvalidPayload" });
      }

      yield* lock.withPermit(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          sent = Arr.dropWhile(sent, (at) => now >= at + OUTBOUND_WINDOW);

          if (sent.length >= OUTBOUND_LIMIT - reserved) {
            return yield* new GatewaySendError({ shardId: id, reason: "RateLimited" });
          }

          sent = Arr.append(sent, now);
          yield* writer.write(text).pipe(
            Effect.mapError(socketError),
            Effect.timeoutOrElse({
              duration: 5_000,
              orElse: () =>
                Effect.fail(new GatewaySocketError({ cause: "Discord Gateway write timed out" })),
            }),
          );
        }),
      );
    });
});

export const startShard = Effect.fnUntraced(function* (options: ShardOptions) {
  const store = yield* ShardStateStore;
  const transport = yield* GatewayTransport;
  const supervisor = yield* FiberHandle.make<never, GatewayFatalClose | GatewayDiscoveryError>();
  const started = yield* Deferred.make<void>();
  const id = options.id;
  const compression = options.compression ?? "none";

  let activeSend: Option.Option<(command: GatewayCommand) => Effect.Effect<void, SendFailure>> =
    Option.none();

  let failures = 0;

  const disconnected = () => new GatewaySendError({ shardId: id, reason: "Disconnected" });

  const reportDecodeError =
    options.onDecodeError ??
    ((error) =>
      Effect.logWarning("Invalid Discord Gateway payload").pipe(
        Effect.annotateLogs({ shardId: id, eventName: error.eventName }),
      ));

  const connect = (stored: Option.Option<ShardSession>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const url = formatGatewayUrl(
          Option.match(stored, {
            onNone: () => options.url,
            onSome: (current) => current.resumeUrl,
          }),
          compression,
        );

        const socket = yield* transport.connect(url);

        const reader = yield* socket.reader.pipe(
          Effect.mapError(socketError),
          Effect.catchDefect((cause) => Effect.fail(new GatewaySocketError({ cause }))),
        );

        const decompressor = yield* makeGatewayDecompressor(compression);
        const writer = yield* socket.writer;
        const write = yield* makeWriter(id, writer);
        const hello = yield* Deferred.make<number>();
        const commands = yield* Queue.dropping<PendingCommand>(128);
        const pendingReplies = new Set<PendingCommand["reply"]>();
        let isClosed = false;
        let session = stored;

        let sequence = Option.match(stored, {
          onNone: () => null,
          onSome: (current) => current.sequence,
        });

        let heartbeatInterval = 0;

        const heartbeat = Heartbeat.make(
          id,
          Effect.suspend(() => write({ op: Op.Heartbeat, d: sequence })),
        );

        const send = (command: GatewayCommand) =>
          Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              if (isClosed) return yield* disconnected();
              const reply = Deferred.makeUnsafe<void, SendFailure>();

              if (!Queue.offerUnsafe(commands, { command, reply })) {
                return yield* new GatewaySendError({ shardId: id, reason: "QueueFull" });
              }

              pendingReplies.add(reply);

              return yield* restore(Deferred.await(reply)).pipe(
                Effect.onInterrupt(() => Deferred.interrupt(reply)),
                Effect.ensuring(
                  Effect.sync(() => {
                    pendingReplies.delete(reply);
                  }),
                ),
              );
            }),
          );

        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            isClosed = true;
            activeSend = Option.none();
            const error = disconnected();

            for (const reply of pendingReplies) yield* Deferred.fail(reply, error);
            pendingReplies.clear();
            yield* Queue.shutdown(commands);
          }),
        );

        const read = Effect.gen(function* () {
          while (true) {
            const frames = yield* reader.pull.pipe(Effect.mapError(socketError));

            for (const frame of frames) {
              const text = yield* decompressor
                .decode(frame)
                .pipe(Effect.mapError((cause) => new GatewaySocketError({ cause })));

              if (Option.isNone(text)) continue;

              const decoded = yield* decodeFrame(text.value).pipe(Effect.option);

              if (Option.isNone(decoded)) {
                yield* Effect.logWarning("Invalid Discord Gateway frame").pipe(
                  Effect.annotateLogs({ shardId: id }),
                );
                continue;
              }

              const payload = decoded.value;

              switch (payload.op) {
                case Op.Hello:
                  heartbeatInterval = payload.d.heartbeatInterval;
                  yield* Deferred.succeed(hello, heartbeatInterval);
                  break;
                case Op.Heartbeat:
                  yield* heartbeat.beat;
                  break;
                case Op.HeartbeatAck:
                  yield* heartbeat.ack;
                  break;
                case Op.Reconnect:
                  return yield* new Reconnect({ resume: true, invalidSession: false });
                case Op.InvalidSession:
                  return yield* new Reconnect({ resume: payload.d, invalidSession: true });
                case Op.Dispatch: {
                  const nextSequence = payload.s;
                  sequence = nextSequence;
                  session = Option.map(session, (current) => ({
                    sessionId: current.sessionId,
                    resumeUrl: current.resumeUrl,
                    sequence: nextSequence,
                  }));

                  if (Option.isSome(session)) {
                    yield* store.set(id, session.value);
                  }

                  const event = yield* decodeGatewayEvent(payload.t, payload.d).pipe(
                    Effect.tapError(reportDecodeError),
                    Effect.option,
                  );

                  if (Option.isNone(event)) break;

                  if (Predicate.isTagged(event.value, "Ready")) {
                    const nextSession: ShardSession = {
                      sessionId: event.value.data.sessionId,
                      resumeUrl: event.value.data.resumeGatewayUrl,
                      sequence: nextSequence,
                    };

                    session = Option.some(nextSession);
                    yield* store.set(id, nextSession);
                  }

                  if (
                    Predicate.isTagged(event.value, "Ready") ||
                    (Predicate.isTagged(event.value, "Resumed") && Option.isSome(session))
                  ) {
                    failures = 0;
                    activeSend = Option.some(send);
                  }

                  yield* options.onEvent(event.value);
                  break;
                }
              }
            }
          }
        });

        const waitForHello = Deferred.await(hello).pipe(
          Effect.timeoutOrElse({
            duration: 10_000,
            orElse: () =>
              Effect.fail(new GatewaySocketError({ cause: "Discord Gateway did not send Hello" })),
          }),
        );

        const handshake = waitForHello.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              yield* Option.match(stored, {
                onSome: (current) =>
                  write({
                    op: Op.Resume,
                    d: {
                      token: options.token,
                      sessionId: current.sessionId,
                      sequence: current.sequence,
                    },
                  }),
                onNone: () =>
                  options.identify(
                    write({
                      op: Op.Identify,
                      d: {
                        token: options.token,
                        properties: {
                          os: typeof process !== "undefined" ? process.platform : "unknown",
                          browser: "effecord",
                          device: "effecord",
                        },
                        intents: options.intents,
                        shard: [id, options.count],
                        ...Option.match(Option.fromUndefinedOr(options.largeThreshold), {
                          onNone: () => ({}),
                          onSome: (largeThreshold) => ({ largeThreshold }),
                        }),
                        ...Option.match(Option.fromUndefinedOr(options.presence), {
                          onNone: () => ({}),
                          onSome: (presence) => ({ presence }),
                        }),
                      },
                    }),
                  ),
              });

              yield* Deferred.succeed(started, undefined);

              return yield* Effect.never;
            }),
          ),
        );

        const applicationWrites = Effect.forever(
          Effect.gen(function* () {
            const { command, reply } = yield* Queue.take(commands);

            if (yield* Deferred.isDone(reply)) return;

            if (heartbeatInterval <= 0) {
              yield* Deferred.fail(reply, disconnected());

              return;
            }

            const reserved = Math.min(
              OUTBOUND_LIMIT,
              Math.ceil(OUTBOUND_WINDOW / heartbeatInterval) + 2,
            );

            yield* write(command, reserved).pipe(
              Effect.matchEffect({
                onSuccess: () => Deferred.succeed(reply, undefined),
                onFailure: (error) =>
                  Deferred.fail(reply, error).pipe(
                    Effect.andThen(
                      Predicate.isTagged(error, "GatewaySocketError")
                        ? Effect.fail(error)
                        : Effect.void,
                    ),
                  ),
              }),
            );
          }),
        );

        return yield* Effect.raceAllFirst([
          read,
          waitForHello.pipe(Effect.flatMap(heartbeat.run)),
          handshake,
          applicationWrites,
        ]).pipe(
          Effect.tapError((error) =>
            Predicate.isTagged(error, "GatewaySocketError") &&
            Option.isSome(Option.fromUndefinedOr(error.closeCode))
              ? Effect.void
              : writer
                  .write(new Socket.CloseEvent(3000, "Reconnecting"))
                  .pipe(Effect.timeoutOption(1_000), Effect.ignore),
          ),
        );
      }),
    );

  const sleepBackoff = Effect.suspend(() => {
    const delay = Math.min(60_000, 500 * 2 ** failures);
    failures++;

    return Effect.sleep(delay);
  });

  const sleepReidentifyDelay = Random.next.pipe(
    Effect.flatMap((sample) => Effect.sleep(Math.floor(1_000 + sample * 4_000))),
  );

  const run = Effect.gen(function* () {
    while (true) {
      const stored = yield* store.get(id);
      const error = yield* Effect.flip(connect(stored));

      yield* Match.value(error).pipe(
        Match.tagsExhaustive({
          GatewayDiscoveryError: (discoveryError) => Effect.fail(discoveryError),
          Reconnect: (reconnect) =>
            Effect.gen(function* () {
              if (!reconnect.resume) yield* store.clear(id);

              if (reconnect.invalidSession) {
                yield* sleepReidentifyDelay;

                return;
              }

              if (failures === 0) {
                failures++;

                return;
              }

              yield* sleepBackoff;
            }),
          GatewaySocketError: (socketFailure) =>
            Option.match(Option.fromUndefinedOr(socketFailure.closeCode), {
              onNone: () => sleepBackoff,
              onSome: (closeCode) =>
                Match.value(classifyCloseCode(closeCode)).pipe(
                  Match.tagsExhaustive({
                    Fatal: (fatal) =>
                      Effect.fail(
                        new GatewayFatalClose({
                          shardId: id,
                          code: fatal.code,
                          reason: fatal.reason,
                        }),
                      ),
                    Reidentify: () => store.clear(id).pipe(Effect.andThen(sleepReidentifyDelay)),
                    Resume: () => sleepBackoff,
                  }),
                ),
            }),
          GatewaySendError: () => sleepBackoff,
          GatewayZombieConnection: () => sleepBackoff,
        }),
      );
    }
  });

  yield* FiberHandle.run(supervisor, (options.startAfter ?? Effect.void).pipe(Effect.andThen(run)));

  return {
    send: (command: GatewayCommand) =>
      Effect.suspend(() =>
        Option.match(activeSend, {
          onNone: () => Effect.fail(disconnected()),
          onSome: (deliver) => deliver(command),
        }),
      ),
    started: Deferred.await(started),
    awaitFailure: FiberHandle.join(supervisor),
  };
});

export type Shard = Effect.Success<ReturnType<typeof startShard>>;
