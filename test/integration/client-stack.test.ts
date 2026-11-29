import { expect, test } from "bun:test";
import {
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Queue,
  Random,
  Redacted,
  Schema,
  Scope,
  Stream,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import {
  DISCORD_API_URL,
  DiscordCache,
  DiscordConfig,
  DiscordGateway,
  DiscordRest,
  GatewayOpcode,
  makeGatewayIntents,
  MemoryShardStateStore,
} from "effecord";
import { ChannelId, MessageId } from "effecord/model";

import { gatewayReady, gatewayUser, makeMockGateway } from "../gateway/fixtures";

const posted = {
  id: "100",
  channel_id: "15",
  author: gatewayUser,
  content: "ping",
  timestamp: "2026-03-01T00:00:00.000Z",
  edited_timestamp: null,
  tts: false,
  mention_everyone: false,
  mentions: [],
  mention_roles: [],
  attachments: [],
  embeds: [],
  pinned: false,
  type: 0,
};

const channelId = Schema.decodeSync(ChannelId)(posted.channel_id);
const messageId = Schema.decodeSync(MessageId)(posted.id);
const replyId = Schema.decodeSync(MessageId)("101");

test("public REST, Gateway, and cache layers discover, handle, and reply to a Discord message", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const mock = yield* makeMockGateway;
        const requests: Array<{ readonly method: string; readonly url: string }> = [];

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            requests.push({ method: request.method, url: request.url });
            expect(request.headers["authorization"]).toBe("Bot integration-test");

            if (request.method === "GET" && request.url === `${DISCORD_API_URL}/gateway/bot`) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  url: "wss://gateway.discord.test/",
                  shards: 1,
                  session_start_limit: {
                    total: 1_000,
                    remaining: 5,
                    reset_after: 600_000,
                    max_concurrency: 1,
                  },
                }),
              );
            }

            if (
              request.method === "POST" &&
              request.url === `${DISCORD_API_URL}/channels/${channelId}/messages`
            ) {
              if (!Predicate.isTagged(request.body, "Uint8Array"))
                throw new Error("Expected the REST JSON body");
              const body = new TextDecoder().decode(request.body.body);
              expect(JSON.parse(body)).toEqual({ content: "pong: ping" });

              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  ...posted,
                  id: replyId.toString(),
                  content: "pong: ping",
                }),
              );
            }

            throw new Error(`Unexpected request ${request.method} ${request.url}`);
          }),
        );

        const config = DiscordConfig.layer({
          token: Redacted.make("integration-test"),
          intents: makeGatewayIntents("Guilds", "GuildMessages", "MessageContent"),
        });

        const gatewayLayer = DiscordGateway.layerWithDependencies.pipe(
          Layer.provideMerge(
            Layer.mergeAll(DiscordRest.layerConfig, mock.layer, MemoryShardStateStore),
          ),
        );

        const live = DiscordCache.layer({ maxMessagesPerChannel: 5 }).pipe(
          Layer.provideMerge(gatewayLayer),
          Layer.provide(Layer.merge(config, Layer.succeed(HttpClient.HttpClient, http))),
        );

        const scope = yield* Scope.make();
        const services = yield* Scope.provide(scope)(Layer.build(live));
        const gateway = Context.get(services, DiscordGateway);
        const cache = Context.get(services, DiscordCache);
        const rest = Context.get(services, DiscordRest);

        const socket = yield* Queue.take(mock.connections);
        expect(socket.url).toBe("wss://gateway.discord.test/?v=10&encoding=json");
        yield* socket.receive({ op: GatewayOpcode.Hello, d: { heartbeat_interval: 40_000 } });
        expect(yield* Queue.take(socket.sent)).toMatchObject({
          op: GatewayOpcode.Identify,
          d: { token: "integration-test", shard: [0, 1], intents: 33_281 },
        });

        const incoming = yield* gateway
          .fromEvent("MessageCreate")
          .pipe(Stream.runHead, Effect.forkChild);

        yield* TestClock.adjust(0);
        yield* socket.receive({ op: GatewayOpcode.Dispatch, t: "READY", s: 1, d: gatewayReady });
        yield* socket.receive({ op: GatewayOpcode.Dispatch, t: "MESSAGE_CREATE", s: 2, d: posted });

        const published = Option.getOrThrow(yield* Fiber.join(incoming));
        expect(published.data.id).toBe(messageId);
        yield* TestClock.adjust(0);

        const cached = Option.getOrThrow(
          yield* cache.getMessage(published.data.channelId, published.data.id),
        );

        expect(cached).toEqual(published.data);

        const reply = yield* rest.messages.create({
          channelId: cached.channelId,
          body: {
            content: `pong: ${cached.content}`,
          },
        });

        expect(reply.id).toBe(replyId);
        expect(reply.content).toBe("pong: ping");
        expect(requests).toEqual([
          { method: "GET", url: `${DISCORD_API_URL}/gateway/bot` },
          { method: "POST", url: `${DISCORD_API_URL}/channels/${channelId}/messages` },
        ]);

        const consumer = yield* gateway
          .handleEvent("UnknownEvent", () => Effect.void)
          .pipe(Effect.forkChild);

        yield* TestClock.adjust(0);
        yield* Scope.close(scope, Exit.void);
        yield* socket.closed;
        const consumerExit = yield* Fiber.await(consumer);
        expect(Exit.isSuccess(consumerExit) || Exit.hasInterrupts(consumerExit)).toBe(true);
        yield* TestClock.adjust("1 minute");
        expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
        expect(yield* Queue.poll(mock.connections)).toEqual(Option.none());
      }),
    ).pipe(
      Effect.provide(TestClock.layer()),
      Effect.provideService(Random.Random, {
        nextIntUnsafe: () => 0,
        nextDoubleUnsafe: () => 0.25,
      }),
    ),
  );
});
