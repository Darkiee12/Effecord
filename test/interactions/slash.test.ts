import { describe, expect, expectTypeOf, test } from "bun:test";
import { Context, Data, Effect, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { Command, InteractionContextError, InteractionRouter } from "@/interactions/router";
import {
  InvalidCommandOptionError,
  MissingCommandOptionError,
  type ResolvedAttachmentOption,
  type ResolvedChannelOption,
  type ResolvedMentionableOption,
  type ResolvedRoleOption,
  type ResolvedUserOption,
  SlashCommand,
} from "@/interactions/slash";
import { ApplicationId, ApplicationIntegrationType } from "@/model/application";
import {
  ChannelId,
  type Channel,
  type ChannelType,
  type DMChannel,
  type GuildMessageChannel,
  KnownChannelType,
} from "@/model/channel";
import { GuildId, type GuildMember } from "@/model/guild";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  Interaction,
  InteractionCallbackType,
  InteractionContextType,
} from "@/model/interaction";
import { AttachmentId } from "@/model/message";
import { Permission } from "@/model/permission";
import { RoleId } from "@/model/role";
import { type User, UserId } from "@/model/user";
import { CreateApplicationCommandBody, DISCORD_API_URL, DiscordRest } from "@/rest";

const timestamp = "2026-01-01T00:00:00.000Z";
const applicationId = Schema.decodeSync(ApplicationId)("920000000000000001");
const guildId = Schema.decodeSync(GuildId)("100000000000000001");

const userWire = {
  id: "53908099506183680",
  username: "mason",
  discriminator: "0",
  global_name: "Mason",
  avatar: null,
} as const;

const targetUserWire = {
  id: "53908099506183681",
  username: "alice",
  discriminator: "0",
  global_name: "Alice",
  avatar: null,
} as const;

const memberWire = {
  user: userWire,
  roles: ["200000000000000001"],
  joined_at: timestamp,
  deaf: false,
  mute: false,
  flags: 0,
  permissions: "2048",
} as const;

const roleWire = {
  id: "200000000000000001",
  name: "moderator",
  color: 0,
  colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
  hoist: false,
  position: 1,
  permissions: "2048",
  managed: false,
  mentionable: true,
  flags: 0,
} as const;

const guildTextChannelWire = {
  id: "300000000000000001",
  guild_id: "100000000000000001",
  type: 0,
  name: "general",
} as const;

const dmChannelWire = {
  id: "300000000000000003",
  type: 1,
  recipients: [userWire],
} as const;

const attachmentWire = {
  id: "600000000000000001",
  filename: "evidence.png",
  content_type: "image/png",
  size: 2048,
  url: "https://cdn.discordapp.com/attachments/300000000000000001/600000000000000001/evidence.png",
  proxy_url:
    "https://media.discordapp.net/attachments/300000000000000001/600000000000000001/evidence.png",
} as const;

const resolvedWire = {
  users: { [targetUserWire.id]: targetUserWire },
  members: {
    [targetUserWire.id]: {
      roles: [roleWire.id],
      joined_at: timestamp,
      flags: 0,
      permissions: "2048",
    },
  },
  roles: { [roleWire.id]: roleWire },
  channels: {
    [guildTextChannelWire.id]: {
      id: guildTextChannelWire.id,
      type: 0,
      name: guildTextChannelWire.name,
      permissions: "2048",
      guild_id: "100000000000000001",
    },
  },
  attachments: { [attachmentWire.id]: attachmentWire },
} as const;

const decodeInteraction = Schema.decodeUnknownSync(Interaction);
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const guildCommandWire = (
  name: string,
  options: ReadonlyArray<Schema.Json> = [],
  resolved?: Schema.Json,
) => ({
  id: "900000000000000001",
  application_id: "920000000000000001",
  type: 2,
  token: "guild-cmd-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: guildTextChannelWire.id,
  channel: guildTextChannelWire,
  member: memberWire,
  context: 0,
  authorizing_integration_owners: { "0": "100000000000000001" },
  data: Option.match(Option.fromUndefinedOr(resolved), {
    onNone: () => ({
      id: "910000000000000001",
      name,
      type: 1,
      guild_id: "100000000000000001",
      options,
    }),
    onSome: (resolvedPayload) => ({
      id: "910000000000000001",
      name,
      type: 1,
      guild_id: "100000000000000001",
      resolved: resolvedPayload,
      options,
    }),
  }),
});

