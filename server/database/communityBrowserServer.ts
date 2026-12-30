import { startTracing, stopTracing } from "../observability/tracing";
import { startOpenTelemetry } from "../observability/openTelemetry";
import http from "node:http";
import { createApp } from "../app";
import { configureSocketServer, configureRedisSocketAdapter } from "../socket";
import { runMigrations } from "../database/migrate";
import { startMessageDispatcher } from "../database/messageDispatcher";
import { env } from "../config/env";

async function main() {
  if (env.NODE_ENV !== "test" || new URL(env.DATABASE_URL).pathname !== "/nushub_integration_test") throw new Error("Fixture database required");
  startOpenTelemetry();
  startTracing();
  await runMigrations();
  const server = http.createServer(createApp({moduleClient:{getModule:async()=>{throw new Error("Fixture catalogue unavailable");},listModules:async()=>{throw new Error("Fixture catalogue unavailable");}}}));
  await configureRedisSocketAdapter(configureSocketServer(server));
  if (!env.REDIS_URL && process.env.TEST_PAUSE_DISPATCH !== "1") startMessageDispatcher();
  server.on("close",()=>void stopTracing());
  server.listen(env.PORT, "127.0.0.1");
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
