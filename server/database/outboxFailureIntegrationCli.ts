import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";

async function main(){
  const target=new URL(process.env.DATABASE_URL??"");
  assert.equal(target.pathname,"/nushub_integration_test");assert.equal(target.hostname,"127.0.0.1");
  const {pool}=await import("../db");
  const {runMigrations}=await import("./migrate");
  const {dispatchMessageEvents}=await import("./messageDispatcher");
  const ids=[randomUUID(),randomUUID()];
  let conversation:string|undefined;
  try{
    await runMigrations();
    for(const id of ids)await pool.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'fixture')",[id,id,id+"@example.test"]);
    conversation=(await pool.query("INSERT INTO conversations(type,direct_key) VALUES('direct',$1) RETURNING id",[ids.sort().join(":")])).rows[0].id;
    await pool.query("INSERT INTO conversation_participants(conversation_id,user_id) VALUES($1,$2),($1,$3)",[conversation,...ids]);
    const message=(await pool.query("INSERT INTO messages(conversation_id,sender_id,body) VALUES($1,$2,'fixture') RETURNING id",[conversation,ids[0]])).rows[0].id;
    // The publisher accepts the first delivery, then loses its acknowledgement.
    const deliveries:string[]=[];
    await dispatchMessageEvents(async(user,notice)=>{
      if(notice.id!==message)return;
      assert.deepEqual(Object.keys(notice).sort(),["conversation_id","id","sequence"]);
      deliveries.push(user);
      throw new Error("Synthetic publication acknowledgement loss");
    });
    const failed=await pool.query("SELECT attempts,published_at FROM message_outbox WHERE message_id=$1",[message]);
    assert.equal(failed.rows[0].attempts,1);assert.equal(failed.rows[0].published_at,null);
    await pool.query("UPDATE message_outbox SET available_at=NOW() WHERE message_id=$1",[message]);
    await dispatchMessageEvents(async(user,notice)=>{if(notice.id===message)deliveries.push(user);});
    assert.equal((await pool.query("SELECT attempts,published_at FROM message_outbox WHERE message_id=$1",[message])).rows[0].attempts,2);
    assert.equal(new Set(deliveries).size,2);
    assert.equal(deliveries.length,3);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM messages WHERE id=$1",[message])).rows[0].n,1);
    console.log("Outbox failure drill passed: partial delivery, failed acknowledgement, retry, duplicate notice and one durable message");
  }finally{
    if(conversation)await pool.query("DELETE FROM conversations WHERE id=$1",[conversation]);
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])",[ids]);
    await pool.end();
  }
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
