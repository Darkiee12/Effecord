import { expect, test } from "bun:test";
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Redacted,
  Ref,
  Schema,
  Scope,
  Stream,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { DiscordCache } from "@/cache/client";
import {
  DiscordCacheDrivers,
  makeMemoryCacheDrivers,
  memoryDriver,
  memoryParentDriver,
} from "@/cache/driver";
import { resolveCacheSettings, type CacheOptions } from "@/cache/settings";
import { channelGuild } from "@/cache/updater";
import { DiscordGateway, type GatewayDispatch } from "@/gateway/client";
import { ChannelId, GatewayChannel } from "@/model/channel";
import { decodeGatewayEvent } from "@/model/gateway";
import { GuildId } from "@/model/guild";
import { MessageId } from "@/model/message";
import { RoleId } from "@/model/role";
import { UserId } from "@/model/user";
import { DISCORD_API_URL, DiscordRest } from "@/rest/client";
import { gatewayReady } from "../gateway/fixtures";

const guildId = Schema.decodeSync(GuildId)("3");
const channelId = Schema.decodeSync(ChannelId)("5");
const threadId = Schema.decodeSync(ChannelId)("6");
const roleId = Schema.decodeSync(RoleId)("7");
const userId = Schema.decodeSync(UserId)("8");
const botId = Schema.decodeSync(UserId)(gatewayReady.user.id);
const messageId = Schema.decodeSync(MessageId)("9");
const nextId = Schema.decodeSync(MessageId)("10");
const lastId = Schema.decodeSync(MessageId)("11");

const user = {
  id: userId.toString(),
  username: "member",
  discriminator: "0",
  global_name: null,
  avatar: null,
};

const channel = {
  id: channelId.toString(),
  guild_id: guildId.toString(),
  type: 0,
  name: "general",
};

const thread = {
  id: threadId.toString(),
  parent_id: channel.id,
  guild_id: channel.guild_id,
  type: 11,
  name: "thread",
};

const role = {
  id: roleId.toString(),
  name: "member",
  color: 0,
  colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
  hoist: false,
  position: 0,
  permissions: "2048",
  managed: false,
  mentionable: false,
  flags: 0,
};

const timestamp = "2026-02-01T00:00:00.000Z";

const member = {
  user,
  roles: [role.id],
  joined_at: timestamp,
  deaf: false,
  mute: false,
  flags: 0,
  nick: "nickname",
};

const voice = {
  guild_id: channel.guild_id,
  user_id: user.id,
  channel_id: channel.id,
  session_id: "voice-session",
  deaf: false,
  mute: false,
  self_deaf: false,
  self_mute: false,
  self_video: false,
  suppress: false,
};

const presence = {
  guild_id: channel.guild_id,
  user: { id: user.id },
  status: "online",
  activities: [],
  client_status: { web: "online" },
};

const guild = {
  id: channel.guild_id,
  name: "Effecord Test Guild",
  icon: null,
  splash: null,
  owner_id: user.id,
  afk_channel_id: null,
  afk_timeout: 300,
  verification_level: 0,
  default_message_notifications: 0,
  explicit_content_filter: 0,
  roles: [role],
  emojis: [],
  features: [],
  mfa_level: 0,
  application_id: null,
  system_channel_id: null,
  system_channel_flags: 0,
  rules_channel_id: null,
  vanity_url_code: null,
  description: null,
  banner: null,
  premium_tier: 0,
  preferred_locale: "en-US",
  public_updates_channel_id: null,
  nsfw_level: 0,
  premium_progress_bar_enabled: false,
  safety_alerts_channel_id: null,
  joined_at: timestamp,
  large: false,
  member_count: 1,
  voice_states: [voice],
  members: [member],
  channels: [channel],
  threads: [thread],
  presences: [presence],
};

const message = {
  id: messageId.toString(),
  channel_id: channel.id,
  guild_id: guild.id,
  author: user,
  content: "original",
  timestamp,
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

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestClock.layer())));

