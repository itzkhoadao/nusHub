import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {writeFile} from "node:fs/promises";

async function main(){
  const target=new URL(process.env.DATABASE_URL??"");
  assert.equal(target.pathname,"/nushub_integration_test");assert.equal(target.hostname,"127.0.0.1");
  const {pool}=await import("../db");
  const {runMigrations}=await import("./migrate");
  const user=randomUUID(), conversation=randomUUID();
  try{
    await runMigrations();
    await pool.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'fixture')",[user,user,user+"@example.test"]);
    await pool.query("INSERT INTO conversations(id,type,direct_key) VALUES($1,'direct',$2)",[conversation,user]);
    await pool.query("INSERT INTO posts(user_id,title,content,topic) SELECT $1,'profile fixture '||n,'synthetic','General' FROM generate_series(1,5000)n",[user]);
    await pool.query("INSERT INTO messages(conversation_id,sender_id,body) SELECT $1,$2,'profile fixture '||n FROM generate_series(1,5000)n",[conversation,user]);
    await pool.query("ANALYZE posts");
    await pool.query("ANALYZE messages");
    const templates=[
      {name:"feed recent first",sql:"SELECT id FROM posts WHERE group_id IS NULL ORDER BY COALESCE(published_at,created_at AT TIME ZONE 'UTC') DESC,id DESC LIMIT 50",params:[]},
      {name:"history latest",sql:"SELECT id,sequence FROM messages WHERE conversation_id=$1 ORDER BY sequence DESC LIMIT 50",params:[conversation]},
      {name:"history catch-up",sql:"SELECT id,sequence FROM messages WHERE conversation_id=$1 AND sequence>$2 ORDER BY sequence LIMIT 50",params:[conversation,2500]},
      {name:"session UUID",sql:"SELECT 1 FROM users WHERE id=$1::uuid AND session_version=0",params:[user]},
    ];
    const reports=[];
    for(const query of templates){
      const result=await pool.query("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+query.sql,query.params);
      const plan=result.rows[0]["QUERY PLAN"][0];
      // Remove fixture IDs and predicate literals from the published explain output.
      const sanitized=JSON.parse(JSON.stringify(plan).replaceAll(user,"<fixture-user>").replaceAll(conversation,"<fixture-conversation>"));
      reports.push({name:query.name,plan:sanitized});
    }
    if(process.argv[2])await writeFile(process.argv[2],JSON.stringify({dataset:{posts:5000,messages:5000},reports},null,2)+"\n");
    console.log(reports.map(r=>({name:r.name,ms:r.plan["Execution Time"],node:r.plan.Plan["Node Type"],child:r.plan.Plan.Plans?.[0]?.["Index Name"]??r.plan.Plan["Index Name"]})));
  }finally{
    await pool.query("DELETE FROM conversations WHERE id=$1",[conversation]);
    await pool.query("DELETE FROM posts WHERE user_id=$1",[user]);
    await pool.query("DELETE FROM users WHERE id=$1",[user]);
    await pool.end();
  }
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
