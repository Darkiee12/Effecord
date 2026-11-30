import {
  Array as Arr,
  Effect,
  Match,
  Option,
  Pipeable,
  Predicate,
  Record,
  Schema,
  Struct,
} from "effect";

import type { ApplicationIntegrationType } from "@/model/application";
import type { ChannelId, ChannelType } from "@/model/channel";
import type { GatewayPartialMember } from "@/model/guild";
import {
  type ApplicationCommandInteractionData,
  type ApplicationCommandInteractionDataOption,
  type ApplicationCommandOption,
  type ApplicationCommandOptionChoice,
  ApplicationCommandOptionType,
  ApplicationCommandType,
  type AttachmentCommandInteractionOption,
  type BooleanCommandInteractionOption,
  type ChannelCommandInteractionOption,
  type ChatInputCommandInteractionData,
  type IntegerCommandInteractionOption,
  type InteractionContextType,
  type LocalizationMap,
  type MentionableCommandInteractionOption,
  type NumberCommandInteractionOption,
  type ResolvedChannel,
  type ResolvedData,
  type RoleCommandInteractionOption,
  type StringCommandInteractionOption,
  type UserCommandInteractionOption,
} from "@/model/interaction";
import type { Attachment, AttachmentId } from "@/model/message";
import type { PermissionFlags } from "@/model/permission";
import type { Role, RoleId } from "@/model/role";
import * as Snowflake from "@/model/snowflake";
import type { User, UserId } from "@/model/user";
import type { CreateApplicationCommandBody, CreateInteractionResponseBody } from "@/rest";
import {
  Command,
  type CommandRoute,
  type CommandScope,
  type DmCommandContext,
  type GlobalCommandContext,
  type GuildCommandContext,
  InteractionContextError,
} from "./router";

type LeafCommandInteractionOption =
  | StringCommandInteractionOption
  | IntegerCommandInteractionOption
  | BooleanCommandInteractionOption
  | UserCommandInteractionOption
  | ChannelCommandInteractionOption
  | RoleCommandInteractionOption
  | MentionableCommandInteractionOption
  | NumberCommandInteractionOption
  | AttachmentCommandInteractionOption;

/**
 * Error raised when a required slash command option is absent from the interaction payload.
 */
export class MissingCommandOptionError extends Schema.TaggedError<
  MissingCommandOptionError,
  { readonly brand: unique symbol }
>()("MissingCommandOptionError", {
  commandName: Schema.String,
  optionName: Schema.String,
  optionType: ApplicationCommandOptionType,
}) {}

/**
 * Error raised when a slash command option has an unexpected option type or invalid runtime value.
 */
export class InvalidCommandOptionError extends Schema.TaggedError<
  InvalidCommandOptionError,
  { readonly brand: unique symbol }
>()("InvalidCommandOptionError", {
  commandName: Schema.String,
  optionName: Schema.String,
  expectedType: ApplicationCommandOptionType,
  actualType: ApplicationCommandOptionType,
  reason: Schema.String,
}) {}

/**
 * Union of typed option-extraction failures produced by a `SlashCommand` handler.
 */
export type SlashCommandOptionError = MissingCommandOptionError | InvalidCommandOptionError;

/**
 * Mapping from `CommandScope` to the narrowed command context provided by `InteractionRouter`.
 */
export interface CommandContextMap {
  readonly guild: GuildCommandContext;
  readonly dm: DmCommandContext;
  readonly global: GlobalCommandContext;
}

/**
 * Narrowed command context type corresponding to a `CommandScope`.
 */
export type CommandContextFor<Scope extends CommandScope> = CommandContextMap[Scope];

/**
 * Partial guild member decoded inside `resolved.members` on command interactions.
 */
export type ResolvedMember = typeof GatewayPartialMember.Type;

/**
 * Branded Discord snowflake ID extracted for mentionable command options.
 */
export type MentionableSnowflake = typeof Snowflake.Snowflake.Type;

/**
 * Resolved value for a `.user(...)` option, combining the `UserId` with optional `resolved` user and member payloads.
 */
export interface ResolvedUserOption {
  readonly id: UserId;
  readonly user: Option.Option<User>;
  readonly member: Option.Option<ResolvedMember>;
}

/**
 * Resolved value for a `.channel(...)` option, combining the `ChannelId` with the optional `resolved` channel payload.
 */
export interface ResolvedChannelOption {
  readonly id: ChannelId;
  readonly channel: Option.Option<ResolvedChannel>;
}

/**
 * Resolved value for a `.role(...)` option, combining the `RoleId` with the optional `resolved` role payload.
 */
export interface ResolvedRoleOption {
  readonly id: RoleId;
  readonly role: Option.Option<Role>;
}

/**
 * Resolved value for a `.mentionable(...)` option, combining the `Snowflake` ID with optional `resolved` user, member, and role payloads.
 */
export interface ResolvedMentionableOption {
  readonly id: MentionableSnowflake;
  readonly user: Option.Option<User>;
  readonly member: Option.Option<ResolvedMember>;
  readonly role: Option.Option<Role>;
}

/**
 * Resolved value for an `.attachment(...)` option, combining the `AttachmentId` with the optional `resolved` attachment payload.
 */
export interface ResolvedAttachmentOption {
  readonly id: AttachmentId;
  readonly attachment: Option.Option<Attachment>;
}

/**
 * Common metadata configuration supported by all leaf slash command options.
 */
