import { Effect, Option, Pipeable, Predicate, Result, Schema } from "effect";

import { InteractionCallbackType } from "@/model/interaction";
import {
  ComponentType,
  type LabelChildComponent,
  type LabelComponent,
  type TextDisplayComponent,
  type TextInputComponent,
  type TextInputStyle,
} from "@/model/message";
import {
  type CreateInteractionResponseBody,
  InteractionModalCallbackData,
} from "@/rest/payloads/interactions";
import {
  type LabelExtras,
  type LabelOptions,
  type TextInputExtras,
  label as buildLabel,
  textDisplay as buildTextDisplay,
  textInput as buildTextInput,
} from "./components";

const MAX_CUSTOM_ID_LENGTH = 100;
const MAX_TITLE_LENGTH = 45;
const MIN_COMPONENTS = 1;
const MAX_COMPONENTS = 5;

/**
 * Top-level component permitted inside Discord modal callback payloads.
 */
export type ModalTopLevelComponent = InteractionModalCallbackData["components"][number];

/**
 * Legacy V1 action row wrapping a single {@link TextInputComponent} inside a modal.
 */
export type ModalActionRowComponent = Extract<ModalTopLevelComponent, { readonly type: 1 }>;

/**
 * Interaction callback body for `InteractionCallbackType.Modal`.
 */
export type ModalResponseBody = Extract<CreateInteractionResponseBody, { readonly type: 9 }>;

/**
 * Typed validation error raised when a `ModalBuilder` violates Discord modal payload constraints.
 */
export class ModalValidationError extends Schema.TaggedError<
  ModalValidationError,
  { readonly brand: unique symbol }
