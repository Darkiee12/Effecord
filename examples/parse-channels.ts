import { Console, Effect, Match, Option, Schema } from "effect";
import { Channel } from "effecord/model/channel";

const token = Option.fromUndefinedOr(Bun.env.DISCORD_TOKEN).pipe(
  Option.filter((value) => value.length > 0),
);

const guildId = Option.fromUndefinedOr(Bun.env.TEST_GUILD).pipe(
  Option.filter((value) => value.length > 0),
);

if (Option.isNone(token) || Option.isNone(guildId)) {
  throw new Error("Missing DISCORD_TOKEN or TEST_GUILD_ID");
}

// Fetch real channels from your Discord server.
const response = await fetch(`https://discord.com/api/v10/guilds/${guildId.value}/channels`, {
  headers: {
    Authorization: `Bot ${token.value}`,
  },
});

if (!response.ok) {
  throw new Error(`Discord API error ${response.status}: ${await response.text()}`);
}

// Untrusted JSON → validated Effect models.
const channels = Schema.decodeUnknownSync(Schema.Array(Channel))(await response.json());

const program = Effect.gen(function* () {
  yield* Console.log(`\nSuccessfully parsed ${channels.length} channels\n`);

  for (const channel of channels) {
    yield* Console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    yield* Console.log("Type:", channel._tag);
    yield* Console.log("ID:", channel.id);
    yield* Console.log("Discord type:", channel.type);

    yield* Match.value(channel).pipe(
      Match.tag("GuildText", "GuildAnnouncement", (textChannel) =>
        Effect.gen(function* () {
          yield* Console.log("Name:", textChannel.name);
          yield* Console.log("Topic:", textChannel.topic);
          yield* Console.log("Last message:", textChannel.lastMessageId);

          if (textChannel.permissionOverwrites) {
            yield* Console.log("Permission overwrites:");

            for (const overwrite of textChannel.permissionOverwrites) {
              yield* Console.log("  Target:", overwrite.id);
              yield* Console.log("  Allow:", overwrite.allow.toArray());
              yield* Console.log("  Deny:", overwrite.deny.toArray());
            }
          }
        }),
      ),
      Match.tag("GuildVoice", "GuildStage", (voiceChannel) =>
        Effect.gen(function* () {
          yield* Console.log("Name:", voiceChannel.name);
          yield* Console.log("Bitrate:", voiceChannel.bitrate);
          yield* Console.log("User limit:", voiceChannel.userLimit);
        }),
      ),
      Match.tag("GuildForum", "GuildMedia", (forumChannel) =>
        Effect.gen(function* () {
          yield* Console.log("Name:", forumChannel.name);
          yield* Console.log("Available tags:", forumChannel.availableTags);
          yield* Console.log("Default layout:", forumChannel.defaultForumLayout);
        }),
      ),
      Match.tag("GuildCategory", (category) => Console.log("Category:", category.name)),
      Match.tag("Unknown", () => Console.log("Unknown Discord channel type")),
      Match.orElse((other) => Console.log("Recognized channel:", other._tag)),
    );

    // Uses your actual BitSet class.
    if (channel.flags) {
      yield* Console.log("Flags:", channel.flags.toArray());
    }

    // Demonstrate encoding back to Discord's wire format.
    const encoded = yield* Schema.encodeEffect(Channel)(channel);

    yield* Console.log("Encoded type:", encoded.type);
  }

  yield* Console.log("\nAll channels parsed successfully!");
});

await Effect.runPromise(program);
