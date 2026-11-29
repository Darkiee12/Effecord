import { expect, test } from "bun:test";
import { Effect, Option, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { ChannelId } from "@/model/channel";
import { MessageId } from "@/model/message";
import {
  Endpoint,
  RestExecutor,
  bindEndpoint,
  bindEndpoints,
  bindNamespace,
  DISCORD_API_URL,
  DiscordRateLimitCoordinator,
} from "@/rest";
import { ReactionEmoji } from "@/rest/payloads";
import { RateLimit, Route } from "@/rest/types";

const TestRoutes = {
  WebhookMessage: Route.named("WebhookMessage", {
    params: Schema.Struct({ webhookId: Schema.String, token: Schema.String }),
    path: "/webhooks/{webhookId}/{token}",
    rateLimit: RateLimit.withoutGlobal(RateLimit.major("webhookId", "token")),
  }),

  GuildMember: Route.named("GuildMember", {
    params: Schema.Struct({ guildId: Schema.String, userId: Schema.String }),
    path: "/guilds/{guildId}/members/{userId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  GatewayInfo: Route.named("GatewayInfo", {
    params: Schema.Struct({}),
    path: "/gateway",
    rateLimit: RateLimit.none(),
  }),

  Reaction: Route.named("Reaction", {
    params: Schema.Struct({
      channelId: ChannelId,
      messageId: MessageId,
      emoji: ReactionEmoji,
    }),
    path: "/channels/{channelId}/messages/{messageId}/reactions/{emoji}/@me",
    rateLimit: RateLimit.major("channelId"),
  }),
};

const WebhookAck = Schema.Struct({
  id: Schema.String,
});

const Member = Schema.Struct({
  nick: Schema.optionalKey(Schema.String),
});

const OptionalQuery = Schema.Struct({
  v: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

const UpdateMemberBody = Schema.Struct({
  nick: Schema.String.check(Schema.isMinLength(1)),
});

const jsonResponse = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  body: Schema.Json,
  headers: Record<string, string> = {},
) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    }),
  );

const runWithExecutor = <A, E>(
  http: HttpClient.HttpClient,
  use: (exec: RestExecutor) => Effect.Effect<A, E>,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const coordinator = yield* DiscordRateLimitCoordinator;
        const exec = RestExecutor.make(http, Redacted.make("bot-secret"), coordinator);

        return yield* use(exec);
      }).pipe(Effect.provide(DiscordRateLimitCoordinator.layer)),
    ),
  );

