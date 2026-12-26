import { createClient } from "redis";
import { Emitter } from "@socket.io/redis-emitter";
import { startMessageDispatcher } from "./database/messageDispatcher";
import { runMigrations } from "./database/migrate";
import { env } from "./config/env";
import { pool } from "./db";

async function main() {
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
  const shutdown = async () => {
    stop();
    await client.quit();
    await pool.end();
  };
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
}
void main().catch(error => { console.error("Message worker failed", error); process.exitCode=1; });