>()("ModalValidationError", {
  field: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.field}: ${this.reason}`;
  }
}

/**
 * Options for {@link ModalBuilder.textInput}. Providing `label` emits a V2 `LabelComponent`
 * wrapping the text input; omitting `label` emits a legacy `ModalActionRowComponent`.
 */
export interface ModalTextInputOptions extends TextInputExtras {
  readonly customId: string;
  readonly style?: TextInputStyle;
  readonly label?: string;
  readonly description?: string;
  readonly labelId?: number;
}

/**
 * Initial properties accepted by {@link ModalBuilder.make}.
 */
export interface ModalBuilderInput {
  readonly customId?: string;
  readonly title?: string;
  readonly components?: ReadonlyArray<ModalTopLevelComponent>;
}

interface ModalState {
  readonly customId: Option.Option<string>;
  readonly title: Option.Option<string>;
  readonly components: ReadonlyArray<ModalTopLevelComponent>;
}

const emptyState: ModalState = {
  customId: Option.none(),
  title: Option.none(),
  components: [],
};

const encodeModalData = Schema.encodeResult(InteractionModalCallbackData);
const decodeModalData = Schema.decodeResult(InteractionModalCallbackData);

const failValidation = (
  field: string,
  reason: string,
): Result.Result<never, ModalValidationError> =>
  Result.fail(new ModalValidationError({ field, reason }));

const buildModalData = (
  state: ModalState,
): Result.Result<InteractionModalCallbackData, ModalValidationError> => {
  if (Option.isNone(state.customId)) {
    return failValidation("customId", "Modal customId is required");
  }

  if (state.customId.value.length === 0 || state.customId.value.length > MAX_CUSTOM_ID_LENGTH) {
    return failValidation(
      "customId",
      `Modal customId length must be between 1 and ${MAX_CUSTOM_ID_LENGTH}`,
    );
  }

  if (Option.isNone(state.title)) {
    return failValidation("title", "Modal title is required");
  }

  if (state.title.value.length === 0 || state.title.value.length > MAX_TITLE_LENGTH) {
    return failValidation("title", `Modal title length must be between 1 and ${MAX_TITLE_LENGTH}`);
  }

  if (state.components.length < MIN_COMPONENTS || state.components.length > MAX_COMPONENTS) {
    return failValidation(
      "components",
      `Modal must contain between ${MIN_COMPONENTS} and ${MAX_COMPONENTS} top-level components`,
    );
  }

  const candidate: InteractionModalCallbackData = {
    customId: state.customId.value,
    title: state.title.value,
    components: state.components,
  };

  return encodeModalData(candidate).pipe(
    Result.flatMap(decodeModalData),
    Result.mapError((error) => new ModalValidationError({ field: "modal", reason: error.message })),
  );
};

const isTextInputComponent = (
  input: TextInputComponent | ModalTextInputOptions,
): input is TextInputComponent => "type" in input;

const toModalTextInputComponent = (
  input: TextInputComponent | ModalTextInputOptions,
): ModalTopLevelComponent => {
  if (isTextInputComponent(input)) {
    return {
      type: ComponentType.enums.ActionRow,
      components: [input],
    };
  }

  const { label: labelText, description, labelId, ...textInputOptions } = input;
  const inputComponent = buildTextInput(textInputOptions);

  return Option.match(Option.fromUndefinedOr(labelText), {
    onNone: () => ({
      type: ComponentType.enums.ActionRow,
      components: [inputComponent],
    }),
    onSome: (resolvedLabel) => {
      const withDescription = Option.match(Option.fromUndefinedOr(description), {
        onNone: () => ({}),
        onSome: (resolvedDescription) => ({ description: resolvedDescription }),
      });

      const withId = Option.match(Option.fromUndefinedOr(labelId), {
        onNone: () => ({}),
        onSome: (resolvedId) => ({ id: resolvedId }),
      });

      return buildLabel(resolvedLabel, inputComponent, {
        ...withDescription,
        ...withId,
      });
    },
  });
};

const isModalBuilder = (
  value:
    | ModalBuilder
    | string
    | LabelComponent
    | LabelOptions
    | TextInputComponent
    | ModalTextInputOptions
    | TextDisplayComponent
    | ModalTopLevelComponent
    | ReadonlyArray<ModalTopLevelComponent>
    | undefined,
): value is ModalBuilder => value instanceof ModalBuilder;

const isModalComponentArray = (
  value: ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>,
): value is ReadonlyArray<ModalTopLevelComponent> => Array.isArray(value);

const extractFlatComponents = (
  items: ReadonlyArray<ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>>,
): Array<ModalTopLevelComponent> => {
  const collected: Array<ModalTopLevelComponent> = [];

  for (const item of items) {
    if (isModalComponentArray(item)) {
      for (const nested of item) {
        collected.push(nested);
      }
    } else {
      collected.push(item);
    }
  }

  return collected;
};

const isLabelComponent = (
  value: LabelComponent | LabelOptions | LabelChildComponent,
): value is LabelComponent => "type" in value && value.type === ComponentType.enums.Label;

const isLabelOptions = (
  value: LabelComponent | LabelOptions | LabelChildComponent,
): value is LabelOptions => !("type" in value) && "label" in value && "component" in value;

const isLabelChildComponent = (
  value: LabelChildComponent | LabelExtras,
): value is LabelChildComponent => "type" in value;

/**
 * Immutable, pipeable builder for Discord modal interaction responses ({@link InteractionModalCallbackData}).
 */
export class ModalBuilder extends Pipeable.Class {
  readonly #state: ModalState;

  constructor(state: ModalState = emptyState) {
    super();
    this.#state = state;
  }

  /**
   * Create an empty `ModalBuilder`.
   */
  static empty(): ModalBuilder {
    return new ModalBuilder(emptyState);
  }

  /**
   * Alias for {@link ModalBuilder.empty}.
   */
  static default(): ModalBuilder {
    return ModalBuilder.empty();
  }

  /**
   * Create a `ModalBuilder` from options, an existing builder, or `(customId, title, components?)`.
   */
  static make(initial?: ModalBuilderInput | ModalBuilder): ModalBuilder;
  static make(
    customId: string,
    title: string,
    components?: ReadonlyArray<ModalTopLevelComponent>,
  ): ModalBuilder;
  static make(
    initialOrCustomId?: ModalBuilderInput | ModalBuilder | string,
    title?: string,
    components?: ReadonlyArray<ModalTopLevelComponent>,
  ): ModalBuilder {
    return Option.match(Option.fromUndefinedOr(initialOrCustomId), {
      onNone: () => ModalBuilder.empty(),
      onSome: (value) => {
        if (value instanceof ModalBuilder) {
          return new ModalBuilder(value.#state);
        }

        if (Predicate.isString(value)) {
          return new ModalBuilder({
            customId: Option.some(value),
            title: Option.fromUndefinedOr(title),
            components: Option.getOrElse(Option.fromUndefinedOr(components), () => []),
          });
        }

        return new ModalBuilder({
          customId: Option.fromUndefinedOr(value.customId),
          title: Option.fromUndefinedOr(value.title),
          components: Option.getOrElse(Option.fromUndefinedOr(value.components), () => []),
        });
      },
    });
  }

  private update(patch: Partial<ModalState>): ModalBuilder {
    return new ModalBuilder({ ...this.#state, ...patch });
  }

  /**
   * Return a new `ModalBuilder` with `customId` set.
   */
  customId(value: string): ModalBuilder {
    return this.update({ customId: Option.some(value) });
  }

  /**
   * Return a new `ModalBuilder` with `title` set.
   */
  title(value: string): ModalBuilder {
    return this.update({ title: Option.some(value) });
  }

  /**
   * Return a new `ModalBuilder` with a V2 `LabelComponent` appended.
   */
  label(component: LabelComponent): ModalBuilder;
  label(options: LabelOptions): ModalBuilder;
  label(text: string, component: LabelChildComponent, extras?: LabelExtras): ModalBuilder;
  label(
    first: string | LabelComponent | LabelOptions,
    component?: LabelChildComponent,
    extras?: LabelExtras,
  ): ModalBuilder {
    const resolved: LabelComponent = Predicate.isString(first)
      ? buildLabel(first, Option.getOrThrow(Option.fromUndefinedOr(component)), extras)
      : isLabelComponent(first)
        ? first
        : buildLabel(first);

    return this.update({ components: [...this.#state.components, resolved] });
  }

  /**
   * Return a new `ModalBuilder` with a text input appended (wrapped in a V2 `Label` when
   * `label` is provided, or a legacy `ModalActionRowComponent` otherwise).
   */
  textInput(input: TextInputComponent | ModalTextInputOptions): ModalBuilder {
    return this.update({
      components: [...this.#state.components, toModalTextInputComponent(input)],
    });
  }

  /**
   * Return a new `ModalBuilder` with a `TextDisplayComponent` appended.
   */
  textDisplay(
    contentOrComponent: string | TextDisplayComponent,
    options?: { readonly id?: number },
  ): ModalBuilder {
    const resolved = Predicate.isString(contentOrComponent)
      ? buildTextDisplay(contentOrComponent, options)
      : contentOrComponent;

    return this.update({ components: [...this.#state.components, resolved] });
  }

  /**
   * Return a new `ModalBuilder` with a legacy `ModalActionRowComponent` wrapping a text input.
   */
  actionRow(
    input: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
  ): ModalBuilder {
    const component = isTextInputComponent(input) ? input : buildTextInput(input);

    return this.update({
      components: [
        ...this.#state.components,
        { type: ComponentType.enums.ActionRow, components: [component] },
      ],
    });
  }

  /**
   * Return a new `ModalBuilder` with one or more top-level modal components appended.
   */
  addComponents(components: ReadonlyArray<ModalTopLevelComponent>): ModalBuilder;
  addComponents(...components: ReadonlyArray<ModalTopLevelComponent>): ModalBuilder;
  addComponents(
    first?: ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>,
    ...rest: ReadonlyArray<ModalTopLevelComponent>
  ): ModalBuilder {
    return Option.match(Option.fromUndefinedOr(first), {
      onNone: () => new ModalBuilder(this.#state),
      onSome: (head) =>
        this.update({
          components: [...this.#state.components, ...extractFlatComponents([head, ...rest])],
        }),
    });
  }

  /**
   * Return a new `ModalBuilder` with all components cleared.
   */
  clearComponents(): ModalBuilder {
    return this.update({ components: [] });
  }

  /**
   * Validate and materialize {@link InteractionModalCallbackData} as a `Result`.
   */
  buildResult(): Result.Result<InteractionModalCallbackData, ModalValidationError> {
    return buildModalData(this.#state);
  }

  /**
   * Validate and materialize {@link InteractionModalCallbackData} inside an `Effect`.
   */
  buildEffect(): Effect.Effect<InteractionModalCallbackData, ModalValidationError> {
    return Effect.fromResult(this.buildResult());
  }

  /**
   * Validate and materialize {@link InteractionModalCallbackData}, throwing {@link ModalValidationError} if invalid.
   */
  build(): InteractionModalCallbackData {
    const result = this.buildResult();

    if (Result.isFailure(result)) {
      throw result.failure;
    }

    return result.success;
  }

  /**
   * Validate and wrap the modal payload into a {@link ModalResponseBody} as a `Result`.
   */
  toResponseResult(): Result.Result<ModalResponseBody, ModalValidationError> {
    return Result.map(this.buildResult(), (data) => ({
      type: InteractionCallbackType.enums.Modal,
      data,
    }));
  }

  /**
   * Validate and wrap the modal payload into a {@link ModalResponseBody} inside an `Effect`.
   */
  toResponseEffect(): Effect.Effect<ModalResponseBody, ModalValidationError> {
    return Effect.fromResult(this.toResponseResult());
  }

  /**
   * Validate and wrap the modal payload into a {@link ModalResponseBody}, throwing {@link ModalValidationError} if invalid.
   */
  toResponse(): ModalResponseBody {
    return {
      type: InteractionCallbackType.enums.Modal,
      data: this.build(),
    };
  }

  /**
   * Pipeable/data-first setter for {@link ModalBuilder.customId}.
   */
  static customId(this: void, value: string): (self: ModalBuilder) => ModalBuilder;
  static customId(this: void, self: ModalBuilder, value: string): ModalBuilder;
  static customId(
    this: void,
    selfOrValue: ModalBuilder | string,
    value?: string,
  ): ModalBuilder | ((self: ModalBuilder) => ModalBuilder) {
    if (isModalBuilder(selfOrValue)) {
      return selfOrValue.customId(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return (self: ModalBuilder) => self.customId(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link ModalBuilder.title}.
   */
  static title(this: void, value: string): (self: ModalBuilder) => ModalBuilder;
  static title(this: void, self: ModalBuilder, value: string): ModalBuilder;
  static title(
    this: void,
    selfOrValue: ModalBuilder | string,
    value?: string,
  ): ModalBuilder | ((self: ModalBuilder) => ModalBuilder) {
    if (isModalBuilder(selfOrValue)) {
      return selfOrValue.title(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return (self: ModalBuilder) => self.title(selfOrValue);
  }

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.label}.
   */
  static label(this: void, component: LabelComponent): (self: ModalBuilder) => ModalBuilder;
  static label(this: void, options: LabelOptions): (self: ModalBuilder) => ModalBuilder;
  static label(
    this: void,
    text: string,
    component: LabelChildComponent,
    extras?: LabelExtras,
  ): (self: ModalBuilder) => ModalBuilder;
  static label(this: void, self: ModalBuilder, component: LabelComponent): ModalBuilder;
  static label(this: void, self: ModalBuilder, options: LabelOptions): ModalBuilder;
  static label(
    this: void,
    self: ModalBuilder,
    text: string,
    component: LabelChildComponent,
    extras?: LabelExtras,
  ): ModalBuilder;
  static label(
    this: void,
    first: ModalBuilder | string | LabelComponent | LabelOptions,
    second?: string | LabelComponent | LabelOptions | LabelChildComponent,
    third?: LabelChildComponent | LabelExtras,
    fourth?: LabelExtras,
  ): ModalBuilder | ((self: ModalBuilder) => ModalBuilder) {
    if (isModalBuilder(first)) {
      if (Predicate.isString(second)) {
        const child = Option.getOrThrow(
          Option.fromUndefinedOr(third).pipe(Option.filter(isLabelChildComponent)),
        );

        return first.label(second, child, fourth);
      }

      const resolved = Option.getOrThrow(Option.fromUndefinedOr(second));

      if (Predicate.isString(resolved)) {
        return first;
      }

      if (isLabelComponent(resolved)) {
        return first.label(resolved);
      }

      if (isLabelOptions(resolved)) {
        return first.label(resolved);
      }

      return first;
    }

    if (Predicate.isString(first)) {
      const child = Option.getOrThrow(
        Option.fromUndefinedOr(second).pipe(
          Option.filter(
            (value): value is LabelChildComponent => Predicate.isObject(value) && "type" in value,
          ),
        ),
      );

      const extras = Option.fromUndefinedOr(third).pipe(
        Option.filter(
          (value): value is LabelExtras => Predicate.isObject(value) && !("type" in value),
        ),
        Option.getOrUndefined,
      );

      return (self: ModalBuilder) => self.label(first, child, extras);
    }

    return (self: ModalBuilder) =>
      isLabelComponent(first) ? self.label(first) : self.label(first);
  }

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.textInput}.
   */
  static textInput(
    this: void,
    input: TextInputComponent | ModalTextInputOptions,
  ): (self: ModalBuilder) => ModalBuilder;
  static textInput(
    this: void,
    self: ModalBuilder,
    input: TextInputComponent | ModalTextInputOptions,
  ): ModalBuilder;
  static textInput(
    this: void,
    selfOrInput: ModalBuilder | TextInputComponent | ModalTextInputOptions,
    input?: TextInputComponent | ModalTextInputOptions,
  ): ModalBuilder | ((self: ModalBuilder) => ModalBuilder) {
    if (isModalBuilder(selfOrInput)) {
      return selfOrInput.textInput(Option.getOrThrow(Option.fromUndefinedOr(input)));
    }

    return (self: ModalBuilder) => self.textInput(selfOrInput);
  }

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.textDisplay}.
   */
  static textDisplay(
    this: void,
    contentOrComponent: string | TextDisplayComponent,
    options?: { readonly id?: number },
  ): (self: ModalBuilder) => ModalBuilder;
  static textDisplay(
    this: void,
    self: ModalBuilder,
    contentOrComponent: string | TextDisplayComponent,
    options?: { readonly id?: number },
  ): ModalBuilder;
  static textDisplay(
    this: void,
    first: ModalBuilder | string | TextDisplayComponent,
    second?: string | TextDisplayComponent | { readonly id?: number },
    third?: { readonly id?: number },
  ): ModalBuilder | ((self: ModalBuilder) => ModalBuilder) {
    if (isModalBuilder(first)) {
      const content =
        Predicate.isString(second) || (Predicate.isObject(second) && "type" in second)
          ? second
          : "";

      return first.textDisplay(content, third);
    }

    const opts = Option.fromUndefinedOr(second).pipe(
      Option.filter(
        (value): value is { readonly id?: number } =>
          Predicate.isObject(value) && !("type" in value),
      ),
      Option.getOrUndefined,
    );

    return (self: ModalBuilder) => self.textDisplay(first, opts);
  }

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.actionRow}.
   */
  static actionRow(
    this: void,
    input: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
  ): (self: ModalBuilder) => ModalBuilder;
  static actionRow(
    this: void,
    self: ModalBuilder,
    input: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
  ): ModalBuilder;
  static actionRow(
    this: void,
    selfOrInput:
      | ModalBuilder
      | TextInputComponent
      | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
    input?: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
  ): ModalBuilder | ((self: ModalBuilder) => ModalBuilder) {
    if (isModalBuilder(selfOrInput)) {
      return selfOrInput.actionRow(Option.getOrThrow(Option.fromUndefinedOr(input)));
    }

    return (self: ModalBuilder) => self.actionRow(selfOrInput);
  }

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.addComponents}.
   */
  static addComponents(
    this: void,
    components: ReadonlyArray<ModalTopLevelComponent>,
  ): (self: ModalBuilder) => ModalBuilder;
  static addComponents(
    this: void,
    ...components: ReadonlyArray<ModalTopLevelComponent>
  ): (self: ModalBuilder) => ModalBuilder;
  static addComponents(
    this: void,
    self: ModalBuilder,
    components: ReadonlyArray<ModalTopLevelComponent>,
  ): ModalBuilder;
  static addComponents(
    this: void,
    self: ModalBuilder,
    ...components: ReadonlyArray<ModalTopLevelComponent>
  ): ModalBuilder;
  static addComponents(
    this: void,
    first?: ModalBuilder | ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>,
    ...rest: Array<ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>>
  ): ModalBuilder | ((self: ModalBuilder) => ModalBuilder) {
    if (isModalBuilder(first)) {
      return first.addComponents(extractFlatComponents(rest));
    }

    return Option.match(Option.fromUndefinedOr(first), {
      onNone: () => (self: ModalBuilder) => new ModalBuilder(self.#state),
      onSome: (head) => {
        const normalized = extractFlatComponents([head, ...rest]);

        return (self: ModalBuilder) => self.addComponents(normalized);
      },
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.clearComponents}.
   */
  static clearComponents(this: void): (self: ModalBuilder) => ModalBuilder;
  static clearComponents(this: void, self: ModalBuilder): ModalBuilder;
  static clearComponents(
    this: void,
    self?: ModalBuilder,
  ): ModalBuilder | ((builder: ModalBuilder) => ModalBuilder) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone: () => (builder: ModalBuilder) => builder.clearComponents(),
      onSome: (builder) => builder.clearComponents(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.build}.
   */
  static build(this: void): (self: ModalBuilder) => InteractionModalCallbackData;
  static build(this: void, self: ModalBuilder): InteractionModalCallbackData;
  static build(
    this: void,
    self?: ModalBuilder,
  ): InteractionModalCallbackData | ((builder: ModalBuilder) => InteractionModalCallbackData) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone: () => (builder: ModalBuilder) => builder.build(),
      onSome: (builder) => builder.build(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.buildResult}.
   */
  static buildResult(
    this: void,
  ): (self: ModalBuilder) => Result.Result<InteractionModalCallbackData, ModalValidationError>;
  static buildResult(
    this: void,
    self: ModalBuilder,
  ): Result.Result<InteractionModalCallbackData, ModalValidationError>;
  static buildResult(
    this: void,
    self?: ModalBuilder,
  ):
    | Result.Result<InteractionModalCallbackData, ModalValidationError>
    | ((
        builder: ModalBuilder,
      ) => Result.Result<InteractionModalCallbackData, ModalValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone: () => (builder: ModalBuilder) => builder.buildResult(),
      onSome: (builder) => builder.buildResult(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.buildEffect}.
   */
  static buildEffect(
    this: void,
  ): (self: ModalBuilder) => Effect.Effect<InteractionModalCallbackData, ModalValidationError>;
  static buildEffect(
    this: void,
    self: ModalBuilder,
  ): Effect.Effect<InteractionModalCallbackData, ModalValidationError>;
  static buildEffect(
    this: void,
    self?: ModalBuilder,
  ):
    | Effect.Effect<InteractionModalCallbackData, ModalValidationError>
    | ((
        builder: ModalBuilder,
      ) => Effect.Effect<InteractionModalCallbackData, ModalValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone: () => (builder: ModalBuilder) => builder.buildEffect(),
      onSome: (builder) => builder.buildEffect(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.toResponse}.
   */
  static toResponse(this: void): (self: ModalBuilder) => ModalResponseBody;
  static toResponse(this: void, self: ModalBuilder): ModalResponseBody;
  static toResponse(
    this: void,
    self?: ModalBuilder,
  ): ModalResponseBody | ((builder: ModalBuilder) => ModalResponseBody) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone: () => (builder: ModalBuilder) => builder.toResponse(),
      onSome: (builder) => builder.toResponse(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.toResponseResult}.
   */
  static toResponseResult(
    this: void,
  ): (self: ModalBuilder) => Result.Result<ModalResponseBody, ModalValidationError>;
  static toResponseResult(
    this: void,
    self: ModalBuilder,
  ): Result.Result<ModalResponseBody, ModalValidationError>;
  static toResponseResult(
    this: void,
    self?: ModalBuilder,
  ):
    | Result.Result<ModalResponseBody, ModalValidationError>
    | ((builder: ModalBuilder) => Result.Result<ModalResponseBody, ModalValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone: () => (builder: ModalBuilder) => builder.toResponseResult(),
      onSome: (builder) => builder.toResponseResult(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.toResponseEffect}.
   */
  static toResponseEffect(
    this: void,
  ): (self: ModalBuilder) => Effect.Effect<ModalResponseBody, ModalValidationError>;
  static toResponseEffect(
    this: void,
    self: ModalBuilder,
  ): Effect.Effect<ModalResponseBody, ModalValidationError>;
  static toResponseEffect(
    this: void,
    self?: ModalBuilder,
  ):
    | Effect.Effect<ModalResponseBody, ModalValidationError>
    | ((builder: ModalBuilder) => Effect.Effect<ModalResponseBody, ModalValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone: () => (builder: ModalBuilder) => builder.toResponseEffect(),
      onSome: (builder) => builder.toResponseEffect(),
    });
  }
}
