import { Context, Effect, Layer } from "effect";

import { GuildChunker } from "./chunk";
import {
  GatewayEventBus,
  GatewaySharder,
  type GatewayDispatch,
  type UpdateVoiceStateInput,
} from "./sharder";
import { MemoryShardStateStore } from "./state-store";
import { GatewayTransport } from "./transport";

export type { GatewayDispatch, UpdateVoiceStateInput };

const makeGateway = Effect.gen(function* () {
  const bus = yield* GatewayEventBus;
  const sharder = yield* GatewaySharder;

  const chunkGuild = yield* GuildChunker.make({
    send: sharder.sendForGuild,
    subscribe: bus.subscribe,
  });

  return {
    ...sharder,
    chunkGuild,
    dispatches: bus.dispatches,
    events: bus.events,
    fromEvent: bus.fromEvent,
    handleEvent: bus.handleEvent,
  };
});

export class DiscordGateway extends Context.Service<
  DiscordGateway,
  Effect.Success<typeof makeGateway>
>()("effecord/DiscordGateway") {
  static readonly layerWithDependencies = Layer.effect(DiscordGateway, makeGateway).pipe(
    Layer.provide(GatewaySharder.layer),
    Layer.provide(GatewayEventBus.layer),
  );
  static readonly layer = DiscordGateway.layerWithDependencies.pipe(
    Layer.provide(Layer.merge(GatewayTransport.layerWebSocket, MemoryShardStateStore)),
  );
}
