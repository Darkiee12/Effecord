import { Effect, Option, Schema } from "effect";

import type { BodySchema } from "./endpoint";
import { CreateMessageMultipartBody, UploadAttachment } from "./payloads";

export { UploadAttachment };

export const UploadFile = Schema.Struct({
  data: Schema.instanceOf(Blob),
  filename: Schema.String.check(
    Schema.makeFilter((filename) => filename.isWellFormed() || "Expected valid Unicode"),
  ),
  description: Schema.optionalKey(Schema.String),
});

export type UploadFile = typeof UploadFile.Type;

export type MessageUpload = UploadFile;

const UploadFiles = Schema.Array(UploadFile).check(Schema.isBetweenLength(1, 10));

type AcceptsUploadAttachments<M extends BodySchema> = M["Type"] extends {
  readonly attachments: ReadonlyArray<infer Attachment>;
}
  ? UploadAttachment extends Attachment
    ? M
    : never
  : never;

type MultipartBodyInput<M extends BodySchema> = Omit<M["Type"], "attachments"> & {
  readonly attachments?: M["Type"] extends {
    readonly attachments: ReadonlyArray<infer Attachment>;
  }
    ? ReadonlyArray<Attachment> | undefined
    : never;
};

/**
 * Create a Discord `multipart/form-data` builder for any payload schema whose `attachments`
 * field accepts `UploadAttachment` entries. Existing caller-supplied `attachments` (such as
 * retained attachments on message or webhook edits) are preserved before newly uploaded files.
 */
const builder = <const M extends BodySchema>(
  multipartBodySchema: M & AcceptsUploadAttachments<M>,
) => {
  const payloadJson = Schema.fromJsonString(multipartBodySchema);

  return (
    body: MultipartBodyInput<M>,
    files: ReadonlyArray<UploadFile>,
  ): Effect.Effect<FormData, Schema.SchemaError> =>
    Effect.gen(function* () {
      const uploads = yield* Schema.decodeEffect(UploadFiles)(files);

      const uploadedAttachments = uploads.map(({ filename, description }, id) =>
        Option.match(Option.fromUndefinedOr(description), {
          onNone: () => ({ id, filename }),
          onSome: (value) => ({ id, filename, description: value }),
        }),
      );

      const existingAttachments = Option.getOrElse(
        Option.fromUndefinedOr(body.attachments),
        () => [],
      );

      const attachments = [...existingAttachments, ...uploadedAttachments];

      const payload = yield* Schema.encodeUnknownEffect(payloadJson)({
        ...body,
        attachments,
      });

      const form = new FormData();
      form.set("payload_json", payload);

      for (const [id, file] of uploads.entries()) {
        form.set(`files[${id}]`, file.data, file.filename);
      }

      return form;
    });
};

const formData = builder(CreateMessageMultipartBody);

export const Multipart = {
  builder,
  formData,
};
