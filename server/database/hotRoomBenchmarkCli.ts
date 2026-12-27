import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {performance} from "node:perf_hooks";
import {writeFile} from "node:fs/promises";

async function main(){
  const database=new URL(process.env.DATABASE_URL??"");
  assert.equal(database.pathname,"/nushub_integration_test");assert.equal(database.hostname,"127.0.0.1");
  const {pool}=await import("../db");
  const {runMigrations}=await import("./migrate");
  const ids=Array.from({length:20},()=>randomUUID());
  const groups:string[]=[];
  const conversations:string[]=[];
  const report=[];
  try{
    await runMigrations();
    for(const id of ids)await pool.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'fixture')",[id,id,id+"@example.test"]);
    for(let i=0;i<11;i++){
      const group=(await pool.query("INSERT INTO study_groups(name,creator_id) VALUES('local concurrency fixture',$1) RETURNING id",[ids[0]])).rows[0].id;
      groups.push(group);
      const conversation=(await pool.query("INSERT INTO conversations(type,study_group_id) VALUES('group',$1) RETURNING id",[group])).rows[0].id;
      conversations.push(conversation);
    }
    for(const [scenario,targets] of [["hot-room",[conversations[0]]],["many-rooms",conversations.slice(1)]] as const){
      const times:number[]=[];
      const started=performance.now();
      await Promise.all(Array.from({length:100},async(_,i)=>{
        const at=performance.now();
        const result=await pool.query("INSERT INTO messages(conversation_id,sender_id,body) VALUES($1,$2,'synthetic benchmark') RETURNING sequence",[targets[i%targets.length],ids[i%ids.length]]);
        assert.ok(result.rows[0].sequence);times.push(performance.now()-at);
      }));
      const counts=await pool.query("SELECT conversation_id,count(*)::int AS n,count(DISTINCT sequence)::int AS unique_count FROM messages WHERE conversation_id=ANY($1::uuid[]) GROUP BY conversation_id",[targets]);
      assert.equal(counts.rows.reduce((sum,row)=>sum+row.n,0),100);
      assert.ok(counts.rows.every(row=>row.n===row.unique_count));
      times.sort((a,b)=>a-b);
      report.push({scenario,concurrentWrites:100,rooms:targets.length,totalMs:performance.now()-started,p95Ms:times[94],maxMs:times[99],duplicateSequences:0});
    }
    // Roll back an allocated sequence and outbox event as one transaction.
    const client=await pool.connect();
    let rolledBackId:string;
    try{
      await client.query("BEGIN");
      rolledBackId=(await client.query("INSERT INTO messages(conversation_id,sender_id,body) VALUES($1,$2,'rollback') RETURNING id",[conversations[0],ids[0]])).rows[0].id;
      await client.query("ROLLBACK");
    }finally{client.release();}
    assert.equal((await pool.query("SELECT 1 FROM messages WHERE id=$1",[rolledBackId])).rowCount,0);
    assert.equal((await pool.query("SELECT 1 FROM message_outbox WHERE message_id=$1",[rolledBackId])).rowCount,0);
    if(process.argv[2])await writeFile(process.argv[2],JSON.stringify({report,rollback:"passed"},null,2)+"\n");
    console.log(JSON.stringify(report,null,2));
  }finally{
    await pool.query("DELETE FROM conversations WHERE id=ANY($1::uuid[])",[conversations]);
    await pool.query("DELETE FROM study_groups WHERE id=ANY($1::uuid[])",[groups]);
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])",[ids]);
    await pool.end();
  }
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
