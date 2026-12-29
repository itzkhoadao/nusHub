import { startTracing, stopTracing } from "./observability/tracing";
import { startOpenTelemetry, stopOpenTelemetry } from "./observability/openTelemetry";
import { processAccountFileCleanup } from "./database/accountFileCleanup";
import { PostgresAiConversationStore } from "./ai/conversation/PostgresAiConversationStore";
import http from "http";
import { startMessageDispatcher } from "./database/messageDispatcher";
import { createApp } from "./app";
import { env } from "./config/env";
import { runMigrations } from "./database/migrate";
import { pool } from "./db";
import { configureSocketServer, configureRedisSocketAdapter } from "./socket";

async function startServer() {
  startOpenTelemetry();
  startTracing();
  await runMigrations();

  const connectionCheck = await pool.query("SELECT NOW()");
  console.log(
    "Database connected successfully at:",
    connectionCheck.rows[0].now,
  );

  const conversationStore = new PostgresAiConversationStore();
  const recover = () => void conversationStore.recoverAbandoned().catch(() => console.error("AI recovery sweep failed"));
  if (env.AI_ENABLED) recover();
  const recoveryTimer = env.AI_ENABLED ? setInterval(recover, 30_000) : undefined;
  recoveryTimer?.unref();
  const cleanupTimer = env.ACCOUNT_FILE_CLEANUP_ENABLED ? setInterval(()=>void processAccountFileCleanup().catch(()=>console.error("Account file cleanup failed")),5000) : undefined;
  cleanupTimer?.unref();
  const app = createApp();
  const server = http.createServer(app);
  await configureRedisSocketAdapter(configureSocketServer(server));
  const stopDispatcher = env.REDIS_URL ? () => undefined : startMessageDispatcher();
  server.on("close", () => { void stopOpenTelemetry(); void stopTracing(); clearInterval(recoveryTimer); clearInterval(cleanupTimer); stopDispatcher(); });

  server.listen(env.PORT, () => {
    console.log("Server running on port", env.PORT);
  });
}

startServer().catch(async (error: unknown) => {
  console.error("Server startup failed:", error);
  await pool.end().catch(() => undefined);
  process.exitCode = 1;
});
