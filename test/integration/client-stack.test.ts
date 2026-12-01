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
  Command,
  Components,
  createInteractionHttpHandler,
  DISCORD_API_URL,
  DiscordCache,
  DiscordClient,
  DiscordConfig,
  DiscordGateway,
  DiscordRest,
  EmbedBuilder,
  GatewayOpcode,
  InteractionModels,
  InteractionRouter,
  makeGatewayIntents,
  MemoryShardStateStore,
  MessageModels,
  ModalBuilder,
  SlashCommand,
  toWebFetchHandler,
  userMention,
  VoiceServerUpdate,
} from "effecord";
import {
  Components as SubpathComponents,
  EmbedBuilder as SubpathEmbedBuilder,
  ModalBuilder as SubpathModalBuilder,
} from "effecord/builders";
import {
  Command as SubpathCommand,
  createInteractionHttpHandler as subpathCreateInteractionHttpHandler,
  InteractionRouter as SubpathInteractionRouter,
  SlashCommand as SubpathSlashCommand,
  toWebFetchHandler as subpathToWebFetchHandler,
} from "effecord/interactions";
import { ChannelId, GuildId, MessageId, UserId } from "effecord/model";
import { userMention as subpathUserMention } from "effecord/util";

import { makeCompressor } from "../gateway/compression-fixtures";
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

        const live = DiscordCache.layer({ dmMessages: { maxEntries: 5 } }).pipe(
          Layer.provideMerge(gatewayLayer),
          Layer.provide(Layer.merge(config, Layer.succeed(HttpClient.HttpClient, http))),
        );

        const scope = yield* Scope.make();
        const services = yield* Scope.provide(scope)(Layer.build(live));
        const gateway = Context.get(services, DiscordGateway);
        const cache = Context.get(services, DiscordCache);
        const rest = Context.get(services, DiscordRest);

        const socket = yield* Queue.take(mock.connections);
        expect(socket.url).toBe(
          "wss://gateway.discord.test/?v=10&encoding=json&compress=zlib-stream",
        );
        const compressor = yield* makeCompressor("zlib-stream");
        yield* socket.receiveFrame(
          yield* compressor.encode(
            JSON.stringify({ op: GatewayOpcode.Hello, d: { heartbeat_interval: 40_000 } }),
          ),
        );
        expect(yield* Queue.take(socket.sent)).toMatchObject({
          op: GatewayOpcode.Identify,
          d: { token: "integration-test", shard: [0, 1], intents: 33_281 },
        });

        const incoming = yield* gateway
          .fromEvent("MessageCreate")
          .pipe(Stream.runHead, Effect.forkChild);

        yield* TestClock.adjust(0);
        yield* socket.receiveFrame(
          yield* compressor.encode(
            JSON.stringify({ op: GatewayOpcode.Dispatch, t: "READY", s: 1, d: gatewayReady }),
          ),
        );
        yield* socket.receiveFrame(
          yield* compressor.encode(
            JSON.stringify({ op: GatewayOpcode.Dispatch, t: "MESSAGE_CREATE", s: 2, d: posted }),
          ),
        );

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