const launch = (options?: CacheOptions, drivers?: Layer.Layer<DiscordCacheDrivers>) =>
  Effect.gen(function* () {
    const received = yield* Queue.unbounded<{
      readonly dispatch: GatewayDispatch;
      readonly processed: Deferred.Deferred<void>;
    }>();

    const stopped = yield* Deferred.make<void>();
    let previous: Deferred.Deferred<void> | undefined;
    let index = 0;

    const dispatches = Stream.fromEffectRepeat(
      Effect.suspend(() =>
        (previous === undefined ? Effect.void : Deferred.succeed(previous, undefined)).pipe(
          Effect.andThen(Queue.take(received)),
          Effect.map(({ dispatch, processed }) => {
            previous = processed;

            return dispatch;
          }),
        ),
      ),
    ).pipe(Stream.ensuring(Deferred.succeed(stopped, undefined)));

    const gateway = DiscordGateway.of({
      shardCount: 2,
      dispatches,
      events: Stream.empty,
      fromEvent: () => Stream.empty,
      handleEvent: () => Effect.void,
      send: () => Effect.void,
      sendForGuild: () => Effect.void,
      awaitFailure: Effect.never,
    });

    const cacheLayer =
      drivers === undefined
        ? DiscordCache.layer(options)
        : DiscordCache.layerWithDrivers(options).pipe(Layer.provide(drivers));

    const services = yield* Layer.build(
      cacheLayer.pipe(Layer.provide(Layer.succeed(DiscordGateway, gateway))),
    );

    const cache = Context.get(services, DiscordCache);

    const emit = (name: string, data: Schema.Json, dispatchIndex?: number) =>
      Effect.gen(function* () {
        const event = yield* decodeGatewayEvent(name, data);
        const processed = yield* Deferred.make<void>();
        const currentIndex = dispatchIndex ?? index;
        index = currentIndex + 1;
        yield* Queue.offer(received, {
          dispatch: { index: currentIndex, shardId: 0, event },
          processed,
        });
        yield* Deferred.await(processed);
      });

    return { cache, emit, stopped: Deferred.await(stopped) };
  });

test("memory drivers keep FIFO insert order, expire at the TTL boundary, and isolate parents", async () => {
  await run(
    Effect.gen(function* () {
      const entities = yield* memoryDriver<string, number>({ maxEntries: 2, ttlMillis: 100 });
      yield* entities.set("a", 1);
      yield* TestClock.adjust(20);
      yield* entities.set("b", 2);
      yield* entities.set("a", 3);
      yield* entities.set("c", 4);
      expect(yield* entities.entries).toEqual([
        ["b", 2],
        ["c", 4],
      ]);
      yield* TestClock.adjust(99);
      expect(yield* entities.get("b")).toEqual(Option.some(2));
      yield* TestClock.adjust(1);
      expect(yield* entities.entries).toEqual([]);

      const children = yield* memoryParentDriver<string, string, number>({
        maxEntries: 1,
        ttlMillis: 20,
      });

      yield* children.set("p", "a", 1);
      yield* children.set("q", "a", 2);
      yield* children.set("p", "b", 3);
      expect(yield* children.get("p", "a")).toEqual(Option.none());
      expect(yield* children.get("q", "a")).toEqual(Option.some(2));
      yield* children.deleteParent("p");
      expect(yield* children.entries("p")).toEqual([]);
      expect(yield* children.entries("q")).toEqual([["a", 2]]);
      yield* TestClock.adjust(20);
      expect(yield* children.entries("q")).toEqual([]);
    }),
  );
});

