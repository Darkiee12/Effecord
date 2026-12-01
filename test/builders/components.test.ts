import { describe, expect, test } from "bun:test";
import { Option, pipe, Result, Schema } from "effect";

import {
  Components,
  ComponentValidationError,
  actionRow,
  actionRowOf,
  attachmentMedia,
  button,
  channelDefaultValue,
  channelSelect,
  checkbox,
  checkboxGroup,
  checkboxOption,
  container,
  customComponentEmoji,
  dangerButton,
  file,
  fileUpload,
  label,
  largeSeparator,
  linkButton,
  mediaGallery,
  mediaGalleryItem,
  mentionableSelect,
  paragraphTextInput,
  premiumButton,
  primaryButton,
  radioGroup,
  radioOption,
  roleDefaultValue,
  roleSelect,
  secondaryButton,
  section,
  selectDefaultValue,
  selectOption,
  separator,
  shortTextInput,
  smallSeparator,
  stringSelect,
  successButton,
  textDisplay,
  textInput,
  thumbnail,
  unicodeComponentEmoji,
  unfurledMedia,
  userDefaultValue,
  userSelect,
} from "@/builders";
import { ChannelId } from "@/model/channel";
import { EmojiId } from "@/model/emoji";
import {
  ButtonStyle,
  ComponentType,
  MessageComponent,
  ModalComponent,
  SeparatorSpacing,
  TextInputStyle,
} from "@/model/message";
import { RoleId } from "@/model/role";
import * as Snowflake from "@/model/snowflake";
import { SkuId, UserId } from "@/model/user";

const roundTripMessage = (component: MessageComponent): MessageComponent => {
  const wire = Schema.encodeUnknownSync(MessageComponent)(component);

  expect(Schema.decodeSync(Schema.fromJsonString(MessageComponent))(JSON.stringify(wire))).toEqual(
    component,
  );

  return Schema.decodeSync(MessageComponent)(wire);
};

const roundTripModal = (component: ModalComponent): ModalComponent => {
  const wire = Schema.encodeUnknownSync(ModalComponent)(component);

  expect(Schema.decodeSync(Schema.fromJsonString(ModalComponent))(JSON.stringify(wire))).toEqual(
    component,
  );

  return Schema.decodeSync(ModalComponent)(wire);
};

