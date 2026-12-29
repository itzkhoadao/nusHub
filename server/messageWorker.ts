import { startTracing, stopTracing } from "./observability/tracing";
import { startOpenTelemetry, stopOpenTelemetry } from "./observability/openTelemetry";
import express from "express";
import { createMetricsRouter } from "./observability/metricsRouter";
import { createClient } from "redis";
import { Emitter } from "@socket.io/redis-emitter";
import { startMessageDispatcher } from "./database/messageDispatcher";
import { runMigrations } from "./database/migrate";
import { env } from "./config/env";
import { pool } from "./db";

async function main() {
  startOpenTelemetry(undefined,"nushub-message-worker");
  startTracing(undefined,"nushub-message-worker");
  if (!env.REDIS_URL) throw new Error("REDIS_URL required for message worker");
  const client = createClient({ url: env.REDIS_URL, disableOfflineQueue: true });
  client.on("error", () => console.error("Worker Redis connection error"));
  await client.connect();
  await runMigrations();
  const stop = startMessageDispatcher(async (userId, message) => {
    const publications: Promise<number>[] = [];
    const emitter = new Emitter({
      publish: (channel: string, packet: Buffer) => publications.push(client.publish(channel, packet)),
    });
    emitter.to(`user:${userId}`).emit("message:new", message);
    await Promise.all(publications);
  });
  const metricsApp=express();
  metricsApp.use("/internal/metrics",createMetricsRouter());
  const metricsServer=env.METRICS_TOKEN && env.WORKER_METRICS_PORT ? metricsApp.listen(env.WORKER_METRICS_PORT,env.WORKER_METRICS_HOST) : undefined;
  const shutdown = async () => {
    metricsServer?.close();
    stop();
    await client.quit();
    await pool.end();
    await stopOpenTelemetry();
    await stopTracing();
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}
void main().catch(error => { console.error("Message worker failed", error); process.exitCode=1; });
