import { Context, Effect, Layer, Option, Schema } from "effect";

const NonNegative = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const CacheOptionsSchema = Schema.Struct({
  cacheMessages: Schema.optionalKey(Schema.Boolean),
  cacheMembers: Schema.optionalKey(Schema.Boolean),
  cacheVoiceStates: Schema.optionalKey(Schema.Boolean),
  cachePresences: Schema.optionalKey(Schema.Boolean),
  maxMessagesPerChannel: Schema.optionalKey(NonNegative),
  maxUsers: Schema.optionalKey(NonNegative),
  ttlMillis: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

export type CacheOptions = typeof CacheOptionsSchema.Type;

export interface CacheSettings {
  readonly cacheMembers: boolean;
  readonly cacheVoiceStates: boolean;
  readonly cachePresences: boolean;
  readonly maxMessagesPerChannel: number;
  readonly maxUsers: number;
  readonly ttlMillis: Option.Option<number>;
}

export const resolveCacheSettings = (options: CacheOptions) =>
  Schema.decodeEffect(CacheOptionsSchema)(options).pipe(
    Effect.map((input): CacheSettings => ({
      cacheMembers: input.cacheMembers ?? true,
      cacheVoiceStates: input.cacheVoiceStates ?? true,
      cachePresences: input.cachePresences ?? false,
      maxMessagesPerChannel:
        input.cacheMessages === false
          ? 0
          : (input.maxMessagesPerChannel ?? (input.cacheMessages ? 100 : 0)),
      maxUsers: input.maxUsers ?? 10_000,
      ttlMillis: Option.fromUndefinedOr(input.ttlMillis),
    })),
  );

export class DiscordCacheSettings extends Context.Service<DiscordCacheSettings, CacheSettings>()(
  "effecord/DiscordCacheSettings",
) {
  static layer = (options: CacheOptions = {}) =>
    Layer.effect(DiscordCacheSettings, resolveCacheSettings(options));
}
