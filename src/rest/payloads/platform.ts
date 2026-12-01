import { Array as Arr, Option, Schema, SchemaGetter } from "effect";

import {
  ApplicationEventWebhookStatus,
  ApplicationFlags,
  ApplicationId,
  ApplicationIntegrationTypeConfig,
  ApplicationRoleConnectionMetadata,
  InstallParams,
} from "@/model/application";
import { ChannelId } from "@/model/channel";
import { EmojiId } from "@/model/emoji";
import { EntitlementId } from "@/model/entitlement";
import { GuildId, SoundboardSound, SoundboardSoundId } from "@/model/guild";
import { ScheduledEventId } from "@/model/scheduled-event";
import { StagePrivacyLevel } from "@/model/stage";
import { SkuId, User, UserId } from "@/model/user";
import { DataUri, Pagination } from "./common";

const StageTopic = Schema.String.check(Schema.isBetweenLength(1, 120));

const SoundboardName = Schema.String.check(Schema.isBetweenLength(2, 32));

const SoundboardVolume = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

const AUDIO_DATA_URI_PATTERN = /^data:audio\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * Discord audio Data URI (`data:audio/<mpeg|ogg|...>;base64,...`) for guild soundboard sounds.
 */
export const AudioDataUri = Schema.String.check(Schema.isPattern(AUDIO_DATA_URI_PATTERN));

export type AudioDataUri = typeof AudioDataUri.Type;

const CommaSeparatedSkuIds = Schema.String.pipe(
  Schema.decodeTo(Schema.Array(SkuId), {
    decode: SchemaGetter.transform((value) => (value.length === 0 ? [] : value.split(","))),
    encode: SchemaGetter.transform((ids) => ids.join(",")),
  }),
);

/**
 * JSON request body for `POST /stage-instances`.
 */
export const CreateStageInstanceBody = Schema.Struct({
  channelId: ChannelId,
  topic: StageTopic,
  privacyLevel: Schema.optionalKey(StagePrivacyLevel),
  sendStartNotification: Schema.optionalKey(Schema.Boolean),
  guildScheduledEventId: Schema.optionalKey(ScheduledEventId),
}).pipe(
  Schema.encodeKeys({
    channelId: "channel_id",
    privacyLevel: "privacy_level",
    sendStartNotification: "send_start_notification",
    guildScheduledEventId: "guild_scheduled_event_id",
  }),
);

export type CreateStageInstanceBody = typeof CreateStageInstanceBody.Type;

/**
 * JSON request body for `PATCH /stage-instances/{channel.id}`.
 */
export const EditStageInstanceBody = Schema.Struct({
  topic: Schema.optionalKey(StageTopic),
  privacyLevel: Schema.optionalKey(StagePrivacyLevel),
}).pipe(
  Schema.encodeKeys({
    privacyLevel: "privacy_level",
  }),
);

export type EditStageInstanceBody = typeof EditStageInstanceBody.Type;

/**
 * JSON request body for `POST /channels/{channel.id}/send-soundboard-sound`.
 */
export const SendSoundboardSoundBody = Schema.Struct({
  soundId: SoundboardSoundId,
  sourceGuildId: Schema.optionalKey(GuildId),
}).pipe(
  Schema.encodeKeys({
    soundId: "sound_id",
    sourceGuildId: "source_guild_id",
  }),
);

export type SendSoundboardSoundBody = typeof SendSoundboardSoundBody.Type;

/**
 * Response payload for `GET /guilds/{guild.id}/soundboard-sounds`.
 */
export const GuildSoundboardSoundsResponse = Schema.Struct({
  items: Schema.Array(SoundboardSound),
});

export type GuildSoundboardSoundsResponse = typeof GuildSoundboardSoundsResponse.Type;

/**
 * JSON request body for `POST /guilds/{guild.id}/soundboard-sounds`.
 */
export const CreateSoundboardSoundBody = Schema.Struct({
  name: SoundboardName,
  sound: AudioDataUri,
  volume: Schema.optionalKey(Schema.NullOr(SoundboardVolume)),
  emojiId: Schema.optionalKey(Schema.NullOr(EmojiId)),
  emojiName: Schema.optionalKey(Schema.NullOr(Schema.String)),
}).pipe(
  Schema.encodeKeys({
    emojiId: "emoji_id",
    emojiName: "emoji_name",
  }),
);

