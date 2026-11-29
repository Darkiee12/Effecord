import { Clock, Context, Data, Effect, Layer, MutableHashMap, Option } from "effect";

import type { ChannelId, GatewayChannel } from "@/model/channel";
import type { GatewayGuild, GatewayPartialMember, GuildId } from "@/model/guild";
import type { GatewayMessage, MessageId } from "@/model/message";
import type { GatewayPresenceSnapshot } from "@/model/presence";
import type { Role, RoleId } from "@/model/role";
import type { User, UserId } from "@/model/user";
import type { VoiceState } from "@/model/voice";
import { DiscordCacheSettings, type CacheSettings } from "./settings";

export interface CacheDriver<E, K, V> {
  readonly get: (key: K) => Effect.Effect<Option.Option<V>, E>;
  readonly set: (key: K, value: V) => Effect.Effect<void, E>;
  readonly delete: (key: K) => Effect.Effect<void, E>;
  readonly entries: Effect.Effect<ReadonlyArray<readonly [K, V]>, E>;
  readonly clear: Effect.Effect<void, E>;
}

export interface ParentCacheDriver<E, P, K, V> {
  readonly get: (parent: P, key: K) => Effect.Effect<Option.Option<V>, E>;
  readonly set: (parent: P, key: K, value: V) => Effect.Effect<void, E>;
  readonly delete: (parent: P, key: K) => Effect.Effect<void, E>;
  readonly entries: (parent: P) => Effect.Effect<ReadonlyArray<readonly [K, V]>, E>;
  readonly parents: Effect.Effect<ReadonlyArray<P>, E>;
  readonly deleteParent: (parent: P) => Effect.Effect<void, E>;
  readonly clear: Effect.Effect<void, E>;
}

export interface MemoryDriverOptions {
  readonly maxEntries?: number;
  readonly ttlMillis?: number;
}

interface MemoryEntry<V> {
  readonly value: V;
  readonly expiresAt: number;
}

const makeTable = <K, V>({ maxEntries = Infinity, ttlMillis = Infinity }: MemoryDriverOptions) => {
  const map = MutableHashMap.empty<K, MemoryEntry<V>>();
  let nextExpiry = Infinity;

  const prune = (now: number) => {
    if (now < nextExpiry) return;
    nextExpiry = Infinity;

    for (const [key, entry] of map) {
      if (entry.expiresAt <= now) MutableHashMap.remove(map, key);
      else nextExpiry = Math.min(nextExpiry, entry.expiresAt);
    }
  };

  const evictOverflow = () => {
    let overflow = MutableHashMap.size(map) - maxEntries;

    if (overflow <= 0) return;

    for (const key of MutableHashMap.keys(map)) {
      MutableHashMap.remove(map, key);
      overflow -= 1;

      if (overflow <= 0) return;
    }
  };

  return {
    prune,
    get: (key: K, now: number) => {
      prune(now);

      return MutableHashMap.get(map, key).pipe(Option.map((entry) => entry.value));
    },
    set: (key: K, value: V, now: number) => {
      prune(now);
      const expiresAt = now + ttlMillis;
      MutableHashMap.set(map, key, { value, expiresAt });
      nextExpiry = Math.min(nextExpiry, expiresAt);
      evictOverflow();
    },
    delete: (key: K) => {
      MutableHashMap.remove(map, key);
    },
    entries: (now: number) => {
      prune(now);

      return Array.from(map, ([key, entry]) => [key, entry.value] as const);
    },
    clear: () => {
      MutableHashMap.clear(map);
      nextExpiry = Infinity;
    },
    empty: () => MutableHashMap.isEmpty(map),
  };
};

export const memoryDriver = <K, V>(
  options: MemoryDriverOptions = {},
): Effect.Effect<CacheDriver<never, K, V>> =>
  Effect.sync(() => {
    const table = makeTable<K, V>(options);

    return {
      get: (key) => Effect.map(Clock.currentTimeMillis, (now) => table.get(key, now)),
      set: (key, value) => Effect.map(Clock.currentTimeMillis, (now) => table.set(key, value, now)),
      delete: (key) => Effect.sync(() => table.delete(key)),
      entries: Effect.map(Clock.currentTimeMillis, table.entries),
      clear: Effect.sync(table.clear),
    };
  });

export const memoryBoundedDriver = <K, V>(maxEntries: number) => memoryDriver<K, V>({ maxEntries });
export const memoryTTLDriver = <K, V>(ttlMillis: number) => memoryDriver<K, V>({ ttlMillis });

