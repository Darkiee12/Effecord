import { Array as Arr, Option, Predicate, Result, Schema } from "effect";

import type { ChannelId } from "@/model/channel";
import type { EmojiId } from "@/model/emoji";
import {
  type ActionRowChildComponent,
  type ActionRowComponent,
  type AttachmentId,
  type ButtonComponent,
  ButtonStyle,
  type ChannelSelectComponent,
  type CheckboxComponent,
  type CheckboxGroupComponent,
  type CheckboxGroupOption,
  ComponentType,
  type ContainerChildComponent,
  type ContainerComponent,
  type ContentScanMetadata,
  type FileComponent,
  type FileUploadComponent,
  type InteractiveButtonComponent,
  type LabelChildComponent,
  type LabelComponent,
  type LinkButtonComponent,
  type MediaGalleryComponent,
  type MediaGalleryItem,
  type MentionableSelectComponent,
  MessageComponent,
  ModalComponent,
  type PartialComponentEmoji,
  type PremiumButtonComponent,
  type RadioGroupComponent,
  type RadioGroupOption,
  type RoleSelectComponent,
  type SectionComponent,
  type SelectDefaultValue,
  type SelectOption,
  type SeparatorComponent,
  SeparatorSpacing,
  type StringSelectComponent,
  type TextDisplayComponent,
  type TextInputComponent,
  TextInputStyle,
  type ThumbnailComponent,
  type UnfurledMediaFlags,
  type UnfurledMediaItem,
  type UserSelectComponent,
} from "@/model/message";
import type { RoleId } from "@/model/role";
import type * as Snowflake from "@/model/snowflake";
import type { SkuId, UserId } from "@/model/user";

const MAX_ACCENT_COLOR = 0xffffff;
const MAX_ACTION_ROW_BUTTONS = 5;
const MAX_SECTION_TEXTS = 3;
const MAX_MEDIA_GALLERY_ITEMS = 10;
const MAX_SELECT_OPTIONS = 25;

/**
 * Failure produced when a component tree violates a Discord component constraint.
 */
export class ComponentValidationError extends Schema.TaggedError<
  ComponentValidationError,
  { readonly brand: unique symbol }
>()("ComponentValidationError", { reason: Schema.String }) {
  override get message(): string {
    return this.reason;
  }
}

/**
 * Select components accepted inside an action row.
 */
export type SelectComponent =
  | StringSelectComponent
  | UserSelectComponent
  | RoleSelectComponent
  | MentionableSelectComponent
  | ChannelSelectComponent;

/**
 * One to five items; the upper bound is enforced at compile time.
 */
export type UpToFive<A> =
  | readonly [A]
  | readonly [A, A]
  | readonly [A, A, A]
  | readonly [A, A, A, A]
  | readonly [A, A, A, A, A];

/**
 * One to three items; the upper bound is enforced at compile time.
 */
export type UpToThree<A> = readonly [A] | readonly [A, A] | readonly [A, A, A];

/**
 * At least one item.
 */
export type AtLeastOne<A> = readonly [A, ...ReadonlyArray<A>];

/**
 * At least two items.
 */
export type AtLeastTwo<A> = readonly [A, A, ...ReadonlyArray<A>];

const encodeMessageComponent = Schema.encodeResult(MessageComponent);
const decodeMessageComponent = Schema.decodeResult(MessageComponent);
const encodeModalComponent = Schema.encodeResult(ModalComponent);
const decodeModalComponent = Schema.decodeResult(ModalComponent);

const toValidationError = (error: Schema.SchemaError): ComponentValidationError =>
  new ComponentValidationError({ reason: error.message });

const unwrapValidation = <A>(result: Result.Result<A, ComponentValidationError>): A => {
  if (Result.isFailure(result)) {
    throw result.failure;
  }

  return result.success;
};

const isSelectComponent = (component: ActionRowChildComponent): boolean =>
  component.type === ComponentType.enums.StringSelect ||
  component.type === ComponentType.enums.UserSelect ||
  component.type === ComponentType.enums.RoleSelect ||
  component.type === ComponentType.enums.MentionableSelect ||
  component.type === ComponentType.enums.ChannelSelect;

const validateActionRowChildren = (
  components: ReadonlyArray<ActionRowChildComponent>,
): Result.Result<void, ComponentValidationError> => {
  if (components.length === 0) {
    return Result.fail(
      new ComponentValidationError({ reason: "Action row must contain at least 1 component" }),
    );
  }

  const selectCount = Arr.filter(components, isSelectComponent).length;

  if (selectCount > 1 || (selectCount === 1 && components.length > 1)) {
    return Result.fail(
      new ComponentValidationError({
        reason: "Action row may contain either a single select menu or up to 5 buttons",
      }),
    );
  }

  if (components.length > MAX_ACTION_ROW_BUTTONS) {
    return Result.fail(
      new ComponentValidationError({
        reason: `Action row may contain at most ${MAX_ACTION_ROW_BUTTONS} buttons`,
      }),
    );
  }

  return Result.void;
};

/**
 * Validate a message component tree against the Discord schemas via round-trip encode/decode.
 */
export const validateMessageComponent = (
  component: MessageComponent,
): Result.Result<MessageComponent, ComponentValidationError> => {
  if (component.type === ComponentType.enums.ActionRow) {
    const rowCheck = validateActionRowChildren(component.components);

    if (Result.isFailure(rowCheck)) {
      return Result.fail(rowCheck.failure);
    }
  }

  if (component.type === ComponentType.enums.Container) {
    const color = Option.fromUndefinedOr(component.accentColor).pipe(
      Option.flatMap(Option.fromNullishOr),
    );

    if (
      Option.isSome(color) &&
      (!Number.isInteger(color.value) || color.value < 0 || color.value > MAX_ACCENT_COLOR)
    ) {
      return Result.fail(
        new ComponentValidationError({
          reason: `Container accentColor must be an integer between 0 and ${MAX_ACCENT_COLOR}`,
        }),
      );
    }
  }

  return encodeMessageComponent(component).pipe(
    Result.flatMap(decodeMessageComponent),
    Result.mapError(toValidationError),
  );
};

