import { Effect, Option, Schema } from "effect";

import { type CreateMessageBody, CreateMessageMultipartBody } from "./payloads";

const MessageUpload = Schema.Struct({
  data: Schema.instanceOf(Blob),
  filename: Schema.String.check(
    Schema.makeFilter((filename) => filename.isWellFormed() || "Expected valid Unicode"),
  ),
  description: Schema.optionalKey(Schema.String),
});

export type MessageUpload = typeof MessageUpload.Type;

const MessageUploads = Schema.Array(MessageUpload).check(Schema.isBetweenLength(1, 10));
const MultipartPayloadJson = Schema.fromJsonString(CreateMessageMultipartBody);

const formData = (body: CreateMessageBody, files: ReadonlyArray<MessageUpload>) =>
  Effect.gen(function* () {
    const uploads = yield* Schema.decodeEffect(MessageUploads)(files);

    const attachments = uploads.map(({ filename, description }, id) =>
      Option.match(Option.fromUndefinedOr(description), {
        onNone: () => ({ id, filename }),
        onSome: (value) => ({ id, filename, description: value }),
      }),
    );

    const payload = yield* Schema.encodeEffect(MultipartPayloadJson)({ ...body, attachments });

    const form = new FormData();
    form.set("payload_json", payload);

    for (const [id, file] of uploads.entries()) {
      form.set(`files[${id}]`, file.data, file.filename);
    }

    return form;
  });

export const Multipart = {
  formData,
};