const dmCommandWire = (name: string, options: ReadonlyArray<Schema.Json> = []) => ({
  id: "900000000000000002",
  application_id: "920000000000000001",
  type: 2,
  token: "dm-cmd-token",
  version: 1,
  channel_id: dmChannelWire.id,
  channel: dmChannelWire,
  user: userWire,
  context: 1,
  authorizing_integration_owners: { "1": userWire.id },
  data: {
    id: "910000000000000002",
    name,
    type: 1,
    options,
  },
});

class ReplyPrefix extends Context.Service<ReplyPrefix, string>()("test/ReplyPrefix") {}

class DomainRejection extends Data.TaggedError("DomainRejection")<{
  readonly reason: string;
}> {}

describe("SlashCommand compile-time option and scope inference", () => {
  test("infers required vs optional option types and narrows scope context", () => {
    const guildRoute = SlashCommand.guild("ban", "Ban a member")
      .user("target", "User to ban", { required: true })
      .string("reason", "Reason for ban", { required: true, minLength: 3 })
      .string("note", "Optional moderator note")
      .integer("days", "Message delete days", { required: true, minValue: 0, maxValue: 7 })
      .integer("delay", "Optional delay", { required: false })
      .number("multiplier", "Penalty multiplier", { required: true })
      .number("weight", "Optional weight")
      .boolean("silent", "Suppress announcement", { required: true })
      .boolean("dryrun", "Dry run")
      .channel("log", "Log channel", {
        required: true,
        channelTypes: [KnownChannelType.enums.GuildText],
      })
      .channel("fallback", "Optional fallback channel")
      .role("badge", "Role to apply", { required: true })
      .role("altrole", "Optional role")
      .mentionable("notify", "User or role to notify", { required: true })
      .mentionable("cc", "Optional mentionable")
      .attachment("proof", "Screenshot proof", { required: true, fileTypes: [".png"] })
      .attachment("extra", "Optional extra file")
      .handle((ctx, options) => {
        expectTypeOf(ctx.channel).toEqualTypeOf<GuildMessageChannel>();
        expectTypeOf(ctx.guildId).toEqualTypeOf<GuildId>();
        expectTypeOf(ctx.member).toEqualTypeOf<GuildMember>();
        expectTypeOf(ctx.user).toEqualTypeOf<User>();

        expectTypeOf(options.target).toEqualTypeOf<ResolvedUserOption>();
        expectTypeOf(options.reason).toEqualTypeOf<string>();
        expectTypeOf(options.note).toEqualTypeOf<Option.Option<string>>();
        expectTypeOf(options.days).toEqualTypeOf<number>();
        expectTypeOf(options.delay).toEqualTypeOf<Option.Option<number>>();
        expectTypeOf(options.multiplier).toEqualTypeOf<number>();
        expectTypeOf(options.weight).toEqualTypeOf<Option.Option<number>>();
        expectTypeOf(options.silent).toEqualTypeOf<boolean>();
        expectTypeOf(options.dryrun).toEqualTypeOf<Option.Option<boolean>>();
        expectTypeOf(options.log).toEqualTypeOf<ResolvedChannelOption>();
        expectTypeOf(options.fallback).toEqualTypeOf<Option.Option<ResolvedChannelOption>>();
        expectTypeOf(options.badge).toEqualTypeOf<ResolvedRoleOption>();
        expectTypeOf(options.altrole).toEqualTypeOf<Option.Option<ResolvedRoleOption>>();
        expectTypeOf(options.notify).toEqualTypeOf<ResolvedMentionableOption>();
        expectTypeOf(options.cc).toEqualTypeOf<Option.Option<ResolvedMentionableOption>>();
        expectTypeOf(options.proof).toEqualTypeOf<ResolvedAttachmentOption>();
        expectTypeOf(options.extra).toEqualTypeOf<Option.Option<ResolvedAttachmentOption>>();

        // @ts-expect-error - guild command channel cannot be narrowed to DMChannel
        const _wrongChannel: DMChannel = ctx.channel;
        // @ts-expect-error - nonexistent option property must not typecheck
        void options.nonexistent;
        // @ts-expect-error - required string option is not Option<string>
        const _wrongReq: Option.Option<string> = options.reason;
        // @ts-expect-error - optional string option is not bare string
        const _wrongOpt: string = options.note;

        void _wrongChannel;
        void _wrongReq;
        void _wrongOpt;

        return Effect.succeed({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `${ctx.channel.id}:${options.reason}` },
        });
      });

    const dmRoute = SlashCommand.dm("whisper", "DM command")
      .string("text", "Message", { required: true })
      .handle((ctx, options) => {
        expectTypeOf(ctx.channel).toEqualTypeOf<DMChannel>();
        expectTypeOf(ctx.user).toEqualTypeOf<User>();
        expectTypeOf(options.text).toEqualTypeOf<string>();

        // @ts-expect-error - DM command context has no guildId
        void ctx.guildId;
        // @ts-expect-error - DM channel is not a GuildMessageChannel
        const _wrongDmChannel: GuildMessageChannel = ctx.channel;

        void _wrongDmChannel;

        return Effect.succeed({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `${ctx.channel.id}:${options.text}` },
        });
      });

    const globalRoute = SlashCommand.global("info", "Global command")
      .boolean("verbose", "Include details")
      .handle((ctx, options) => {
        expectTypeOf(ctx.channel).toEqualTypeOf<Option.Option<Channel>>();
        expectTypeOf(ctx.guildId).toEqualTypeOf<Option.Option<GuildId>>();
        expectTypeOf(ctx.member).toEqualTypeOf<Option.Option<GuildMember>>();
        expectTypeOf(ctx.user).toEqualTypeOf<User>();
        expectTypeOf(options.verbose).toEqualTypeOf<Option.Option<boolean>>();

        return Effect.succeed({
          type: InteractionCallbackType.enums.Pong,
        });
      });

    const router = InteractionRouter.make({
      commands: [guildRoute, dmRoute, globalRoute],
    });

    expect(router.dispatch).toBeFunction();
  });

  test("preserves exact option types through Pipeable .pipe(...) composition", () => {
    const piped = SlashCommand.guild("search", "Search messages").pipe(
      SlashCommand.nsfw(false),
      SlashCommand.string("query", "Search query", { required: true }),
      SlashCommand.integer("limit", "Maximum results"),
    );

    const route = piped.handle((ctx, options) => {
      expectTypeOf(ctx.channel).toEqualTypeOf<GuildMessageChannel>();
      expectTypeOf(options).toEqualTypeOf<{
        readonly query: string;
        readonly limit: Option.Option<number>;
      }>();

      return Effect.succeed({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: options.query },
      });
    });

    expect(route.definition.name).toBe("search");
  });

  test("accepts Command.guild interoperability typecheck", () => {
    const directRoute = Command.guild({
      definition: SlashCommand.guild("ping", "Ping").buildDefinition(),
      handler: (ctx) => {
        expectTypeOf(ctx.channel).toEqualTypeOf<GuildMessageChannel>();

        return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
      },
    });

    expect(directRoute.scope).toBe("guild");
  });
});

