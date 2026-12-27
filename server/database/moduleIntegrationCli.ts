import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import type { NusModsModule, NusModsSourceMetadata } from "../ai/retrieval/NusModsTypes";

async function main(){
  const database = new URL(process.env.DATABASE_URL ?? "");
  if(database.pathname!=="/nushub_integration_test"||!["localhost","127.0.0.1"].includes(database.hostname))throw new Error("Isolated fixture required");
  const {pool}=await import("../db");
  const {runMigrations}=await import("./migrate");
  const {createApp}=await import("../app");
  const {createAccessToken}=await import("../auth/tokens");
  const ids=[randomUUID(),randomUUID()];
  let groupId: string|undefined;
  const year="2026-2027";
  const code="CS2103T";
  const source:NusModsSourceMetadata={academicYear:year,sourceId:"nusmods_api",contentHash:"fixture",fetchedAt:new Date().toISOString(),stale:false,url:"https://api.nusmods.com/v2/2026-2027/modules/CS2103T.json"};
  const module:NusModsModule={acadYear:year,moduleCode:code,title:"Software Engineering",description:"A fixture for software engineering.",moduleCredit:"4",prerequisite:"CS2040",semesterData:[]};
  let fail=false;
  let calls=0;
  const app=createApp({moduleClient:{
    getModule:async()=>{calls++;if(fail)throw new Error("provider unavailable");return {status:"found",module,source};},
    listModules:async()=>{if(fail)throw new Error("provider unavailable");return {modules:[{moduleCode:code,title:module.title,semesters:[1]}],source};},
  }});
  const auth=(user:string)=>({Authorization:"Bearer "+createAccessToken(user),"Idempotency-Key":randomUUID()});
  const path="/api/follows/modules/"+year+"/"+code;
  try{
    await runMigrations();
    for(const id of ids)await pool.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'fixture')",[id,id,id+"@example.test"]);
    const list=await request(app).get("/api/modules/"+year).query({search:"software"}).expect(200);
    assert.equal(list.body.modules[0].moduleCode,code);
    const fact=await request(app).get("/api/modules/"+year+"/"+code).expect(200);
    assert.equal(fact.body.module.prerequisite,"CS2040");
    await request(app).get("/api/modules/2026-2028/"+code).expect(400);
    assert.equal(calls,1);
    await request(app).get("/api/follows").expect(401);
    await Promise.all(Array.from({length:20},()=>request(app).put(path).set(auth(ids[0])).expect(200)));
    const mine=await request(app).get("/api/follows").set(auth(ids[0])).expect(200);
    assert.deepEqual(mine.body.modules,[{module_year:year,module_code:code}]);
    assert.equal((await request(app).get("/api/follows").set(auth(ids[1])).expect(200)).body.modules.length,0);
    await request(app).put("/api/follows/topics/Housing").set(auth(ids[0])).expect(200);
    const group=await request(app).post("/api/groups").set(auth(ids[1])).send({name:"Module fixture",module_code:code}).expect(201);
    groupId=group.body.id;
    const groupList=await request(app).get("/api/groups").query({module_code:code}).set(auth(ids[0])).expect(200);
    assert.ok(groupList.body.some((g:{id:string})=>g.id===groupId));
    await request(app).put("/api/groups/"+groupId+"/members/me").set(auth(ids[0])).expect(200);
    const makePost=(title:string,topic:string,tag?:{module_code:string;module_year:string})=>request(app).post("/api/posts").set(auth(ids[1])).send({title,content:"fixture",topic,...tag});
    const a=await makePost("Current year fixture","Modules",{module_code:code,module_year:year}).expect(200);
    const b=await makePost("Prior year fixture","Modules",{module_code:code,module_year:"2025-2026"}).expect(200);
    const c=await makePost("Housing fixture","Housing").expect(200);
    await makePost("Bad tag","General",{module_code:code,module_year:year}).expect(400);
    const modulePosts=await request(app).get("/api/posts").query({module_code:code,module_year:year}).expect(200);
    assert.ok(modulePosts.body.some((p:{id:string})=>p.id===a.body.id));
    assert.ok(!modulePosts.body.some((p:{id:string})=>p.id===b.body.id));
    const feed=await request(app).get("/api/posts").query({following:"true"}).set(auth(ids[0])).expect(200);
    const feedIds=feed.body.map((p:{id:string})=>p.id);
    assert.ok(feedIds.includes(a.body.id)&&feedIds.includes(c.body.id)&&!feedIds.includes(b.body.id));
    await request(app).get("/api/posts").query({following:"true"}).expect(401);
    fail=true;
    assert.equal((await request(app).get("/api/modules/"+year+"/"+code).expect(200)).body.status,"unavailable");
    assert.equal((await request(app).get("/api/modules/"+year).expect(200)).body.status,"unavailable");
    assert.ok((await request(app).get("/api/groups").query({module_code:code}).expect(200)).body.some((g:{id:string})=>g.id===groupId));
    await makePost("Question during outage","Modules",{module_code:code,module_year:year}).expect(200);
    await request(app).delete(path).set(auth(ids[0])).expect(200);
    await request(app).delete(path).set(auth(ids[0])).expect(200);
    await request(app).delete("/api/follows/topics/Housing").set(auth(ids[0])).expect(200);
    const empty=await request(app).get("/api/posts").query({following:"true"}).set(auth(ids[0])).expect(200);
    assert.equal(empty.body.length,0);
    console.log("Module integration passed: catalog, facts, validation, concurrent follows, ownership, year isolation, group join, personalized feed, outage posting and unfollow");
  }finally{
    if(groupId)await pool.query("DELETE FROM study_groups WHERE id=$1",[groupId]);
    await pool.query("DELETE FROM posts WHERE user_id=ANY($1::uuid[])",[ids]);
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])",[ids]);
    await pool.end();
  }
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
