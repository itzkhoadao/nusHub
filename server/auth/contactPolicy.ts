import type { PoolClient } from "pg";
import { pool } from "../db";

export async function lockContactPair(client: PoolClient, first: string, second: string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", ["contact:"+[first,second].sort().join(":")]);
}

export async function isBlocked(first: string, second: string, database = pool as Pick<PoolClient,"query">) {
  const result=await database.query("SELECT 1 FROM user_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)",[first,second]);
  return Boolean(result.rowCount);
}

export async function lockDirectContact(client: PoolClient, conversationId: string, sender: string) {
  const result=await client.query<{user_id:string}>(`SELECT p.user_id FROM conversation_participants p JOIN conversations c ON c.id=p.conversation_id
    WHERE c.id=$1 AND c.type='direct' AND p.user_id<>$2`,[conversationId,sender]);
  const other=result.rows[0]?.user_id;
  if(!other)return false;
  await lockContactPair(client,sender,other);
  return isBlocked(sender,other,client);
}