/**
 * Validate a modal component (label, text display, or label child) via round-trip encode/decode.
 */
export const validateModalComponent = (
  component: ModalComponent,
): Result.Result<ModalComponent, ComponentValidationError> =>
  encodeModalComponent(component).pipe(
    Result.flatMap(decodeModalComponent),
    Result.mapError(toValidationError),
  );

/**
 * Validate a list of message components, short-circuiting on the first failure.
 */
export const validateMessageComponents = (
  components: ReadonlyArray<MessageComponent>,
): Result.Result<ReadonlyArray<MessageComponent>, ComponentValidationError> =>
  Result.all(Arr.map(components, validateMessageComponent));

/**
 * Accepted emoji input for buttons and select options: a unicode string or a {@link PartialComponentEmoji}.
 */
export type PartialComponentEmojiInput = string | PartialComponentEmoji;

const normalizeEmoji = (emoji: PartialComponentEmojiInput): PartialComponentEmoji =>
  Predicate.isString(emoji) ? { name: emoji } : emoji;

/**
 * Build a {@link PartialComponentEmoji}.
 */
export const componentEmoji = (options: PartialComponentEmoji): PartialComponentEmoji => ({
  ...options,
});

/**
 * Build a unicode emoji reference usable on buttons and select options.
 */
export const unicodeComponentEmoji = (name: string): PartialComponentEmoji => ({ name });

/**
 * Optional fields of {@link customComponentEmoji}.
 */
export interface CustomComponentEmojiOptions {
  readonly name?: string | null;
  readonly animated?: boolean;
}

/**
 * Build a custom emoji reference usable on buttons and select options.
 */
export const customComponentEmoji = (
  id: EmojiId,
  options?: CustomComponentEmojiOptions,
): PartialComponentEmoji => ({ id, ...options });

/**
 * Optional fields shared by interactive and link buttons.
 */
export interface ButtonOptions {
  readonly label?: string;
  readonly emoji?: PartialComponentEmojiInput;
  readonly disabled?: boolean;
  readonly id?: number;
}

/**
 * Options for buttons that fire an interaction (`Primary`, `Secondary`, `Success`, `Danger`).
 */
export interface InteractiveButtonOptions extends ButtonOptions {
  readonly customId: string;
}

/**
 * Options for `Link` buttons that open a URL.
 */
export interface LinkButtonOptions extends ButtonOptions {
  readonly url: string;
}

/**
 * Options for `Premium` buttons. Discord forbids a label, emoji, or custom id here.
 */
export interface PremiumButtonOptions {
  readonly skuId: SkuId;
  readonly disabled?: boolean;
  readonly id?: number;
}

/**
 * Discriminated options accepted by {@link button}.
 */
export type ButtonConstructorOptions =
  | ({
      readonly style: InteractiveButtonComponent["style"];
    } & InteractiveButtonOptions)
  | ({
      readonly style: typeof ButtonStyle.enums.Link;
    } & LinkButtonOptions)
  | ({
      readonly style: typeof ButtonStyle.enums.Premium;
    } & PremiumButtonOptions);

interface NormalizedButtonOptions {
  readonly label?: string;
  readonly emoji?: PartialComponentEmoji;
  readonly disabled?: boolean;
  readonly id?: number;
}

const normalizeButtonOptions = (options: ButtonOptions): NormalizedButtonOptions => {
  const { emoji, ...rest } = options;

  return Option.match(Option.fromUndefinedOr(emoji), {
    onNone: () => rest,
    onSome: (resolvedEmoji) => ({ ...rest, emoji: normalizeEmoji(resolvedEmoji) }),
  });
};

/**
 * Build a button from either `(style, options)` or a unified options object.
 */
export function button(options: ButtonConstructorOptions): ButtonComponent;
export function button(
  style: InteractiveButtonComponent["style"],
  options: InteractiveButtonOptions,
): InteractiveButtonComponent;
export function button(
  styleOrOptions: InteractiveButtonComponent["style"] | ButtonConstructorOptions,
  maybeOptions?: InteractiveButtonOptions,
): ButtonComponent {
  if (Predicate.isNumber(styleOrOptions)) {
    const resolved = Option.getOrThrow(Option.fromUndefinedOr(maybeOptions));
    const { customId, ...rest } = resolved;

    return {
      type: ComponentType.enums.Button,
      style: styleOrOptions,
      customId,
      ...normalizeButtonOptions(rest),
    };
  }

  if (styleOrOptions.style === ButtonStyle.enums.Link) {
    const { style: _style, url, ...rest } = styleOrOptions;

    return {
      type: ComponentType.enums.Button,
      style: ButtonStyle.enums.Link,
      url,
      ...normalizeButtonOptions(rest),
    };
  }

  if (styleOrOptions.style === ButtonStyle.enums.Premium) {
    const { style: _style, ...rest } = styleOrOptions;

    return {
      type: ComponentType.enums.Button,
      style: ButtonStyle.enums.Premium,
      ...rest,
    };
  }

  const { style, customId, ...rest } = styleOrOptions;

  return {
    type: ComponentType.enums.Button,
    style,
    customId,
    ...normalizeButtonOptions(rest),
  };
}

/**
 * Build a blurple `Primary` button.
 */
export const primaryButton = (options: InteractiveButtonOptions): InteractiveButtonComponent =>
  button(ButtonStyle.enums.Primary, options);

/**
 * Build a grey `Secondary` button.
 */