test("Ready and guild snapshots hydrate nested entities and distinguish outage from removal", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({ maxMessagesPerChannel: 2, cachePresences: true });
      yield* emit("READY", { ...gatewayReady, guilds: [{ id: guild.id, unavailable: true }] });
      expect(Option.getOrThrow(yield* cache.getUser(botId)).username).toBe(
        gatewayReady.user.username,
      );
      expect(yield* cache.getGuild(guildId)).toEqual(
        Option.some({ id: guildId, unavailable: true }),
      );

      yield* emit("GUILD_CREATE", guild);
      expect(Option.getOrThrow(yield* cache.getGuild(guildId))).toMatchObject({
        unavailable: false,
        guild: { name: guild.name },
      });
      expect(Option.getOrThrow(yield* cache.getChannel(channelId))).toMatchObject({
        name: "general",
      });
      expect(Option.getOrThrow(yield* cache.getChannel(threadId))).toMatchObject({
        parentId: channelId,
      });
      expect(Option.getOrThrow(yield* cache.getRole(guildId, roleId)).name).toBe(role.name);
      expect(Option.getOrThrow(yield* cache.getMember(guildId, userId)).nick).toBe(member.nick);
      expect(Option.getOrThrow(yield* cache.getVoiceState(guildId, userId)).channelId).toBe(
        channelId,
      );
      expect(Option.getOrThrow(yield* cache.getPresence(guildId, userId)).status).toBe("online");

      yield* emit("GUILD_UPDATE", { id: guild.id, name: "Renamed Guild" });
      yield* emit("GUILD_MEMBER_UPDATE", {
        guild_id: guild.id,
        user,
        roles: [role.id],
        nick: null,
      });
      expect(Option.getOrThrow(yield* cache.getMember(guildId, userId))).toMatchObject({
        mute: false,
        nick: null,
      });
      yield* emit("GUILD_ROLE_UPDATE", { guild_id: guild.id, role: { ...role, name: "editor" } });
      expect(Option.getOrThrow(yield* cache.getRole(guildId, roleId)).name).toBe("editor");
      yield* emit("GUILD_ROLE_DELETE", { guild_id: guild.id, role_id: role.id });
      expect(yield* cache.getRole(guildId, roleId)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getMember(guildId, userId)).roles).toEqual([]);

      yield* emit("MESSAGE_CREATE", { ...message, channel_id: thread.id });
      yield* emit("GUILD_DELETE", { id: guild.id, unavailable: true });
      expect(Option.getOrThrow(yield* cache.getGuild(guildId))).toMatchObject({
        unavailable: true,
        guild: { name: "Renamed Guild" },
      });
      expect(Option.isSome(yield* cache.getMessage(threadId, messageId))).toBe(true);
      yield* emit("GUILD_CREATE", { ...guild, name: "Returned Guild" });
      expect(Option.getOrThrow(yield* cache.getGuild(guildId))).toMatchObject({
        unavailable: false,
        guild: { name: "Returned Guild" },
      });
      yield* emit("GUILD_DELETE", { id: guild.id });
      expect(yield* cache.getGuild(guildId)).toEqual(Option.none());
      expect(yield* cache.getChannel(channelId)).toEqual(Option.none());
      expect(yield* cache.getChannel(threadId)).toEqual(Option.none());
      expect(yield* cache.getRole(guildId, roleId)).toEqual(Option.none());
      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getMessage(threadId, messageId)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getUser(userId)).username).toBe(user.username);
    }),
  );
});

test("message cache merges patches, evicts oldest messages, and drops a channel's thread messages", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({ maxMessagesPerChannel: 2 });
      yield* emit("CHANNEL_CREATE", channel);
      yield* emit("CHANNEL_UPDATE", { ...channel, name: "renamed-channel" });
      expect(Option.getOrThrow(yield* cache.getChannel(channelId))).toMatchObject({
        name: "renamed-channel",
      });
      yield* emit("MESSAGE_UPDATE", {
        id: message.id,
        channel_id: channel.id,
        content: "patch of evicted message",
      });
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      yield* emit("MESSAGE_CREATE", message);
      yield* emit("MESSAGE_CREATE", { ...message, id: nextId.toString() });
      yield* emit("MESSAGE_UPDATE", {
        id: nextId.toString(),
        channel_id: channel.id,
        edited_timestamp: null,
        content: "edited",
      });
      expect(Option.getOrThrow(yield* cache.getMessage(channelId, nextId))).toMatchObject({
        content: "edited",
        editedTimestamp: null,
        author: { id: userId },
        guildId,
      });
      yield* emit("MESSAGE_CREATE", { ...message, id: lastId.toString() });
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getMessage(channelId, nextId))).toBe(true);
      yield* emit("MESSAGE_DELETE_BULK", {
        ids: [nextId.toString(), lastId.toString()],
        channel_id: channel.id,
      });
      expect(yield* cache.getMessage(channelId, nextId)).toEqual(Option.none());
      expect(yield* cache.getMessage(channelId, lastId)).toEqual(Option.none());
      yield* emit("MESSAGE_CREATE", message);
      yield* emit("MESSAGE_DELETE", { id: message.id, channel_id: channel.id });
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());

      yield* emit("THREAD_CREATE", thread);
      yield* emit("MESSAGE_CREATE", { ...message, channel_id: thread.id });
      yield* emit("CHANNEL_DELETE", channel);
      expect(yield* cache.getChannel(channelId)).toEqual(Option.none());
      expect(yield* cache.getChannel(threadId)).toEqual(Option.none());
      expect(yield* cache.getMessage(threadId, messageId)).toEqual(Option.none());
    }),
  );
});

test("guild removal drops younger messages even after their channel metadata expires", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({ maxMessagesPerChannel: 2, ttlMillis: 100 });
      yield* emit("GUILD_CREATE", guild);
      yield* TestClock.adjust(60);
      yield* emit("MESSAGE_CREATE", message);
      yield* TestClock.adjust(40);
      expect(yield* cache.getChannel(channelId)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getMessage(channelId, messageId)).guildId).toBe(
        guildId,
      );

      yield* emit("GUILD_DELETE", { id: guild.id });
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
    }),
  );
});