export interface BaseSlashOptionConfig<Required extends boolean = boolean> {
  readonly required?: Required;
  readonly nameLocalizations?: LocalizationMap | null;
  readonly descriptionLocalizations?: LocalizationMap | null;
}

/**
 * Predefined choice entry for `.string(...)` options.
 */
export interface StringOptionChoice {
  readonly name: string;
  readonly nameLocalizations?: LocalizationMap | null;
  readonly value: string;
}

/**
 * Predefined choice entry for `.integer(...)` and `.number(...)` options.
 */
export interface NumericOptionChoice {
  readonly name: string;
  readonly nameLocalizations?: LocalizationMap | null;
  readonly value: number;
}

/**
 * Configuration for `.string(...)` slash command options.
 */
export interface StringSlashOptionConfig<
  Required extends boolean = boolean,
> extends BaseSlashOptionConfig<Required> {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly choices?: ReadonlyArray<StringOptionChoice>;
  readonly autocomplete?: boolean;
}

/**
 * Configuration for `.integer(...)` and `.number(...)` slash command options.
 */
export interface NumericSlashOptionConfig<
  Required extends boolean = boolean,
> extends BaseSlashOptionConfig<Required> {
  readonly minValue?: number;
  readonly maxValue?: number;
  readonly choices?: ReadonlyArray<NumericOptionChoice>;
  readonly autocomplete?: boolean;
}

/**
 * Configuration for `.channel(...)` slash command options.
 */
export interface ChannelSlashOptionConfig<
  Required extends boolean = boolean,
> extends BaseSlashOptionConfig<Required> {
  readonly channelTypes?: ReadonlyArray<ChannelType>;
}

/**
 * Configuration for `.attachment(...)` slash command options.
 */
export interface AttachmentSlashOptionConfig<
  Required extends boolean = boolean,
> extends BaseSlashOptionConfig<Required> {
  readonly fileTypes?: ReadonlyArray<string>;
}

interface AllOptionConfigFields extends BaseSlashOptionConfig {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minValue?: number;
  readonly maxValue?: number;
  readonly choices?: ReadonlyArray<StringOptionChoice | NumericOptionChoice>;
  readonly autocomplete?: boolean;
  readonly channelTypes?: ReadonlyArray<ChannelType>;
  readonly fileTypes?: ReadonlyArray<string>;
}

/**
 * Append or overwrite a typed option entry in an accumulated `SlashCommand` option map.
 */
export type AppendOption<Opts extends object, Name extends string, Value> = Struct.Assign<
  Opts,
  Readonly<Record<Name, Value>>
>;

type RequiredSlashOptionConfig<Config extends BaseSlashOptionConfig> = Config & {
  readonly required: true;
};

type OptionalSlashOptionConfig<Config extends BaseSlashOptionConfig> = Config & {
  readonly required?: false;
};

interface ScopeAdapter<Scope extends CommandScope> {
  readonly scope: Scope;
  readonly toRoute: <E, R>(
    definition: CreateApplicationCommandBody,
    handler: (
      context: CommandContextFor<Scope>,
    ) => Effect.Effect<CreateInteractionResponseBody, E, R>,
  ) => CommandRoute<E, R>;
}

interface CommandSettings {
  readonly nameLocalizations: Option.Option<LocalizationMap | null>;
  readonly descriptionLocalizations: Option.Option<LocalizationMap | null>;
  readonly defaultMemberPermissions: Option.Option<PermissionFlags | null>;
  readonly dmPermission: Option.Option<boolean | null>;
  readonly nsfw: Option.Option<boolean>;
  readonly contexts: Option.Option<ReadonlyArray<InteractionContextType>>;
  readonly integrationTypes: Option.Option<ReadonlyArray<ApplicationIntegrationType>>;
}

const emptySettings: CommandSettings = {
  nameLocalizations: Option.none(),
  descriptionLocalizations: Option.none(),
  defaultMemberPermissions: Option.none(),
  dmPermission: Option.none(),
  nsfw: Option.none(),
  contexts: Option.none(),
  integrationTypes: Option.none(),
};

const guildScopeAdapter: ScopeAdapter<"guild"> = {
  scope: "guild",
  toRoute: (definition, handler) => Command.guild({ definition, handler }),
};

const dmScopeAdapter: ScopeAdapter<"dm"> = {
  scope: "dm",
  toRoute: (definition, handler) => Command.dm({ definition, handler }),
};

const globalScopeAdapter: ScopeAdapter<"global"> = {
  scope: "global",
  toRoute: (definition, handler) => Command.global({ definition, handler }),
};

const cloneLocalizations = (localizations: LocalizationMap | null): LocalizationMap | null =>
  Predicate.isNull(localizations) ? null : { ...localizations };

const buildChoice = (
  choice: StringOptionChoice | NumericOptionChoice,
): ApplicationCommandOptionChoice => {
  const entry: Struct.Mutable<ApplicationCommandOptionChoice> = {
    name: choice.name,
    value: choice.value,
  };

  const nameLocalizations = Option.fromUndefinedOr(choice.nameLocalizations);

  if (Option.isSome(nameLocalizations)) {
    entry.nameLocalizations = cloneLocalizations(nameLocalizations.value);
  }

  return entry;
};