export const secondaryButton = (options: InteractiveButtonOptions): InteractiveButtonComponent =>
  button(ButtonStyle.enums.Secondary, options);

/**
 * Build a green `Success` button.
 */
export const successButton = (options: InteractiveButtonOptions): InteractiveButtonComponent =>
  button(ButtonStyle.enums.Success, options);

/**
 * Build a red `Danger` button.
 */
export const dangerButton = (options: InteractiveButtonOptions): InteractiveButtonComponent =>
  button(ButtonStyle.enums.Danger, options);

/**
 * Build a `Link` button that navigates to `url` instead of firing an interaction.
 */
export const linkButton = (options: LinkButtonOptions): LinkButtonComponent => {
  const { url, ...rest } = options;

  return {
    type: ComponentType.enums.Button,
    style: ButtonStyle.enums.Link,
    url,
    ...normalizeButtonOptions(rest),
  };
};

/**
 * Build a `Premium` purchase button for a SKU.
 */
export const premiumButton = (options: PremiumButtonOptions): PremiumButtonComponent => ({
  type: ComponentType.enums.Button,
  style: ButtonStyle.enums.Premium,
  ...options,
});

/**
 * Optional fields of {@link selectOption}.
 */
export interface SelectOptionExtras {
  readonly description?: string;
  readonly emoji?: PartialComponentEmojiInput;
  readonly default?: boolean;
}

/**
 * Object options accepted by {@link selectOption}.
 */
export interface SelectOptionInput extends SelectOptionExtras {
  readonly label: string;
  readonly value: string;
}

/**
 * Build one string-select option.
 */
export function selectOption(options: SelectOptionInput): SelectOption;
export function selectOption(
  label: string,
  value: string,
  extras?: SelectOptionExtras,
): SelectOption;
export function selectOption(
  labelOrOptions: string | SelectOptionInput,
  value?: string,
  extras?: SelectOptionExtras,
): SelectOption {
  const input: SelectOptionInput = Predicate.isString(labelOrOptions)
    ? {
        label: labelOrOptions,
        value: Option.getOrElse(Option.fromUndefinedOr(value), () => ""),
        ...extras,
      }
    : labelOrOptions;

  const { emoji, ...rest } = input;

  return Option.match(Option.fromUndefinedOr(emoji), {
    onNone: () => rest,
    onSome: (resolvedEmoji) => ({ ...rest, emoji: normalizeEmoji(resolvedEmoji) }),
  });
}

/**
 * Build a {@link SelectDefaultValue}.
 */
export function selectDefaultValue(options: SelectDefaultValue): SelectDefaultValue;
export function selectDefaultValue(
  id: typeof Snowflake.Snowflake.Type,
  type: SelectDefaultValue["type"],
): SelectDefaultValue;
export function selectDefaultValue(
  idOrOptions: typeof Snowflake.Snowflake.Type | SelectDefaultValue,
  type?: SelectDefaultValue["type"],
): SelectDefaultValue {
  if (Predicate.isBigInt(idOrOptions)) {
    return {
      id: idOrOptions,
      type: Option.getOrElse(Option.fromUndefinedOr(type), () => "user" as const),
    };
  }

  return idOrOptions;
}

/**
 * Build a default user value for user or mentionable selects.
 */
export const userDefaultValue = (id: UserId): SelectDefaultValue => ({ id, type: "user" });

/**
 * Build a default role value for role or mentionable selects.
 */
export const roleDefaultValue = (id: RoleId): SelectDefaultValue => ({ id, type: "role" });

/**
 * Build a default channel value for channel selects.
 */
export const channelDefaultValue = (id: ChannelId): SelectDefaultValue => ({
  id,
  type: "channel",
});

/**
 * Optional fields shared by every select menu.
 */
export interface SelectOptions {
  readonly placeholder?: string;
  readonly minValues?: number;
  readonly maxValues?: number;
  readonly required?: boolean;
  readonly disabled?: boolean;
  readonly id?: number;
}

/**
 * Options for {@link stringSelect}.
 */
export interface StringSelectOptions extends SelectOptions {
  readonly customId: string;
  readonly options: ReadonlyArray<SelectOption>;
}

/**
 * Options for the entity selects ({@link userSelect}, {@link roleSelect}, {@link mentionableSelect}).
 */
export interface EntitySelectOptions extends SelectOptions {
  readonly customId: string;
  readonly defaultValues?: ReadonlyArray<SelectDefaultValue>;
}

/**
 * Options for {@link channelSelect}.
 */
export interface ChannelSelectOptions extends EntitySelectOptions {
  readonly channelTypes?: ReadonlyArray<number>;
}

/**
 * Build a string select menu with up to 25 options.
 */
export const stringSelect = (options: StringSelectOptions): StringSelectComponent => {
  if (options.options.length > MAX_SELECT_OPTIONS) {
    throw new ComponentValidationError({
      reason: `String select may have at most ${MAX_SELECT_OPTIONS} options`,
    });
  }

  return {
    type: ComponentType.enums.StringSelect,
    ...options,
  };
};

/**
 * Build a user select menu.
 */
export const userSelect = (options: EntitySelectOptions): UserSelectComponent => ({
  type: ComponentType.enums.UserSelect,
  ...options,
});

/**
 * Build a role select menu.
 */
export const roleSelect = (options: EntitySelectOptions): RoleSelectComponent => ({
  type: ComponentType.enums.RoleSelect,
  ...options,
});

/**
 * Build a mentionable (user or role) select menu.
 */
export const mentionableSelect = (options: EntitySelectOptions): MentionableSelectComponent => ({
  type: ComponentType.enums.MentionableSelect,
  ...options,
});

/**
 * Build a channel select menu, optionally restricted to `channelTypes`.
 */