test("channel deletion and a fresh Ready clear child entries younger than expired metadata", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({ maxMessagesPerChannel: 2, ttlMillis: 100 });
      yield* emit("GUILD_CREATE", guild);
      yield* TestClock.adjust(60);
      yield* emit("MESSAGE_CREATE", { ...message, channel_id: thread.id });
      yield* emit("GUILD_MEMBER_UPDATE", { guild_id: guild.id, user, roles: [], nick: "late" });
      yield* emit("VOICE_STATE_UPDATE", voice);
      yield* TestClock.adjust(40);

      expect(yield* cache.getChannel(threadId)).toEqual(Option.none());
      expect(yield* cache.getGuild(guildId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getMessage(threadId, messageId))).toBe(true);
      yield* emit("CHANNEL_DELETE", channel);
      expect(yield* cache.getMessage(threadId, messageId)).toEqual(Option.none());

      expect(Option.isSome(yield* cache.getMember(guildId, userId))).toBe(true);
      expect(Option.isSome(yield* cache.getVoiceState(guildId, userId))).toBe(true);
      yield* emit("READY", gatewayReady);
      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
    }),
  );
});

test("user updates refresh profiles without treating webhook authors as Discord users", async () => {
  const webhookId = Schema.decodeSync(UserId)("12");
  const webhook = { ...user, id: webhookId.toString(), username: "Webhook" };
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({ maxMessagesPerChannel: 2 });
      yield* emit("MESSAGE_CREATE", message);
      yield* emit("USER_UPDATE", { ...user, username: "updated-member" });
      expect(Option.getOrThrow(yield* cache.getUser(userId)).username).toBe("updated-member");
      yield* emit("MESSAGE_CREATE", {
        ...message,
        id: nextId.toString(),
        author: webhook,
        webhook_id: webhook.id,
      });
      expect(yield* cache.getUser(webhookId)).toEqual(Option.none());
      const editedWebhook = { ...webhook, username: "Edited Webhook" };
      yield* emit("MESSAGE_UPDATE", {
        id: nextId.toString(),
        channel_id: channel.id,
        author: editedWebhook,
      });
      expect(yield* cache.getUser(webhookId)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getMessage(channelId, nextId)).author.username).toBe(
        editedWebhook.username,
      );
    }),
  );
});

test("voice disconnects and member removal evict related state", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({ cachePresences: true });
      yield* emit("GUILD_MEMBER_ADD", { ...member, guild_id: guild.id });
      yield* emit("VOICE_STATE_UPDATE", voice);
      yield* emit("PRESENCE_UPDATE", presence);
      expect(Option.getOrThrow(yield* cache.getVoiceState(guildId, userId)).sessionId).toBe(
        voice.session_id,
      );
      yield* emit("VOICE_STATE_UPDATE", { ...voice, channel_id: null });
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
      yield* emit("VOICE_STATE_UPDATE", voice);
      yield* emit("GUILD_MEMBER_REMOVE", { guild_id: guild.id, user });
      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
    }),
  );
});

test("entity cache settings disable storage on snapshots and individual events", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        cacheMembers: false,
        cacheVoiceStates: false,
        cachePresences: false,
        cacheMessages: false,
        maxMessagesPerChannel: 10,
      });

      yield* emit("GUILD_CREATE", guild);
      yield* emit("GUILD_MEMBER_ADD", { ...member, guild_id: guild.id });
      yield* emit("VOICE_STATE_UPDATE", voice);
      yield* emit("PRESENCE_UPDATE", presence);
      yield* emit("MESSAGE_CREATE", message);

      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getChannel(channelId))).toBe(true);
      expect(Option.isSome(yield* cache.getUser(userId))).toBe(true);
    }),
  );
});

test("read-through coalesces concurrent misses and caches them across unrelated dispatches", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch();
      const requested = yield* Deferred.make<void>();
      const respond = yield* Deferred.make<void>();
      const calls = yield* Ref.make(0);

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          expect(request.method).toBe("GET");
          expect(request.url).toBe(`${DISCORD_API_URL}/users/${user.id}`);
          yield* Ref.update(calls, (count) => count + 1);
          yield* Deferred.succeed(requested, undefined);
          yield* Deferred.await(respond);

          return HttpClientResponse.fromWeb(request, Response.json(user));
        }),
      );

      const layer = DiscordRest.layer(Redacted.make("cache-test-token")).pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      );

      const context = yield* Layer.build(layer);

      const get = cache.readThrough
        .getUser(userId)
        .pipe(Effect.provideService(DiscordRest, Context.get(context, DiscordRest)));

      const first = yield* get.pipe(Effect.forkChild);
      yield* Deferred.await(requested);
      const second = yield* get.pipe(Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(calls)).toBe(1);
      yield* emit("CHANNEL_CREATE", channel);
      yield* Deferred.succeed(respond, undefined);
      expect((yield* Fiber.join(first)).username).toBe(user.username);
      expect((yield* Fiber.join(second)).username).toBe(user.username);
      expect(Option.getOrThrow(yield* cache.getUser(userId)).username).toBe(user.username);
      expect((yield* get).username).toBe(user.username);
      expect(yield* Ref.get(calls)).toBe(1);
    }),
  );
});

