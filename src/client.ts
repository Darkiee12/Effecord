import { Layer } from "effect";

import { DiscordCache, type CacheOptions } from "@/cache";
import { DiscordConfig, type DiscordConfigOptions, type DiscordEnvConfigOptions } from "@/config";
import { DiscordGateway } from "@/gateway";
import { DiscordRest } from "@/rest";

export type DiscordClientOptions = DiscordConfigOptions;

export type DiscordClientEnvOptions = DiscordEnvConfigOptions;

export interface DiscordClientWithCacheOptions extends DiscordConfigOptions {
  readonly cache?: CacheOptions;
}

export interface DiscordClientEnvWithCacheOptions extends DiscordEnvConfigOptions {
  readonly cache?: CacheOptions;
}

const wireWithGateway = <E, R>(
  configLayer: Layer.Layer<DiscordConfig, E, R>,
  gatewayLayer: typeof DiscordGateway.layer | typeof DiscordGateway.layerWithDependencies,
) => {
  const restLayer = DiscordRest.layerConfig.pipe(Layer.provideMerge(configLayer));

  return gatewayLayer.pipe(Layer.provideMerge(restLayer));
};

/**
 * Convenience Layer builders that compose `DiscordConfig`, `DiscordRest`, `DiscordGateway`,
 * and optional `DiscordCache` into a single reusable Layer without framework lock-in.
 */
export const DiscordClient = {
  layer: (options: DiscordClientOptions) =>
    wireWithGateway(DiscordConfig.layer(options), DiscordGateway.layer),

  layerWithCache: (options: DiscordClientWithCacheOptions) =>
    DiscordCache.layer(options.cache).pipe(
      Layer.provideMerge(wireWithGateway(DiscordConfig.layer(options), DiscordGateway.layer)),
    ),

  fromEnv: (options: DiscordClientEnvOptions = {}) =>
    wireWithGateway(DiscordConfig.fromEnv(options), DiscordGateway.layer),

  fromEnvWithCache: (options: DiscordClientEnvWithCacheOptions = {}) =>
    DiscordCache.layer(options.cache).pipe(
      Layer.provideMerge(wireWithGateway(DiscordConfig.fromEnv(options), DiscordGateway.layer)),
    ),

  layerWithDependencies: (options: DiscordClientOptions) =>
    wireWithGateway(DiscordConfig.layer(options), DiscordGateway.layerWithDependencies),

  layerWithCacheAndDependencies: (options: DiscordClientWithCacheOptions) =>
    DiscordCache.layer(options.cache).pipe(
      Layer.provideMerge(
        wireWithGateway(DiscordConfig.layer(options), DiscordGateway.layerWithDependencies),
      ),
    ),
};