export const channelSelect = (options: ChannelSelectOptions): ChannelSelectComponent => ({
  type: ComponentType.enums.ChannelSelect,
  ...options,
});

/**
 * Options accepted by {@link actionRow}.
 */
export interface ActionRowOptions {
  readonly components: ReadonlyArray<ActionRowChildComponent>;
  readonly id?: number;
}

const isRowChildArray = (
  value:
    | ActionRowChildComponent
    | ReadonlyArray<ActionRowChildComponent>
    | ActionRowOptions
    | { readonly id?: number },
): value is ReadonlyArray<ActionRowChildComponent> => Array.isArray(value);

const isActionRowOptions = (
  value:
    | ActionRowChildComponent
    | ReadonlyArray<ActionRowChildComponent>
    | ActionRowOptions
    | { readonly id?: number },
): value is ActionRowOptions => !Array.isArray(value) && "components" in value;

const isRowChildComponent = (
  value:
    | ActionRowChildComponent
    | ReadonlyArray<ActionRowChildComponent>
    | ActionRowOptions
    | { readonly id?: number },
): value is ActionRowChildComponent => !Array.isArray(value) && "type" in value;

/**
 * Build an action row holding up to five buttons or a single select menu.
 */
export function actionRow(...buttons: UpToFive<ButtonComponent>): ActionRowComponent;
export function actionRow(select: SelectComponent): ActionRowComponent;
export function actionRow(
  components: ReadonlyArray<ActionRowChildComponent>,
  options?: { readonly id?: number },
): ActionRowComponent;
export function actionRow(options: ActionRowOptions): ActionRowComponent;
export function actionRow(
  ...args: ReadonlyArray<
    | ActionRowChildComponent
    | ReadonlyArray<ActionRowChildComponent>
    | ActionRowOptions
    | { readonly id?: number }
    | undefined
  >
): ActionRowComponent {
  const first = Option.getOrThrow(Option.fromUndefinedOr(args[0]));

  if (isRowChildArray(first)) {
    const idOpt = Option.fromUndefinedOr(args[1]).pipe(
      Option.filter(
        (value): value is { readonly id?: number } =>
          Predicate.isObject(value) && !("type" in value) && !Array.isArray(value),
      ),
      Option.flatMap((value) => Option.fromUndefinedOr(value.id)),
    );

    const row: ActionRowComponent = Option.match(idOpt, {
      onNone: () => ({ type: ComponentType.enums.ActionRow, components: first }),
      onSome: (id) => ({ type: ComponentType.enums.ActionRow, components: first, id }),
    });

    unwrapValidation(validateActionRowChildren(row.components));

    return row;
  }

  if (isActionRowOptions(first)) {
    const row: ActionRowComponent = {
      type: ComponentType.enums.ActionRow,
      ...first,
    };

    unwrapValidation(validateActionRowChildren(row.components));

    return row;
  }

  const children: Array<ActionRowChildComponent> = [];

  for (const item of args) {
    const resolved = Option.fromUndefinedOr(item);

    if (Option.isSome(resolved) && isRowChildComponent(resolved.value)) {
      children.push(resolved.value);
    }
  }

  unwrapValidation(validateActionRowChildren(children));

  return {
    type: ComponentType.enums.ActionRow,
    components: children,
  };
}

/**
 * Build an action row from a dynamically sized list, validating Discord's child limits.
 */
export const actionRowOf = (
  components: ReadonlyArray<ActionRowChildComponent>,
  options?: { readonly id?: number },
): Result.Result<ActionRowComponent, ComponentValidationError> => {
  const row: ActionRowComponent = {
    type: ComponentType.enums.ActionRow,
    components,
    ...options,
  };

  return Result.map(validateActionRowChildren(row.components), () => row);
};

/**
 * Optional fields of text inputs.
 */
export interface TextInputExtras {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly required?: boolean;
  readonly value?: string;
  readonly placeholder?: string;
  readonly id?: number;
}

/**
 * Options for {@link textInput}. Defaults `style` to `TextInputStyle.enums.Short`.
 */
export interface TextInputOptions extends TextInputExtras {
  readonly customId: string;
  readonly style?: TextInputStyle;
}

/**
 * Options for {@link shortTextInput} and {@link paragraphTextInput}.
 */
export interface FixedStyleTextInputOptions extends TextInputExtras {
  readonly customId: string;
}

/**
 * Build a modal text input (defaults `style` to `Short` when omitted).
 */
export const textInput = (options: TextInputOptions): TextInputComponent => {
  const { style, ...rest } = options;

  return {
    type: ComponentType.enums.TextInput,
    style: Option.getOrElse(Option.fromUndefinedOr(style), () => TextInputStyle.enums.Short),
    ...rest,
  };
};

/**
 * Build a single-line modal text input.
 */
export const shortTextInput = (options: FixedStyleTextInputOptions): TextInputComponent =>
  textInput({ ...options, style: TextInputStyle.enums.Short });

/**
 * Build a multi-line modal text input.
 */
export const paragraphTextInput = (options: FixedStyleTextInputOptions): TextInputComponent =>
  textInput({ ...options, style: TextInputStyle.enums.Paragraph });

/**
 * Options for {@link fileUpload}.
 */
export interface FileUploadOptions {
  readonly customId: string;
  readonly minValues?: number;
  readonly maxValues?: number;
  readonly required?: boolean;
  readonly fileTypes?: ReadonlyArray<string>;
  readonly id?: number;
}

/**
 * Build a modal file upload.
 */
export const fileUpload = (options: FileUploadOptions): FileUploadComponent => {
  if (Option.exists(Option.fromUndefinedOr(options.fileTypes), (types) => types.length > 10)) {
    throw new ComponentValidationError({
      reason: "FileUpload may specify at most 10 fileTypes",
    });
  }

  return {
    type: ComponentType.enums.FileUpload,
    ...options,
  };
};

