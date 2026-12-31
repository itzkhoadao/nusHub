import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import request from "supertest";

function generator(seed:number){
  let state=seed>>>0;
  return (max:number)=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return Math.floor((state/4294967296)*max);
  };
}

async function main(){
  const target=new URL(process.env.DATABASE_URL??"");
  assert.equal(target.hostname,"127.0.0.1");
  assert.equal(target.pathname,"/nushub_integration_test");
  const {pool}=await import("../db");
  const {runMigrations}=await import("./migrate");
  const {createApp}=await import("../app");
  const {createAccessToken}=await import("../auth/tokens");
  const app=createApp();
  const seeds=process.env.CONCURRENCY_SEED ? [Number(process.env.CONCURRENCY_SEED)] : [17,83,211,409];
  assert.ok(seeds.every(seed=>Number.isInteger(seed)&&seed>=0&&seed<=4294967295));
  const reports=[];
  try{
    await runMigrations();
    for(const seed of seeds){
      const pick=generator(seed);
      const users=Array.from({length:3},()=>randomUUID());
      let conversation:string|undefined;
      try{
        for(const id of users)await pool.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'fixture')",[id,id,id+"@example.test"]);
        const auth=(index:number,key=randomUUID())=>({Authorization:"Bearer "+createAccessToken(users[index]),"Idempotency-Key":key});
        conversation=(await request(app).post("/api/conversations/direct/"+users[1]).set(auth(0)).expect(200)).body.conversation.id;
        const path="/api/conversations/"+conversation+"/messages";
        const operations=Array.from({length:12},(_,i)=>({sender:pick(2),key:randomUUID(),body:`seed ${seed} message ${i}`,copies:2+pick(3)}));
        const schedule=operations.flatMap(op=>Array.from({length:op.copies},()=>op));
        for(let i=schedule.length-1;i>0;i--){const j=pick(i+1);[schedule[i],schedule[j]]=[schedule[j],schedule[i]];}
        const send=async(op:typeof operations[number])=>{
          for(let attempt=0;attempt<20;attempt++){
            const response=await request(app).post(path).set(auth(op.sender,op.key)).send({body:op.body});
            if(response.status===201)return response.body;
            assert.equal(response.status,409,`seed ${seed}`);
            assert.equal(response.headers["idempotency-status"],"processing");
            await delay(30);
          }
          throw new Error(`seed ${seed}: replay never completed`);
        };
        const replies=[];
        for(let i=0;i<schedule.length;i+=8)replies.push(...await Promise.all(schedule.slice(i,i+8).map(send)));
        assert.equal(new Set(replies.map(row=>row.id)).size,operations.length);
        const rows=(await pool.query("SELECT m.id,m.sender_id,m.client_message_key,m.body,m.sequence::int AS sequence,count(o.id)::int AS events FROM messages m LEFT JOIN message_outbox o ON o.message_id=m.id WHERE m.conversation_id=$1 GROUP BY m.id ORDER BY m.sequence",[conversation])).rows;
        assert.equal(rows.length,operations.length);
        assert.deepEqual(rows.map(row=>row.sequence),operations.map((_,i)=>i+1));
        for(const op of operations){
          const row=rows.find(row=>row.client_message_key===op.key);
          assert.ok(row);assert.equal(row.body,op.body);assert.equal(row.sender_id,users[op.sender]);assert.equal(row.events,1);
          await request(app).post(path).set(auth(op.sender,op.key)).send({body:op.body+" conflict"}).expect(409);
        }
        await request(app).get(path).set(auth(2)).expect(404);
        await request(app).post(path).set(auth(2)).send({body:"outsider"}).expect(404);
        const history=await request(app).get(path).set(auth(1)).expect(200);
        assert.deepEqual(history.body.map((row:{id:string})=>row.id),rows.map(row=>row.id));
        const split=1+pick(rows.length-1);
        const earlier=await request(app).get(path).query({before:String(split+1)}).set(auth(0)).expect(200);
        const later=await request(app).get(path).query({after:String(split)}).set(auth(1)).expect(200);
        assert.deepEqual([...earlier.body,...later.body].map((row:{id:string})=>row.id),rows.map(row=>row.id));
        reports.push({seed,logicalSends:operations.length,attemptedCopies:schedule.length,uniqueMessages:rows.length,duplicateSequences:0,outboxEvents:rows.length});
      }finally{
        if(conversation)await pool.query("DELETE FROM conversations WHERE id=$1",[conversation]);
        await pool.query("DELETE FROM idempotency_keys WHERE scope=ANY($1::text[])",[users.map(id=>"user:"+id)]);
        await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])",[users]);
      }
    }
    const report={seeds:reports,conflictingReplaysRejected:true,outsidersDenied:true,orderedHistory:true};
    if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(report,null,2)+"\n");
    console.log(JSON.stringify(report,null,2));
  }finally{await pool.end();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