const buildOptionDescriptor = (
  type: ApplicationCommandOptionType,
  name: string,
  description: string,
  config: AllOptionConfigFields,
): ApplicationCommandOption => {
  const option: Struct.Mutable<ApplicationCommandOption> = {
    type,
    name,
    description,
  };

  if (Predicate.isBoolean(config.required)) {
    option.required = config.required;
  }

  const nameLocalizations = Option.fromUndefinedOr(config.nameLocalizations);

  if (Option.isSome(nameLocalizations)) {
    option.nameLocalizations = cloneLocalizations(nameLocalizations.value);
  }

  const descriptionLocalizations = Option.fromUndefinedOr(config.descriptionLocalizations);

  if (Option.isSome(descriptionLocalizations)) {
    option.descriptionLocalizations = cloneLocalizations(descriptionLocalizations.value);
  }

  const minLength = Option.fromUndefinedOr(config.minLength);

  if (Option.isSome(minLength)) {
    option.minLength = minLength.value;
  }

  const maxLength = Option.fromUndefinedOr(config.maxLength);

  if (Option.isSome(maxLength)) {
    option.maxLength = maxLength.value;
  }

  const minValue = Option.fromUndefinedOr(config.minValue);

  if (Option.isSome(minValue)) {
    option.minValue = minValue.value;
  }

  const maxValue = Option.fromUndefinedOr(config.maxValue);

  if (Option.isSome(maxValue)) {
    option.maxValue = maxValue.value;
  }

  const choices = Option.fromUndefinedOr(config.choices);

  if (Option.isSome(choices)) {
    option.choices = Arr.map(choices.value, buildChoice);
  }

  const autocomplete = Option.fromUndefinedOr(config.autocomplete);

  if (Option.isSome(autocomplete)) {
    option.autocomplete = autocomplete.value;
  }

  const channelTypes = Option.fromUndefinedOr(config.channelTypes);

  if (Option.isSome(channelTypes)) {
    option.channelTypes = [...channelTypes.value];
  }

  const fileTypes = Option.fromUndefinedOr(config.fileTypes);

  if (Option.isSome(fileTypes)) {
    option.fileTypes = [...fileTypes.value];
  }

  return option;
};

const findLeafOption = (
  options: ReadonlyArray<ApplicationCommandInteractionDataOption>,
  name: string,
): Option.Option<LeafCommandInteractionOption> =>
  Arr.findFirst(options, (option) =>
    Match.value(option).pipe(
      Match.when({ type: ApplicationCommandOptionType.enums.SubCommand }, (sub) =>
        Option.flatMap(Option.fromUndefinedOr(sub.options), (nested) =>
          findLeafOption(nested, name),
        ),
      ),
      Match.when({ type: ApplicationCommandOptionType.enums.SubCommandGroup }, (group) =>
        Option.flatMap(Option.fromUndefinedOr(group.options), (nested) =>
          findLeafOption(nested, name),
        ),
      ),
      Match.orElse((leaf) => (leaf.name === name ? Option.some(leaf) : Option.none())),
    ),
  );

const lookupResolved = <A>(
  entries: Option.Option<Readonly<Record<string, A>>>,
  id: bigint,
): Option.Option<A> => Option.flatMap(entries, (record) => Record.get(record, String(id)));

const resolveUserParts = (resolved: Option.Option<ResolvedData>, id: bigint) => ({
  user: lookupResolved(
    Option.flatMap(resolved, (data) => Option.fromUndefinedOr(data.users)),
    id,
  ),
  member: lookupResolved(
    Option.flatMap(resolved, (data) => Option.fromUndefinedOr(data.members)),
    id,
  ),
});

const resolveRolePart = (resolved: Option.Option<ResolvedData>, id: bigint) =>
  lookupResolved(
    Option.flatMap(resolved, (data) => Option.fromUndefinedOr(data.roles)),
    id,
  );

const typeMismatchError = (
  commandName: string,
  optionName: string,
  expectedType: ApplicationCommandOptionType,
  actualType: ApplicationCommandOptionType,
): InvalidCommandOptionError =>
  new InvalidCommandOptionError({
    commandName,
    optionName,
    expectedType,
    actualType,
    reason: `Expected option type ${expectedType}, received ${actualType}`,
  });

type LeafOptionParser<Value> = (
  option: LeafCommandInteractionOption,
  data: ChatInputCommandInteractionData,
  optionName: string,
) => Effect.Effect<Value, InvalidCommandOptionError>;

const parseStringOption: LeafOptionParser<string> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.String }, (opt) =>
      Effect.succeed(opt.value),
    ),
    Match.orElse((other) =>
      Effect.fail(
        typeMismatchError(
          data.name,
          optionName,
          ApplicationCommandOptionType.enums.String,
          other.type,
        ),
      ),
    ),
  );

const parseIntegerOption: LeafOptionParser<number> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Integer }, (opt) =>
      Predicate.isNumber(opt.value)
        ? Effect.succeed(opt.value)
        : Effect.fail(
            new InvalidCommandOptionError({
              commandName: data.name,
              optionName,
              expectedType: ApplicationCommandOptionType.enums.Integer,
              actualType: opt.type,
              reason: "Expected integer option value to be a number",
            }),
          ),
    ),
    Match.orElse((other) =>
      Effect.fail(
        typeMismatchError(
          data.name,
          optionName,
          ApplicationCommandOptionType.enums.Integer,
          other.type,
        ),
      ),
    ),
  );