/**
 * Optional fields of choice options ({@link radioOption}, {@link checkboxOption}).
 */
export interface ChoiceOptionExtras {
  readonly description?: string;
  readonly default?: boolean;
}

/**
 * Object options accepted by {@link radioOption} and {@link checkboxOption}.
 */
export interface ChoiceOptionInput extends ChoiceOptionExtras {
  readonly value: string;
  readonly label: string;
}

/**
 * Build one radio group option.
 */
export function radioOption(options: ChoiceOptionInput): RadioGroupOption;
export function radioOption(
  value: string,
  label: string,
  extras?: ChoiceOptionExtras,
): RadioGroupOption;
export function radioOption(
  valueOrOptions: string | ChoiceOptionInput,
  label?: string,
  extras?: ChoiceOptionExtras,
): RadioGroupOption {
  if (Predicate.isString(valueOrOptions)) {
    return {
      value: valueOrOptions,
      label: Option.getOrElse(Option.fromUndefinedOr(label), () => ""),
      ...extras,
    };
  }

  return valueOrOptions;
}

/**
 * Alias for {@link radioOption}.
 */
export const radioGroupOption = radioOption;

/**
 * Build one checkbox group option.
 */
export function checkboxOption(options: ChoiceOptionInput): CheckboxGroupOption;
export function checkboxOption(
  value: string,
  label: string,
  extras?: ChoiceOptionExtras,
): CheckboxGroupOption;
export function checkboxOption(
  valueOrOptions: string | ChoiceOptionInput,
  label?: string,
  extras?: ChoiceOptionExtras,
): CheckboxGroupOption {
  if (Predicate.isString(valueOrOptions)) {
    return {
      value: valueOrOptions,
      label: Option.getOrElse(Option.fromUndefinedOr(label), () => ""),
      ...extras,
    };
  }

  return valueOrOptions;
}

/**
 * Alias for {@link checkboxOption}.
 */
export const checkboxGroupOption = checkboxOption;

/**
 * Options for {@link radioGroup}; Discord requires between two and ten options.
 */
export interface RadioGroupOptions {
  readonly customId: string;
  readonly options: ReadonlyArray<RadioGroupOption>;
  readonly required?: boolean;
  readonly id?: number;
}

/**
 * Build a modal radio group.
 */
export const radioGroup = (options: RadioGroupOptions): RadioGroupComponent => {
  if (options.options.length < 2 || options.options.length > 10) {
    throw new ComponentValidationError({
      reason: "RadioGroup requires between 2 and 10 options",
    });
  }

  return {
    type: ComponentType.enums.RadioGroup,
    ...options,
  };
};

/**
 * Options for {@link checkboxGroup}; Discord requires between one and ten options.
 */
export interface CheckboxGroupOptions {
  readonly customId: string;
  readonly options: ReadonlyArray<CheckboxGroupOption>;
  readonly minValues?: number;
  readonly maxValues?: number;
  readonly required?: boolean;
  readonly id?: number;
}

/**
 * Build a modal checkbox group.
 */
export const checkboxGroup = (options: CheckboxGroupOptions): CheckboxGroupComponent => {
  if (options.options.length < 1 || options.options.length > 10) {
    throw new ComponentValidationError({
      reason: "CheckboxGroup requires between 1 and 10 options",
    });
  }

  return {
    type: ComponentType.enums.CheckboxGroup,
    ...options,
  };
};

/**
 * Options for {@link checkbox}.
 */
export interface CheckboxOptions {
  readonly customId: string;
  readonly default?: boolean;
  readonly id?: number;
}

/**
 * Build a single modal checkbox.
 */
export const checkbox = (options: CheckboxOptions): CheckboxComponent => ({
  type: ComponentType.enums.Checkbox,
  ...options,
});

/**
 * Optional fields of {@link label}.
 */
export interface LabelExtras {
  readonly description?: string;
  readonly id?: number;
}

/**
 * Object options accepted by {@link label}.
 */
export interface LabelOptions extends LabelExtras {
  readonly label: string;
  readonly component: LabelChildComponent;
}

/**
 * Wrap exactly one modal input (text input, select, file upload, radio group, checkbox group,
 * or checkbox) in a labelled row.
 */
export function label(options: LabelOptions): LabelComponent;
export function label(
  text: string,
  component: LabelChildComponent,
  extras?: LabelExtras,
): LabelComponent;
export function label(
  textOrOptions: string | LabelOptions,
  component?: LabelChildComponent,
  extras?: LabelExtras,
): LabelComponent {
  if (Predicate.isString(textOrOptions)) {
    return {
      type: ComponentType.enums.Label,
      label: textOrOptions,
      component: Option.getOrThrow(Option.fromUndefinedOr(component)),
      ...extras,
    };
  }

  return {
    type: ComponentType.enums.Label,
    ...textOrOptions,
  };
}

/**
 * Media accepted by V2 components: a bare URL (`https://` or `attachment://`) or a full media item.
 */
export type MediaInput = string | UnfurledMediaItem;

/**
 * Options for {@link unfurledMedia}.
 */
export interface UnfurledMediaOptions {
  readonly url: string;
  readonly proxyUrl?: string;
  readonly height?: number | null;
  readonly width?: number | null;
  readonly placeholder?: string;
  readonly placeholderVersion?: number;
  readonly contentType?: string;
  readonly flags?: UnfurledMediaFlags;
  readonly contentScanMetadata?: ContentScanMetadata;
  readonly attachmentId?: AttachmentId;
}

/**
 * Construct an {@link UnfurledMediaItem} from a URL string or options object.
 */
export const unfurledMedia = (input: string | UnfurledMediaOptions): UnfurledMediaItem =>
  Predicate.isString(input) ? { url: input } : input;

