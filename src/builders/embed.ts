import {
  Array as Arr,
  DateTime,
  Effect,
  Option,
  Pipeable,
  Predicate,
  Result,
  Schema,
} from "effect";

import {
  type Embed,
  type EmbedAuthor,
  type EmbedField,
  type EmbedFlags,
  type EmbedFooter,
  type EmbedImage,
  type EmbedProvider,
  type EmbedThumbnail,
  type EmbedType,
  type EmbedVideo,
  Embed as EmbedSchema,
} from "@/model/message/embed";

const MAX_TITLE_LENGTH = 256;
const MAX_DESCRIPTION_LENGTH = 4_096;
const MAX_FIELDS = 25;
const MAX_FIELD_NAME_LENGTH = 256;
const MAX_FIELD_VALUE_LENGTH = 1_024;
const MAX_FOOTER_TEXT_LENGTH = 2_048;
const MAX_AUTHOR_NAME_LENGTH = 256;
const MAX_TOTAL_EMBED_LENGTH = 6_000;
const MAX_COLOR = 0xffffff;
const HEX_COLOR_PATTERN = /^#?([0-9a-fA-F]{6})$/;

/**
 * Typed validation error raised when an `EmbedBuilder` violates Discord embed limits or schema rules.
 */
export class EmbedValidationError extends Schema.TaggedError<
  EmbedValidationError,
  { readonly brand: unique symbol }