test("DiscordClient.layerWithCacheAndDependencies wires REST proxy, Gateway identify options, and tiered cache in one layer", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const mock = yield* makeMockGateway;
        const urls: Array<string> = [];
        const proxyBase = "http://discord-proxy.local/api/v10";

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            urls.push(request.url);

            if (request.method === "GET" && request.url === `${proxyBase}/gateway/bot`) {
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

            return HttpClientResponse.fromWeb(
              request,
              Response.json({ ...posted, id: replyId.toString(), content: "ok" }),
            );
          }),
        );

        const startupPresence = {
          since: null,
          activities: [{ name: "Effecord", type: 0 }],
          status: "online",
          afk: false,
        } as const;

        const clientLayer = DiscordClient.layerWithCacheAndDependencies({
          token: Redacted.make("client-token"),
          intents: makeGatewayIntents("Guilds", "GuildMessages", "MessageContent"),
          compression: "none",
          presence: startupPresence,
          largeThreshold: 100,
          rest: {
            baseUrl: `${proxyBase}/`,
            globalRateLimit: 100,
          },
          cache: {
            dmMessages: { maxEntries: 5 },
          },
        }).pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(HttpClient.HttpClient, http),
              mock.layer,
              MemoryShardStateStore,
            ),
          ),
        );

        const services = yield* Layer.build(clientLayer);
        const gateway = Context.get(services, DiscordGateway);
        const cache = Context.get(services, DiscordCache);
        const rest = Context.get(services, DiscordRest);

        const socket = yield* Queue.take(mock.connections);
        expect(socket.url).toBe("wss://gateway.discord.test/?v=10&encoding=json");
        yield* socket.receive({ op: GatewayOpcode.Hello, d: { heartbeat_interval: 40_000 } });

        expect(yield* Queue.take(socket.sent)).toMatchObject({
          op: GatewayOpcode.Identify,
          d: {
            large_threshold: 100,
            presence: startupPresence,
          },
        });

        const incoming = yield* gateway
          .fromEvent("MessageCreate")
          .pipe(Stream.runHead, Effect.forkChild);

        yield* TestClock.adjust(0);
        yield* socket.receive({ op: GatewayOpcode.Dispatch, t: "READY", s: 1, d: gatewayReady });
        yield* socket.receive({ op: GatewayOpcode.Dispatch, t: "MESSAGE_CREATE", s: 2, d: posted });
        yield* Fiber.join(incoming);
        yield* TestClock.adjust(0);

        expect(Option.isSome(yield* cache.getMessage(channelId, messageId))).toBe(true);
        yield* rest.messages.create({ channelId, body: { content: "ok" } });
        expect(urls).toEqual([
          `${proxyBase}/gateway/bot`,
          `${proxyBase}/channels/${channelId}/messages`,
        ]);

        const sampleUserId = yield* Schema.decodeEffect(UserId)("123");
        expect(userMention(sampleUserId)).toBe("<@123>");
        expect(subpathUserMention(sampleUserId)).toBe("<@123>");
        expect(InteractionRouter).toBe(SubpathInteractionRouter);
        expect(Command).toBe(SubpathCommand);
        expect(SlashCommand).toBe(SubpathSlashCommand);
        expect(createInteractionHttpHandler).toBe(subpathCreateInteractionHttpHandler);
        expect(toWebFetchHandler).toBe(subpathToWebFetchHandler);
        expect(EmbedBuilder).toBe(SubpathEmbedBuilder);
        expect(Components).toBe(SubpathComponents);
        expect(ModalBuilder).toBe(SubpathModalBuilder);

        const voiceServer = yield* Schema.decodeEffect(VoiceServerUpdate)({
          token: "voice-token",
          guild_id: "3",
          endpoint: null,
        });

        expect(Redacted.isRedacted(voiceServer.token)).toBe(true);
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

const guildId = Schema.decodeSync(GuildId)("100000000000000001");

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const signHttpInteraction = async (
  privateKey: CryptoKey,
  body: string,
  timestamp = "1733011200",
): Promise<Request> => {
  const timestampBytes = new TextEncoder().encode(timestamp);
  const bodyBytes = new TextEncoder().encode(body);
  const message = new Uint8Array(timestampBytes.byteLength + bodyBytes.byteLength);

  message.set(timestampBytes, 0);
  message.set(bodyBytes, timestampBytes.byteLength);

  const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", privateKey, message));

  return new Request("https://interactions.effecord.test/discord", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-ed25519": toHex(signature),
      "x-signature-timestamp": timestamp,
    },
    body,
  });
};

