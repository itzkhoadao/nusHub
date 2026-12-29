import "dotenv/config";
import { z } from "zod";

const optionalString = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().trim().min(1).optional(),
); // can be optional but if present, must be a string

const optionalUrl = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().url().optional(),
); // can be optional but if present, must be a url

const booleanFromEnvironment = z.preprocess((value) => {
  if (typeof value !== "string") {
    return value;
  }

  if (value.toLowerCase() === "true") {
    return true;
  }

  if (value.toLowerCase() === "false") {
    return false;
  }

  return value;
}, z.boolean()); // example: "true" (string) to true (boolean)

const positiveInteger = (defaultValue: number) =>
  z.coerce.number().int().positive().default(defaultValue);

const nonNegativeInteger = (defaultValue: number) =>
  z.coerce.number().int().nonnegative().default(defaultValue);

const environmentSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    DATABASE_URL: z
      .string()
      .trim()
      .min(1, "DATABASE_URL is required")
      .refine(
        (value) =>
          value.startsWith("postgres://") || value.startsWith("postgresql://"),
        "DATABASE_URL must be a PostgreSQL connection URL",
      ),
    JWT_SECRET: z.string().trim().min(1, "JWT_SECRET is required"),
    JWT_ISSUER: z.string().trim().min(1).default("nushub-api"),
    JWT_AUDIENCE: z.string().trim().min(1).default("nushub-web"),
    JWT_EXPIRES_IN: z
      .string()
      .regex(
        /^\d+[smhd]$/,
        "JWT_EXPIRES_IN must use a value such as 30m, 12h, or 7d",
      )
      .default("7d"),
    CLIENT_URL: z.string().url(),
    REDIS_URL: optionalUrl,
    DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
    METRICS_TOKEN: z.string().min(32).optional(),
    OTEL_METRICS_URL: optionalUrl,
    OTEL_TRACES_URL: optionalUrl,
    OTEL_TRACE_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),
    WORKER_METRICS_HOST: z.enum(["127.0.0.1", "0.0.0.0"]).default("127.0.0.1"),
    WORKER_METRICS_PORT: z.coerce.number().int().min(1).max(65535).optional(),
    REQUEST_BODY_LIMIT: z
      .string()
      .trim()
      .regex(
        /^\d+(?:b|kb|mb)$/i,
        "REQUEST_BODY_LIMIT must use a value such as 100kb or 1mb",
      )
      .default("1mb"),
    TRUST_PROXY_HOPS: nonNegativeInteger(0),
    API_RATE_LIMIT_WINDOW_MS: positiveInteger(15 * 60 * 1_000), // rate limit counting window lasts 15 mins
    API_RATE_LIMIT_MAX: positiveInteger(500), // can make up to 500 API requests per 15-minute window
    AUTH_RATE_LIMIT_MAX: positiveInteger(30), // can make up to 30 auth-related requests per 15-minute window
    GOOGLE_CLIENT_ID: optionalString,
    REGISTRATION_MODE: z.enum(["open","invite_only"]).default("open"),
    RECOVERY_MAIL_URL: optionalUrl,
    RECOVERY_MAIL_TOKEN: optionalString,
    ACCOUNT_FILE_CLEANUP_ENABLED: booleanFromEnvironment.default(false),
    R2_ACCOUNT_ID: optionalString,
    R2_ACCESS_KEY_ID: optionalString,
    R2_SECRET_ACCESS_KEY: optionalString,
    R2_BUCKET_NAME: optionalString,
    R2_PUBLIC_BASE_URL: optionalUrl,
    R2_TEST_ENDPOINT: optionalUrl,
    AI_ENABLED: booleanFromEnvironment.default(false),
    AI_PROVIDER: z.literal("gemini").default("gemini"),
    GEMINI_API_KEY: optionalString,
    AI_GENERATION_MODEL: z.string().trim().min(1).default("gemini-3.6-flash"),
    AI_EMBEDDING_MODEL: z
      .string()
      .trim()
      .min(1)
      .default("gemini-embedding-001"),
    AI_EMBEDDING_DIMENSIONS: z.coerce.number().int().min(128).max(2_000).default(768),
    AI_INTERACTIONS_STORE: booleanFromEnvironment.default(false),
    AI_REQUEST_TIMEOUT_MS: positiveInteger(20_000),
    AI_MAX_INPUT_CHARS: positiveInteger(2_000),
    AI_MAX_CONTEXT_CHARS: positiveInteger(16_000),
    AI_MAX_OUTPUT_TOKENS: positiveInteger(2_048),
    AI_THINKING_LEVEL: z.enum(["minimal", "low", "medium", "high"]).default("low"),
    AI_MAX_TOOL_CALLS: positiveInteger(3),
    AI_MAX_CONCURRENT_REQUESTS_PER_USER: positiveInteger(1),
    AI_DAILY_REQUEST_LIMIT_PER_USER: positiveInteger(50),
    AI_GLOBAL_CONCURRENCY: positiveInteger(4),
    AI_RATE_BURST: positiveInteger(5),
    AI_RATE_PER_MINUTE: positiveInteger(10),
    AI_LEASE_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
    AI_NUSMODS_FETCH_TIMEOUT_MS: positiveInteger(15_000),
    AI_NUSMODS_CACHE_TTL_MS: positiveInteger(24 * 60 * 60 * 1_000),
    AI_NUSMODS_MAX_STALENESS_MS: positiveInteger(48 * 60 * 60 * 1_000),
    AI_NUSMODS_MAX_DOCUMENT_BYTES: positiveInteger(1024 * 1024),
    AI_NUSMODS_CACHE_MAX_ENTRIES: positiveInteger(500),
    AI_KNOWLEDGE_FETCH_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(15_000),
    AI_KNOWLEDGE_MAX_DOCUMENT_BYTES: z.coerce.number().int().min(1_024).max(50 * 1024 * 1024).default(10 * 1024 * 1024),
    AI_KNOWLEDGE_EMBEDDING_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
    AI_KNOWLEDGE_RETRIEVAL_LIMIT: z.coerce.number().int().min(1).max(10).default(5),
    AI_KNOWLEDGE_CANDIDATE_LIMIT: z.coerce.number().int().min(5).max(500).default(50),
    AI_KNOWLEDGE_MAX_CONTEXT_CHARS: z.coerce.number().int().min(1_000).default(12_000),
    AI_KNOWLEDGE_MAX_SEMANTIC_DISTANCE: z.coerce.number().min(0).max(2).default(0.55),
  })
  .superRefine((environment, context) => {
    if (
      environment.NODE_ENV === "production" &&
      environment.JWT_SECRET.length < 32
    ) {
      context.addIssue({
        code: "custom",
        message: "JWT_SECRET must contain at least 32 characters in production",
        path: ["JWT_SECRET"],
      });
    }

    if (environment.R2_TEST_ENDPOINT) {
      const endpoint = new URL(environment.R2_TEST_ENDPOINT);
      if (environment.NODE_ENV !== "test" || endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || endpoint.username || endpoint.password) {
        context.addIssue({ code: "custom", message: "R2_TEST_ENDPOINT is restricted to loopback test fixtures", path: ["R2_TEST_ENDPOINT"] });
      }
    }
    const r2RequiredFields = [
      "R2_ACCOUNT_ID",
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
      "R2_BUCKET_NAME",
    ] as const;
    const configuredR2Fields = r2RequiredFields.filter(
      (field) => environment[field],
    );

    if (
      configuredR2Fields.length > 0 &&
      configuredR2Fields.length < r2RequiredFields.length
    ) {
      for (const field of r2RequiredFields) {
        if (!environment[field]) {
          context.addIssue({
            code: "custom",
            message: `${field} is required when Cloudflare R2 is configured`,
            path: [field],
          });
        }
      }
    }

    if (environment.AI_ENABLED && !environment.GEMINI_API_KEY) {
      context.addIssue({
        code: "custom",
        message: "GEMINI_API_KEY is required when AI_ENABLED=true",
        path: ["GEMINI_API_KEY"],
      });
    }

    if (environment.AI_INTERACTIONS_STORE) {
      context.addIssue({
        code: "custom",
        message:
          "AI_INTERACTIONS_STORE must remain false unless a privacy review approves provider-side storage",
        path: ["AI_INTERACTIONS_STORE"],
      });
    }

    if (
      environment.AI_NUSMODS_MAX_STALENESS_MS <
      environment.AI_NUSMODS_CACHE_TTL_MS
    ) {
      context.addIssue({
        code: "custom",
        message:
          "AI_NUSMODS_MAX_STALENESS_MS must be greater than or equal to AI_NUSMODS_CACHE_TTL_MS",
        path: ["AI_NUSMODS_MAX_STALENESS_MS"],
      });
    }

    if (environment.AI_EMBEDDING_DIMENSIONS !== 768) {
      context.addIssue({
        code: "custom",
        message:
          "AI_EMBEDDING_DIMENSIONS must remain 768 until a reviewed migration creates a matching vector column and index",
        path: ["AI_EMBEDDING_DIMENSIONS"],
      });
    }

    if (environment.AI_EMBEDDING_MODEL !== "gemini-embedding-001") {
      context.addIssue({
        code: "custom",
        message:
          "AI_EMBEDDING_MODEL must remain gemini-embedding-001 until a reviewed re-embedding migration is completed",
        path: ["AI_EMBEDDING_MODEL"],
      });
    }

    if (environment.AI_MAX_CONTEXT_CHARS < environment.AI_MAX_INPUT_CHARS) {
      context.addIssue({
        code: "custom",
        message: "AI_MAX_CONTEXT_CHARS must be at least AI_MAX_INPUT_CHARS",
        path: ["AI_MAX_CONTEXT_CHARS"],
      });
    }

    if (
      environment.AI_KNOWLEDGE_CANDIDATE_LIMIT <
      environment.AI_KNOWLEDGE_RETRIEVAL_LIMIT
    ) {
      context.addIssue({
        code: "custom",
        message:
          "AI_KNOWLEDGE_CANDIDATE_LIMIT must be at least AI_KNOWLEDGE_RETRIEVAL_LIMIT",
        path: ["AI_KNOWLEDGE_CANDIDATE_LIMIT"],
      });
    }

    if (
      environment.AI_KNOWLEDGE_MAX_CONTEXT_CHARS >
      environment.AI_MAX_CONTEXT_CHARS
    ) {
      context.addIssue({
        code: "custom",
        message:
          "AI_KNOWLEDGE_MAX_CONTEXT_CHARS must not exceed AI_MAX_CONTEXT_CHARS",
        path: ["AI_KNOWLEDGE_MAX_CONTEXT_CHARS"],
      });
    }
  }); // ensure all environment variables are present and valid

// checks if an object is environment-like, if not, throw error
export function parseEnvironment(input: NodeJS.ProcessEnv) {
  const parsedEnvironment = environmentSchema.safeParse(input);

  if (!parsedEnvironment.success) {
    const problems = parsedEnvironment.error.issues
      .map((issue) => {
        const field = issue.path.join(".") || "environment";
        return `- ${field}: ${issue.message}`;
      })
      .join("\n");

    throw new Error(`Invalid server environment configuration:\n${problems}`);
  }

  return parsedEnvironment.data;
}

export const env = Object.freeze(parseEnvironment(process.env)); // exporting trusted config
export type ServerEnvironment = typeof env;