export type CreateSoundboardSoundBody = typeof CreateSoundboardSoundBody.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/soundboard-sounds/{sound.id}`.
 */
export const EditSoundboardSoundBody = Schema.Struct({
  name: Schema.optionalKey(SoundboardName),
  volume: Schema.optionalKey(Schema.NullOr(SoundboardVolume)),
  emojiId: Schema.optionalKey(Schema.NullOr(EmojiId)),
  emojiName: Schema.optionalKey(Schema.NullOr(Schema.String)),
}).pipe(
  Schema.encodeKeys({
    emojiId: "emoji_id",
    emojiName: "emoji_name",
  }),
);

export type EditSoundboardSoundBody = typeof EditSoundboardSoundBody.Type;

/**
 * Query parameters for `GET /applications/{application.id}/entitlements`.
 */
export const ListEntitlementsQuery = Schema.Struct({
  userId: Schema.optionalKey(UserId),
  skuIds: Schema.optionalKey(CommaSeparatedSkuIds),
  before: Schema.optionalKey(EntitlementId),
  after: Schema.optionalKey(EntitlementId),
  limit: Schema.optionalKey(Pagination.limit(100)),
  guildId: Schema.optionalKey(GuildId),
  excludeEnded: Schema.optionalKey(Schema.Boolean),
  excludeDeleted: Schema.optionalKey(Schema.Boolean),
})
  .pipe(
    Schema.encodeKeys({
      userId: "user_id",
      skuIds: "sku_ids",
      guildId: "guild_id",
      excludeEnded: "exclude_ended",
      excludeDeleted: "exclude_deleted",
    }),
  )
  .check(
    Schema.makeFilter(
      (query) =>
        Arr.getSomes([Option.fromUndefinedOr(query.before), Option.fromUndefinedOr(query.after)])
          .length <= 1 || "Only one of before or after may be provided",
    ),
  );

export type ListEntitlementsQuery = typeof ListEntitlementsQuery.Type;

export const TestEntitlementOwnerType = Schema.Enum({
  GuildSubscription: 1,
  UserSubscription: 2,
});

export type TestEntitlementOwnerType = typeof TestEntitlementOwnerType.Type;

const testEntitlementKeys = {
  skuId: "sku_id",
  ownerId: "owner_id",
  ownerType: "owner_type",
} as const;

/**
 * JSON request body for `POST /applications/{application.id}/entitlements`.
 * Discriminated on `ownerType` (`1` requires `GuildId`; `2` requires `UserId`).
 */
export const CreateTestEntitlementBody = Schema.Union([
  Schema.Struct({
    skuId: SkuId,
    ownerId: GuildId,
    ownerType: Schema.Literal(1),
  }).pipe(Schema.encodeKeys(testEntitlementKeys)),
  Schema.Struct({
    skuId: SkuId,
    ownerId: UserId,
    ownerType: Schema.Literal(2),
  }).pipe(Schema.encodeKeys(testEntitlementKeys)),
]);

export type CreateTestEntitlementBody = typeof CreateTestEntitlementBody.Type;

/**
 * JSON request body for `PATCH /applications/@me`.
 */
export const EditCurrentApplicationBody = Schema.Struct({
  customInstallUrl: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(400))),
  roleConnectionsVerificationUrl: Schema.optionalKey(Schema.String),
  installParams: Schema.optionalKey(InstallParams),
  integrationTypesConfig: Schema.optionalKey(
    Schema.Struct({
      "0": Schema.optionalKey(ApplicationIntegrationTypeConfig),
      "1": Schema.optionalKey(ApplicationIntegrationTypeConfig),
    }),
  ),
  flags: Schema.optionalKey(ApplicationFlags),
  icon: Schema.optionalKey(Schema.NullOr(DataUri)),
  coverImage: Schema.optionalKey(Schema.NullOr(DataUri)),
  interactionsEndpointUrl: Schema.optionalKey(Schema.String),
  tags: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isBetweenLength(1, 20))).check(Schema.isMaxLength(5)),
  ),
  eventWebhooksUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  eventWebhooksStatus: Schema.optionalKey(ApplicationEventWebhookStatus),
  eventWebhooksTypes: Schema.optionalKey(Schema.Array(Schema.String)),
}).pipe(
  Schema.encodeKeys({
    customInstallUrl: "custom_install_url",
    roleConnectionsVerificationUrl: "role_connections_verification_url",
    installParams: "install_params",
    integrationTypesConfig: "integration_types_config",
    coverImage: "cover_image",
    interactionsEndpointUrl: "interactions_endpoint_url",
    eventWebhooksUrl: "event_webhooks_url",
    eventWebhooksStatus: "event_webhooks_status",
    eventWebhooksTypes: "event_webhooks_types",
  }),
);

export type EditCurrentApplicationBody = typeof EditCurrentApplicationBody.Type;

/**
 * Partial application object returned inside `GET /oauth2/@me`, where `team` is omitted.
 */
export const AuthorizationApplication = Schema.Struct({
  id: ApplicationId,
  name: Schema.String,
  icon: Schema.NullOr(Schema.String),
  description: Schema.String,
  botPublic: Schema.optionalKey(Schema.Boolean),
  botRequireCodeGrant: Schema.optionalKey(Schema.Boolean),
  verifyKey: Schema.optionalKey(Schema.String),
  flags: Schema.optionalKey(ApplicationFlags),
  guildId: Schema.optionalKey(GuildId),
  termsOfServiceUrl: Schema.optionalKey(Schema.String),
  privacyPolicyUrl: Schema.optionalKey(Schema.String),
}).pipe(
  Schema.encodeKeys({
    botPublic: "bot_public",
    botRequireCodeGrant: "bot_require_code_grant",
    verifyKey: "verify_key",
    guildId: "guild_id",
    termsOfServiceUrl: "terms_of_service_url",
    privacyPolicyUrl: "privacy_policy_url",
  }),
);

export type AuthorizationApplication = typeof AuthorizationApplication.Type;

/**
 * Response payload for `GET /oauth2/@me`.
 */
export const CurrentAuthorizationInfo = Schema.Struct({
  application: AuthorizationApplication,
  scopes: Schema.Array(Schema.String),
  expires: Schema.DateTimeUtcFromString,
  user: Schema.optionalKey(User),
});

export type CurrentAuthorizationInfo = typeof CurrentAuthorizationInfo.Type;

/**
 * JSON request body for `PUT /applications/{application.id}/role-connections/metadata`.
 * Discord allows at most 5 metadata records per application.
 */
export const UpdateApplicationRoleConnectionMetadataBody = Schema.Array(
  ApplicationRoleConnectionMetadata,
).check(Schema.isMaxLength(5));

export type UpdateApplicationRoleConnectionMetadataBody =
  typeof UpdateApplicationRoleConnectionMetadataBody.Type;