describe("SlashCommand buildDefinition, immutability, and schemas", () => {
  test("produces schema-valid CreateApplicationCommandBody with all configuration helpers", () => {
    const permissions = new Permission({ bits: 4n });
    const nameLocs = { fr: "bannir" };
    const descLocs = { fr: "Bannir un membre" };

    const channelTypes: Array<ChannelType> = [
      KnownChannelType.enums.GuildText,
      KnownChannelType.enums.PublicThread,
    ];

    const contexts: Array<InteractionContextType> = [
      InteractionContextType.enums.Guild,
      InteractionContextType.enums.BotDm,
    ];

    const integrationTypes = [
      ApplicationIntegrationType.enums.GuildInstall,
      ApplicationIntegrationType.enums.UserInstall,
    ];

    const cmd = SlashCommand.global("ban", "Ban a member")
      .defaultMemberPermissions(permissions)
      .nsfw(true)
      .nameLocalizations(nameLocs)
      .descriptionLocalizations(descLocs)
      .contexts(contexts)
      .integrationTypes(integrationTypes)
      .dmPermission(false)
      .string("reason", "Reason for ban", {
        required: true,
        minLength: 3,
        maxLength: 200,
        nameLocalizations: { fr: "raison" },
        descriptionLocalizations: { fr: "Raison" },
        choices: [{ name: "Spam", value: "spam", nameLocalizations: { fr: "Pourriel" } }],
      })
      .integer("days", "Delete message days", {
        minValue: 0,
        maxValue: 7,
        autocomplete: false,
      })
      .channel("log", "Log channel", { channelTypes })
      .attachment("proof", "Proof image", { fileTypes: [".png", ".jpg"] });

    nameLocs.fr = "mutated";
    descLocs.fr = "mutated";
    channelTypes.push(KnownChannelType.enums.GuildVoice);
    contexts.push(InteractionContextType.enums.PrivateChannel);
    integrationTypes.pop();

    const definition = cmd.buildDefinition();
    const encoded = Schema.encodeSync(CreateApplicationCommandBody)(definition);
    const roundtripped = Schema.decodeSync(CreateApplicationCommandBody)(encoded);

    expect(roundtripped).toEqual(definition);
    expect(encoded).toEqual({
      name: "ban",
      description: "Ban a member",
      type: ApplicationCommandType.enums.ChatInput,
      name_localizations: { fr: "bannir" },
      description_localizations: { fr: "Bannir un membre" },
      default_member_permissions: "4",
      dm_permission: false,
      nsfw: true,
      contexts: [InteractionContextType.enums.Guild, InteractionContextType.enums.BotDm],
      integration_types: [
        ApplicationIntegrationType.enums.GuildInstall,
        ApplicationIntegrationType.enums.UserInstall,
      ],
      options: [
        {
          type: ApplicationCommandOptionType.enums.String,
          name: "reason",
          description: "Reason for ban",
          required: true,
          min_length: 3,
          max_length: 200,
          name_localizations: { fr: "raison" },
          description_localizations: { fr: "Raison" },
          choices: [{ name: "Spam", value: "spam", name_localizations: { fr: "Pourriel" } }],
        },
        {
          type: ApplicationCommandOptionType.enums.Integer,
          name: "days",
          description: "Delete message days",
          min_value: 0,
          max_value: 7,
          autocomplete: false,
        },
        {
          type: ApplicationCommandOptionType.enums.Channel,
          name: "log",
          description: "Log channel",
          channel_types: [KnownChannelType.enums.GuildText, KnownChannelType.enums.PublicThread],
        },
        {
          type: ApplicationCommandOptionType.enums.Attachment,
          name: "proof",
          description: "Proof image",
          file_types: [".png", ".jpg"],
        },
      ],
    });
  });

  test("preserves immutability across branched builders and nullable fields", () => {
    const base = SlashCommand.guild("base", "Base command");
    const branchA = base.string("alpha", "Alpha", { required: true }).nsfw();

    const branchB = base
      .integer("beta", "Beta")
      .defaultMemberPermissions(null)
      .nameLocalizations(null);

    const baseDef = base.buildDefinition();
    const branchADef = branchA.buildDefinition();
    const branchBDef = branchB.buildDefinition();

    expect(baseDef).toEqual({
      name: "base",
      description: "Base command",
      type: ApplicationCommandType.enums.ChatInput,
    });
    expect(branchADef.options).toHaveLength(1);
    expect(branchADef.options?.[0]?.name).toBe("alpha");
    expect(branchADef.nsfw).toBe(true);
    expect(branchBDef.options).toHaveLength(1);
    expect(branchBDef.options?.[0]?.name).toBe("beta");
    expect(branchBDef.nsfw).toBeUndefined();
    expect(branchBDef.defaultMemberPermissions).toBeNull();
    expect(branchBDef.nameLocalizations).toBeNull();
  });
});