test("Endpoint auth: false omits Authorization header while still going through RestExecutor", async () => {
  const seen: Array<{ method: string; url: string; auth: string | undefined }> = [];
  let calls = 0;

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      calls++;

      seen.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        auth: request.headers["authorization"],
      });

      if (calls === 1) {
        return jsonResponse(request, 429, { message: "limited", retry_after: 0 });
      }

      return jsonResponse(request, 200, { id: "msg-1" });
    }),
  );

  const executeWebhook = Endpoint.post(TestRoutes.WebhookMessage).pipe(
    Endpoint.unauthenticated,
    Endpoint.withBody(Schema.Struct({ content: Schema.String })),
    Endpoint.withResponse(WebhookAck),
  );

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const call = bindEndpoint(exec, executeWebhook);

      const res = yield* call({
        webhookId: "wh-1",
        token: "tok-abc",
        body: { content: "hi" },
      });

      expect(res).toEqual({ id: "msg-1" });
      expect(calls).toBe(2);
      expect(seen).toEqual([
        {
          method: "POST",
          url: `${DISCORD_API_URL}/webhooks/wh-1/tok-abc`,
          auth: undefined,
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/webhooks/wh-1/tok-abc`,
          auth: undefined,
        },
      ]);
    }),
  );
});

test("Endpoint allowNoContent: true returns Option.none() on 204 and Option.some(decoded) on 200", async () => {
  let status = 204;

  const http = HttpClient.make((request) =>
    Effect.sync(() =>
      status === 204
        ? HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }))
        : jsonResponse(request, status, { nick: "Effecord" }),
    ),
  );

  const addMember = Endpoint.put(TestRoutes.GuildMember).pipe(
    Endpoint.withBody(Schema.Struct({ accessToken: Schema.String })),
    Endpoint.withOptionalResponse(Member),
  );

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const call = bindEndpoint(exec, addMember);

      const alreadyMember = yield* call({
        guildId: "g-1",
        userId: "u-1",
        body: { accessToken: "oauth-token" },
      });

      expect(alreadyMember).toEqual(Option.none());

      status = 200;

      const joined = yield* call({
        guildId: "g-1",
        userId: "u-1",
        body: { accessToken: "oauth-token" },
      });

      expect(joined).toEqual(Option.some({ nick: "Effecord" }));
    }),
  );
});

test("Endpoint route parameter validation rejects invalid values before HTTP", async () => {
  let httpCalls = 0;
  const seenUrls: Array<string> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      httpCalls++;
      seenUrls.push(Option.getOrThrow(HttpClientRequest.toUrl(request)).toString());

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  const addReaction = Endpoint.put(TestRoutes.Reaction);

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const call = bindEndpoint(exec, addReaction);
      const channelId = yield* Schema.decodeEffect(ChannelId)("300000000000000001");
      const messageId = yield* Schema.decodeEffect(MessageId)("200000000000000001");

      const emptyEmojiError = yield* call({
        channelId,
        messageId,
        emoji: "",
      }).pipe(Effect.flip);

      expect(emptyEmojiError).toBeInstanceOf(Schema.SchemaError);

      const loneSurrogateError = yield* call({
        channelId,
        messageId,
        emoji: "\ud800",
      }).pipe(Effect.flip);

      expect(loneSurrogateError).toBeInstanceOf(Schema.SchemaError);
      expect(httpCalls).toBe(0);

      yield* call({ channelId, messageId, emoji: "🔥" });
      expect(httpCalls).toBe(1);
      expect(seenUrls).toEqual([
        `${DISCORD_API_URL}/channels/300000000000000001/messages/200000000000000001/reactions/%F0%9F%94%A5/@me`,
      ]);
    }),
  );
});

test("Endpoint binds zero-input as lazy Effect, optional-only input with optional arg, and patch with auditLogReason", async () => {
  const captured: Array<{
    method: string;
    url: string;
    auth: string | undefined;
    reason: string | undefined;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      captured.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        auth: request.headers["authorization"],
        reason: request.headers["x-audit-log-reason"],
      });

      if (request.method === "PATCH") {
        return jsonResponse(request, 200, { nick: "Renamed" });
      }

      return jsonResponse(request, 200, { url: "wss://gateway.discord.gg/" });
    }),
  );

  const CustomTree = {
    gateway: {
      get: Endpoint.getStatic(TestRoutes.GatewayInfo).pipe(
        Endpoint.withResponse(Schema.Struct({ url: Schema.String })),
      ),
      getWithQuery: Endpoint.getStatic(TestRoutes.GatewayInfo).pipe(
        Endpoint.withQuery(OptionalQuery),
        Endpoint.withResponse(Schema.Struct({ url: Schema.String })),
      ),
    },
    members: {
      update: Endpoint.patch(TestRoutes.GuildMember).pipe(
        Endpoint.withBody(UpdateMemberBody),
        Endpoint.withAuditLogReason,
        Endpoint.withResponse(Member),
      ),
    },
  };

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const client = bindEndpoints(exec, CustomTree);

      expect(Effect.isEffect(client.gateway.get)).toBe(true);
      expect(Predicate.isFunction(client.gateway.getWithQuery)).toBe(true);

      const plain = yield* client.gateway.get;
      expect(plain).toEqual({ url: "wss://gateway.discord.gg/" });

      const noQuery = yield* client.gateway.getWithQuery();
      expect(noQuery).toEqual({ url: "wss://gateway.discord.gg/" });

      const withQuery = yield* client.gateway.getWithQuery({ query: { v: 10 } });
      expect(withQuery).toEqual({ url: "wss://gateway.discord.gg/" });

      const updated = yield* client.members.update({
        guildId: "g-1",
        userId: "u-2",
        body: { nick: "Renamed" },
        reason: "nick policy",
      });

      expect(updated).toEqual({ nick: "Renamed" });
      expect(captured).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway`,
          auth: "Bot bot-secret",
          reason: undefined,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway`,
          auth: "Bot bot-secret",
          reason: undefined,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway?v=10`,
          auth: "Bot bot-secret",
          reason: undefined,
        },
        {
          method: "PATCH",
          url: `${DISCORD_API_URL}/guilds/g-1/members/u-2`,
          auth: "Bot bot-secret",
          reason: "nick%20policy",
        },
      ]);
    }),
  );
});

test("Endpoint pipeable combinators preserve input mode transitions and bindNamespace binds single-level groups", async () => {
  const seen: Array<{
    method: string;
    url: string;
    auth: string | undefined;
    reason: string | undefined;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      seen.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        auth: request.headers["authorization"],
        reason: request.headers["x-audit-log-reason"],
      });

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  const group = {
    ping: Endpoint.getStatic(TestRoutes.GatewayInfo).pipe(Endpoint.unauthenticated),
    search: Endpoint.getStatic(TestRoutes.GatewayInfo).pipe(
      Endpoint.withQuery(OptionalQuery),
      Endpoint.withAuditLogReason,
    ),
    submit: Endpoint.postStatic(TestRoutes.GatewayInfo).pipe(
      Endpoint.withQuery(OptionalQuery),
      Endpoint.withBody(UpdateMemberBody),
    ),
  };

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const bound = bindNamespace(exec, group);

      expect(Effect.isEffect(bound.ping)).toBe(true);
      yield* bound.ping;
      yield* bound.search();
      yield* bound.search({ query: { v: 10 }, reason: "audit check" });
      yield* bound.submit({ query: { v: 2 }, body: { nick: "Bot" } });

      expect(seen).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway`,
          auth: undefined,
          reason: undefined,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway`,
          auth: "Bot bot-secret",
          reason: undefined,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway?v=10`,
          auth: "Bot bot-secret",
          reason: "audit%20check",
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/gateway?v=2`,
          auth: "Bot bot-secret",
          reason: undefined,
        },
      ]);
    }),
  );
});