test("DiscordClient.layerWithCacheAndDependencies negotiates zstd-stream and supports chunkGuild end-to-end", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const mock = yield* makeMockGateway;

        const http = HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({
                url: "wss://gateway.discord.test/",
                shards: 1,
                session_start_limit: {
                  total: 1_000,
                  remaining: 1_000,
                  reset_after: 600_000,
                  max_concurrency: 1,
                },
              }),
            ),
          ),
        );

        const clientLayer = DiscordClient.layerWithCacheAndDependencies({
          token: Redacted.make("zstd-token"),
          intents: makeGatewayIntents("Guilds", "GuildMembers"),
          compression: "zstd-stream",
        }).pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(HttpClient.HttpClient, http),
              mock.layer,
              MemoryShardStateStore,
            ),
          ),
        );

        const services = yield* Layer.build(clientLayer);
        const gateway = Context.get(services, DiscordGateway);
        const socket = yield* Queue.take(mock.connections);

        expect(socket.url).toBe(
          "wss://gateway.discord.test/?v=10&encoding=json&compress=zstd-stream",
        );

        const compressor = yield* makeCompressor("zstd-stream");
        yield* socket.receiveFrame(
          yield* compressor.encode(
            JSON.stringify({ op: GatewayOpcode.Hello, d: { heartbeat_interval: 40_000 } }),
          ),
        );
        yield* Queue.take(socket.sent);

        const readyReceived = yield* gateway
          .fromEvent("Ready")
          .pipe(Stream.runHead, Effect.forkChild);

        yield* TestClock.adjust(0);
        yield* socket.receiveFrame(
          yield* compressor.encode(
            JSON.stringify({ op: GatewayOpcode.Dispatch, t: "READY", s: 1, d: gatewayReady }),
          ),
        );
        Option.getOrThrow(yield* Fiber.join(readyReceived));

        const pending = yield* gateway
          .chunkGuild({ guildId, query: "mem", limit: 10 })
          .pipe(Effect.forkChild);

        const command = yield* Queue.take(socket.sent);

        expect(command).toMatchObject({
          op: GatewayOpcode.RequestGuildMembers,
          d: { guild_id: guildId.toString(), query: "mem", limit: 10, nonce: "effecord-0" },
        });

        const makeChunk = (index: number, userId: string) => ({
          op: GatewayOpcode.Dispatch,
          t: "GUILD_MEMBERS_CHUNK",
          s: index + 2,
          d: {
            guild_id: guildId.toString(),
            nonce: "effecord-0",
            chunk_index: index,
            chunk_count: 2,
            members: [
              {
                user: { ...gatewayUser, id: userId, username: `member-${userId}` },
                roles: [],
                deaf: false,
                mute: false,
                flags: 0,
              },
            ],
          },
        });

        yield* socket.receiveFrame(yield* compressor.encode(JSON.stringify(makeChunk(1, "61"))));
        yield* socket.receiveFrame(yield* compressor.encode(JSON.stringify(makeChunk(0, "60"))));

        const result = yield* Fiber.join(pending);

        expect(result.chunkCount).toBe(2);
        expect(result.members.map((member) => member.user?.username)).toEqual([
          "member-60",
          "member-61",
        ]);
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