/**
 * Reference a file uploaded alongside the message as `attachment://<filename>`.
 */
export const attachmentMedia = (filename: string): UnfurledMediaItem => ({
  url: `attachment://${filename}`,
});

/**
 * Options for {@link textDisplay}.
 */
export interface TextDisplayOptions {
  readonly content: string;
  readonly id?: number;
}

/**
 * Build a text display component (markdown text).
 */
export function textDisplay(options: TextDisplayOptions): TextDisplayComponent;
export function textDisplay(
  content: string,
  options?: { readonly id?: number },
): TextDisplayComponent;
export function textDisplay(
  contentOrOptions: string | TextDisplayOptions,
  options?: { readonly id?: number },
): TextDisplayComponent {
  if (Predicate.isString(contentOrOptions)) {
    return {
      type: ComponentType.enums.TextDisplay,
      content: contentOrOptions,
      ...options,
    };
  }

  return {
    type: ComponentType.enums.TextDisplay,
    ...contentOrOptions,
  };
}

/**
 * Optional fields of {@link thumbnail}.
 */
export interface ThumbnailOptions {
  readonly description?: string | null;
  readonly spoiler?: boolean;
  readonly id?: number;
}

/**
 * Object options accepted by {@link thumbnail}.
 */
export interface ThumbnailObjectOptions extends ThumbnailOptions {
  readonly media: MediaInput;
}

/**
 * Build a thumbnail, usable as a section accessory.
 */
export function thumbnail(options: ThumbnailObjectOptions): ThumbnailComponent;
export function thumbnail(media: MediaInput, options?: ThumbnailOptions): ThumbnailComponent;
export function thumbnail(
  mediaOrOptions: MediaInput | ThumbnailObjectOptions,
  options?: ThumbnailOptions,
): ThumbnailComponent {
  if (Predicate.isString(mediaOrOptions) || "url" in mediaOrOptions) {
    return {
      type: ComponentType.enums.Thumbnail,
      media: unfurledMedia(mediaOrOptions),
      ...options,
    };
  }

  const { media, ...rest } = mediaOrOptions;

  return {
    type: ComponentType.enums.Thumbnail,
    media: unfurledMedia(media),
    ...rest,
  };
}

/**
 * Text accepted inside a section: raw markdown or a text display component.
 */
export type SectionText = string | TextDisplayComponent;

const toTextDisplay = (text: SectionText): TextDisplayComponent =>
  Predicate.isString(text) ? textDisplay(text) : text;

/**
 * Object options accepted by {@link section}.
 */
export interface SectionOptions {
  readonly components: ReadonlyArray<SectionText>;
  readonly accessory: ButtonComponent | ThumbnailComponent;
  readonly id?: number;
}

/**
 * Build a section: one to three text blocks next to a button or thumbnail accessory.
 */
export function section(options: SectionOptions): SectionComponent;
export function section(
  accessory: ButtonComponent | ThumbnailComponent,
  ...texts: UpToThree<SectionText>
): SectionComponent;
export function section(
  first: ButtonComponent | ThumbnailComponent | SectionOptions,
  ...texts: ReadonlyArray<SectionText>
): SectionComponent {
  if ("components" in first) {
    if (first.components.length === 0 || first.components.length > MAX_SECTION_TEXTS) {
      throw new ComponentValidationError({
        reason: `Section requires between 1 and ${MAX_SECTION_TEXTS} text display components`,
      });
    }

    const { components, accessory, ...rest } = first;

    return {
      type: ComponentType.enums.Section,
      components: Arr.map(components, toTextDisplay),
      accessory,
      ...rest,
    };
  }

  if (texts.length === 0 || texts.length > MAX_SECTION_TEXTS) {
    throw new ComponentValidationError({
      reason: `Section requires between 1 and ${MAX_SECTION_TEXTS} text display components`,
    });
  }

  return {
    type: ComponentType.enums.Section,
    components: Arr.map(texts, toTextDisplay),
    accessory: first,
  };
}

/**
 * Optional fields of {@link mediaGalleryItem}.
 */
export interface MediaGalleryItemOptions {
  readonly description?: string | null;
  readonly spoiler?: boolean;
}

/**
 * Object options accepted by {@link mediaGalleryItem}.
 */
export interface MediaGalleryItemObjectOptions extends MediaGalleryItemOptions {
  readonly media: MediaInput;
}

/**
 * Build one media gallery item.
 */
export function mediaGalleryItem(options: MediaGalleryItemObjectOptions): MediaGalleryItem;
export function mediaGalleryItem(
  media: MediaInput,
  options?: MediaGalleryItemOptions,
): MediaGalleryItem;
export function mediaGalleryItem(
  mediaOrOptions: MediaInput | MediaGalleryItemObjectOptions,
  options?: MediaGalleryItemOptions,
): MediaGalleryItem {
  if (Predicate.isString(mediaOrOptions) || "url" in mediaOrOptions) {
    return {
      media: unfurledMedia(mediaOrOptions),
      ...options,
    };
  }

  const { media, ...rest } = mediaOrOptions;

  return {
    media: unfurledMedia(media),
    ...rest,
  };
}

/**
 * A gallery entry: a bare URL or a pre-built item.
 */
export type MediaGalleryItemInput = string | MediaGalleryItem;

const toGalleryItem = (item: MediaGalleryItemInput): MediaGalleryItem =>
  Predicate.isString(item) ? mediaGalleryItem(item) : item;

/**
 * Object options accepted by {@link mediaGallery}.
 */
export interface MediaGalleryOptions {
  readonly items: ReadonlyArray<MediaGalleryItemInput>;
  readonly id?: number;
}

