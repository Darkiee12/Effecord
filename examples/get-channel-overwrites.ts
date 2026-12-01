import { Console, Effect, Option, Schema } from "effect";
import { Permission } from "@/model/permission/flags";
import { PermissionOverwrite } from "@/model/permission/overwrite";

const token = Option.fromUndefinedOr(Bun.env.DISCORD_TOKEN).pipe(
  Option.filter((value) => value.length > 0),
);

const guildId = Option.fromUndefinedOr(Bun.env.TEST_GUILD_ID).pipe(
  Option.filter((value) => value.length > 0),
);

if (Option.isNone(token) || Option.isNone(guildId)) {
  throw new Error("Missing Discord bot token or guild ID");
}

const ChannelProbe = Schema.Struct({
  id: Schema.String,
  type: Schema.Int,
  permissionOverwrites: Schema.optionalKey(Schema.Array(PermissionOverwrite)),
}).pipe(
  Schema.encodeKeys({
    permissionOverwrites: "permission_overwrites",
  }),
);

const response = await fetch(`https://discord.com/api/v10/guilds/${guildId.value}/channels`, {
  headers: {
    Authorization: `Bot ${token.value}`,
  },
});

if (!response.ok) {
  throw new Error(`Discord API returned ${response.status}`);
}

const channels = Schema.decodeUnknownSync(Schema.Array(ChannelProbe))(await response.json());

const program = Effect.gen(function* () {
  let count = 0;

  for (const channel of channels) {
    for (const overwrite of channel.permissionOverwrites ?? []) {
      count++;

      yield* Console.log("Channel:", channel.id);
      yield* Console.log("Overwrite type:", overwrite.type);
      yield* Console.log("Allow is class:", overwrite.allow instanceof Permission);
      yield* Console.log("Allow:", overwrite.allow.toArray());
      yield* Console.log("Deny:", overwrite.deny.toArray());

      const encoded = yield* Schema.encodeEffect(PermissionOverwrite)(overwrite);

      yield* Console.log("Encoded:", encoded);
      yield* Console.log("---");
    }
  }

  yield* Console.log(`Validated ${count} permission overwrites`);
});

await Effect.runPromise(program);
