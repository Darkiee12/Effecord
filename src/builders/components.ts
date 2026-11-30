import { Array as Arr, Option, Predicate, Result, Schema } from "effect";

import {
  type ActionRowChildComponent,
  type ActionRowComponent,
  type ButtonComponent,
  ButtonStyle,
  type CheckboxComponent,
  type CheckboxGroupComponent,
  type CheckboxGroupOption,
  type ChannelSelectComponent,
  ComponentType,
  type ContainerChildComponent,
  type ContainerComponent,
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
  type UnfurledMediaItem,
  type UserSelectComponent,
} from "@/model/message";
import type { EmojiId } from "@/model/emoji";
import type { SkuId } from "@/model/user";

/**
 * Failure produced when a hand-assembled or dynamically built component tree
 * violates a Discord component constraint (child counts, option limits, ...).
 */
export class ComponentValidationError extends Schema.TaggedError<ComponentValidationError>()(
  "ComponentValidationError",
  { reason: Schema.String },
) {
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

const MessageComponentType = Schema.toType(MessageComponent);

const ModalComponentType = Schema.toType(ModalComponent);

const validateMessageWith = Schema.decodeResult(MessageComponentType);

const validateModalWith = Schema.decodeResult(ModalComponentType);

const toValidationError = (error: Schema.SchemaError): ComponentValidationError =>
  new ComponentValidationError({ reason: error.message });

/**
 * Validate a message component tree against the Discord schemas, returning the
 * component untouched on success and a typed failure otherwise.
 */
export const validateMessageComponent = (
  component: MessageComponent,
): Result.Result<MessageComponent, ComponentValidationError> =>
  Result.mapError(validateMessageWith(component), toValidationError);

/**
 * Validate a modal component (label, text display, or label child).
 */
export const validateModalComponent = (
  component: ModalComponent,
): Result.Result<ModalComponent, ComponentValidationError> =>
  Result.mapError(validateModalWith(component), toValidationError);

/**
 * Validate a list of message components, short-circuiting on the first failure.
 */
export const validateMessageComponents = (
  components: ReadonlyArray<MessageComponent>,
): Result.Result<ReadonlyArray<MessageComponent>, ComponentValidationError> =>
  Result.all(Arr.map(components, validateMessageComponent));

/**
 * Optional fields shared by every button variant.
 */
export interface ButtonOptions {
  readonly label?: string;
  readonly emoji?: PartialComponentEmoji;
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
 * Build an interactive button of any of the four interactive styles.
 */
export const button = (
  style: InteractiveButtonComponent["style"],
  options: InteractiveButtonOptions,
): InteractiveButtonComponent => ({
  type: ComponentType.enums.Button,
  style,
  ...options,
});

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
export const linkButton = (options: LinkButtonOptions): LinkButtonComponent => ({
  type: ComponentType.enums.Button,
  style: ButtonStyle.enums.Link,
  ...options,
});

/**
 * Build a `Premium` purchase button for a SKU.
 */
export const premiumButton = (options: PremiumButtonOptions): PremiumButtonComponent => ({
  type: ComponentType.enums.Button,
  style: ButtonStyle.enums.Premium,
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
  readonly name?: string;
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
 * Optional fields of {@link selectOption}.
 */
export interface SelectOptionExtras {
  readonly description?: string;
  readonly emoji?: PartialComponentEmoji;
  readonly default?: boolean;
}

/**
 * Build one string-select option.
 */
export const selectOption = (
  label: string,
  value: string,
  extras?: SelectOptionExtras,
): SelectOption => ({ label, value, ...extras });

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
export const stringSelect = (options: StringSelectOptions): StringSelectComponent => ({
  type: ComponentType.enums.StringSelect,
  ...options,
});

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
 * Call signatures of {@link actionRow}: up to five buttons, or exactly one select menu.
 */
export interface ActionRowConstructor {
  (...buttons: UpToFive<ButtonComponent>): ActionRowComponent;
  (select: SelectComponent): ActionRowComponent;
}

/**
 * Build an action row holding up to five buttons or a single select menu.
 */
export const actionRow: ActionRowConstructor = (
  ...components: ReadonlyArray<ActionRowChildComponent>
): ActionRowComponent => ({
  type: ComponentType.enums.ActionRow,
  components,
});

/**
 * Build an action row from a dynamically sized list, validating Discord's child limits.
 */
export const actionRowOf = (
  components: ReadonlyArray<ActionRowChildComponent>,
): Result.Result<ActionRowComponent, ComponentValidationError> =>
  Result.mapError(
    Result.map(
      validateMessageWith({ type: ComponentType.enums.ActionRow, components }),
      (validated) => validated,
    ),
    toValidationError,
  ).pipe(Result.flatMap(() => Result.succeed(actionRow(...fromChildren(components)))));

const fromChildren = (
  components: ReadonlyArray<ActionRowChildComponent>,
): UpToFive<ButtonComponent> => components as never;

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
 * Options for {@link textInput}.
 */
export interface TextInputOptions extends TextInputExtras {
  readonly customId: string;
  readonly style: TextInputStyle;
}

/**
 * Options for {@link shortTextInput} and {@link paragraphTextInput}.
 */
export interface FixedStyleTextInputOptions extends TextInputExtras {
  readonly customId: string;
}

/**
 * Build a modal text input of an explicit style.
 */
export const textInput = (options: TextInputOptions): TextInputComponent => ({
  type: ComponentType.enums.TextInput,
  ...options,
});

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
export const fileUpload = (options: FileUploadOptions): FileUploadComponent => ({
  type: ComponentType.enums.FileUpload,
  ...options,
});

/**
 * Optional fields of choice options ({@link radioOption}, {@link checkboxOption}).
 */
export interface ChoiceOptionExtras {
  readonly description?: string;
  readonly default?: boolean;
}

/**
 * Build one radio group option.
 */
export const radioOption = (
  value: string,
  label: string,
  extras?: ChoiceOptionExtras,
): RadioGroupOption => ({ value, label, ...extras });

/**
 * Build one checkbox group option.
 */
export const checkboxOption = (
  value: string,
  label: string,
  extras?: ChoiceOptionExtras,
): CheckboxGroupOption => ({ value, label, ...extras });

/**
 * Options for {@link radioGroup}; Discord requires between two and ten options.
 */
export interface RadioGroupOptions {
  readonly customId: string;
  readonly options: AtLeastTwo<RadioGroupOption>;
  readonly required?: boolean;
  readonly id?: number;
}

/**
 * Build a modal radio group.
 */
export const radioGroup = (options: RadioGroupOptions): RadioGroupComponent => ({
  type: ComponentType.enums.RadioGroup,
  ...options,
});

/**
 * Options for {@link checkboxGroup}; Discord requires between one and ten options.
 */
export interface CheckboxGroupOptions {
  readonly customId: string;
  readonly options: AtLeastOne<CheckboxGroupOption>;
  readonly minValues?: number;
  readonly maxValues?: number;
  readonly required?: boolean;
  readonly id?: number;
}

/**
 * Build a modal checkbox group.
 */
export const checkboxGroup = (options: CheckboxGroupOptions): CheckboxGroupComponent => ({
  type: ComponentType.enums.CheckboxGroup,
  ...options,
});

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
 * Wrap exactly one modal input (text input, select, file upload, radio group, checkbox group,
 * or checkbox) in a labelled row.
 */
export const label = (
  text: string,
  component: LabelChildComponent,
  extras?: LabelExtras,
): LabelComponent => ({
  type: ComponentType.enums.Label,
  label: text,
  component,
  ...extras,
});

/**
 * Media accepted by V2 components: a bare URL (`https://` or `attachment://`) or a full media item.
 */
export type MediaInput = string | UnfurledMediaItem;

const toMedia = (media: MediaInput): UnfurledMediaItem =>
  Predicate.isString(media) ? { url: media } : media;

/**
 * Reference a file uploaded alongside the message as `attachment://<filename>`.
 */
export const attachmentMedia = (filename: string): UnfurledMediaItem => ({
  url: `attachment://${filename}`,
});

/**
 * Build a text display component (markdown text).
 */
export const textDisplay = (content: string): TextDisplayComponent => ({
  type: ComponentType.enums.TextDisplay,
  content,
});

/**
 * Optional fields of {@link thumbnail}.
 */
export interface ThumbnailOptions {
  readonly description?: string | null;
  readonly spoiler?: boolean;
  readonly id?: number;
}

/**
 * Build a thumbnail, usable as a section accessory.
 */
export const thumbnail = (media: MediaInput, options?: ThumbnailOptions): ThumbnailComponent => ({
  type: ComponentType.enums.Thumbnail,
  media: toMedia(media),
  ...options,
});

/**
 * Text accepted inside a section: raw markdown or a text display component.
 */
export type SectionText = string | TextDisplayComponent;

const toTextDisplay = (text: SectionText): TextDisplayComponent =>
  Predicate.isString(text) ? textDisplay(text) : text;

/**
 * Build a section: one to three text blocks next to a button or thumbnail accessory.
 */
export const section = (
  accessory: ButtonComponent | ThumbnailComponent,
  ...texts: UpToThree<SectionText>
): SectionComponent => ({
  type: ComponentType.enums.Section,
  components: Arr.map(texts, toTextDisplay),
  accessory,
});

/**
 * Optional fields of {@link mediaGalleryItem}.
 */
export interface MediaGalleryItemOptions {
  readonly description?: string | null;
  readonly spoiler?: boolean;
}

/**
 * Build one media gallery item.
 */
export const mediaGalleryItem = (
  media: MediaInput,
  options?: MediaGalleryItemOptions,
): MediaGalleryItem => ({
  media: toMedia(media),
  ...options,
});

/**
 * A gallery entry: a bare URL or a pre-built item.
 */
export type MediaGalleryItemInput = string | MediaGalleryItem;

const toGalleryItem = (item: MediaGalleryItemInput): MediaGalleryItem =>
  Predicate.isString(item) ? mediaGalleryItem(item) : item;

/**
 * Build a media gallery; Discord accepts one to ten items.
 */
export const mediaGallery = (...items: AtLeastOne<MediaGalleryItemInput>): MediaGalleryComponent => ({
  type: ComponentType.enums.MediaGallery,
  items: Arr.map(items, toGalleryItem),
});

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
 * Build a file component pointing at an `attachment://` URL.
 */
export const file = (media: MediaInput, options?: FileOptions): FileComponent => ({
  type: ComponentType.enums.File,
  file: toMedia(media),
  ...options,
});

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
 * Build a container grouping V2 components with an optional accent color.
 */
export const container = (
  components: ReadonlyArray<ContainerChildComponent>,
  options?: ContainerOptions,
): ContainerComponent => ({
  type: ComponentType.enums.Container,
  components,
  ...options,
});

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
 * Narrow helper: the optional description of a thumbnail or gallery item.
 */
export const descriptionOf = (item: ThumbnailComponent | MediaGalleryItem): Option.Option<string> =>
  Option.flatMap(Option.fromUndefinedOr(item.description), Option.fromNullishOr);