const isMediaGalleryOptions = (
  value: MediaGalleryItemInput | MediaGalleryOptions,
): value is MediaGalleryOptions => !Predicate.isString(value) && "items" in value;

/**
 * Build a media gallery; Discord accepts one to ten items.
 */
export function mediaGallery(options: MediaGalleryOptions): MediaGalleryComponent;
export function mediaGallery(...items: AtLeastOne<MediaGalleryItemInput>): MediaGalleryComponent;
export function mediaGallery(
  first: MediaGalleryItemInput | MediaGalleryOptions,
  ...rest: ReadonlyArray<MediaGalleryItemInput>
): MediaGalleryComponent {
  if (isMediaGalleryOptions(first)) {
    if (first.items.length === 0 || first.items.length > MAX_MEDIA_GALLERY_ITEMS) {
      throw new ComponentValidationError({
        reason: `MediaGallery requires between 1 and ${MAX_MEDIA_GALLERY_ITEMS} items`,
      });
    }

    const { items, ...options } = first;

    return {
      type: ComponentType.enums.MediaGallery,
      items: Arr.map(items, toGalleryItem),
      ...options,
    };
  }

  const allItems: Array<MediaGalleryItemInput> = [first, ...rest];

  if (allItems.length === 0 || allItems.length > MAX_MEDIA_GALLERY_ITEMS) {
    throw new ComponentValidationError({
      reason: `MediaGallery requires between 1 and ${MAX_MEDIA_GALLERY_ITEMS} items`,
    });
  }

  return {
    type: ComponentType.enums.MediaGallery,
    items: Arr.map(allItems, toGalleryItem),
  };
}

/**
 * Optional fields of {@link file}.
 */
export interface FileOptions {
  readonly spoiler?: boolean;
  readonly name?: string;
  readonly size?: number;
  readonly id?: number;
}

/**
 * Object options accepted by {@link file}.
 */
export interface FileObjectOptions extends FileOptions {
  readonly file: MediaInput;
}

/**
 * Build a file component pointing at an `attachment://` URL.
 */
export function file(options: FileObjectOptions): FileComponent;
export function file(media: MediaInput, options?: FileOptions): FileComponent;
export function file(
  mediaOrOptions: MediaInput | FileObjectOptions,
  options?: FileOptions,
): FileComponent {
  if (Predicate.isString(mediaOrOptions) || "url" in mediaOrOptions) {
    return {
      type: ComponentType.enums.File,
      file: unfurledMedia(mediaOrOptions),
      ...options,
    };
  }

  const { file: resolvedFile, ...rest } = mediaOrOptions;

  return {
    type: ComponentType.enums.File,
    file: unfurledMedia(resolvedFile),
    ...rest,
  };
}

/**
 * Optional fields of {@link separator}.
 */
export interface SeparatorOptions {
  readonly divider?: boolean;
  readonly spacing?: SeparatorSpacing;
  readonly id?: number;
}

/**
 * Build a separator (vertical padding with an optional divider line).
 */
export const separator = (options?: SeparatorOptions): SeparatorComponent => ({
  type: ComponentType.enums.Separator,
  ...options,
});

/**
 * Build a small-spacing separator.
 */
export const smallSeparator = (options?: Omit<SeparatorOptions, "spacing">): SeparatorComponent =>
  separator({ ...options, spacing: SeparatorSpacing.enums.Small });

/**
 * Build a large-spacing separator.
 */
export const largeSeparator = (options?: Omit<SeparatorOptions, "spacing">): SeparatorComponent =>
  separator({ ...options, spacing: SeparatorSpacing.enums.Large });

/**
 * Optional fields of {@link container}.
 */
export interface ContainerOptions {
  readonly accentColor?: number | null;
  readonly spoiler?: boolean;
  readonly id?: number;
}

/**
 * Object options accepted by {@link container}.
 */
export interface ContainerObjectOptions extends ContainerOptions {
  readonly components: ReadonlyArray<ContainerChildComponent>;
}

const isContainerChildArray = (
  value: ReadonlyArray<ContainerChildComponent> | ContainerObjectOptions,
): value is ReadonlyArray<ContainerChildComponent> => Array.isArray(value);

/**
 * Build a container grouping V2 components with an optional accent color.
 */
export function container(options: ContainerObjectOptions): ContainerComponent;
export function container(
  components: ReadonlyArray<ContainerChildComponent>,
  options?: ContainerOptions,
): ContainerComponent;
export function container(
  componentsOrOptions: ReadonlyArray<ContainerChildComponent> | ContainerObjectOptions,
  options?: ContainerOptions,
): ContainerComponent {
  const resolved: ContainerComponent = isContainerChildArray(componentsOrOptions)
    ? {
        type: ComponentType.enums.Container,
        components: componentsOrOptions,
        ...options,
      }
    : {
        type: ComponentType.enums.Container,
        ...componentsOrOptions,
      };

  const color = Option.fromUndefinedOr(resolved.accentColor).pipe(
    Option.flatMap(Option.fromNullishOr),
  );

  if (
    Option.isSome(color) &&
    (!Number.isInteger(color.value) || color.value < 0 || color.value > MAX_ACCENT_COLOR)
  ) {
    throw new ComponentValidationError({
      reason: `Container accentColor must be an integer between 0 and ${MAX_ACCENT_COLOR}`,
    });
  }

  return resolved;
}

const setField =
  <K extends string, V>(key: K, value: V) =>
  <C extends { readonly [P in K]?: V }>(component: C): C => ({ ...component, [key]: value });

/**
 * Pipeable: return a copy of any component with its `id` set.
 */
export const withId = (id: number) => setField("id", id);

/**
 * Pipeable: return a copy of a button or select with `disabled` set.
 */
export const withDisabled = (value = true) => setField("disabled", value);

/**
 * Pipeable: return a copy of an input or select with `required` set.
 */