describe("Components V1 constructors", () => {
  test("constructs and round-trips every button style and emoji helper", () => {
    const skuId = Schema.decodeSync(SkuId)("999999999999999999");
    const emojiId = Schema.decodeSync(EmojiId)("888888888888888888");

    const row = actionRow(
      primaryButton({
        customId: "primary",
        label: "Primary",
        emoji: unicodeComponentEmoji("🔥"),
      }),
      secondaryButton({
        customId: "secondary",
        label: "Secondary",
        emoji: customComponentEmoji(emojiId, { name: "blob", animated: true }),
      }),
      successButton({ customId: "success", label: "Success", disabled: true }),
      dangerButton({ customId: "danger", label: "Danger", emoji: "⚠️" }),
      linkButton({ url: "https://example.com", label: "Docs", id: 12 }),
    );

    const wire = Schema.encodeUnknownSync(MessageComponent)(row);

    expect(wire).toEqual({
      type: 1,
      components: [
        { type: 2, style: 1, custom_id: "primary", label: "Primary", emoji: { name: "🔥" } },
        {
          type: 2,
          style: 2,
          custom_id: "secondary",
          label: "Secondary",
          emoji: { id: "888888888888888888", name: "blob", animated: true },
        },
        { type: 2, style: 3, custom_id: "success", label: "Success", disabled: true },
        { type: 2, style: 4, custom_id: "danger", label: "Danger", emoji: { name: "⚠️" } },
        { type: 2, style: 5, url: "https://example.com", label: "Docs", id: 12 },
      ],
    });
    expect(roundTripMessage(row)).toEqual(row);

    const unifiedInteractive = button({
      style: ButtonStyle.enums.Primary,
      customId: "u1",
      label: "Unified",
    });

    const unifiedLink = button({
      style: ButtonStyle.enums.Link,
      url: "https://discord.com",
      label: "Discord",
    });

    const premium = premiumButton({ skuId, disabled: false, id: 7 });
    const unifiedPremium = button({ style: ButtonStyle.enums.Premium, skuId });

    expect(
      roundTripMessage(actionRow(unifiedInteractive, unifiedLink, premium, unifiedPremium)),
    ).toEqual(actionRow(unifiedInteractive, unifiedLink, premium, unifiedPremium));
  });

  test("constructs and round-trips string and entity select menus", () => {
    const userId = Schema.decodeSync(UserId)("100000000000000001");
    const roleId = Schema.decodeSync(RoleId)("200000000000000002");
    const channelId = Schema.decodeSync(ChannelId)("300000000000000003");
    const rawSnowflake = Schema.decodeSync(Snowflake.fromString)("400000000000000004");

    const strSelect = stringSelect({
      customId: "bug",
      placeholder: "Pick a bug",
      minValues: 1,
      maxValues: 2,
      required: true,
      options: [
        selectOption("Ant", "ant", { description: "Tiny", emoji: "🐜", default: true }),
        selectOption({ label: "Moth", value: "moth" }),
      ],
    });

    const usrSelect = userSelect({
      customId: "users",
      defaultValues: [userDefaultValue(userId)],
    });

    const rlSelect = roleSelect({
      customId: "roles",
      defaultValues: [roleDefaultValue(roleId)],
    });

    const mntSelect = mentionableSelect({
      customId: "mentionables",
      defaultValues: [selectDefaultValue(rawSnowflake, "user")],
    });

    const chSelect = channelSelect({
      customId: "channels",
      channelTypes: [0, 5],
      defaultValues: [channelDefaultValue(channelId)],
    });

    for (const select of [strSelect, usrSelect, rlSelect, mntSelect, chSelect]) {
      const row = actionRow(select);

      expect(roundTripMessage(row)).toEqual(row);
    }

    const encodedChannel = Schema.encodeUnknownSync(MessageComponent)(actionRow(chSelect));

    expect(encodedChannel).toEqual({
      type: 1,
      components: [
        {
          type: 8,
          custom_id: "channels",
          channel_types: [0, 5],
          default_values: [{ id: "300000000000000003", type: "channel" }],
        },
      ],
    });
  });

  test("constructs text inputs and modal label-wrapped V2 inputs", () => {
    const shortInput = shortTextInput({
      customId: "name",
      placeholder: "Ada",
      minLength: 2,
      maxLength: 50,
      required: true,
    });

    const longInput = paragraphTextInput({
      customId: "bio",
      value: "Hello",
      id: 4,
    });

    const explicitInput = textInput({
      customId: "note",
      style: TextInputStyle.enums.Short,
    });

    expect(shortInput.style).toBe(1);
    expect(longInput.style).toBe(2);
    expect(explicitInput.style).toBe(1);

    const wrappedText = label("Biography", longInput, { description: "Tell us more", id: 9 });

    const wrappedUpload = label({
      label: "Resume",
      component: fileUpload({
        customId: "resume",
        minValues: 1,
        maxValues: 2,
        required: true,
        fileTypes: ["application/pdf"],
      }),
    });

    const wrappedRadio = label(
      "Class",
      radioGroup({
        customId: "class",
        required: true,
        options: [
          radioOption("warrior", "Warrior", { description: "Melee", default: true }),
          radioOption({ value: "mage", label: "Mage" }),
        ],
      }),
    );

    const wrappedCheckboxGroup = label(
      "Days",
      checkboxGroup({
        customId: "days",
        minValues: 1,
        maxValues: 3,
        options: [checkboxOption("mon", "Monday", { default: true })],
      }),
    );

    const wrappedCheckbox = label("Confirm", checkbox({ customId: "confirm", default: true }));

    for (const modalItem of [
      wrappedText,
      wrappedUpload,
      wrappedRadio,
      wrappedCheckboxGroup,
      wrappedCheckbox,
    ]) {
      expect(roundTripModal(modalItem)).toEqual(modalItem);
    }

    const encodedUpload = Schema.encodeUnknownSync(ModalComponent)(wrappedUpload);

    expect(encodedUpload).toEqual({
      type: 18,
      label: "Resume",
      component: {
        type: 19,
        custom_id: "resume",
        min_values: 1,
        max_values: 2,
        required: true,
        file_types: ["application/pdf"],
      },
    });
  });
});

