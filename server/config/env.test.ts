import assert from "node:assert/strict";
import test from "node:test";
import { parseEnvironment } from "./env";

const validEnvironment: NodeJS.ProcessEnv = {
  CLIENT_URL: "http://localhost:5173",
  DATABASE_URL: "postgresql://user:password@localhost:5432/nushub_test",
  JWT_SECRET: "a-development-secret",
  NODE_ENV: "development",
}; // fake env object to test

test("parses defaults and environment strings into typed configuration", () => {
  const environment = parseEnvironment(validEnvironment);

  assert.equal(environment.PORT, 5000);
  assert.equal(environment.AI_ENABLED, false);
  assert.equal(environment.AI_INTERACTIONS_STORE, false);
  assert.equal(environment.AI_REQUEST_TIMEOUT_MS, 20_000);
  assert.equal(environment.AI_NUSMODS_FETCH_TIMEOUT_MS, 15_000);
  assert.equal(environment.AI_NUSMODS_CACHE_TTL_MS, 86_400_000);
  assert.equal(environment.AI_NUSMODS_MAX_STALENESS_MS, 172_800_000);
  assert.equal(environment.AI_EMBEDDING_DIMENSIONS, 768);
  assert.equal(environment.AI_KNOWLEDGE_RETRIEVAL_LIMIT, 5);
  assert.equal(environment.AI_KNOWLEDGE_CANDIDATE_LIMIT, 50);
  assert.equal(environment.AI_KNOWLEDGE_MAX_SEMANTIC_DISTANCE, 0.55);
  assert.equal(environment.JWT_EXPIRES_IN, "7d");
  assert.equal(environment.REQUEST_BODY_LIMIT, "1mb");
  assert.equal(environment.TRUST_PROXY_HOPS, 0);
  assert.equal(environment.API_RATE_LIMIT_WINDOW_MS, 900_000);
  assert.equal(environment.API_RATE_LIMIT_MAX, 500);
  assert.equal(environment.AUTH_RATE_LIMIT_MAX, 30);
});

test("requires a strong JWT secret in production", () => {
  assert.throws(
    () =>
      parseEnvironment({
        ...validEnvironment,
        NODE_ENV: "production",
      }),
    /JWT_SECRET must contain at least 32 characters in production/,
  );
});

test("requires a Gemini key before AI can be enabled", () => {
  assert.throws(
    () =>
      parseEnvironment({
        ...validEnvironment,
        AI_ENABLED: "true",
      }),
    /GEMINI_API_KEY is required when AI_ENABLED=true/,
  );
});

test("rejects provider-side interaction storage without a privacy review", () => {
  assert.throws(
    () =>
      parseEnvironment({
        ...validEnvironment,
        AI_INTERACTIONS_STORE: "true",
      }),
    /AI_INTERACTIONS_STORE must remain false/,
  );
});

test("rejects a partially configured R2 integration", () => {
  assert.throws(
    () =>
      parseEnvironment({
        ...validEnvironment,
        R2_ACCOUNT_ID: "account-id",
      }),
    /R2_ACCESS_KEY_ID is required when Cloudflare R2 is configured/,
  );
});

test("rejects malformed API safety limits", () => {
  assert.throws(
    () =>
      parseEnvironment({
        ...validEnvironment,
        REQUEST_BODY_LIMIT: "huge",
        API_RATE_LIMIT_MAX: "0",
      }),
    /REQUEST_BODY_LIMIT must use a value such as 100kb or 1mb/,
  );
});

test("rejects a NUSMods stale window shorter than its cache TTL", () => {
  assert.throws(
    () =>
      parseEnvironment({
        ...validEnvironment,
        AI_NUSMODS_CACHE_TTL_MS: "2000",
        AI_NUSMODS_MAX_STALENESS_MS: "1000",
      }),
    /AI_NUSMODS_MAX_STALENESS_MS must be greater than or equal/,
  );
});

test("keeps retrieval limits and embedding indexes internally consistent", () => {
  assert.throws(
    () =>
      parseEnvironment({
        ...validEnvironment,
        AI_EMBEDDING_MODEL: "different-space",
      }),
    /AI_EMBEDDING_MODEL must remain gemini-embedding-001/,
  );
  assert.throws(
    () =>
      parseEnvironment({
        ...validEnvironment,
        AI_KNOWLEDGE_CANDIDATE_LIMIT: "4",
        AI_KNOWLEDGE_RETRIEVAL_LIMIT: "5",
      }),
    /AI_KNOWLEDGE_CANDIDATE_LIMIT must be at least/,
  );
  assert.throws(
    () =>
      parseEnvironment({
        ...validEnvironment,
        AI_MAX_CONTEXT_CHARS: "1000",
        AI_MAX_INPUT_CHARS: "2000",
      }),
    /AI_MAX_CONTEXT_CHARS must be at least/,
  );
  assert.throws(
    () =>
      parseEnvironment({
        ...validEnvironment,
        AI_KNOWLEDGE_MAX_CONTEXT_CHARS: "17000",
      }),
    /AI_KNOWLEDGE_MAX_CONTEXT_CHARS must not exceed/,
  );
});

test("S3 test endpoint permits only loopback HTTP in test mode", () => {
  assert.throws(()=>parseEnvironment({...validEnvironment,R2_TEST_ENDPOINT:"http://127.0.0.1:5563"}),/restricted to loopback test fixtures/);
  assert.throws(()=>parseEnvironment({...validEnvironment,NODE_ENV:"test",R2_TEST_ENDPOINT:"http://example.test"}),/restricted to loopback test fixtures/);
  assert.equal(parseEnvironment({...validEnvironment,NODE_ENV:"test",R2_TEST_ENDPOINT:"http://127.0.0.1:5563"}).R2_TEST_ENDPOINT,"http://127.0.0.1:5563");
});
