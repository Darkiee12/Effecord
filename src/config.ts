import { Config, Context, Layer, Option, type Redacted } from "effect";

import { makeGatewayIntents, type GatewayIntentBitSet } from "@/model/gateway/intents";

export interface ShardRange {
  readonly start: number;
  readonly end: number;
}

export interface DiscordGatewayOptions {
  readonly intents?: GatewayIntentBitSet;
  readonly shardCount?: number;
  /** A half-open range of shard IDs to run in this process. */
  readonly shardRange?: ShardRange;
}

export interface DiscordConfigOptions extends DiscordGatewayOptions {
  readonly token: Redacted.Redacted<string>;
}

const values = (options: DiscordConfigOptions) => ({
  token: options.token,
  intents: options.intents ?? makeGatewayIntents("Guilds"),
  shardCount: Option.fromUndefinedOr(options.shardCount),
  shardRange: Option.fromUndefinedOr(options.shardRange),
});

export class DiscordConfig extends Context.Service<DiscordConfig, ReturnType<typeof values>>()(
  "effecord/DiscordConfig",
) {
  static layer = (options: DiscordConfigOptions) => Layer.succeed(DiscordConfig, values(options));

  static fromEnv = (options: DiscordGatewayOptions = {}) =>
    Layer.effect(
      DiscordConfig,
      Config.Redacted("DISCORD_TOKEN").pipe(Config.map((token) => values({ ...options, token }))),
    );
}
