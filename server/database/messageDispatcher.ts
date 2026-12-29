import { withSpan, contextFromTraceparent, logIncident, markSpanFailed } from "../observability/tracing";
import { count, observe } from "../observability/metrics";
import { lockDirectContact } from "../auth/contactPolicy";
import { randomUUID } from "node:crypto";
import { pool } from "../db";

import { getSocketServer } from "../socket";

export type MessageNotice = {id:string; conversation_id:string; sequence:string};
export type PublishMessage = (userId: string, message: MessageNotice) => Promise<void>;

export async function dispatchMessageEvents(publish?: PublishMessage) {
  const io = getSocketServer();
  if (!publish && !io) return;
  const send = publish ?? (async (userId, message) => { io!.to(`user:${userId}`).emit("message:new", message); });
  const token = randomUUID();
  const events = await pool.query<{ id: string; message_id: string; attempts: number; traceparent:string|null }>(
    `WITH claimed AS (
       SELECT id FROM message_outbox WHERE published_at IS NULL AND failed_at IS NULL
         AND available_at <= now() AND (lease_until IS NULL OR lease_until <= now())
       ORDER BY id LIMIT 40 FOR UPDATE SKIP LOCKED
     )
     UPDATE message_outbox o SET lease_token=$1, lease_until=now()+interval '30 seconds', attempts=o.attempts+1
     FROM claimed WHERE o.id=claimed.id RETURNING o.id,o.message_id,o.attempts,o.traceparent`, [token],
  );
  for (const event of events.rows) {
    await withSpan("outbox.dispatch",async()=>{
    try {
      const started = performance.now();
      const result=await pool.query<MessageNotice & {sender_id:string|null}>("SELECT id,conversation_id,sequence::text,sender_id FROM messages WHERE id=$1",[event.message_id]);
      const message=result.rows[0];
      if (message) {
        const delivery = await pool.connect();
        try {
          await delivery.query("BEGIN");
          const blocked = message.sender_id && await lockDirectContact(delivery,message.conversation_id,message.sender_id);
          const participants = await delivery.query("SELECT user_id FROM conversation_participants WHERE conversation_id=$1", [message.conversation_id]);
          for (const participant of participants.rows) if(!blocked || participant.user_id===message.sender_id) await withSpan("redis.publish",()=>send(participant.user_id,{id:message.id,conversation_id:message.conversation_id,sequence:message.sequence}));
          await delivery.query("COMMIT");
        } catch(error){await delivery.query("ROLLBACK");throw error;} finally {delivery.release();}
      }
      observe("worker.dispatch",performance.now()-started);
      const acknowledged=await pool.query("UPDATE message_outbox SET published_at=now(),lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2", [event.id,token]);
      if(acknowledged.rowCount)count("worker.published");else count("worker.lease_lost");
    } catch {
      count("worker.failed_attempt");
      markSpanFailed();
      logIncident("outbox_delivery_failed");
      await pool.query(
        `UPDATE message_outbox SET lease_token=NULL,lease_until=NULL,
          available_at=now()+make_interval(secs => LEAST(60, power(2, LEAST(attempts,6)))::int),
          failed_at=CASE WHEN attempts>=10 THEN now() ELSE NULL END
          WHERE id=$1 AND lease_token=$2`, [event.id,token],
      );
    }
    },{"outbox.attempt":event.attempts},contextFromTraceparent(event.traceparent));
  }
}

export function startMessageDispatcher(publish?: PublishMessage) {
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void dispatchMessageEvents(publish).catch(() => console.error("Message dispatch failed")).finally(() => { running = false; });
  }, 100);
  return () => clearInterval(timer);
}
