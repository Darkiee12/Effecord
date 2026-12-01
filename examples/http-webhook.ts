import { Config, Console, Effect, Option, Schema } from "effect";
import {
  Components as BuilderComponents,
  EmbedBuilder as BuilderEmbed,
  ModalBuilder as BuilderModal,
} from "effecord/builders";
import {
  type CommandRoute,
  createInteractionHttpHandler,
  type InteractionContextError,
  InteractionResponse,
  InteractionRouter,
  MessageCommand,
  type MissingCommandTargetError,
  SlashCommand,
  type SlashCommandRouterError,
  SlashSubcommand,
  toWebFetchHandler,
  UserCommand,
} from "effecord/interactions";
import { MessageModels } from "effecord/model";

const statusCommand = SlashCommand.global("info", "Information commands")
  .subcommand(
    SlashSubcommand.make("about", "Show server/DM interaction metadata").handle((ctx) =>
      Effect.succeed(
        InteractionResponse.ephemeral({
          embeds: [
            BuilderEmbed.empty()
              .title("Effecord HTTP Interactions")
              .description(`Handled interaction ${ctx.interaction.id}`)
              .color("#5865F2"),
          ],
          components: [
            BuilderComponents.actionRow(
              BuilderComponents.linkButton({
                url: "https://discord.com/developers/docs/interactions/receiving-and-responding",
                label: "Discord Docs",
              }),
            ),
          ],
        }),
      ),
    ),
  )
  .subcommand(
    SlashSubcommand.make("modal", "Open a quick modal").handle(() =>
      Effect.succeed(
        InteractionResponse.modal(
          BuilderModal.make("webhook_note", "Quick Note").textInput({
            customId: "body",
            label: "Note",
            style: MessageModels.TextInputStyle.enums.Short,
            required: true,
          }),
        ),
      ),
    ),
  )
  .build();

const inspectUser = UserCommand.global("Whois").handle((_ctx, target) =>
  Effect.succeed(
    InteractionResponse.ephemeral({
      content: `User ${target.user.username} (${target.id})`,
    }),
  ),
);

const quoteMessage = MessageCommand.global("Quote").handle((_ctx, target) =>
  Effect.succeed(
    InteractionResponse.reply({
      embeds: [
        BuilderEmbed.empty()
          .title(`Message by ${target.message.author.username}`)
          .description(target.message.content)
          .color(0x57f287),
      ],
    }),
  ),
);

type WebhookCommandError =
  | SlashCommandRouterError
  | MissingCommandTargetError
  | InteractionContextError;

const commands: ReadonlyArray<CommandRoute<WebhookCommandError>> = [
  statusCommand,
  inspectUser,
  quoteMessage,
];

const router = InteractionRouter.make({
  commands,
  onError: (error) => Console.error("Webhook dispatch error", error),
});

const program = Effect.gen(function* () {
  const publicKey = yield* Config.schema(Schema.NonEmptyString, "DISCORD_PUBLIC_KEY");

  const port = Option.match(Option.fromUndefinedOr(Bun.env.PORT), {
    onNone: () => 3_000,
    onSome: (raw) => {
      const parsed = Number.parseInt(raw, 10);

      return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 3_000;
    },
  });

  const httpHandler = createInteractionHttpHandler({ publicKey, router });
  const fetchHandler = toWebFetchHandler(httpHandler);

  const server = Bun.serve({
    port,
    fetch: (request) => {
      const url = new URL(request.url);

      if (url.pathname === "/healthz") {
        return Response.json({ ok: true });
      }

      if (url.pathname === "/interactions") {
        return fetchHandler(request);
      }

      return new Response("Not Found", { status: 404 });
    },
  });

  yield* Console.log(`Listening for Discord HTTP interactions at ${server.url.href}interactions`);

  return yield* Effect.never;
});

await Effect.runPromise(program);