>()("EmbedValidationError", {
  field: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.field}: ${this.reason}`;
  }
}

/**
 * Accepted timestamp inputs for {@link EmbedBuilder.timestamp}.
 */
export type EmbedTimestampInput = DateTime.DateTime | Date | number | string;

/**
 * Accepted color inputs for {@link EmbedBuilder.color}: a 24-bit RGB integer or a `#RRGGBB` hex string.
 */
export type EmbedColorInput = number | `#${string}`;

/**
 * Initial properties accepted by {@link EmbedBuilder.make}.
 */
export interface EmbedBuilderInput {
  readonly title?: string;
  readonly type?: EmbedType;
  readonly description?: string;
  readonly url?: string;
  readonly timestamp?: EmbedTimestampInput;
  readonly color?: EmbedColorInput;
  readonly footer?: EmbedFooter;
  readonly image?: EmbedImage;
  readonly thumbnail?: EmbedThumbnail;
  readonly video?: EmbedVideo;
  readonly provider?: EmbedProvider;
  readonly author?: EmbedAuthor;
  readonly fields?: ReadonlyArray<EmbedField>;
  readonly components?: Embed["components"];
  readonly flags?: EmbedFlags;
}

interface EmbedState {
  readonly title: Option.Option<string>;
  readonly type: Option.Option<EmbedType>;
  readonly description: Option.Option<string>;
  readonly url: Option.Option<string>;
  readonly timestamp: Option.Option<EmbedTimestampInput>;
  readonly color: Option.Option<EmbedColorInput>;
  readonly footer: Option.Option<EmbedFooter>;
  readonly image: Option.Option<EmbedImage>;
  readonly thumbnail: Option.Option<EmbedThumbnail>;
  readonly video: Option.Option<EmbedVideo>;
  readonly provider: Option.Option<EmbedProvider>;
  readonly author: Option.Option<EmbedAuthor>;
  readonly fields: ReadonlyArray<EmbedField>;
  readonly components: Option.Option<NonNullable<Embed["components"]>>;
  readonly flags: Option.Option<EmbedFlags>;
}

interface MutableEmbedDraft {
  title?: string;
  type?: EmbedType;
  description?: string;
  url?: string;
  timestamp?: DateTime.Utc;
  color?: number;
  footer?: EmbedFooter;
  image?: EmbedImage;
  thumbnail?: EmbedThumbnail;
  video?: EmbedVideo;
  provider?: EmbedProvider;
  author?: EmbedAuthor;
  fields?: ReadonlyArray<EmbedField>;
  components?: NonNullable<Embed["components"]>;
  flags?: EmbedFlags;
}

const emptyState: EmbedState = {
  title: Option.none(),
  type: Option.none(),
  description: Option.none(),
  url: Option.none(),
  timestamp: Option.none(),
  color: Option.none(),
  footer: Option.none(),
  image: Option.none(),
  thumbnail: Option.none(),
  video: Option.none(),
  provider: Option.none(),
  author: Option.none(),
  fields: [],
  components: Option.none(),
  flags: Option.none(),
};

const copyField = (field: EmbedField): EmbedField =>
  Option.match(Option.fromUndefinedOr(field.inline), {
    onNone: () => ({ name: field.name, value: field.value }),
    onSome: (inline) => ({ name: field.name, value: field.value, inline }),
  });

const stateFromInput = (input: EmbedBuilderInput): EmbedState => ({
  title: Option.fromUndefinedOr(input.title),
  type: Option.fromUndefinedOr(input.type),
  description: Option.fromUndefinedOr(input.description),
  url: Option.fromUndefinedOr(input.url),
  timestamp: Option.fromUndefinedOr(input.timestamp),
  color: Option.fromUndefinedOr(input.color),
  footer: Option.fromUndefinedOr(input.footer),
  image: Option.fromUndefinedOr(input.image),
  thumbnail: Option.fromUndefinedOr(input.thumbnail),
  video: Option.fromUndefinedOr(input.video),
  provider: Option.fromUndefinedOr(input.provider),
  author: Option.fromUndefinedOr(input.author),
  fields: Option.match(Option.fromUndefinedOr(input.fields), {
    onNone: () => [],
    onSome: (fields) => Arr.map(fields, copyField),
  }),
  components: Option.fromUndefinedOr(input.components),
  flags: Option.fromUndefinedOr(input.flags),
});

const failValidation = (
  field: string,
  reason: string,
): Result.Result<never, EmbedValidationError> =>
  Result.fail(new EmbedValidationError({ field, reason }));

const resolveTimestamp = (
  input: EmbedTimestampInput,
): Result.Result<DateTime.Utc, EmbedValidationError> => {
  if (DateTime.isDateTime(input)) {
    return DateTime.isUtc(input) ? Result.succeed(input) : Result.succeed(DateTime.toUtc(input));
  }

  if (Predicate.isNumber(input) && !Number.isFinite(input)) {
    return failValidation("timestamp", "Timestamp epoch milliseconds must be finite");
  }

  return Option.match(DateTime.make(input), {
    onNone: () => failValidation("timestamp", "Invalid embed timestamp"),
    onSome: (dt) => Result.succeed(dt),
  });
};

const resolveColor = (input: EmbedColorInput): Result.Result<number, EmbedValidationError> => {
  if (Predicate.isNumber(input)) {
    if (!Number.isInteger(input) || input < 0 || input > MAX_COLOR) {
      return failValidation("color", `Color must be an integer between 0 and ${MAX_COLOR}`);
    }

    return Result.succeed(input);
  }

  const matched = HEX_COLOR_PATTERN.exec(input);

  return Option.match(
    Option.fromNullOr(matched).pipe(Option.flatMap((groups) => Option.fromUndefinedOr(groups[1]))),
    {
      onNone: () => failValidation("color", `Invalid hex color "${input}"`),
      onSome: (hex) => Result.succeed(Number.parseInt(hex, 16)),
    },
  );
};

const encodeEmbed = Schema.encodeResult(EmbedSchema);

const decodeEmbed = Schema.decodeResult(EmbedSchema);

const validateMaxLength = (
  field: string,
  value: string,
  maxLength: number,
): Result.Result<void, EmbedValidationError> =>
  value.length <= maxLength
    ? Result.void
    : failValidation(field, `Length ${value.length} exceeds maximum of ${maxLength}`);

const validateFields = (
  fields: ReadonlyArray<EmbedField>,
): Result.Result<void, EmbedValidationError> => {
  if (fields.length > MAX_FIELDS) {
    return failValidation(
      "fields",
      `Field count ${fields.length} exceeds maximum of ${MAX_FIELDS}`,
    );
  }

  for (const [index, entry] of fields.entries()) {
    if (entry.name.length === 0) {
      return failValidation(`fields[${index}].name`, "Field name must not be empty");
    }

    if (entry.name.length > MAX_FIELD_NAME_LENGTH) {
      return failValidation(
        `fields[${index}].name`,
        `Field name length ${entry.name.length} exceeds maximum of ${MAX_FIELD_NAME_LENGTH}`,
      );
    }

    if (entry.value.length === 0) {
      return failValidation(`fields[${index}].value`, "Field value must not be empty");
    }

    if (entry.value.length > MAX_FIELD_VALUE_LENGTH) {
      return failValidation(
        `fields[${index}].value`,
        `Field value length ${entry.value.length} exceeds maximum of ${MAX_FIELD_VALUE_LENGTH}`,
      );
    }
  }

  return Result.void;
};

const totalEmbedLength = (state: EmbedState): number => {
  const titleLength = Option.match(state.title, {
    onNone: () => 0,
    onSome: (value) => value.length,
  });

  const descriptionLength = Option.match(state.description, {
    onNone: () => 0,
    onSome: (value) => value.length,
  });

  const footerLength = Option.match(state.footer, {
    onNone: () => 0,
    onSome: (value) => value.text.length,
  });

  const authorLength = Option.match(state.author, {
    onNone: () => 0,
    onSome: (value) => value.name.length,
  });

  let fieldsLength = 0;

  for (const field of state.fields) {
    fieldsLength += field.name.length + field.value.length;
  }

  return titleLength + descriptionLength + footerLength + authorLength + fieldsLength;
};

const assignUncheckedFields = (state: EmbedState, draft: MutableEmbedDraft): void => {
  if (Option.isSome(state.type)) {
    draft.type = state.type.value;
  }

  if (Option.isSome(state.url)) {
    draft.url = state.url.value;
  }

  if (Option.isSome(state.image)) {
    draft.image = state.image.value;
  }

  if (Option.isSome(state.thumbnail)) {
    draft.thumbnail = state.thumbnail.value;
  }

  if (Option.isSome(state.video)) {
    draft.video = state.video.value;
  }

  if (Option.isSome(state.provider)) {
    draft.provider = state.provider.value;
  }

  if (Option.isSome(state.components)) {
    draft.components = state.components.value;
  }

  if (Option.isSome(state.flags)) {
    draft.flags = state.flags.value;
  }
};

const buildDraft = (state: EmbedState): Result.Result<Embed, EmbedValidationError> => {
  const draft: MutableEmbedDraft = {};
  assignUncheckedFields(state, draft);

  if (Option.isSome(state.title)) {
    const check = validateMaxLength("title", state.title.value, MAX_TITLE_LENGTH);

    if (Result.isFailure(check)) {
      return Result.fail(check.failure);
    }

    draft.title = state.title.value;
  }

  if (Option.isSome(state.description)) {
    const check = validateMaxLength("description", state.description.value, MAX_DESCRIPTION_LENGTH);

    if (Result.isFailure(check)) {
      return Result.fail(check.failure);
    }

    draft.description = state.description.value;
  }

  if (Option.isSome(state.timestamp)) {
    const resolved = resolveTimestamp(state.timestamp.value);

    if (Result.isFailure(resolved)) {
      return Result.fail(resolved.failure);
    }

    draft.timestamp = resolved.success;
  }

  if (Option.isSome(state.color)) {
    const resolved = resolveColor(state.color.value);

    if (Result.isFailure(resolved)) {
      return Result.fail(resolved.failure);
    }

    draft.color = resolved.success;
  }

  if (Option.isSome(state.footer)) {
    const check = validateMaxLength("footer.text", state.footer.value.text, MAX_FOOTER_TEXT_LENGTH);

    if (Result.isFailure(check)) {
      return Result.fail(check.failure);
    }

    draft.footer = state.footer.value;
  }

  if (Option.isSome(state.author)) {
    const check = validateMaxLength("author.name", state.author.value.name, MAX_AUTHOR_NAME_LENGTH);

    if (Result.isFailure(check)) {
      return Result.fail(check.failure);
    }

    draft.author = state.author.value;
  }

  if (Arr.isReadonlyArrayNonEmpty(state.fields)) {
    const check = validateFields(state.fields);

    if (Result.isFailure(check)) {
      return Result.fail(check.failure);
    }

    draft.fields = Arr.map(state.fields, copyField);
  }

  const totalLength = totalEmbedLength(state);

  if (totalLength > MAX_TOTAL_EMBED_LENGTH) {
    return failValidation(
      "embed",
      `Total embed character length ${totalLength} exceeds maximum of ${MAX_TOTAL_EMBED_LENGTH}`,
    );
  }

  return encodeEmbed(draft).pipe(
    Result.flatMap(decodeEmbed),
    Result.mapError((error) => new EmbedValidationError({ field: "embed", reason: error.message })),
  );
};

const normalizeFooter = (textOrFooter: string | EmbedFooter, iconUrl?: string): EmbedFooter => {
  if (!Predicate.isString(textOrFooter)) {
    return textOrFooter;
  }

  return Option.match(Option.fromUndefinedOr(iconUrl), {
    onNone: () => ({ text: textOrFooter }),
    onSome: (resolvedIconUrl) => ({ text: textOrFooter, iconUrl: resolvedIconUrl }),
  });
};

const normalizeAuthor = (
  nameOrAuthor: string | EmbedAuthor,
  url?: string,
  iconUrl?: string,
): EmbedAuthor => {
  if (!Predicate.isString(nameOrAuthor)) {
    return nameOrAuthor;
  }

  const base = { name: nameOrAuthor };

  const withUrl = Option.match(Option.fromUndefinedOr(url), {
    onNone: () => base,
    onSome: (resolvedUrl) => ({ ...base, url: resolvedUrl }),
  });

  return Option.match(Option.fromUndefinedOr(iconUrl), {
    onNone: () => withUrl,
    onSome: (resolvedIconUrl) => ({ ...withUrl, iconUrl: resolvedIconUrl }),
  });
};

const normalizeField = (
  nameOrField: string | EmbedField,
  value?: string,
  inline?: boolean,
): EmbedField => {
  if (!Predicate.isString(nameOrField)) {
    return copyField(nameOrField);
  }

  const resolvedValue = Option.getOrElse(Option.fromUndefinedOr(value), () => "");

  return Option.match(Option.fromUndefinedOr(inline), {
    onNone: () => ({ name: nameOrField, value: resolvedValue }),
    onSome: (resolvedInline) => ({
      name: nameOrField,
      value: resolvedValue,
      inline: resolvedInline,
    }),
  });
};

const isFieldArray = (
  value: EmbedField | ReadonlyArray<EmbedField>,
): value is ReadonlyArray<EmbedField> => Array.isArray(value);

const extractFlatFields = (
  items: ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>,
): Array<EmbedField> => {
  const collected: Array<EmbedField> = [];

  for (const item of items) {
    if (isFieldArray(item)) {
      for (const nested of item) {
        collected.push(copyField(nested));
      }
    } else {
      collected.push(copyField(item));
    }
  }

  return collected;
};

const normalizeFieldList = (
  first: EmbedField | ReadonlyArray<EmbedField>,
  rest: ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>,
): ReadonlyArray<EmbedField> => extractFlatFields([first, ...rest]);

const isEmbedBuilder = (
  value:
    | EmbedBuilder
    | string
    | number
    | Date
    | DateTime.DateTime
    | EmbedFooter
    | EmbedImage
    | EmbedThumbnail
    | EmbedAuthor
    | EmbedField
    | ReadonlyArray<EmbedField>
    | undefined,
): value is EmbedBuilder => value instanceof EmbedBuilder;

/**
 * Immutable, pipeable builder for Discord {@link Embed} payloads.
 */
export class EmbedBuilder extends Pipeable.Class {
  readonly #state: EmbedState;

  constructor(state: EmbedState = emptyState) {
    super();
    this.#state = state;
  }

  /**
   * Create an empty `EmbedBuilder`.
   */
  static empty(): EmbedBuilder {
    return new EmbedBuilder(emptyState);
  }

  /**
   * Alias for {@link EmbedBuilder.empty}.
   */
  static default(): EmbedBuilder {
    return EmbedBuilder.empty();
  }

  /**
   * Create an `EmbedBuilder` from an optional initial embed struct or existing builder.
   */
  static make(initial?: EmbedBuilderInput | EmbedBuilder): EmbedBuilder {
    return Option.match(Option.fromUndefinedOr(initial), {
      onNone: () => EmbedBuilder.empty(),
      onSome: (value) =>
        value instanceof EmbedBuilder
          ? new EmbedBuilder(value.#state)
          : new EmbedBuilder(stateFromInput(value)),
    });
  }

  private update(patch: Partial<EmbedState>): EmbedBuilder {
    return new EmbedBuilder({ ...this.#state, ...patch });
  }

  /**
   * Return a new `EmbedBuilder` with `title` set.
   */
  title(value: string): EmbedBuilder {
    return this.update({ title: Option.some(value) });
  }

  /**
   * Return a new `EmbedBuilder` with `type` set.
   */
  type(value: EmbedType): EmbedBuilder {
    return this.update({ type: Option.some(value) });
  }

  /**
   * Return a new `EmbedBuilder` with `description` set.
   */
  description(value: string): EmbedBuilder {
    return this.update({ description: Option.some(value) });
  }

  /**
   * Return a new `EmbedBuilder` with `url` set.
   */
  url(value: string): EmbedBuilder {
    return this.update({ url: Option.some(value) });
  }

  /**
   * Return a new `EmbedBuilder` with `timestamp` set (defaults to current UTC time when omitted).
   */
  timestamp(value?: EmbedTimestampInput): EmbedBuilder {
    const resolved = Option.getOrElse(Option.fromUndefinedOr(value), () => DateTime.nowUnsafe());

    return this.update({ timestamp: Option.some(resolved) });
  }

  /**
   * Return a new `EmbedBuilder` with `color` set from a 24-bit integer or `#RRGGBB` hex string.
   */
  color(value: EmbedColorInput): EmbedBuilder {
    return this.update({ color: Option.some(value) });
  }

  /**
   * Return a new `EmbedBuilder` with `footer` set.
   */
  footer(footer: EmbedFooter): EmbedBuilder;
  footer(text: string, iconUrl?: string): EmbedBuilder;
  footer(textOrFooter: string | EmbedFooter, iconUrl?: string): EmbedBuilder {
    return this.update({ footer: Option.some(normalizeFooter(textOrFooter, iconUrl)) });
  }

  /**
   * Return a new `EmbedBuilder` with `image` set from a URL or {@link EmbedImage}.
   */
  image(value: string | EmbedImage): EmbedBuilder {
    const resolved = Predicate.isString(value) ? { url: value } : value;

    return this.update({ image: Option.some(resolved) });
  }

  /**
   * Return a new `EmbedBuilder` with `thumbnail` set from a URL or {@link EmbedThumbnail}.
   */
  thumbnail(value: string | EmbedThumbnail): EmbedBuilder {
    const resolved = Predicate.isString(value) ? { url: value } : value;

    return this.update({ thumbnail: Option.some(resolved) });
  }

  /**
   * Return a new `EmbedBuilder` with `author` set.
   */
  author(author: EmbedAuthor): EmbedBuilder;
  author(name: string, url?: string, iconUrl?: string): EmbedBuilder;
  author(nameOrAuthor: string | EmbedAuthor, url?: string, iconUrl?: string): EmbedBuilder {
    return this.update({ author: Option.some(normalizeAuthor(nameOrAuthor, url, iconUrl)) });
  }

  /**
   * Return a new `EmbedBuilder` with one additional field appended.
   */
  field(field: EmbedField): EmbedBuilder;
  field(name: string, value: string, inline?: boolean): EmbedBuilder;
  field(nameOrField: string | EmbedField, value?: string, inline?: boolean): EmbedBuilder {
    const entry = normalizeField(nameOrField, value, inline);

    return this.update({ fields: [...this.#state.fields, entry] });
  }

  /**
   * Return a new `EmbedBuilder` with multiple fields appended.
   */
  fields(fields: ReadonlyArray<EmbedField>): EmbedBuilder;
  fields(...fields: ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>): EmbedBuilder;
  fields(
    first?: EmbedField | ReadonlyArray<EmbedField>,
    ...rest: ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>
  ): EmbedBuilder {
    return Option.match(Option.fromUndefinedOr(first), {
      onNone: () => new EmbedBuilder(this.#state),
      onSome: (head) =>
        this.update({ fields: [...this.#state.fields, ...normalizeFieldList(head, rest)] }),
    });
  }

  /**
   * Return a new `EmbedBuilder` with all fields cleared.
   */
  clearFields(): EmbedBuilder {
    return this.update({ fields: [] });
  }

  /**
   * Return a new `EmbedBuilder` with `flags` set.
   */
  flags(value: EmbedFlags): EmbedBuilder {
    return this.update({ flags: Option.some(value) });
  }

  /**
   * Validate and materialize a domain {@link Embed} as a `Result`.
   */
  buildResult(): Result.Result<Embed, EmbedValidationError> {
    return buildDraft(this.#state);
  }

  /**
   * Validate and materialize a domain {@link Embed} inside an `Effect`.
   */
  buildEffect(): Effect.Effect<Embed, EmbedValidationError> {
    return Effect.fromResult(this.buildResult());
  }

  /**
   * Validate and materialize a domain {@link Embed}, throwing {@link EmbedValidationError} if invalid.
   */
  build(): Embed {
    const result = this.buildResult();

    if (Result.isFailure(result)) {
      throw result.failure;
    }

    return result.success;
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.title}.
   */
  static title(this: void, value: string): (self: EmbedBuilder) => EmbedBuilder;
  static title(this: void, self: EmbedBuilder, value: string): EmbedBuilder;
  static title(
    this: void,
    selfOrValue: EmbedBuilder | string,
    value?: string,
  ): EmbedBuilder | ((self: EmbedBuilder) => EmbedBuilder) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.title(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return (self: EmbedBuilder) => self.title(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.description}.
   */
  static description(this: void, value: string): (self: EmbedBuilder) => EmbedBuilder;
  static description(this: void, self: EmbedBuilder, value: string): EmbedBuilder;
  static description(
    this: void,
    selfOrValue: EmbedBuilder | string,
    value?: string,
  ): EmbedBuilder | ((self: EmbedBuilder) => EmbedBuilder) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.description(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return (self: EmbedBuilder) => self.description(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.url}.
   */
  static url(this: void, value: string): (self: EmbedBuilder) => EmbedBuilder;
  static url(this: void, self: EmbedBuilder, value: string): EmbedBuilder;
  static url(
    this: void,
    selfOrValue: EmbedBuilder | string,
    value?: string,
  ): EmbedBuilder | ((self: EmbedBuilder) => EmbedBuilder) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.url(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return (self: EmbedBuilder) => self.url(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.timestamp}.
   */
  static timestamp(this: void, value?: EmbedTimestampInput): (self: EmbedBuilder) => EmbedBuilder;
  static timestamp(this: void, self: EmbedBuilder, value?: EmbedTimestampInput): EmbedBuilder;
  static timestamp(
    this: void,
    selfOrValue?: EmbedBuilder | EmbedTimestampInput,
    value?: EmbedTimestampInput,
  ): EmbedBuilder | ((self: EmbedBuilder) => EmbedBuilder) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.timestamp(value);
    }

    return (self: EmbedBuilder) => self.timestamp(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.color}.
   */
  static color(this: void, value: EmbedColorInput): (self: EmbedBuilder) => EmbedBuilder;
  static color(this: void, self: EmbedBuilder, value: EmbedColorInput): EmbedBuilder;
  static color(
    this: void,
    selfOrValue: EmbedBuilder | EmbedColorInput,
    value?: EmbedColorInput,
  ): EmbedBuilder | ((self: EmbedBuilder) => EmbedBuilder) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.color(Option.getOrElse(Option.fromUndefinedOr(value), () => 0));
    }

    return (self: EmbedBuilder) => self.color(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.footer}.
   */
  static footer(this: void, footer: EmbedFooter): (self: EmbedBuilder) => EmbedBuilder;
  static footer(this: void, text: string, iconUrl?: string): (self: EmbedBuilder) => EmbedBuilder;
  static footer(this: void, self: EmbedBuilder, footer: EmbedFooter): EmbedBuilder;
  static footer(this: void, self: EmbedBuilder, text: string, iconUrl?: string): EmbedBuilder;
  static footer(
    this: void,
    first: EmbedBuilder | string | EmbedFooter,
    second?: string | EmbedFooter,
    third?: string,
  ): EmbedBuilder | ((self: EmbedBuilder) => EmbedBuilder) {
    if (isEmbedBuilder(first)) {
      const resolvedSecond = Option.getOrElse(Option.fromUndefinedOr(second), () => "");

      return Predicate.isString(resolvedSecond)
        ? first.footer(resolvedSecond, third)
        : first.footer(resolvedSecond);
    }

    const iconUrl = Option.fromUndefinedOr(second).pipe(Option.filter(Predicate.isString));

    const footer = Option.match(iconUrl, {
      onNone: () => normalizeFooter(first),
      onSome: (resolvedIconUrl) => normalizeFooter(first, resolvedIconUrl),
    });

    return (self: EmbedBuilder) => self.footer(footer);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.image}.
   */
  static image(this: void, value: string | EmbedImage): (self: EmbedBuilder) => EmbedBuilder;
  static image(this: void, self: EmbedBuilder, value: string | EmbedImage): EmbedBuilder;
  static image(
    this: void,
    selfOrValue: EmbedBuilder | string | EmbedImage,
    value?: string | EmbedImage,
  ): EmbedBuilder | ((self: EmbedBuilder) => EmbedBuilder) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.image(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return (self: EmbedBuilder) => self.image(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.thumbnail}.
   */
  static thumbnail(
    this: void,
    value: string | EmbedThumbnail,
  ): (self: EmbedBuilder) => EmbedBuilder;
  static thumbnail(this: void, self: EmbedBuilder, value: string | EmbedThumbnail): EmbedBuilder;
  static thumbnail(
    this: void,
    selfOrValue: EmbedBuilder | string | EmbedThumbnail,
    value?: string | EmbedThumbnail,
  ): EmbedBuilder | ((self: EmbedBuilder) => EmbedBuilder) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.thumbnail(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return (self: EmbedBuilder) => self.thumbnail(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.author}.
   */
  static author(this: void, author: EmbedAuthor): (self: EmbedBuilder) => EmbedBuilder;
  static author(
    this: void,
    name: string,
    url?: string,
    iconUrl?: string,
  ): (self: EmbedBuilder) => EmbedBuilder;
  static author(this: void, self: EmbedBuilder, author: EmbedAuthor): EmbedBuilder;
  static author(
    this: void,
    self: EmbedBuilder,
    name: string,
    url?: string,
    iconUrl?: string,
  ): EmbedBuilder;
  static author(
    this: void,
    first: EmbedBuilder | string | EmbedAuthor,
    second?: string | EmbedAuthor,
    third?: string,
    fourth?: string,
  ): EmbedBuilder | ((self: EmbedBuilder) => EmbedBuilder) {
    if (isEmbedBuilder(first)) {
      const resolvedSecond = Option.getOrElse(Option.fromUndefinedOr(second), () => "");

      return Predicate.isString(resolvedSecond)
        ? first.author(resolvedSecond, third, fourth)
        : first.author(resolvedSecond);
    }

    const url = Option.fromUndefinedOr(second).pipe(
      Option.filter(Predicate.isString),
      Option.getOrUndefined,
    );

    const author = normalizeAuthor(first, url, third);

    return (self: EmbedBuilder) => self.author(author);
  }

  /**
   * Pipeable/data-first appender for {@link EmbedBuilder.field}.
   */
  static field(this: void, field: EmbedField): (self: EmbedBuilder) => EmbedBuilder;
  static field(
    this: void,
    name: string,
    value: string,
    inline?: boolean,
  ): (self: EmbedBuilder) => EmbedBuilder;
  static field(this: void, self: EmbedBuilder, field: EmbedField): EmbedBuilder;
  static field(
    this: void,
    self: EmbedBuilder,
    name: string,
    value: string,
    inline?: boolean,
  ): EmbedBuilder;
  static field(
    this: void,
    first: EmbedBuilder | string | EmbedField,
    second?: string | EmbedField,
    third?: string | boolean,
    fourth?: boolean,
  ): EmbedBuilder | ((self: EmbedBuilder) => EmbedBuilder) {
    if (isEmbedBuilder(first)) {
      const resolvedSecond = Option.getOrElse(Option.fromUndefinedOr(second), () => "");

      if (Predicate.isString(resolvedSecond)) {
        const value = Predicate.isString(third) ? third : "";

        return first.field(resolvedSecond, value, fourth);
      }

      return first.field(resolvedSecond);
    }

    const value = Predicate.isString(second) ? second : "";

    const inline = Option.fromUndefinedOr(third).pipe(
      Option.filter(Predicate.isBoolean),
      Option.getOrUndefined,
    );

    const entry = normalizeField(first, value, inline);

    return (self: EmbedBuilder) => self.field(entry);
  }

  /**
   * Pipeable/data-first appender for {@link EmbedBuilder.fields}.
   */
  static fields(
    this: void,
    fields: ReadonlyArray<EmbedField>,
  ): (self: EmbedBuilder) => EmbedBuilder;
  static fields(
    this: void,
    ...fields: ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>
  ): (self: EmbedBuilder) => EmbedBuilder;
  static fields(this: void, self: EmbedBuilder, fields: ReadonlyArray<EmbedField>): EmbedBuilder;
  static fields(
    this: void,
    self: EmbedBuilder,
    ...fields: ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>
  ): EmbedBuilder;
  static fields(
    this: void,
    first?: EmbedBuilder | EmbedField | ReadonlyArray<EmbedField>,
    ...rest: Array<EmbedField | ReadonlyArray<EmbedField>>
  ): EmbedBuilder | ((self: EmbedBuilder) => EmbedBuilder) {
    if (isEmbedBuilder(first)) {
      const normalized = extractFlatFields(rest);

      return first.fields(normalized);
    }

    return Option.match(Option.fromUndefinedOr(first), {
      onNone: () => (self: EmbedBuilder) => new EmbedBuilder(self.#state),
      onSome: (head) => {
        const normalized = extractFlatFields([head, ...rest]);

        return (self: EmbedBuilder) => self.fields(normalized);
      },
    });
  }

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.clearFields}.
   */
  static clearFields(this: void): (self: EmbedBuilder) => EmbedBuilder;
  static clearFields(this: void, self: EmbedBuilder): EmbedBuilder;
  static clearFields(
    this: void,
    self?: EmbedBuilder,
  ): EmbedBuilder | ((builder: EmbedBuilder) => EmbedBuilder) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone: () => (builder: EmbedBuilder) => builder.clearFields(),
      onSome: (builder) => builder.clearFields(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.build}.
   */
  static build(this: void): (self: EmbedBuilder) => Embed;
  static build(this: void, self: EmbedBuilder): Embed;
  static build(this: void, self?: EmbedBuilder): Embed | ((builder: EmbedBuilder) => Embed) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone: () => (builder: EmbedBuilder) => builder.build(),
      onSome: (builder) => builder.build(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.buildResult}.
   */
  static buildResult(
    this: void,
  ): (self: EmbedBuilder) => Result.Result<Embed, EmbedValidationError>;
  static buildResult(this: void, self: EmbedBuilder): Result.Result<Embed, EmbedValidationError>;
  static buildResult(
    this: void,
    self?: EmbedBuilder,
  ):
    | Result.Result<Embed, EmbedValidationError>
    | ((builder: EmbedBuilder) => Result.Result<Embed, EmbedValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone: () => (builder: EmbedBuilder) => builder.buildResult(),
      onSome: (builder) => builder.buildResult(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.buildEffect}.
   */
  static buildEffect(
    this: void,
  ): (self: EmbedBuilder) => Effect.Effect<Embed, EmbedValidationError>;
  static buildEffect(this: void, self: EmbedBuilder): Effect.Effect<Embed, EmbedValidationError>;
  static buildEffect(
    this: void,
    self?: EmbedBuilder,
  ):
    | Effect.Effect<Embed, EmbedValidationError>
    | ((builder: EmbedBuilder) => Effect.Effect<Embed, EmbedValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone: () => (builder: EmbedBuilder) => builder.buildEffect(),
      onSome: (builder) => builder.buildEffect(),
    });
  }
}