export const memoryParentDriver = <P, K, V>(
  options: MemoryDriverOptions = {},
): Effect.Effect<ParentCacheDriver<never, P, K, V>> =>
  Effect.sync(() => {
    const ttlMillis = Option.fromUndefinedOr(options.ttlMillis);
    const tables = MutableHashMap.empty<P, ReturnType<typeof makeTable<K, V>>>();
    let sweepAt = Infinity;

    const sweep = (now: number) => {
      if (Option.isNone(ttlMillis) || now < sweepAt) return;

      for (const [parent, table] of tables) {
        table.prune(now);

        if (table.empty()) MutableHashMap.remove(tables, parent);
      }

      sweepAt = now + ttlMillis.value;
    };

    const afterSweep = <A>(use: (now: number) => A) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        sweep(now);

        return use(now);
      });

    return {
      get: (parent, key) =>
        afterSweep((now) =>
          MutableHashMap.get(tables, parent).pipe(Option.flatMap((table) => table.get(key, now))),
        ),
      set: (parent, key, value) =>
        afterSweep((now) => {
          if (Option.isSome(ttlMillis)) sweepAt = Math.min(sweepAt, now + ttlMillis.value);

          const table = MutableHashMap.get(tables, parent).pipe(
            Option.getOrElse(() => makeTable<K, V>(options)),
          );

          table.set(key, value, now);

          if (!table.empty()) MutableHashMap.set(tables, parent, table);
        }),
      delete: (parent, key) =>
        Effect.sync(() => {
          const table = MutableHashMap.get(tables, parent);

          if (Option.isNone(table)) return;
          table.value.delete(key);

          if (table.value.empty()) MutableHashMap.remove(tables, parent);
        }),
      entries: (parent) =>
        afterSweep((now) =>
          MutableHashMap.get(tables, parent).pipe(
            Option.match({
              onNone: () => [],
              onSome: (table) => table.entries(now),
            }),
          ),
        ),
      parents: afterSweep(() => Array.from(MutableHashMap.keys(tables))),
      deleteParent: (parent) =>
        Effect.sync(() => {
          MutableHashMap.remove(tables, parent);
        }),
      clear: Effect.sync(() => {
        MutableHashMap.clear(tables);
        sweepAt = Infinity;
      }),
    };
  });

export class CacheDriverError extends Data.TaggedError("CacheDriverError")<{
  readonly cause: unknown;
}> {}

export interface CachedGuild {
  readonly id: GuildId;
  readonly unavailable: boolean;
  readonly guild?: CachedGuildData;
}

export type CachedGuildData = Omit<
  GatewayGuild,
  | "joinedAt"
  | "large"
  | "unavailable"
  | "memberCount"
  | "voiceStates"
  | "members"
  | "channels"
  | "threads"
  | "presences"
>;

export interface CachedChannel {
  readonly channel: GatewayChannel;
  readonly guildId?: GuildId;
}

export type CachedMember = typeof GatewayPartialMember.Type;

export type CachedMessage = typeof GatewayMessage.Type & { readonly threadParentId?: ChannelId };

export interface CacheDrivers {
  readonly guilds: CacheDriver<CacheDriverError, GuildId, CachedGuild>;
  readonly channels: CacheDriver<CacheDriverError, ChannelId, CachedChannel>;
  readonly users: CacheDriver<CacheDriverError, UserId, User>;
  readonly roles: ParentCacheDriver<CacheDriverError, GuildId, RoleId, Role>;
  readonly members: ParentCacheDriver<CacheDriverError, GuildId, UserId, CachedMember>;
  readonly messages: ParentCacheDriver<CacheDriverError, ChannelId, MessageId, CachedMessage>;
  readonly voiceStates: ParentCacheDriver<CacheDriverError, GuildId, UserId, VoiceState>;
  readonly presences: ParentCacheDriver<CacheDriverError, GuildId, UserId, GatewayPresenceSnapshot>;
}

export const makeMemoryCacheDrivers = (settings: CacheSettings) => {
  const ttl = Option.match(settings.ttlMillis, {
    onNone: () => ({}),
    onSome: (ttlMillis) => ({ ttlMillis }),
  });

  return Effect.all({
    guilds: memoryDriver<GuildId, CachedGuild>(ttl),
    channels: memoryDriver<ChannelId, CachedChannel>(ttl),
    users: memoryDriver<UserId, User>({ ...ttl, maxEntries: settings.maxUsers }),
    roles: memoryParentDriver<GuildId, RoleId, Role>(ttl),
    members: memoryParentDriver<GuildId, UserId, CachedMember>(ttl),
    messages: memoryParentDriver<ChannelId, MessageId, CachedMessage>({
      ...ttl,
      maxEntries: settings.maxMessagesPerChannel,
    }),
    voiceStates: memoryParentDriver<GuildId, UserId, VoiceState>(ttl),
    presences: memoryParentDriver<GuildId, UserId, GatewayPresenceSnapshot>(ttl),
  });
};

export class DiscordCacheDrivers extends Context.Service<DiscordCacheDrivers, CacheDrivers>()(
  "effecord/DiscordCacheDrivers",
) {
  static readonly memoryLayer = Layer.effect(
    DiscordCacheDrivers,
    Effect.flatMap(DiscordCacheSettings, makeMemoryCacheDrivers),
  );
}