describe("SlashCommand runtime dispatch through InteractionRouter", () => {
  test("extracts all 9 option types with resolved data and supports Effect service + error channels", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const audit = SlashCommand.guild("audit", "Run audit")
          .string("reason", "Audit reason", { required: true })
          .string("tag", "Optional tag")
          .integer("count", "Count", { required: true })
          .number("ratio", "Ratio", { required: true })
          .boolean("strict", "Strict", { required: true })
          .user("target", "Target user", { required: true })
          .channel("chan", "Target channel", { required: true })
          .role("role", "Target role", { required: true })
          .mentionable("who", "Mentionable", { required: true })
          .attachment("file", "Evidence", { required: true })
          .handle((ctx, opts) =>
            Effect.gen(function* () {
              const prefix = yield* ReplyPrefix;

              if (opts.reason === "forbidden") {
                return yield* new DomainRejection({ reason: "blocked" });
              }

              const targetUsername = Option.match(opts.target.user, {
                onNone: () => "missing",
                onSome: (u) => u.username,
              });

              const targetHasMember = Option.isSome(opts.target.member);

              const channelName = Option.match(opts.chan.channel, {
                onNone: () => "unknown",
                onSome: (c) => Option.getOrElse(Option.fromNullishOr(c.name), () => "unnamed"),
              });

              const roleName = Option.match(opts.role.role, {
                onNone: () => "unknown",
                onSome: (r) => r.name,
              });

              const mentionIsRole = Option.isSome(opts.who.role);

              const fileName = Option.match(opts.file.attachment, {
                onNone: () => "unknown",
                onSome: (a) => a.filename,
              });

              return {
                type: InteractionCallbackType.enums.ChannelMessageWithSource,
                data: {
                  content: [
                    prefix,
                    ctx.channel.name ?? "chan",
                    opts.reason,
                    Option.getOrElse(opts.tag, () => "no-tag"),
                    String(opts.count),
                    String(opts.ratio),
                    String(opts.strict),
                    `${targetUsername}:${String(targetHasMember)}`,
                    channelName,
                    roleName,
                    `${String(opts.who.id)}:${String(mentionIsRole)}`,
                    fileName,
                  ].join("|"),
                },
              };
            }),
          );

        const router = InteractionRouter.make({
          commands: [audit],
        });

        const interaction = decodeInteraction(
          guildCommandWire(
            "audit",
            [
              { type: 3, name: "reason", value: "policy" },
              { type: 4, name: "count", value: 3 },
              { type: 10, name: "ratio", value: 0.5 },
              { type: 5, name: "strict", value: true },
              { type: 6, name: "target", value: targetUserWire.id },
              { type: 7, name: "chan", value: guildTextChannelWire.id },
              { type: 8, name: "role", value: roleWire.id },
              { type: 9, name: "who", value: roleWire.id },
              { type: 11, name: "file", value: attachmentWire.id },
            ],
            resolvedWire,
          ),
        );

        const ok = yield* router
          .dispatch(interaction)
          .pipe(Effect.provideService(ReplyPrefix, "[ok]"));

        expect(ok).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: {
            content: `[ok]|general|policy|no-tag|3|0.5|true|alice:true|general|moderator|${roleWire.id}:true|evidence.png`,
          },
        });

        const rejected = yield* router
          .dispatch(
            decodeInteraction(
              guildCommandWire("audit", [
                { type: 3, name: "reason", value: "forbidden" },
                { type: 4, name: "count", value: 1 },
                { type: 10, name: "ratio", value: 1 },
                { type: 5, name: "strict", value: false },
                { type: 6, name: "target", value: targetUserWire.id },
                { type: 7, name: "chan", value: guildTextChannelWire.id },
                { type: 8, name: "role", value: roleWire.id },
                { type: 9, name: "who", value: targetUserWire.id },
                { type: 11, name: "file", value: attachmentWire.id },
              ]),
            ),
          )
          .pipe(Effect.provideService(ReplyPrefix, "[ok]"), Effect.flip);

        expect(rejected).toBeInstanceOf(DomainRejection);
      }),
    ));

  test("handles missing required option, Option.none() for absent optional options, and option type mismatch", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const echo = SlashCommand.guild("echo", "Echo text")
          .string("text", "Required text", { required: true })
          .integer("repeat", "Optional repeat")
          .user("ping", "Optional user")
          .handle((_ctx, opts) =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: {
                content: `${opts.text}:${Option.isNone(opts.repeat)}:${Option.isNone(opts.ping)}`,
              },
            }),
          );

        const router = InteractionRouter.make({ commands: [echo] });

        const ok = yield* router.dispatch(
          decodeInteraction(guildCommandWire("echo", [{ type: 3, name: "text", value: "hi" }])),
        );

        expect(ok).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "hi:true:true" },
        });

        const missingError = yield* router
          .dispatch(decodeInteraction(guildCommandWire("echo", [])))
          .pipe(Effect.flip);

        expect(missingError).toBeInstanceOf(MissingCommandOptionError);

        if (missingError instanceof MissingCommandOptionError) {
          expect(missingError.commandName).toBe("echo");
          expect(missingError.optionName).toBe("text");
          expect(missingError.optionType).toBe(ApplicationCommandOptionType.enums.String);
        }

        const caughtTag = yield* router
          .dispatch(decodeInteraction(guildCommandWire("echo", [])))
          .pipe(
            Effect.catchTag("MissingCommandOptionError", (err) =>
              Effect.succeed({
                type: InteractionCallbackType.enums.ChannelMessageWithSource,
                data: { content: `missing:${err.optionName}` },
              }),
            ),
          );

        expect(caughtTag).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "missing:text" },
        });

        const mismatchError = yield* router
          .dispatch(
            decodeInteraction(
              guildCommandWire("echo", [
                { type: 3, name: "text", value: "hi" },
                { type: 3, name: "repeat", value: "not-an-int" },
              ]),
            ),
          )
          .pipe(Effect.flip);

        expect(mismatchError).toBeInstanceOf(InvalidCommandOptionError);

        if (mismatchError instanceof InvalidCommandOptionError) {
          expect(mismatchError.optionName).toBe("repeat");
          expect(mismatchError.expectedType).toBe(ApplicationCommandOptionType.enums.Integer);
          expect(mismatchError.actualType).toBe(ApplicationCommandOptionType.enums.String);
        }
      }),
    ));

  test("extracts nested SubCommand options, handles entity options without resolved map, and enforces DM/Global scopes", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const nested = SlashCommand.guild("admin", "Admin")
          .user("target", "Target", { required: true })
          .string("reason", "Reason")
          .handle((_ctx, opts) =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: {
                content: `${String(opts.target.id)}:${Option.isNone(opts.target.user)}:${Option.getOrElse(opts.reason, () => "none")}`,
              },
            }),
          );

        const dmCmd = SlashCommand.dm("note", "DM note")
          .string("body", "Note body", { required: true })
          .handle((ctx, opts) =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: `dm:${ctx.channel.id}:${opts.body}` },
            }),
          );

        const globalCmd = SlashCommand.global("about", "About")
          .mentionable("subject", "Subject")
          .handle((ctx, opts) =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: {
                content: `${Option.isSome(ctx.guildId) ? "guild" : "dm"}:${Option.match(
                  opts.subject,
                  {
                    onNone: () => "none",
                    onSome: (m) => String(m.id),
                  },
                )}`,
              },
            }),
          );

        const router = InteractionRouter.make({
          commands: [nested, dmCmd, globalCmd],
        });

        const nestedRes = yield* router.dispatch(
          decodeInteraction(
            guildCommandWire("admin", [
              {
                type: 2,
                name: "users",
                options: [
                  {
                    type: 1,
                    name: "warn",
                    options: [
                      { type: 6, name: "target", value: targetUserWire.id },
                      { type: 3, name: "reason", value: "spam" },
                    ],
                  },
                ],
              },
            ]),
          ),
        );

        expect(nestedRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `${targetUserWire.id}:true:spam` },
        });

        const dmRes = yield* router.dispatch(
          decodeInteraction(dmCommandWire("note", [{ type: 3, name: "body", value: "hello" }])),
        );

        expect(dmRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `dm:${dmChannelWire.id}:hello` },
        });

        const dmRejectedInGuild = yield* router
          .dispatch(
            decodeInteraction(guildCommandWire("note", [{ type: 3, name: "body", value: "bad" }])),
          )
          .pipe(Effect.flip);

        expect(dmRejectedInGuild).toBeInstanceOf(InteractionContextError);

        const globalInGuild = yield* router.dispatch(
          decodeInteraction(
            guildCommandWire("about", [{ type: 9, name: "subject", value: targetUserWire.id }]),
          ),
        );

        const globalInDm = yield* router.dispatch(decodeInteraction(dmCommandWire("about", [])));

        expect(globalInGuild).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `guild:${targetUserWire.id}` },
        });
        expect(globalInDm).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "dm:none" },
        });
      }),
    ));

  test("syncGlobal and syncGuild serialize SlashCommand definitions cleanly", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const requests: Array<{ url: string; body: Schema.Json }> = [];

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

            const body = Predicate.isTagged(request.body, "Uint8Array")
              ? decodeJson(new TextDecoder().decode(request.body.body))
              : null;

            requests.push({ url, body });

            return HttpClientResponse.fromWeb(request, Response.json([]));
          }),
        );

        const guildCmd = SlashCommand.guild("kick", "Kick a user")
          .user("target", "User", { required: true })
          .handle(() => Effect.succeed({ type: InteractionCallbackType.enums.Pong }));

        const dmCmd = SlashCommand.dm("inbox", "Inbox")
          .boolean("unread", "Only unread")
          .handle(() => Effect.succeed({ type: InteractionCallbackType.enums.Pong }));

        const globalCmd = SlashCommand.global("help", "Show help")
          .contexts([InteractionContextType.enums.Guild, InteractionContextType.enums.BotDm])
          .integrationTypes([ApplicationIntegrationType.enums.GuildInstall])
          .handle(() => Effect.succeed({ type: InteractionCallbackType.enums.Pong }));

        const router = InteractionRouter.make({
          commands: [guildCmd, dmCmd, globalCmd],
        });

        yield* router
          .syncGlobal(applicationId)
          .pipe(
            Effect.andThen(router.syncGuild(applicationId, guildId)),
            Effect.provide(
              DiscordRest.layer(Redacted.make("bot-token")).pipe(
                Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
              ),
            ),
          );

        expect(requests).toEqual([
          {
            url: `${DISCORD_API_URL}/applications/${applicationId}/commands`,
            body: [
              {
                name: "kick",
                description: "Kick a user",
                type: 1,
                integration_types: [0],
                contexts: [0],
                options: [
                  {
                    type: 6,
                    name: "target",
                    description: "User",
                    required: true,
                  },
                ],
              },
              {
                name: "inbox",
                description: "Inbox",
                type: 1,
                contexts: [1],
                options: [
                  {
                    type: 5,
                    name: "unread",
                    description: "Only unread",
                  },
                ],
              },
              {
                name: "help",
                description: "Show help",
                type: 1,
                contexts: [0, 1],
                integration_types: [0],
              },
            ],
          },
          {
            url: `${DISCORD_API_URL}/applications/${applicationId}/guilds/${guildId}/commands`,
            body: [
              {
                name: "kick",
                description: "Kick a user",
                type: 1,
                options: [
                  {
                    type: 6,
                    name: "target",
                    description: "User",
                    required: true,
                  },
                ],
              },
              {
                name: "help",
                description: "Show help",
                type: 1,
              },
            ],
          },
        ]);
      }),
    ));

  test("extracts ChannelId, RoleId, UserId, AttachmentId exact branded types at runtime", () => {
    const expectedUser = Schema.decodeSync(UserId)(targetUserWire.id);
    const expectedChannel = Schema.decodeSync(ChannelId)(guildTextChannelWire.id);
    const expectedRole = Schema.decodeSync(RoleId)(roleWire.id);
    const expectedAttachment = Schema.decodeSync(AttachmentId)(attachmentWire.id);

    return Effect.runPromise(
      Effect.gen(function* () {
        const route = SlashCommand.guild("ids", "Verify IDs")
          .user("u", "User", { required: true })
          .channel("c", "Channel", { required: true })
          .role("r", "Role", { required: true })
          .attachment("a", "Attachment", { required: true })
          .handle((_ctx, opts) => {
            expect(opts.u.id).toBe(expectedUser);
            expect(opts.c.id).toBe(expectedChannel);
            expect(opts.r.id).toBe(expectedRole);
            expect(opts.a.id).toBe(expectedAttachment);

            return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
          });

        const router = InteractionRouter.make({ commands: [route] });

        const response = yield* router.dispatch(
          decodeInteraction(
            guildCommandWire("ids", [
              { type: 6, name: "u", value: targetUserWire.id },
              { type: 7, name: "c", value: guildTextChannelWire.id },
              { type: 8, name: "r", value: roleWire.id },
              { type: 11, name: "a", value: attachmentWire.id },
            ]),
          ),
        );

        expect(response).toEqual({ type: InteractionCallbackType.enums.Pong });
      }),
    );
  });
});
