import { Array as Arr, Data, Option, Schema, SchemaTransformation } from "effect";

import { GatewayUrl } from "@/model/gateway/url";
import {
  AllowedMentions,
  Embed,
  MessageComponent,
  MessageFlags,
  MessageId,
  MessageReference,
} from "@/model/message";
import { StickerId } from "@/model/sticker";

const SessionStartLimit = Schema.Struct({
  total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  remaining: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  resetAfter: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  maxConcurrency: Schema.Int.check(Schema.isGreaterThan(0)),
})
  .pipe(Schema.encodeKeys({ resetAfter: "reset_after", maxConcurrency: "max_concurrency" }))
  .check(
    Schema.makeFilter(
      ({ total, remaining }) =>
        remaining <= total || "Expected remaining session starts to be at most the total",
    ),
  );

// https://docs.discord.com/developers/events/gateway#get-gateway-bot
export const GatewayBotInfo = Schema.Struct({
  url: GatewayUrl,
  shards: Schema.Int.check(Schema.isGreaterThan(0)),
  sessionStartLimit: SessionStartLimit,
}).pipe(Schema.encodeKeys({ sessionStartLimit: "session_start_limit" }));

export type GatewayBotInfo = typeof GatewayBotInfo.Type;

export const ReactionEmoji = Schema.String.check(
  Schema.isMinLength(1),
  Schema.makeFilter((emoji) => emoji.isWellFormed() || "Expected valid Unicode"),
);

// https://docs.discord.com/developers/resources/guild#get-guild-query-string-params
export const GetGuildQuery = Schema.Struct({
  withCounts: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    withCounts: "with_counts",
  }),
);

export type GetGuildQuery = typeof GetGuildQuery.Type;

// https://docs.discord.com/developers/resources/message#get-channel-messages-query-string-params
const MessageQueryLimit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }));

export type MessagePagination = Data.TaggedEnum<{
  Around: { readonly id: MessageId };
  Before: { readonly id: MessageId };
  After: { readonly id: MessageId };
}>;

export const MessagePagination = Data.taggedEnum<MessagePagination>();

const MessageIdType = Schema.toType(MessageId);

const MessagePaginationSchema = Schema.Union([
  Schema.TaggedStruct("Around", { id: MessageIdType }),
  Schema.TaggedStruct("Before", { id: MessageIdType }),
  Schema.TaggedStruct("After", { id: MessageIdType }),
]);

const ListChannelMessagesQueryWire = Schema.Struct({
  around: Schema.optionalKey(MessageId),
  before: Schema.optionalKey(MessageId),
  after: Schema.optionalKey(MessageId),
  limit: Schema.optionalKey(MessageQueryLimit),
}).check(
  Schema.makeFilter(
    (query) =>
      Arr.getSomes([
        Option.fromUndefinedOr(query.around),
        Option.fromUndefinedOr(query.before),
        Option.fromUndefinedOr(query.after),
      ]).length <= 1 || "Only one of around, before, or after may be provided",
  ),
);

const ListChannelMessagesQueryDomain = Schema.Struct({
  pagination: Schema.optionalKey(MessagePaginationSchema),
  limit: Schema.optionalKey(MessageQueryLimit),
});

const encodePagination = MessagePagination.$match({
  Around: ({ id }) => ({ around: id }),
  Before: ({ id }) => ({ before: id }),
  After: ({ id }) => ({ after: id }),
});

export const ListChannelMessagesQuery = ListChannelMessagesQueryWire.pipe(
  Schema.decodeTo(
    ListChannelMessagesQueryDomain,
    SchemaTransformation.transform<
      typeof ListChannelMessagesQueryDomain.Encoded,
      typeof ListChannelMessagesQueryWire.Type
    >({
      decode: (wire) => {
        const pagination = Option.firstSomeOf([
          Option.map(Option.fromUndefinedOr(wire.around), (id) => MessagePagination.Around({ id })),
          Option.map(Option.fromUndefinedOr(wire.before), (id) => MessagePagination.Before({ id })),
          Option.map(Option.fromUndefinedOr(wire.after), (id) => MessagePagination.After({ id })),
        ]);

        const base = Option.match(pagination, {
          onNone: () => ({}),
          onSome: (value) => ({ pagination: value }),
        });

        return Option.match(Option.fromUndefinedOr(wire.limit), {
          onNone: () => base,
          onSome: (limit) => ({ ...base, limit }),
        });
      },
      encode: (query) => {
        const base = Option.match(Option.fromUndefinedOr(query.pagination), {
          onNone: () => ({}),
          onSome: encodePagination,
        });

        return Option.match(Option.fromUndefinedOr(query.limit), {
          onNone: () => base,
          onSome: (limit) => ({ ...base, limit }),
        });
      },
    }),
  ),
);

export type ListChannelMessagesQuery = typeof ListChannelMessagesQuery.Type;

// https://docs.discord.com/developers/resources/message#create-message-jsonform-params
const MessageContent = Schema.String.check(Schema.isMaxLength(2_000));
const MessageNonce = Schema.Union([Schema.String.check(Schema.isMaxLength(25)), Schema.Int]);

const createMessageBodyFields = {
  content: Schema.optionalKey(MessageContent),
  nonce: Schema.optionalKey(MessageNonce),
  tts: Schema.optionalKey(Schema.Boolean),
  embeds: Schema.optionalKey(Schema.Array(Embed).check(Schema.isMaxLength(10))),
  allowedMentions: Schema.optionalKey(AllowedMentions),
  messageReference: Schema.optionalKey(MessageReference),
  components: Schema.optionalKey(Schema.Array(MessageComponent)),
  stickerIds: Schema.optionalKey(Schema.Array(StickerId).check(Schema.isMaxLength(3))),
  flags: Schema.optionalKey(MessageFlags),
  enforceNonce: Schema.optionalKey(Schema.Boolean),
};

const createMessageBodyKeys = {
  allowedMentions: "allowed_mentions",
  messageReference: "message_reference",
  stickerIds: "sticker_ids",
  enforceNonce: "enforce_nonce",
} as const;

export const CreateMessageBody = Schema.Struct(createMessageBodyFields)
  .pipe(Schema.encodeKeys(createMessageBodyKeys))
  .check(
    Schema.makeFilter(
      (body) =>
        Option.exists(Option.fromUndefinedOr(body.content), (value) => value.length > 0) ||
        Option.exists(Option.fromUndefinedOr(body.embeds), Arr.isReadonlyArrayNonEmpty) ||
        Option.exists(Option.fromUndefinedOr(body.stickerIds), Arr.isReadonlyArrayNonEmpty) ||
        Option.exists(Option.fromUndefinedOr(body.components), Arr.isReadonlyArrayNonEmpty) ||
        Option.isSome(Option.fromUndefinedOr(body.messageReference)) ||
        "CreateMessageBody requires at least one of content, embeds, stickerIds, components, or messageReference",
    ),
  );

export type CreateMessageBody = typeof CreateMessageBody.Type;

const UploadAttachment = Schema.Struct({
  id: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  filename: Schema.String.check(Schema.isMinLength(1)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxCodePoints(1_024))),
});

export const CreateMessageMultipartBody = Schema.Struct({
  ...createMessageBodyFields,
  attachments: Schema.Array(UploadAttachment).check(Schema.isBetweenLength(1, 10)),
}).pipe(Schema.encodeKeys(createMessageBodyKeys));
