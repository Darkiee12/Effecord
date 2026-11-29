import { Schema } from "effect";

import { Channel } from "@/model/channel";
import { Guild } from "@/model/guild";
import { Message } from "@/model/message";
import { User } from "@/model/user";
import { Endpoint } from "./endpoint";
import { Multipart } from "./multipart";
import {
  CreateMessageBody,
  GatewayBotInfo,
  GetGuildQuery,
  ListChannelMessagesQuery,
} from "./payloads";
import { Routes } from "./router";

const MessageList = Schema.Array(Message);

export const Endpoints = {
  gateway: {
    getBot: Endpoint.getStatic(Routes.GatewayBot).pipe(Endpoint.withResponse(GatewayBotInfo)),
  },

  users: {
    getCurrent: Endpoint.getStatic(Routes.CurrentUser).pipe(Endpoint.withResponse(User)),

    get: Endpoint.get(Routes.User).pipe(Endpoint.withResponse(User)),
  },

  channels: {
    get: Endpoint.get(Routes.Channel).pipe(Endpoint.withResponse(Channel)),
  },

  guilds: {
    get: Endpoint.get(Routes.Guild).pipe(
      Endpoint.withQuery(GetGuildQuery),
      Endpoint.withResponse(Guild),
    ),
  },

  messages: {
    list: Endpoint.get(Routes.ChannelMessages).pipe(
      Endpoint.withQuery(ListChannelMessagesQuery),
      Endpoint.withResponse(MessageList),
    ),

    create: Endpoint.post(Routes.ChannelMessages).pipe(
      Endpoint.withMultipart(CreateMessageBody, Multipart.formData),
      Endpoint.withResponse(Message),
    ),

    delete: Endpoint.delete(Routes.ChannelMessage).pipe(Endpoint.withAuditLogReason),

    addReaction: Endpoint.put(Routes.ChannelMessageReactionMe),

    deleteOwnReaction: Endpoint.delete(Routes.ChannelMessageReactionMe),
  },
};