describe("Components V2 constructors", () => {
  test("builds and round-trips full Components V2 containers, sections, galleries, files, and separators", () => {
    const thumb = thumbnail("https://example.com/thumb.webp", {
      description: "Preview",
      spoiler: false,
      id: 11,
    });

    const secThumb = section(thumb, "# Title", textDisplay("Subtitle", { id: 12 }));

    const secButton = section({
      id: 13,
      components: ["Action line"],
      accessory: primaryButton({ customId: "act", label: "Act" }),
    });

    const gallery = mediaGallery(
      "https://example.com/one.png",
      mediaGalleryItem(unfurledMedia({ url: "https://example.com/two.png" }), {
        description: null,
        spoiler: true,
      }),
    );

    const attachedFile = file(attachmentMedia("report.pdf"), {
      spoiler: true,
      name: "report.pdf",
      size: 2048,
      id: 14,
    });

    const sepSmall = smallSeparator({ divider: true });
    const sepLarge = largeSeparator({ divider: false, id: 15 });
    const sepDefault = separator();

    const tree = container(
      [
        textDisplay("# Container Header"),
        secThumb,
        secButton,
        gallery,
        attachedFile,
        sepSmall,
        sepLarge,
        sepDefault,
        actionRow([secondaryButton({ customId: "done", label: "Done" })], { id: 16 }),
      ],
      { accentColor: 0x5865f2, spoiler: false, id: 1 },
    );

    const wire = Schema.encodeUnknownSync(MessageComponent)(tree);

    expect(wire).toMatchObject({
      type: ComponentType.enums.Container,
      id: 1,
      accent_color: 0x5865f2,
      spoiler: false,
    });
    expect(roundTripMessage(tree)).toEqual(tree);
    expect(Components.build(tree)).toEqual(tree);
    expect(Components.descriptionOf(thumb)).toEqual(Option.some("Preview"));
    expect(Option.map(Option.fromUndefinedOr(gallery.items[1]), Components.descriptionOf)).toEqual(
      Option.some(Option.none()),
    );
  });

  test("pipeable immutable helpers preserve earlier component instances", () => {
    const baseBtn = Components.primaryButton({ customId: "go", label: "Go" });
    const disabledBtn = pipe(baseBtn, Components.withDisabled(), Components.withId(5));

    expect(baseBtn.disabled).toBeUndefined();
    expect(baseBtn.id).toBeUndefined();
    expect(disabledBtn.disabled).toBe(true);
    expect(disabledBtn.id).toBe(5);

    const baseRow = Components.actionRow(baseBtn);

    const grownRow = pipe(
      baseRow,
      Components.addRowComponents(
        Components.secondaryButton({ customId: "cancel", label: "Cancel" }),
      ),
    );

    expect(baseRow.components).toHaveLength(1);
    expect(grownRow.components).toHaveLength(2);

    const baseSection = Components.section(
      Components.thumbnail("https://example.com/a.png"),
      "First",
    );

    const grownSection = pipe(baseSection, Components.addSectionTexts("Second"));

    expect(baseSection.components).toHaveLength(1);
    expect(grownSection.components).toHaveLength(2);

    const baseGallery = Components.mediaGallery("https://example.com/1.png");
    const grownGallery = pipe(baseGallery, Components.addMediaItems("https://example.com/2.png"));

    expect(baseGallery.items).toHaveLength(1);
    expect(grownGallery.items).toHaveLength(2);

    const baseSelect = Components.stringSelect({
      customId: "s",
      options: [Components.selectOption("A", "a")],
    });

    const updatedSelect = pipe(
      baseSelect,
      Components.addSelectOptions(Components.selectOption("B", "b")),
      Components.withPlaceholder("Choose"),
      Components.withMinValues(1),
      Components.withMaxValues(2),
      Components.withRequired(),
    );

    expect(baseSelect.options).toHaveLength(1);
    expect(baseSelect.placeholder).toBeUndefined();
    expect(updatedSelect.options).toHaveLength(2);
    expect(updatedSelect.placeholder).toBe("Choose");
    expect(updatedSelect.minValues).toBe(1);
    expect(updatedSelect.maxValues).toBe(2);
    expect(updatedSelect.required).toBe(true);

    const baseContainer = Components.container([Components.textDisplay("Top")]);

    const updatedContainer = pipe(
      baseContainer,
      Components.addContainerComponents(
        pipe(
          Components.separator(),
          Components.withDivider(true),
          Components.withSpacing(SeparatorSpacing.enums.Large),
        ),
      ),
      Components.withAccentColor(0xabcdef),
      Components.withSpoiler(),
    );

    expect(baseContainer.components).toHaveLength(1);
    expect(baseContainer.accentColor).toBeUndefined();
    expect(updatedContainer.components).toHaveLength(2);
    expect(updatedContainer.accentColor).toBe(0xabcdef);
    expect(updatedContainer.spoiler).toBe(true);
  });

  test("enforces validation limits without silent truncation", () => {
    const buttons6 = Array.from({ length: 6 }, (_, i) =>
      primaryButton({ customId: `b${i}`, label: `B${i}` }),
    );

    expect(() => actionRow(buttons6)).toThrow(ComponentValidationError);
    expect(() => actionRow([])).toThrow(ComponentValidationError);
    expect(() =>
      actionRow([primaryButton({ customId: "b", label: "B" }), userSelect({ customId: "u" })]),
    ).toThrow(ComponentValidationError);

    expect(Result.isFailure(actionRowOf(buttons6))).toBe(true);

    const options26 = Array.from({ length: 26 }, (_, i) => selectOption(`L${i}`, `v${i}`));

    expect(() => stringSelect({ customId: "too_many", options: options26 })).toThrow(
      ComponentValidationError,
    );

    expect(() =>
      section({
        components: ["1", "2", "3", "4"],
        accessory: thumbnail("https://example.com/t.png"),
      }),
    ).toThrow(ComponentValidationError);

    expect(() =>
      mediaGallery({
        items: Array.from({ length: 11 }, (_, i) => `https://example.com/${i}.png`),
      }),
    ).toThrow(ComponentValidationError);

    expect(() => container([], { accentColor: -1 })).toThrow(ComponentValidationError);
    expect(() => container([], { accentColor: 0x1_000_000 })).toThrow(ComponentValidationError);

    expect(() =>
      fileUpload({
        customId: "f",
        fileTypes: Array.from({ length: 11 }, (_, i) => `.ext${i}`),
      }),
    ).toThrow(ComponentValidationError);

    expect(() =>
      radioGroup({
        customId: "r",
        options: [radioOption("a", "A")],
      }),
    ).toThrow(ComponentValidationError);

    expect(() =>
      checkboxGroup({
        customId: "c",
        options: [],
      }),
    ).toThrow(ComponentValidationError);
  });
});
