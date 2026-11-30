import { Context, Effect, Layer, Option, type Redacted } from "effect";

import type { GatewayUrl } from "@/model/gateway/url";

export interface ShardSession {
  readonly sessionId: Redacted.Redacted<string>;
  readonly resumeUrl: GatewayUrl;
  readonly sequence: number;
}

export interface ShardState {
  readonly get: (shardId: number) => Effect.Effect<Option.Option<ShardSession>>;
  readonly set: (shardId: number, session: ShardSession) => Effect.Effect<void>;
  readonly clear: (shardId: number) => Effect.Effect<void>;
}

export class ShardStateStore extends Context.Service<ShardStateStore, ShardState>()(
  "effecord/ShardStateStore",
) {}

export const MemoryShardStateStore = Layer.effect(
  ShardStateStore,
  Effect.sync(() => {
    const sessions = new Map<number, ShardSession>();

    return {
      get: (id) => Effect.sync(() => Option.fromUndefinedOr(sessions.get(id))),
      set: (id, session) =>
        Effect.sync(() => {
          sessions.set(id, session);
        }),
      clear: (id) =>
        Effect.sync(() => {
          sessions.delete(id);
        }),
    };
  }),
);
