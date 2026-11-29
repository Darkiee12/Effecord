import { Schema } from "effect";

import { ChannelId } from "@/model/channel/id";
import { GuildId } from "@/model/guild/id";
import { MessageId } from "@/model/message/id";
import { UserId } from "@/model/user/user";
import { ReactionEmoji } from "./payloads";
import { RateLimit, Route } from "./types";

export const Routes = {
  CurrentUser: Route.named("CurrentUser", {
    params: Schema.Struct({}),
    path: "/users/@me",
    rateLimit: RateLimit.path(),
  }),

  User: Route.named("User", {
    params: Schema.Struct({ userId: UserId }),
    path: "/users/{userId}",
    rateLimit: RateLimit.path(),
  }),

  Channel: Route.named("Channel", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}",
    rateLimit: RateLimit.major("channelId"),
  }),

  Guild: Route.named("Guild", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  ChannelMessages: Route.named("ChannelMessages", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/messages",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelMessage: Route.named("ChannelMessage", {
    params: Schema.Struct({ channelId: ChannelId, messageId: MessageId }),
    path: "/channels/{channelId}/messages/{messageId}",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelMessageReactionMe: Route.named("ChannelMessageReactionMe", {
    params: Schema.Struct({ channelId: ChannelId, messageId: MessageId, emoji: ReactionEmoji }),
    path: "/channels/{channelId}/messages/{messageId}/reactions/{emoji}/@me",
    rateLimit: RateLimit.major("channelId"),
  }),

  GatewayBot: Route.named("GatewayBot", {
    params: Schema.Struct({}),
    path: "/gateway/bot",
    rateLimit: RateLimit.path(),
  }),
};