export const withRequired = (value = true) => setField("required", value);

/**
 * Pipeable: return a copy of a spoiler-capable component with `spoiler` set.
 */
export const withSpoiler = (value = true) => setField("spoiler", value);

/**
 * Pipeable: return a copy of a container with its accent color set.
 */
export const withAccentColor = (color: number | null) => setField("accentColor", color);

/**
 * Pipeable: return a copy of a separator with `divider` set.
 */
export const withDivider = (divider = true) => setField("divider", divider);

/**
 * Pipeable: return a copy of a separator with `spacing` set.
 */
export const withSpacing = (spacing: SeparatorSpacing) => setField("spacing", spacing);

/**
 * Pipeable: return a copy of a select or text input with a placeholder.
 */
export const withPlaceholder = (placeholder: string) => setField("placeholder", placeholder);

/**
 * Pipeable: return a copy of a select with `minValues` set.
 */
export const withMinValues = (minValues: number) => setField("minValues", minValues);

/**
 * Pipeable: return a copy of a select with `maxValues` set.
 */
export const withMaxValues = (maxValues: number) => setField("maxValues", maxValues);

/**
 * Pipeable: return a new `ActionRowComponent` with additional child components appended.
 */
export const addRowComponents =
  (...children: ReadonlyArray<ActionRowChildComponent>) =>
  (row: ActionRowComponent): ActionRowComponent => {
    const next = [...row.components, ...children];

    unwrapValidation(validateActionRowChildren(next));

    return { ...row, components: next };
  };

/**
 * Pipeable: return a new `ContainerComponent` with additional child components appended.
 */
export const addContainerComponents =
  (...children: ReadonlyArray<ContainerChildComponent>) =>
  (parent: ContainerComponent): ContainerComponent => ({
    ...parent,
    components: [...parent.components, ...children],
  });

/**
 * Pipeable: return a new `SectionComponent` with additional text display blocks appended.
 */
export const addSectionTexts =
  (...texts: ReadonlyArray<SectionText>) =>
  (parent: SectionComponent): SectionComponent => {
    const next = [...parent.components, ...Arr.map(texts, toTextDisplay)];

    if (next.length === 0 || next.length > MAX_SECTION_TEXTS) {
      throw new ComponentValidationError({
        reason: `Section requires between 1 and ${MAX_SECTION_TEXTS} text display components`,
      });
    }

    return { ...parent, components: next };
  };

/**
 * Pipeable: return a new `MediaGalleryComponent` with additional items appended.
 */
export const addMediaItems =
  (...items: ReadonlyArray<MediaGalleryItemInput>) =>
  (gallery: MediaGalleryComponent): MediaGalleryComponent => {
    const next = [...gallery.items, ...Arr.map(items, toGalleryItem)];

    if (next.length === 0 || next.length > MAX_MEDIA_GALLERY_ITEMS) {
      throw new ComponentValidationError({
        reason: `MediaGallery requires between 1 and ${MAX_MEDIA_GALLERY_ITEMS} items`,
      });
    }

    return { ...gallery, items: next };
  };

/**
 * Pipeable: return a new `StringSelectComponent` with additional options appended.
 */
export const addSelectOptions =
  (...options: ReadonlyArray<SelectOption>) =>
  (select: StringSelectComponent): StringSelectComponent => {
    const next = [...select.options, ...options];

    if (next.length > MAX_SELECT_OPTIONS) {
      throw new ComponentValidationError({
        reason: `String select may have at most ${MAX_SELECT_OPTIONS} options`,
      });
    }

    return { ...select, options: next };
  };

/**
 * Validate and materialize a message component via round-trip schema encode/decode.
 */
export const build = (component: MessageComponent): MessageComponent =>
  unwrapValidation(validateMessageComponent(component));

/**
 * Validate and materialize a modal component via round-trip schema encode/decode.
 */
export const buildModalComponent = (component: ModalComponent): ModalComponent =>
  unwrapValidation(validateModalComponent(component));

/**
 * Narrow helper: the optional description of a thumbnail or gallery item.
 */
export const descriptionOf = (item: ThumbnailComponent | MediaGalleryItem): Option.Option<string> =>
  Option.flatMap(Option.fromUndefinedOr(item.description), Option.fromNullishOr);

/**
 * Namespace grouping all V1 and V2 component constructors and immutable helpers.
 */
export const Components = {
  actionRow,
  actionRowOf,
  button,
  primaryButton,
  secondaryButton,
  successButton,
  dangerButton,
  linkButton,
  premiumButton,
  componentEmoji,
  unicodeComponentEmoji,
  customComponentEmoji,
  selectOption,
  selectDefaultValue,
  userDefaultValue,
  roleDefaultValue,
  channelDefaultValue,
  stringSelect,
  userSelect,
  roleSelect,
  mentionableSelect,
  channelSelect,
  textInput,
  shortTextInput,
  paragraphTextInput,
  fileUpload,
  radioOption,
  radioGroupOption,
  radioGroup,
  checkboxOption,
  checkboxGroupOption,
  checkboxGroup,
  checkbox,
  label,
  unfurledMedia,
  attachmentMedia,
  textDisplay,
  thumbnail,
  section,
  mediaGalleryItem,
  mediaGallery,
  file,
  separator,
  smallSeparator,
  largeSeparator,
  container,
  withId,
  withDisabled,
  withRequired,
  withSpoiler,
  withAccentColor,
  withDivider,
  withSpacing,
  withPlaceholder,
  withMinValues,
  withMaxValues,
  addRowComponents,
  addContainerComponents,
  addSectionTexts,
  addMediaItems,
  addSelectOptions,
  descriptionOf,
  validateMessageComponent,
  validateModalComponent,
  validateMessageComponents,
  build,
  buildModalComponent,
} as const;
