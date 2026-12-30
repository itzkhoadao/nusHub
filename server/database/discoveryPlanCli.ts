import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {writeFile} from "node:fs/promises";

async function main(){
  const target=new URL(process.env.DATABASE_URL??"");
  assert.equal(target.pathname,"/nushub_integration_test");
  assert.equal(target.hostname,"127.0.0.1");
  const {pool}=await import("../db");
  const {runMigrations}=await import("./migrate");
  await runMigrations();
  const db=await pool.connect();
  const user=randomUUID();
  try{
    await db.query("BEGIN");
    await db.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'fixture')",[user,user,user+"@example.test"]);
    await db.query("INSERT INTO posts(user_id,title,content,topic,published_at) SELECT $1,'discovery benchmark '||n, CASE WHEN n%1000=0 THEN 'rarebenchmark' ELSE 'commonfixture' END,'General',now() FROM generate_series(1,10000)n",[user]);
    await db.query("INSERT INTO study_groups(creator_id,name,description) SELECT $1,'discovery group '||n,CASE WHEN n%100=0 THEN 'rarebenchmark' ELSE 'commonfixture' END FROM generate_series(1,1000)n",[user]);
    await db.query("ANALYZE posts");await db.query("ANALYZE study_groups");
    const postDocument="to_tsvector('simple', p.title || ' ' || coalesce(p.content, '') || ' ' || coalesce(p.module_code, ''))";
    const groupDocument="to_tsvector('simple', g.name || ' ' || coalesce(g.description, '') || ' ' || coalesce(g.module_code, ''))";
    const queries=[{name:"posts",index:"posts_discovery_fts",sql:`SELECT p.id,p.title,p.group_id,p.topic,p.module_code FROM posts p WHERE (p.group_id IS NULL OR p.group_privacy='public' OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id=p.group_id AND gm.user_id=$1)) AND ${postDocument} @@ plainto_tsquery('simple',$2) ORDER BY ts_rank(${postDocument},plainto_tsquery('simple',$2)) DESC,p.published_at DESC NULLS LAST,p.id LIMIT 20`,params:[user,"rarebenchmark"]},{name:"groups",index:"groups_discovery_fts",sql:`SELECT g.id,g.name,g.module_code FROM study_groups g WHERE ${groupDocument} @@ plainto_tsquery('simple',$1) ORDER BY ts_rank(${groupDocument},plainto_tsquery('simple',$1)) DESC,g.created_at DESC,g.id LIMIT 20`,params:["rarebenchmark"]}];
    const records=[];
    for(const query of queries){
      const indexed=await db.query("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+query.sql,query.params);
      const plan=indexed.rows[0]["QUERY PLAN"][0];
      assert.ok(JSON.stringify(plan).includes(query.index),`Expected ${query.index}`);
      await db.query("SET LOCAL enable_bitmapscan=off");await db.query("SET LOCAL enable_indexscan=off");
      const scan=await db.query("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+query.sql,query.params);
      await db.query("SET LOCAL enable_bitmapscan=on");await db.query("SET LOCAL enable_indexscan=on");
      records.push({name:query.name,index:query.index,indexed:plan,forcedSequential:scan.rows[0]["QUERY PLAN"][0]});
    }
    const output={fixture:{posts:10000,groups:1000,matchingPerType:10},records};
    if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(output,null,2)+"\n");
    console.log(JSON.stringify(records.map(item=>({name:item.name,index:item.index,indexedMs:item.indexed["Execution Time"],forcedSequentialMs:item.forcedSequential["Execution Time"]})),null,2));
  }finally{await db.query("ROLLBACK");db.release();await pool.end();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