test("HTTP interactions end-to-end dispatch SlashCommand, EmbedBuilder, V1/V2 Components, and ModalBuilder over Ed25519 POST", async () => {
  const keypair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);

  if (!("publicKey" in keypair) || !("privateKey" in keypair)) {
    return Promise.reject(new Error("Expected Ed25519 CryptoKeyPair"));
  }

  const publicKey = toHex(new Uint8Array(await crypto.subtle.exportKey("raw", keypair.publicKey)));

  const announceCommand = SubpathSlashCommand.guild("announce", "Send an announcement")
    .string("message", "Announcement text", { required: true })
    .integer("count", "Optional repeat count")
    .handle((ctx, options) =>
      Effect.gen(function* () {
        const repeatCount = Option.getOrElse(options.count, () => 1);

        const embed = yield* SubpathEmbedBuilder.empty()
          .title(`Announcement in #${ctx.channel.name}`)
          .description(options.message)
          .color("#5865F2")
          .field("Count", String(repeatCount), true)
          .footer("Effecord")
          .buildEffect();

        const row = SubpathComponents.actionRow(
          SubpathComponents.primaryButton({ customId: "ack", label: "Acknowledge" }),
          SubpathComponents.linkButton({ url: "https://effecord.test", label: "Docs" }),
        );

        return {
          type: InteractionModels.InteractionCallbackType.enums.ChannelMessageWithSource,
          data: {
            embeds: [embed],
            components: [row],
          },
        };
      }),
    );

  const panelCommand = SubpathSlashCommand.guild("panel", "Render a V2 component panel")
    .string("heading", "Panel heading", { required: true })
    .handle((_ctx, options) =>
      Effect.succeed({
        type: InteractionModels.InteractionCallbackType.enums.ChannelMessageWithSource,
        data: {
          flags: new MessageModels.MessageBitSet({ bits: 0n }).add("IsComponentsV2"),
          components: [
            SubpathComponents.container({
              accentColor: 0x5865f2,
              components: [
                SubpathComponents.textDisplay(`# ${options.heading}`),
                SubpathComponents.smallSeparator(),
                SubpathComponents.section(
                  SubpathComponents.primaryButton({ customId: "refresh_panel", label: "Refresh" }),
                  "Live status section",
                ),
              ],
            }),
          ],
        },
      }),
    );

  const feedbackCommand = SubpathSlashCommand.guild("feedback", "Open feedback modal").handle(() =>
    Effect.succeed(
      SubpathModalBuilder.make("feedback_modal", "Send Feedback")
        .textDisplay("Tell us what you think.")
        .textInput({
          customId: "note",
          label: "Note",
          style: MessageModels.TextInputStyle.enums.Short,
          required: true,
        })
        .toResponse(),
    ),
  );

  const router = SubpathInteractionRouter.make({
    commands: [announceCommand, panelCommand, feedbackCommand],
  });

  const httpHandler = subpathCreateInteractionHttpHandler({ publicKey, router });
  const fetchHandler = subpathToWebFetchHandler(httpHandler);

  const baseGuildInteraction = {
    id: "900000000000000002",
    application_id: "920000000000000001",
    type: 2,
    token: "cmd-secret-token",
    version: 1,
    guild_id: guildId.toString(),
    channel_id: "300000000000000001",
    channel: {
      id: "300000000000000001",
      guild_id: guildId.toString(),
      type: 0,
      name: "announcements",
    },
    member: {
      user: {
        id: "53908099506183680",
        username: "mason",
        discriminator: "0",
        global_name: "Mason",
        avatar: null,
      },
      roles: [],
      joined_at: "2026-01-01T00:00:00.000Z",
      deaf: false,
      mute: false,
      flags: 0,
      permissions: "2048",
    },
    context: 0,
    authorizing_integration_owners: { "0": guildId.toString() },
  } as const;

  const announceRes = await fetchHandler(
    await signHttpInteraction(
      keypair.privateKey,
      JSON.stringify({
        ...baseGuildInteraction,
        data: {
          id: "910000000000000001",
          name: "announce",
          type: 1,
          guild_id: guildId.toString(),
          options: [
            { type: 3, name: "message", value: "Release v1.0 is live!" },
            { type: 4, name: "count", value: 3 },
          ],
        },
      }),
    ),
  );

  expect(announceRes.status).toBe(200);
  expect(await announceRes.json()).toEqual({
    type: 4,
    data: {
      embeds: [
        {
          title: "Announcement in #announcements",
          description: "Release v1.0 is live!",
          color: 0x5865f2,
          fields: [{ name: "Count", value: "3", inline: true }],
          footer: { text: "Effecord" },
        },
      ],
      components: [
        {
          type: 1,
          components: [
            { type: 2, style: 1, custom_id: "ack", label: "Acknowledge" },
            { type: 2, style: 5, url: "https://effecord.test", label: "Docs" },
          ],
        },
      ],
    },
  });

  const panelRes = await fetchHandler(
    await signHttpInteraction(
      keypair.privateKey,
      JSON.stringify({
        ...baseGuildInteraction,
        data: {
          id: "910000000000000002",
          name: "panel",
          type: 1,
          guild_id: guildId.toString(),
          options: [{ type: 3, name: "heading", value: "System Status" }],
        },
      }),
    ),
  );

  expect(panelRes.status).toBe(200);
  expect(await panelRes.json()).toEqual({
    type: 4,
    data: {
      flags: 1 << 15,
      components: [
        {
          type: 17,
          accent_color: 0x5865f2,
          components: [
            { type: 10, content: "# System Status" },
            { type: 14, spacing: 1 },
            {
              type: 9,
              components: [{ type: 10, content: "Live status section" }],
              accessory: { type: 2, style: 1, custom_id: "refresh_panel", label: "Refresh" },
            },
          ],
        },
      ],
    },
  });

  const feedbackRes = await fetchHandler(
    await signHttpInteraction(
      keypair.privateKey,
      JSON.stringify({
        ...baseGuildInteraction,
        data: {
          id: "910000000000000003",
          name: "feedback",
          type: 1,
          guild_id: guildId.toString(),
        },
      }),
    ),
  );

  expect(feedbackRes.status).toBe(200);
  expect(await feedbackRes.json()).toEqual({
    type: 9,
    data: {
      custom_id: "feedback_modal",
      title: "Send Feedback",
      components: [
        { type: 10, content: "Tell us what you think." },
        {
          type: 18,
          label: "Note",
          component: {
            type: 4,
            custom_id: "note",
            style: 1,
            required: true,
          },
        },
      ],
    },
  });
});