test("a coalesced reader retries when the REST leader is interrupted", async () => {
  await run(
    Effect.gen(function* () {
      const { cache } = yield* launch();
      const requested = yield* Deferred.make<void>();
      const calls = yield* Ref.make(0);

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          if ((yield* Ref.updateAndGet(calls, (count) => count + 1)) === 1) {
            yield* Deferred.succeed(requested, undefined);

            return yield* Effect.never;
          }

          return HttpClientResponse.fromWeb(request, Response.json(user));
        }),
      );

      const layer = DiscordRest.layer(Redacted.make("cache-test-token")).pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      );

      const get = cache.readThrough.getUser(userId).pipe(Effect.provide(layer));
      const leader = yield* get.pipe(Effect.forkChild);
      yield* Deferred.await(requested);
      const follower = yield* get.pipe(Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(calls)).toBe(1);
      yield* Fiber.interrupt(leader);
      expect((yield* Fiber.join(follower)).username).toBe(user.username);
      expect(Option.isSome(yield* cache.getUser(userId))).toBe(true);
      expect(yield* Ref.get(calls)).toBe(2);
    }),
  );
});

test("a slow driver lookup leaves other cache reads and Gateway updates free to proceed", async () => {
  await run(
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const drivers = yield* makeMemoryCacheDrivers(yield* resolveCacheSettings({}));

      const { cache, emit } = yield* launch(
        {},
        Layer.succeed(DiscordCacheDrivers, {
          ...drivers,
          users: {
            ...drivers.users,
            get: (id) =>
              Deferred.succeed(entered, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(drivers.users.get(id)),
              ),
          },
        }),
      );

      const reading = yield* cache.getUser(userId).pipe(Effect.forkChild);
      yield* Deferred.await(entered);
      yield* emit("CHANNEL_CREATE", channel);
      expect(Option.isSome(yield* cache.getChannel(channelId))).toBe(true);
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(reading)).toEqual(Option.none());
    }),
  );
});

test("dispatch gaps clear stale entries and cache scope closure stops its subscriber", async () => {
  await run(
    Effect.gen(function* () {
      const scope = yield* Scope.make();

      const { cache, emit, stopped } = yield* Scope.provide(scope)(
        launch({ maxMessagesPerChannel: 2 }),
      );

      yield* emit("GUILD_CREATE", guild);
      yield* emit("MESSAGE_CREATE", message);
      expect(Option.isSome(yield* cache.getMessage(channelId, messageId))).toBe(true);

      yield* emit("CHANNEL_CREATE", { ...channel, name: "after-gap" }, 7);
      expect(yield* cache.getGuild(guildId)).toEqual(Option.none());
      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getRole(guildId, roleId)).toEqual(Option.none());
      expect(yield* cache.getUser(userId)).toEqual(Option.none());
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getChannel(channelId))).toMatchObject({
        name: "after-gap",
      });

      yield* Scope.close(scope, Exit.void);
      yield* stopped;
    }),
  );
});

test("channelGuild extracts guild ids as Option across known, obfuscated, unknown, and DM channels", () => {
  const decodeChannel = Schema.decodeSync(GatewayChannel);

  expect(channelGuild(decodeChannel(channel))).toEqual(Option.some(guildId));
  expect(channelGuild(decodeChannel({ id: channel.id, type: 0, name: "orphan" }))).toEqual(
    Option.none(),
  );
  expect(
    channelGuild(decodeChannel({ id: channel.id, type: 0, flags: 1 << 17, guild_id: guild.id })),
  ).toEqual(Option.some(guildId));
  expect(channelGuild(decodeChannel({ id: channel.id, type: 0, flags: 1 << 17 }))).toEqual(
    Option.none(),
  );
  expect(channelGuild(decodeChannel({ id: channel.id, type: 99, guild_id: guild.id }))).toEqual(
    Option.some(guildId),
  );
  expect(channelGuild(decodeChannel({ id: channel.id, type: 99, guild_id: "invalid" }))).toEqual(
    Option.none(),
  );
  expect(channelGuild(decodeChannel({ id: channel.id, type: 1 }))).toEqual(Option.none());
});
