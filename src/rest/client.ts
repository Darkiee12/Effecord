import { Context, Effect, Layer, Redacted } from "effect";
import { HttpClient } from "effect/http";

import { DiscordConfig } from "@/config";
import { DiscordRateLimitCoordinator } from "@/rest/ratelimiter";
import type { RateLimitCoordinator } from "@/rest/ratelimiter/coordinator";
import { bindEndpoints } from "./endpoint";
import { Endpoints } from "./endpoints";
import { RestExecutor } from "./executor";

export { DISCORD_API_URL } from "./executor";

export type { MessageUpload, UploadFile } from "./multipart";

/**
 * Constructs the Discord REST implementation.
 *
 * Dependencies are injected once through the Layer.
 */
const makeClient = (
  http: HttpClient.HttpClient,
  token: Redacted.Redacted<string>,
  coordinator: RateLimitCoordinator,
) => {
  const executor = RestExecutor.make(http, token, coordinator);

  return {
    ...bindEndpoints(executor, Endpoints),
    executor,
  };
};

/**
 * Centralized Discord REST service.
 *
 * The service type is inferred from makeClient,
 * avoiding a duplicated interface.
 */
export class DiscordRest extends Context.Service<DiscordRest, ReturnType<typeof makeClient>>()(
  "effecord/DiscordRest",
) {
  static layerWithCoordinator = (token: Redacted.Redacted<string>) =>
    Layer.effect(
      DiscordRest,
      Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient;
        const coordinator = yield* DiscordRateLimitCoordinator;

        return makeClient(http, token, coordinator);
      }),
    );

  static layer = (token: Redacted.Redacted<string>) =>
    DiscordRest.layerWithCoordinator(token).pipe(Layer.provide(DiscordRateLimitCoordinator.layer));

  static readonly layerConfig = Layer.unwrap(
    Effect.map(DiscordConfig, (config) => DiscordRest.layer(config.token)),
  );
}
