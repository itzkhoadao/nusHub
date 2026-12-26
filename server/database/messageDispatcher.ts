import { pool } from "../db";
import { getMessageById } from "../routes/conversations";
import { getSocketServer } from "../socket";

// Keep the batch small and hold locks only while dispatching local events.
// Client reconciliation handles lost socket notifications and duplicate delivery.
export async function dispatchMessageEvents() {
  const io = getSocketServer();
  if (!io) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const events = await client.query<{ id: string; message_id: string }>(
      "SELECT id, message_id FROM message_outbox WHERE published_at IS NULL ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED",
    );
    for (const event of events.rows) {
      const message = await getMessageById(event.message_id, client);
      if (message) {
        const participants = await client.query(
          "SELECT user_id FROM conversation_participants WHERE conversation_id = $1",
          [message.conversation_id],
        );
        for (const participant of participants.rows) {
          io.to(`user:${participant.user_id}`).emit("message:new", message);
        }
      }
      await client.query("UPDATE message_outbox SET published_at = now() WHERE id = $1", [event.id]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export function startMessageDispatcher() {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void dispatchMessageEvents().catch(() => console.error("Message dispatch failed")).finally(() => { running = false; });
  }, 500);
  timer.unref();
  return () => clearInterval(timer);
}