const parseNumberOption: LeafOptionParser<number> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Number }, (opt) =>
      Predicate.isNumber(opt.value)
        ? Effect.succeed(opt.value)
        : Effect.fail(
            new InvalidCommandOptionError({
              commandName: data.name,
              optionName,
              expectedType: ApplicationCommandOptionType.enums.Number,
              actualType: opt.type,
              reason: "Expected number option value to be a number",
            }),
          ),
    ),
    Match.orElse((other) =>
      Effect.fail(
        typeMismatchError(
          data.name,
          optionName,
          ApplicationCommandOptionType.enums.Number,
          other.type,
        ),
      ),
    ),
  );

const parseBooleanOption: LeafOptionParser<boolean> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Boolean }, (opt) =>
      Effect.succeed(opt.value),
    ),
    Match.orElse((other) =>
      Effect.fail(
        typeMismatchError(
          data.name,
          optionName,
          ApplicationCommandOptionType.enums.Boolean,
          other.type,
        ),
      ),
    ),
  );

const parseUserOption: LeafOptionParser<ResolvedUserOption> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.User }, (opt) =>
      Effect.succeed({
        id: opt.value,
        ...resolveUserParts(Option.fromUndefinedOr(data.resolved), opt.value),
      }),
    ),
    Match.orElse((other) =>
      Effect.fail(
        typeMismatchError(
          data.name,
          optionName,
          ApplicationCommandOptionType.enums.User,
          other.type,
        ),
      ),
    ),
  );

const parseChannelOption: LeafOptionParser<ResolvedChannelOption> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Channel }, (opt) =>
      Effect.succeed({
        id: opt.value,
        channel: lookupResolved(
          Option.flatMap(Option.fromUndefinedOr(data.resolved), (resolved) =>
            Option.fromUndefinedOr(resolved.channels),
          ),
          opt.value,
        ),
      }),
    ),
    Match.orElse((other) =>
      Effect.fail(
        typeMismatchError(
          data.name,
          optionName,
          ApplicationCommandOptionType.enums.Channel,
          other.type,
        ),
      ),
    ),
  );

const parseRoleOption: LeafOptionParser<ResolvedRoleOption> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Role }, (opt) =>
      Effect.succeed({
        id: opt.value,
        role: resolveRolePart(Option.fromUndefinedOr(data.resolved), opt.value),
      }),
    ),
    Match.orElse((other) =>
      Effect.fail(
        typeMismatchError(
          data.name,
          optionName,
          ApplicationCommandOptionType.enums.Role,
          other.type,
        ),
      ),
    ),
  );

const parseMentionableOption: LeafOptionParser<ResolvedMentionableOption> = (
  option,
  data,
  optionName,
) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Mentionable }, (opt) => {
      const resolved = Option.fromUndefinedOr(data.resolved);

      return Effect.succeed({
        id: opt.value,
        ...resolveUserParts(resolved, opt.value),
        role: resolveRolePart(resolved, opt.value),
      });
    }),
    Match.orElse((other) =>
      Effect.fail(
        typeMismatchError(
          data.name,
          optionName,
          ApplicationCommandOptionType.enums.Mentionable,
          other.type,
        ),
      ),
    ),
  );

const parseAttachmentOption: LeafOptionParser<ResolvedAttachmentOption> = (
  option,
  data,
  optionName,
) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Attachment }, (opt) =>
      Effect.succeed({
        id: opt.value,
        attachment: lookupResolved(
          Option.flatMap(Option.fromUndefinedOr(data.resolved), (resolved) =>
            Option.fromUndefinedOr(resolved.attachments),
          ),
          opt.value,
        ),
      }),
    ),
    Match.orElse((other) =>
      Effect.fail(
        typeMismatchError(
          data.name,
          optionName,
          ApplicationCommandOptionType.enums.Attachment,
          other.type,
        ),
      ),
    ),
  );

const extractOption = <Value>(
  data: ChatInputCommandInteractionData,
  optionName: string,
  optionType: ApplicationCommandOptionType,
  parse: LeafOptionParser<Value>,
): Effect.Effect<Option.Option<Value>, InvalidCommandOptionError> => {
  const rawOptions = Option.getOrElse(Option.fromUndefinedOr(data.options), () => []);

  return Option.match(findLeafOption(rawOptions, optionName), {
    onNone: () => Effect.succeed(Option.none<Value>()),
    onSome: (leaf) =>
      leaf.type === optionType
        ? Effect.asSome(parse(leaf, data, optionName))
        : Effect.fail(typeMismatchError(data.name, optionName, optionType, leaf.type)),
  });
};

const extractRequiredOption = <Value>(
  data: ChatInputCommandInteractionData,
  optionName: string,
  optionType: ApplicationCommandOptionType,
  parse: LeafOptionParser<Value>,
): Effect.Effect<Value, SlashCommandOptionError> =>
  Effect.flatMap(extractOption(data, optionName, optionType, parse), (maybeValue) =>
    Effect.fromOption(maybeValue).pipe(
      Effect.mapError(
        () =>
          new MissingCommandOptionError({
            commandName: data.name,
            optionName,
            optionType,
          }),
      ),
    ),
  );

const isRequiredConfig = (config: AllOptionConfigFields | undefined): boolean =>
  Option.getOrElse(
    Option.flatMap(Option.fromUndefinedOr(config), (cfg) => Option.fromUndefinedOr(cfg.required)),
    () => false,
  );

/**
 * Immutable Effect typestate builder for Discord `ChatInput` slash commands with compile-time option and scope inference.
 */
