import { Match, Schema } from "effect";
import { Channel } from "@/model/channel";

const token = Bun.env.DISCORD_TOKEN;
const guildId = Bun.env.TEST_GUILD;

if (!token || !guildId) {
  throw new Error("Missing DISCORD_TOKEN or TEST_GUILD_ID");
}

// Fetch real channels from your Discord server.
const response = await fetch(`https://discord.com/api/v10/guilds/${guildId}/channels`, {
  headers: {
    Authorization: `Bot ${token}`,
  },
});

if (!response.ok) {
  throw new Error(`Discord API error ${response.status}: ${await response.text()}`);
}

// Untrusted JSON → validated Effect models.
const channels = Schema.decodeUnknownSync(Schema.Array(Channel))(await response.json());

console.log(`\nSuccessfully parsed ${channels.length} channels\n`);

for (const channel of channels) {
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("Type:", channel._tag);
  console.log("ID:", channel.id);
  console.log("Discord type:", channel.type);

  Match.value(channel).pipe(
    Match.tag("GuildText", "GuildAnnouncement", (textChannel) => {
      console.log("Name:", textChannel.name);
      console.log("Topic:", textChannel.topic);
      console.log("Last message:", textChannel.lastMessageId);

      if (textChannel.permissionOverwrites) {
        console.log("Permission overwrites:");

        for (const overwrite of textChannel.permissionOverwrites) {
          console.log("  Target:", overwrite.id);
          console.log("  Allow:", overwrite.allow.toArray());
          console.log("  Deny:", overwrite.deny.toArray());
        }
      }
    }),
    Match.tag("GuildVoice", "GuildStage", (voiceChannel) => {
      console.log("Name:", voiceChannel.name);
      console.log("Bitrate:", voiceChannel.bitrate);
      console.log("User limit:", voiceChannel.userLimit);
    }),
    Match.tag("GuildForum", "GuildMedia", (forumChannel) => {
      console.log("Name:", forumChannel.name);
      console.log("Available tags:", forumChannel.availableTags);
      console.log("Default layout:", forumChannel.defaultForumLayout);
    }),
    Match.tag("GuildCategory", (category) => {
      console.log("Category:", category.name);
    }),
    Match.tag("Unknown", () => {
      console.log("Unknown Discord channel type");
    }),
    Match.orElse((other) => {
      console.log("Recognized channel:", other._tag);
    }),
  );

  // Uses your actual BitSet class.
  if (channel.flags) {
    console.log("Flags:", channel.flags.toArray());
  }

  // Demonstrate encoding back to Discord's wire format.
  const encoded = Schema.encodeSync(Channel)(channel);

  console.log("Encoded type:", encoded.type);
}

console.log("\nAll channels parsed successfully!");
