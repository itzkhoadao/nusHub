import { createHash } from "node:crypto";
import { createClient } from "redis";
import { MemoryStore, type Options, type Store } from "express-rate-limit";
import { env } from "../config/env";
import { AppError } from "../errors/AppError";

const incrementScript = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

let connection: ReturnType<typeof createClient> | undefined;

function getConnection() {
  if (!connection) {
    connection = createClient({
      url: env.REDIS_URL,
      disableOfflineQueue: true,
      commandsQueueMaxLength: 256,
      socket: { connectTimeout: 2000 },
    });
    connection.on("error", () => console.error("Shared API rate limiter Redis unavailable"));
    void connection.connect().catch(() => undefined);
  }
  return connection;
}

export class SharedRateLimitStore implements Store {
  readonly localKeys = false;
  readonly prefix: string;
  private windowMs = 0;
  private readonly fallback = new MemoryStore();

  constructor(scope: string, private readonly allowLocalFallback: boolean) {
    const namespace = createHash("sha256").update(env.JWT_SECRET).digest("hex").slice(0, 16);
    this.prefix = "nushub:rate:" + namespace + ":" + scope + ":";
  }

  init(options: Options) {
    this.windowMs = options.windowMs;
    this.fallback.init(options);
    getConnection();
  }

  async increment(key: string) {
    try {
      const result = await getConnection().eval(incrementScript, {
        keys: [this.prefix + key],
        arguments: [String(this.windowMs)],
      }) as [number, number];
      return { totalHits: result[0], resetTime: new Date(Date.now() + result[1]) };
    } catch {
      if (this.allowLocalFallback) return this.fallback.increment(key);
      throw new AppError(503, "RATE_LIMIT_UNAVAILABLE", "Sign-in protection is temporarily unavailable. Please try again.");
    }
  }

  // Both shared limiters count every request, including successful requests.
  decrement() {}

  async resetKey(key: string) {
    await getConnection().del(this.prefix + key);
    this.fallback.resetKey(key);
  }

  shutdown() {
    this.fallback.shutdown();
  }
}
