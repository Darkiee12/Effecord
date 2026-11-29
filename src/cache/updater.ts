import { Context, Effect, Layer, Match, Option, Schema } from "effect";
import { DiscordGateway } from "@/gateway/client";
import {
  isGuildChannel,
  isThreadChannel,
  type ChannelId,
  type GatewayChannel,
} from "@/model/channel";
import { GuildId, type GatewayGuild } from "@/model/guild";
import type { GatewayEvent } from "@/model/gateway";
import type { Role, RoleId } from "@/model/role";
import { shardForGuild } from "@/gateway/sharder";
import {
  DiscordCacheDrivers,
  type CacheDriverError,
  type CacheDrivers,
  type CachedChannel,
  type CachedGuild,
  type CachedGuildData,
  type CachedMember,
  type CachedMessage,
} from "./driver";
import { DiscordCacheSettings, type CacheSettings } from "./settings";

const decodeGuildId = Schema.decodeUnknownOption(GuildId);

export const channelGuild = (channel: GatewayChannel): Option.Option<GuildId> =>
  Match.value(channel).pipe(
    Match.tag("Unknown", (unknown) => decodeGuildId(unknown["guild_id"])),
    Match.tag("Obfuscated", (obfuscated) => Option.fromUndefinedOr(obfuscated.guildId)),
    Match.when(isGuildChannel, (guildChannel) => Option.fromUndefinedOr(guildChannel.guildId)),
    Match.orElse(() => Option.none()),
  );

