export { DISCORD_API_URL, DiscordRest, type MessageUpload } from "./client";

export {
  Endpoint,
  bindEndpoint,
  bindEndpoints,
  bindNamespace,
  type BindableEndpoint,
  type BodySchema,
  type BoundEndpoint,
  type BoundEndpoints,
  type BoundNamespace,
  type EndpointMode,
  type MultipartBuilder,
  type QuerySchema,
  type ResponseSchema,
  type RestExecutionError,
} from "./endpoint";

export { Endpoints } from "./endpoints";

export { DISCORD_USER_AGENT, RestExecutor } from "./executor";

export { Multipart } from "./multipart";

export { DiscordApiError, DiscordErrorBody } from "./error";

export { DiscordRateLimitCoordinator } from "@/rest/ratelimiter";

export {
  InvalidRequestLimitError,
  type RateLimitCoordinator,
} from "@/rest/ratelimiter/coordinator";

export {
  CreateMessageBody,
  GatewayBotInfo,
  GetGuildQuery,
  ListChannelMessagesQuery,
  MessagePagination,
} from "./payloads";