export class SlashCommand<Scope extends CommandScope, Opts extends object = Record<never, never>>
  extends Pipeable.Class
{
  private readonly adapter: ScopeAdapter<Scope>;
  private readonly commandName: string;
  private readonly commandDescription: string;
  private readonly descriptors: ReadonlyArray<ApplicationCommandOption>;
  private readonly settings: CommandSettings;
  private readonly decodeOptions: (
    data: ChatInputCommandInteractionData,
  ) => Effect.Effect<Opts, SlashCommandOptionError>;

  private constructor(
    adapter: ScopeAdapter<Scope>,
    commandName: string,
    commandDescription: string,
    descriptors: ReadonlyArray<ApplicationCommandOption>,
    settings: CommandSettings,
    decodeOptions: (
      data: ChatInputCommandInteractionData,
    ) => Effect.Effect<Opts, SlashCommandOptionError>,
  ) {
    super();
    this.adapter = adapter;
    this.commandName = commandName;
    this.commandDescription = commandDescription;
    this.descriptors = descriptors;
    this.settings = settings;
    this.decodeOptions = decodeOptions;
  }

  /**
   * Create a guild-scoped slash command builder whose handler receives `GuildCommandContext`.
   */
  static guild(name: string, description: string): SlashCommand<"guild", Record<never, never>> {
    return new SlashCommand(guildScopeAdapter, name, description, [], emptySettings, () =>
      Effect.succeed(Record.empty()),
    );
  }

  /**
   * Create a bot-DM-scoped slash command builder whose handler receives `DmCommandContext`.
   */
  static dm(name: string, description: string): SlashCommand<"dm", Record<never, never>> {
    return new SlashCommand(dmScopeAdapter, name, description, [], emptySettings, () =>
      Effect.succeed(Record.empty()),
    );
  }

  /**
   * Create a global-scoped slash command builder whose handler receives `GlobalCommandContext`.
   */
  static global(name: string, description: string): SlashCommand<"global", Record<never, never>> {
    return new SlashCommand(globalScopeAdapter, name, description, [], emptySettings, () =>
      Effect.succeed(Record.empty()),
    );
  }

  /**
   * Pipeable combinator setting `defaultMemberPermissions`.
   */
  static defaultMemberPermissions(permissions: PermissionFlags | null) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<Scope, Opts> => self.defaultMemberPermissions(permissions);
  }

  /**
   * Pipeable combinator marking a command as age-restricted (`nsfw`).
   */
  static nsfw(enabled = true) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<Scope, Opts> => self.nsfw(enabled);
  }

  /**
   * Pipeable combinator setting localized command names.
   */
  static nameLocalizations(localizations: LocalizationMap | null) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<Scope, Opts> => self.nameLocalizations(localizations);
  }

  /**
   * Pipeable combinator setting localized command descriptions.
   */
  static descriptionLocalizations(localizations: LocalizationMap | null) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<Scope, Opts> => self.descriptionLocalizations(localizations);
  }

  /**
   * Pipeable combinator setting allowed `InteractionContextType` contexts.
   */
  static contexts(contexts: ReadonlyArray<InteractionContextType>) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<Scope, Opts> => self.contexts(contexts);
  }

  /**
   * Pipeable combinator setting allowed `ApplicationIntegrationType` installation contexts.
   */
  static integrationTypes(integrationTypes: ReadonlyArray<ApplicationIntegrationType>) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<Scope, Opts> => self.integrationTypes(integrationTypes);
  }

  /**
   * Pipeable combinator setting legacy `dmPermission`.
   */
  static dmPermission(enabled: boolean | null) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<Scope, Opts> => self.dmPermission(enabled);
  }

  /**
   * Pipeable combinator appending a `String` (`type: 3`) command option.
   */
  static string<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<StringSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, string>>;
  static string<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<StringSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<string>>>;
  static string<const Name extends string>(
    name: Name,
    description: string,
    config?: StringSlashOptionConfig,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, string | Option.Option<string>>>;
  static string<const Name extends string>(
    name: Name,
    description: string,
    config?: StringSlashOptionConfig,
  ) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<Scope, AppendOption<Opts, Name, string | Option.Option<string>>> =>
      self.string(name, description, config);
  }

  /**
   * Pipeable combinator appending an `Integer` (`type: 4`) command option.
   */
  static integer<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<NumericSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, number>>;
  static integer<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<NumericSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<number>>>;
  static integer<const Name extends string>(
    name: Name,
    description: string,
    config?: NumericSlashOptionConfig,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, number | Option.Option<number>>>;
  static integer<const Name extends string>(
    name: Name,
    description: string,
    config?: NumericSlashOptionConfig,
  ) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<Scope, AppendOption<Opts, Name, number | Option.Option<number>>> =>
      self.integer(name, description, config);
  }

  /**
   * Pipeable combinator appending a floating-point `Number` (`type: 10`) command option.
   */
  static number<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<NumericSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, number>>;
  static number<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<NumericSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<number>>>;
  static number<const Name extends string>(
    name: Name,
    description: string,
    config?: NumericSlashOptionConfig,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, number | Option.Option<number>>>;
  static number<const Name extends string>(
    name: Name,
    description: string,
    config?: NumericSlashOptionConfig,
  ) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<Scope, AppendOption<Opts, Name, number | Option.Option<number>>> =>
      self.number(name, description, config);
  }

  /**
   * Pipeable combinator appending a `Boolean` (`type: 5`) command option.
   */
  static boolean<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, boolean>>;
  static boolean<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<boolean>>>;
  static boolean<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, boolean | Option.Option<boolean>>>;
  static boolean<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<Scope, AppendOption<Opts, Name, boolean | Option.Option<boolean>>> =>
      self.boolean(name, description, config);
  }

  /**
   * Pipeable combinator appending a `User` (`type: 6`) command option.
   */
  static user<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, ResolvedUserOption>>;
  static user<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<ResolvedUserOption>>>;
  static user<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedUserOption | Option.Option<ResolvedUserOption>>
  >;
  static user<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<
      Scope,
      AppendOption<Opts, Name, ResolvedUserOption | Option.Option<ResolvedUserOption>>
    > => self.user(name, description, config);
  }

  /**
   * Pipeable combinator appending a `Channel` (`type: 7`) command option.
   */
  static channel<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<ChannelSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, ResolvedChannelOption>>;
  static channel<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<ChannelSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<ResolvedChannelOption>>>;
  static channel<const Name extends string>(
    name: Name,
    description: string,
    config?: ChannelSlashOptionConfig,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedChannelOption | Option.Option<ResolvedChannelOption>>
  >;
  static channel<const Name extends string>(
    name: Name,
    description: string,
    config?: ChannelSlashOptionConfig,
  ) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<
      Scope,
      AppendOption<Opts, Name, ResolvedChannelOption | Option.Option<ResolvedChannelOption>>
    > => self.channel(name, description, config);
  }

  /**
   * Pipeable combinator appending a `Role` (`type: 8`) command option.
   */
  static role<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, ResolvedRoleOption>>;
  static role<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<ResolvedRoleOption>>>;
  static role<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedRoleOption | Option.Option<ResolvedRoleOption>>
  >;
  static role<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<
      Scope,
      AppendOption<Opts, Name, ResolvedRoleOption | Option.Option<ResolvedRoleOption>>
    > => self.role(name, description, config);
  }

  /**
   * Pipeable combinator appending a `Mentionable` (`type: 9`) command option.
   */
  static mentionable<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, ResolvedMentionableOption>>;
  static mentionable<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<ResolvedMentionableOption>>>;
  static mentionable<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedMentionableOption | Option.Option<ResolvedMentionableOption>>
  >;
  static mentionable<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<
      Scope,
      AppendOption<Opts, Name, ResolvedMentionableOption | Option.Option<ResolvedMentionableOption>>
    > => self.mentionable(name, description, config);
  }

  /**
   * Pipeable combinator appending an `Attachment` (`type: 11`) command option.
   */
  static attachment<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<AttachmentSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, ResolvedAttachmentOption>>;
  static attachment<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<AttachmentSlashOptionConfig>,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<ResolvedAttachmentOption>>>;
  static attachment<const Name extends string>(
    name: Name,
    description: string,
    config?: AttachmentSlashOptionConfig,
  ): <Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ) => SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedAttachmentOption | Option.Option<ResolvedAttachmentOption>>
  >;
  static attachment<const Name extends string>(
    name: Name,
    description: string,
    config?: AttachmentSlashOptionConfig,
  ) {
    return <Scope extends CommandScope, Opts extends object>(
      self: SlashCommand<Scope, Opts>,
    ): SlashCommand<
      Scope,
      AppendOption<Opts, Name, ResolvedAttachmentOption | Option.Option<ResolvedAttachmentOption>>
    > => self.attachment(name, description, config);
  }

  /**
   * Pipeable combinator extracting the `CreateApplicationCommandBody` definition.
   */
  static buildDefinition<Scope extends CommandScope, Opts extends object>(
    self: SlashCommand<Scope, Opts>,
  ): CreateApplicationCommandBody {
    return self.buildDefinition();
  }

  private withSettings(patch: Partial<CommandSettings>): SlashCommand<Scope, Opts> {
    return new SlashCommand(
      this.adapter,
      this.commandName,
      this.commandDescription,
      this.descriptors,
      { ...this.settings, ...patch },
      this.decodeOptions,
    );
  }

  private appendOption<const Name extends string, Value>(
    optionType: ApplicationCommandOptionType,
    name: Name,
    description: string,
    config: AllOptionConfigFields | undefined,
    extractEntry: (
      data: ChatInputCommandInteractionData,
    ) => Effect.Effect<Value, SlashCommandOptionError>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, Value>> {
    const descriptor = buildOptionDescriptor(
      optionType,
      name,
      description,
      Option.getOrElse(Option.fromUndefinedOr(config), () => ({})),
    );

    const nextDecode = (
      data: ChatInputCommandInteractionData,
    ): Effect.Effect<AppendOption<Opts, Name, Value>, SlashCommandOptionError> =>
      Effect.map(Effect.all([this.decodeOptions(data), extractEntry(data)]), ([prev, value]) =>
        Struct.assign(prev, Struct.Record([name], value)),
      );

    return new SlashCommand(
      this.adapter,
      this.commandName,
      this.commandDescription,
      [...this.descriptors, descriptor],
      this.settings,
      nextDecode,
    );
  }

  private addTypedOption<const Name extends string, Value>(
    optionType: ApplicationCommandOptionType,
    name: Name,
    description: string,
    config: AllOptionConfigFields | undefined,
    parse: LeafOptionParser<Value>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, Value | Option.Option<Value>>> {
    return this.appendOption<Name, Value | Option.Option<Value>>(
      optionType,
      name,
      description,
      config,
      (data) =>
        isRequiredConfig(config)
          ? extractRequiredOption(data, name, optionType, parse)
          : extractOption(data, name, optionType, parse),
    );
  }

  /**
   * Set the default member permissions bitset required to invoke this command (or `null` for everyone).
   */
  defaultMemberPermissions(permissions: PermissionFlags | null): SlashCommand<Scope, Opts> {
    return this.withSettings({ defaultMemberPermissions: Option.some(permissions) });
  }

  /**
   * Mark this command as age-restricted (`nsfw`).
   */
  nsfw(enabled = true): SlashCommand<Scope, Opts> {
    return this.withSettings({ nsfw: Option.some(enabled) });
  }

  /**
   * Configure localized command names keyed by Discord `Locale`.
   */
  nameLocalizations(localizations: LocalizationMap | null): SlashCommand<Scope, Opts> {
    return this.withSettings({ nameLocalizations: Option.some(cloneLocalizations(localizations)) });
  }

  /**
   * Configure localized command descriptions keyed by Discord `Locale`.
   */
  descriptionLocalizations(localizations: LocalizationMap | null): SlashCommand<Scope, Opts> {
    return this.withSettings({
      descriptionLocalizations: Option.some(cloneLocalizations(localizations)),
    });
  }

  /**
   * Configure allowed `InteractionContextType` contexts for global command registration.
   */
  contexts(contexts: ReadonlyArray<InteractionContextType>): SlashCommand<Scope, Opts> {
    return this.withSettings({ contexts: Option.some([...contexts]) });
  }

  /**
   * Configure allowed `ApplicationIntegrationType` installation contexts for global command registration.
   */
  integrationTypes(
    integrationTypes: ReadonlyArray<ApplicationIntegrationType>,
  ): SlashCommand<Scope, Opts> {
    return this.withSettings({ integrationTypes: Option.some([...integrationTypes]) });
  }

  /**
   * Configure legacy `dm_permission` flag for command registration.
   */
  dmPermission(enabled: boolean | null): SlashCommand<Scope, Opts> {
    return this.withSettings({ dmPermission: Option.some(enabled) });
  }

  /**
   * Append a `String` (`type: 3`) command option.
   */
  string<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<StringSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, string>>;
  string<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<StringSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<string>>>;
  string<const Name extends string>(
    name: Name,
    description: string,
    config?: StringSlashOptionConfig,
  ): SlashCommand<Scope, AppendOption<Opts, Name, string | Option.Option<string>>>;
  string<const Name extends string>(
    name: Name,
    description: string,
    config?: StringSlashOptionConfig,
  ): SlashCommand<Scope, AppendOption<Opts, Name, string | Option.Option<string>>> {
    return this.addTypedOption(
      ApplicationCommandOptionType.enums.String,
      name,
      description,
      config,
      parseStringOption,
    );
  }

  /**
   * Append an `Integer` (`type: 4`) command option.
   */
  integer<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<NumericSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, number>>;
  integer<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<NumericSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<number>>>;
  integer<const Name extends string>(
    name: Name,
    description: string,
    config?: NumericSlashOptionConfig,
  ): SlashCommand<Scope, AppendOption<Opts, Name, number | Option.Option<number>>>;
  integer<const Name extends string>(
    name: Name,
    description: string,
    config?: NumericSlashOptionConfig,
  ): SlashCommand<Scope, AppendOption<Opts, Name, number | Option.Option<number>>> {
    return this.addTypedOption(
      ApplicationCommandOptionType.enums.Integer,
      name,
      description,
      config,
      parseIntegerOption,
    );
  }

  /**
   * Append a floating-point `Number` (`type: 10`) command option.
   */
  number<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<NumericSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, number>>;
  number<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<NumericSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<number>>>;
  number<const Name extends string>(
    name: Name,
    description: string,
    config?: NumericSlashOptionConfig,
  ): SlashCommand<Scope, AppendOption<Opts, Name, number | Option.Option<number>>>;
  number<const Name extends string>(
    name: Name,
    description: string,
    config?: NumericSlashOptionConfig,
  ): SlashCommand<Scope, AppendOption<Opts, Name, number | Option.Option<number>>> {
    return this.addTypedOption(
      ApplicationCommandOptionType.enums.Number,
      name,
      description,
      config,
      parseNumberOption,
    );
  }

  /**
   * Append a `Boolean` (`type: 5`) command option.
   */
  boolean<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, boolean>>;
  boolean<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<boolean>>>;
  boolean<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashCommand<Scope, AppendOption<Opts, Name, boolean | Option.Option<boolean>>>;
  boolean<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashCommand<Scope, AppendOption<Opts, Name, boolean | Option.Option<boolean>>> {
    return this.addTypedOption(
      ApplicationCommandOptionType.enums.Boolean,
      name,
      description,
      config,
      parseBooleanOption,
    );
  }

  /**
   * Append a `User` (`type: 6`) command option with resolved user and member lookup.
   */
  user<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, ResolvedUserOption>>;
  user<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<ResolvedUserOption>>>;
  user<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedUserOption | Option.Option<ResolvedUserOption>>
  >;
  user<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedUserOption | Option.Option<ResolvedUserOption>>
  > {
    return this.addTypedOption(
      ApplicationCommandOptionType.enums.User,
      name,
      description,
      config,
      parseUserOption,
    );
  }

  /**
   * Append a `Channel` (`type: 7`) command option with resolved channel lookup.
   */
  channel<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<ChannelSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, ResolvedChannelOption>>;
  channel<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<ChannelSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<ResolvedChannelOption>>>;
  channel<const Name extends string>(
    name: Name,
    description: string,
    config?: ChannelSlashOptionConfig,
  ): SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedChannelOption | Option.Option<ResolvedChannelOption>>
  >;
  channel<const Name extends string>(
    name: Name,
    description: string,
    config?: ChannelSlashOptionConfig,
  ): SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedChannelOption | Option.Option<ResolvedChannelOption>>
  > {
    return this.addTypedOption(
      ApplicationCommandOptionType.enums.Channel,
      name,
      description,
      config,
      parseChannelOption,
    );
  }

  /**
   * Append a `Role` (`type: 8`) command option with resolved role lookup.
   */
  role<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, ResolvedRoleOption>>;
  role<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<ResolvedRoleOption>>>;
  role<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedRoleOption | Option.Option<ResolvedRoleOption>>
  >;
  role<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedRoleOption | Option.Option<ResolvedRoleOption>>
  > {
    return this.addTypedOption(
      ApplicationCommandOptionType.enums.Role,
      name,
      description,
      config,
      parseRoleOption,
    );
  }

  /**
   * Append a `Mentionable` (`type: 9`) command option with resolved user, member, and role lookup.
   */
  mentionable<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, ResolvedMentionableOption>>;
  mentionable<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<ResolvedMentionableOption>>>;
  mentionable<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedMentionableOption | Option.Option<ResolvedMentionableOption>>
  >;
  mentionable<const Name extends string>(
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedMentionableOption | Option.Option<ResolvedMentionableOption>>
  > {
    return this.addTypedOption(
      ApplicationCommandOptionType.enums.Mentionable,
      name,
      description,
      config,
      parseMentionableOption,
    );
  }

  /**
   * Append an `Attachment` (`type: 11`) command option with resolved attachment lookup.
   */
  attachment<const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<AttachmentSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, ResolvedAttachmentOption>>;
  attachment<const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<AttachmentSlashOptionConfig>,
  ): SlashCommand<Scope, AppendOption<Opts, Name, Option.Option<ResolvedAttachmentOption>>>;
  attachment<const Name extends string>(
    name: Name,
    description: string,
    config?: AttachmentSlashOptionConfig,
  ): SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedAttachmentOption | Option.Option<ResolvedAttachmentOption>>
  >;
  attachment<const Name extends string>(
    name: Name,
    description: string,
    config?: AttachmentSlashOptionConfig,
  ): SlashCommand<
    Scope,
    AppendOption<Opts, Name, ResolvedAttachmentOption | Option.Option<ResolvedAttachmentOption>>
  > {
    return this.addTypedOption(
      ApplicationCommandOptionType.enums.Attachment,
      name,
      description,
      config,
      parseAttachmentOption,
    );
  }

  /**
   * Build the `CreateApplicationCommandBody` payload suitable for `InteractionRouter` command sync.
   */
  buildDefinition(): CreateApplicationCommandBody {
    const definition: Struct.Mutable<CreateApplicationCommandBody> = {
      name: this.commandName,
      description: this.commandDescription,
      type: ApplicationCommandType.enums.ChatInput,
    };

    if (Arr.isReadonlyArrayNonEmpty(this.descriptors)) {
      definition.options = [...this.descriptors];
    }

    if (Option.isSome(this.settings.nameLocalizations)) {
      definition.nameLocalizations = cloneLocalizations(this.settings.nameLocalizations.value);
    }

    if (Option.isSome(this.settings.descriptionLocalizations)) {
      definition.descriptionLocalizations = cloneLocalizations(
        this.settings.descriptionLocalizations.value,
      );
    }

    if (Option.isSome(this.settings.defaultMemberPermissions)) {
      definition.defaultMemberPermissions = this.settings.defaultMemberPermissions.value;
    }

    if (Option.isSome(this.settings.dmPermission)) {
      definition.dmPermission = this.settings.dmPermission.value;
    }

    if (Option.isSome(this.settings.nsfw)) {
      definition.nsfw = this.settings.nsfw.value;
    }

    if (Option.isSome(this.settings.contexts)) {
      definition.contexts = [...this.settings.contexts.value];
    }

    if (Option.isSome(this.settings.integrationTypes)) {
      definition.integrationTypes = [...this.settings.integrationTypes.value];
    }

    return definition;
  }

  /**
   * Compile this builder and typed handler into a `CommandRoute` accepted by `InteractionRouter.make`.
   */
  handle<E = never, R = never>(
    handler: (
      context: CommandContextFor<Scope>,
      options: Opts,
    ) => Effect.Effect<CreateInteractionResponseBody, E, R>,
  ): CommandRoute<SlashCommandOptionError | InteractionContextError | E, R> {
    const scope = this.adapter.scope;

    return this.adapter.toRoute(this.buildDefinition(), (context) =>
      extractChatInputOptions(context.data, scope, this.decodeOptions).pipe(
        Effect.flatMap((options) => handler(context, options)),
      ),
    );
  }
}

const extractChatInputOptions = <Opts>(
  data: ApplicationCommandInteractionData,
  scope: CommandScope,
  decodeOptions: (
    chatData: ChatInputCommandInteractionData,
  ) => Effect.Effect<Opts, SlashCommandOptionError>,
): Effect.Effect<Opts, SlashCommandOptionError | InteractionContextError> =>
  Match.value(data).pipe(
    Match.when({ type: ApplicationCommandType.enums.ChatInput }, (chat) => decodeOptions(chat)),
    Match.orElse(() =>
      Effect.fail(
        new InteractionContextError({
          commandName: data.name,
          scope,
          reason: "SlashCommand requires ChatInput command interaction data",
        }),
      ),
    ),
  );