export const makeCacheUpdater = (
  drivers: CacheDrivers,
  settings: CacheSettings,
  shardCount: number,
) => {
  const removeChannel = (id: ChannelId) =>
    drivers.channels.delete(id).pipe(Effect.andThen(drivers.messages.deleteParent(id)));

  const removeGuildChannels = Effect.fnUntraced(function* (
    id: GuildId,
    retain: ReadonlySet<ChannelId>,
  ) {
    for (const [channelId, cached] of yield* drivers.channels.entries) {
      if (cached.guildId === id && !retain.has(channelId)) yield* removeChannel(channelId);
    }

    for (const channelId of yield* drivers.messages.parents) {
      if (retain.has(channelId)) continue;
      const messages = yield* drivers.messages.entries(channelId);

      if (messages.some(([, message]) => message.guildId === id)) yield* removeChannel(channelId);
    }
  });

  const removeGuild = Effect.fnUntraced(function* (id: GuildId) {
    yield* removeGuildChannels(id, new Set());
    yield* drivers.roles.deleteParent(id);
    yield* drivers.members.deleteParent(id);
    yield* drivers.voiceStates.deleteParent(id);
    yield* drivers.presences.deleteParent(id);
    yield* drivers.guilds.delete(id);
  });

  const cachedGuildIds = Effect.gen(function* () {
    const ids = new Set((yield* drivers.guilds.entries).map(([id]) => id));

    for (const [, entry] of yield* drivers.channels.entries) {
      const guildId = Option.fromUndefinedOr(entry.guildId);

      if (Option.isSome(guildId)) ids.add(guildId.value);
    }

    for (const parents of yield* Effect.all([
      drivers.roles.parents,
      drivers.members.parents,
      drivers.voiceStates.parents,
      drivers.presences.parents,
    ])) {
      for (const id of parents) ids.add(id);
    }

    for (const channelId of yield* drivers.messages.parents) {
      for (const [, message] of yield* drivers.messages.entries(channelId)) {
        const guildId = Option.fromUndefinedOr(message.guildId);

        if (Option.isSome(guildId)) ids.add(guildId.value);
      }
    }

    return ids;
  });

  const markUnavailable = (id: GuildId) =>
    drivers.guilds.get(id).pipe(
      Effect.map(
        Option.match({
          onNone: (): CachedGuild => ({ id, unavailable: true }),
          onSome: (current): CachedGuild => ({ ...current, id, unavailable: true }),
        }),
      ),
      Effect.flatMap((entry) => drivers.guilds.set(id, entry)),
    );

  const replaceRoles = Effect.fnUntraced(function* (id: GuildId, roles: ReadonlyArray<Role>) {
    yield* drivers.roles.deleteParent(id);

    for (const role of roles) yield* drivers.roles.set(id, role.id, role);
  });

  const updateCachedGuild = (
    guildId: GuildId,
    update: (guild: CachedGuildData) => CachedGuildData,
  ) =>
    drivers.guilds.get(guildId).pipe(
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.void,
          onSome: (entry) =>
            Option.match(Option.fromUndefinedOr(entry.guild), {
              onNone: () => Effect.void,
              onSome: (guild) => drivers.guilds.set(guildId, { ...entry, guild: update(guild) }),
            }),
        }),
      ),
    );

  const upsertRole = ({
    data: { guildId, role },
  }: {
    readonly data: { readonly guildId: GuildId; readonly role: Role };
  }) =>
    drivers.roles.set(guildId, role.id, role).pipe(
      Effect.andThen(
        updateCachedGuild(guildId, (guild) => ({
          ...guild,
          roles: [...guild.roles.filter(({ id }) => id !== role.id), role],
        })),
      ),
    );

  const deleteRole = Effect.fnUntraced(function* (guildId: GuildId, roleId: RoleId) {
    yield* drivers.roles.delete(guildId, roleId);

    for (const [userId, member] of yield* drivers.members.entries(guildId)) {
      const roles = Option.fromUndefinedOr(member.roles);

      if (Option.isSome(roles) && roles.value.includes(roleId)) {
        yield* drivers.members.set(guildId, userId, {
          ...member,
          roles: roles.value.filter((id) => id !== roleId),
        });
      }
    }

    yield* updateCachedGuild(guildId, (guild) => ({
      ...guild,
      roles: guild.roles.filter(({ id }) => id !== roleId),
    }));
  });

  const saveChannel = (channel: GatewayChannel, guildId: Option.Option<GuildId>) => {
    const entry: CachedChannel = Option.match(guildId, {
      onNone: () => ({ channel }),
      onSome: (id) => ({ channel, guildId: id }),
    });

    return drivers.channels.set(channel.id, entry);
  };

  const saveGuild = Effect.fnUntraced(function* (guild: GatewayGuild) {
    const id = guild.id;
    const channels = [...guild.channels, ...guild.threads];
    const current = new Set(channels.map((channel) => channel.id));
    yield* removeGuildChannels(id, current);

    for (const channel of channels) yield* saveChannel(channel, Option.some(id));
    yield* replaceRoles(id, guild.roles);

    if (settings.cacheMembers) {
      yield* drivers.members.deleteParent(id);

      for (const member of guild.members) {
        const user = Option.fromUndefinedOr(member.user);

        if (Option.isNone(user)) continue;
        yield* drivers.members.set(id, user.value.id, member);
        yield* drivers.users.set(user.value.id, user.value);
      }
    }

    if (settings.cacheVoiceStates) {
      yield* drivers.voiceStates.deleteParent(id);

      for (const state of guild.voiceStates) {
        if (Option.isSome(Option.fromNullishOr(state.channelId))) {
          yield* drivers.voiceStates.set(id, state.userId, state);
        }
      }
    }

    if (settings.cachePresences) {
      yield* drivers.presences.deleteParent(id);

      for (const presence of guild.presences)
        yield* drivers.presences.set(id, presence.user.id, presence);
    }

    const {
      joinedAt: _joinedAt,
      large: _large,
      unavailable: _unavailable,
      memberCount: _memberCount,
      voiceStates: _voiceStates,
      members: _members,
      channels: _channels,
      threads: _threads,
      presences: _presences,
      ...metadata
    } = guild;

    yield* drivers.guilds.set(id, { id, guild: metadata, unavailable: false });
  });

  const upsertChannel = (event: { readonly data: GatewayChannel }) =>
    Effect.gen(function* () {
      const channel = event.data;
      const cached = yield* drivers.channels.get(channel.id);

      const guildId = channelGuild(channel).pipe(
        Option.orElse(() =>
          Option.flatMap(cached, (entry) => Option.fromUndefinedOr(entry.guildId)),
        ),
      );

      return yield* saveChannel(channel, guildId);
    });

  const upsertMember = (
    event: Extract<GatewayEvent, { readonly _tag: "GuildMemberAdd" | "GuildMemberUpdate" }>,
  ) =>
    Effect.gen(function* () {
      const { guildId, ...patch } = event.data;
      yield* drivers.users.set(patch.user.id, patch.user);

      if (!settings.cacheMembers) return;
      const previous = yield* drivers.members.get(guildId, patch.user.id);

      const merged = Option.match(previous, {
        onNone: (): CachedMember => patch,
        onSome: (current): CachedMember => ({ ...current, ...patch }),
      });

      return yield* drivers.members.set(guildId, patch.user.id, merged);
    });

  const ignoreEvent = () => Effect.void;

  return (event: GatewayEvent, shardId: number): Effect.Effect<void, CacheDriverError> =>
    Match.value(event).pipe(
      Match.tagsExhaustive({
        Ready: ({ data }) =>
          Effect.gen(function* () {
            const { guilds, user } = data;
            const current = new Set(guilds.map(({ id }) => id));

            for (const id of yield* cachedGuildIds) {
              if (shardForGuild(id, shardCount) === shardId && !current.has(id)) {
                yield* removeGuild(id);
              }
            }

            yield* drivers.users.set(user.id, user);

            for (const guild of guilds) yield* markUnavailable(guild.id);
          }),
        GuildCreate: ({ data }) =>
          data.unavailable === true ? markUnavailable(data.id) : saveGuild(data),
        GuildUpdate: ({ data: patch }) =>
          updateCachedGuild(patch.id, (guild) => ({ ...guild, ...patch })).pipe(
            Effect.andThen(
              Option.match(Option.fromUndefinedOr(patch.roles), {
                onNone: () => Effect.void,
                onSome: (roles) => replaceRoles(patch.id, roles),
              }),
            ),
          ),
        GuildDelete: ({ data }) =>
          data.unavailable === true ? markUnavailable(data.id) : removeGuild(data.id),
        ChannelCreate: upsertChannel,
        ChannelUpdate: upsertChannel,
        ThreadCreate: upsertChannel,
        ThreadUpdate: upsertChannel,
        ChannelDelete: ({ data }) =>
          Effect.gen(function* () {
            const id = data.id;
            const children = new Set<ChannelId>();

            for (const [childId, { channel }] of yield* drivers.channels.entries) {
              if (isThreadChannel(channel) && channel.parentId === id) children.add(childId);
            }

            for (const childId of yield* drivers.messages.parents) {
              if (children.has(childId)) continue;
              const messages = yield* drivers.messages.entries(childId);

              if (messages.some(([, message]) => message.threadParentId === id)) {
                children.add(childId);
              }
            }

            for (const childId of children) yield* removeChannel(childId);

            return yield* removeChannel(id);
          }),
        ThreadDelete: ({ data }) => removeChannel(data.id),
        GuildRoleCreate: upsertRole,
        GuildRoleUpdate: upsertRole,
        GuildRoleDelete: ({ data }) => deleteRole(data.guildId, data.roleId),
        GuildMemberAdd: upsertMember,
        GuildMemberUpdate: upsertMember,
        GuildMemberRemove: ({ data }) =>
          drivers.members
            .delete(data.guildId, data.user.id)
            .pipe(
              Effect.andThen(drivers.presences.delete(data.guildId, data.user.id)),
              Effect.andThen(drivers.voiceStates.delete(data.guildId, data.user.id)),
            ),
        MessageCreate: ({ data: message }) =>
          Effect.gen(function* () {
            if (Option.isNone(Option.fromUndefinedOr(message.webhookId))) {
              yield* drivers.users.set(message.author.id, message.author);
            }

            if (settings.maxMessagesPerChannel > 0) {
              const channel = yield* drivers.channels.get(message.channelId);

              const existing: Option.Option<CachedMessage> = Option.isSome(channel)
                ? Option.none()
                : Option.fromIterable(yield* drivers.messages.entries(message.channelId)).pipe(
                    Option.map(([, cachedMessage]) => cachedMessage),
                  );

              const guildId = Option.firstSomeOf([
                Option.fromUndefinedOr(message.guildId),
                Option.flatMap(channel, (entry) => Option.fromUndefinedOr(entry.guildId)),
                Option.flatMap(existing, (entry) => Option.fromUndefinedOr(entry.guildId)),
              ]);

              const threadParentId = Option.match(channel, {
                onNone: () =>
                  Option.flatMap(existing, (entry) => Option.fromUndefinedOr(entry.threadParentId)),
                onSome: (entry) =>
                  isThreadChannel(entry.channel)
                    ? Option.fromNullishOr(entry.channel.parentId)
                    : Option.none(),
              });

              const withGuild: CachedMessage = Option.match(guildId, {
                onNone: () => message,
                onSome: (id) => ({ ...message, guildId: id }),
              });

              const entry: CachedMessage = Option.match(threadParentId, {
                onNone: () => withGuild,
                onSome: (parentId) => ({ ...withGuild, threadParentId: parentId }),
              });

              yield* drivers.messages.set(message.channelId, message.id, entry);
            }
          }),
        MessageUpdate: ({ data: patch }) =>
          Effect.gen(function* () {
            const previous = yield* drivers.messages.get(patch.channelId, patch.id);
            const author = Option.fromUndefinedOr(patch.author);

            if (Option.isSome(author) && Option.isNone(Option.fromUndefinedOr(patch.webhookId))) {
              const isKnownUser = yield* Option.match(previous, {
                onNone: () => drivers.users.get(author.value.id).pipe(Effect.map(Option.isSome)),
                onSome: (cached) =>
                  Effect.succeed(Option.isNone(Option.fromUndefinedOr(cached.webhookId))),
              });

              if (isKnownUser) yield* drivers.users.set(author.value.id, author.value);
            }

            if (settings.maxMessagesPerChannel > 0 && Option.isSome(previous)) {
              yield* drivers.messages.set(patch.channelId, patch.id, {
                ...previous.value,
                ...patch,
              });
            }
          }),
        MessageDelete: ({ data }) => drivers.messages.delete(data.channelId, data.id),
        MessageDeleteBulk: ({ data }) =>
          Effect.gen(function* () {
            for (const id of data.ids) yield* drivers.messages.delete(data.channelId, id);
          }),
        VoiceStateUpdate: ({ data: state }) =>
          settings.cacheVoiceStates
            ? Option.match(Option.fromUndefinedOr(state.guildId), {
                onNone: () => Effect.void,
                onSome: (guildId) =>
                  Option.match(Option.fromNullishOr(state.channelId), {
                    onNone: () => drivers.voiceStates.delete(guildId, state.userId),
                    onSome: () => drivers.voiceStates.set(guildId, state.userId, state),
                  }),
              })
            : Effect.void,
        PresenceUpdate: ({ data: presence }) =>
          Effect.gen(function* () {
            const current = yield* drivers.users.get(presence.user.id);

            if (Option.isSome(current)) {
              yield* drivers.users.set(presence.user.id, { ...current.value, ...presence.user });
            }

            const guildId = Option.fromUndefinedOr(presence.guildId);

            if (settings.cachePresences && Option.isSome(guildId)) {
              yield* drivers.presences.set(guildId.value, presence.user.id, presence);
            }
          }),
        UserUpdate: ({ data }) => drivers.users.set(data.id, data),
        Resumed: ignoreEvent,
        InteractionCreate: ignoreEvent,
        UnknownEvent: ignoreEvent,
      }),
    );
};

export class CacheUpdater extends Context.Service<
  CacheUpdater,
  (event: GatewayEvent, shardId: number) => Effect.Effect<void, CacheDriverError>
>()("effecord/CacheUpdater") {
  static readonly layer = Layer.effect(
    CacheUpdater,
    Effect.gen(function* () {
      const drivers = yield* DiscordCacheDrivers;
      const settings = yield* DiscordCacheSettings;
      const gateway = yield* DiscordGateway;

      return makeCacheUpdater(drivers, settings, gateway.shardCount);
    }),
  );
}
