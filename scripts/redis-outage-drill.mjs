import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createRequire} from "node:module";
import {spawn} from "node:child_process";
import {once} from "node:events";
import net from "node:net";
import {fileURLToPath} from "node:url";
import {writeFile} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";

const require=createRequire(new URL("../server/package.json",import.meta.url));
const {Pool}=require("pg");
const jwt=require("jsonwebtoken");
const clientRequire=createRequire(new URL("../client/package.json",import.meta.url));
const {io}=clientRequire("socket.io-client");
const pool=new Pool({connectionString:"postgresql://nushub_test:local_fixture_only@127.0.0.1:55433/nushub_integration_test"});
const users=[randomUUID(),randomUUID()];
const secret=randomUUID()+randomUUID();
const base="http://127.0.0.1:5541";
const children=[];
let socket,conversation;
let offline=false;
const connections=new Set();
const proxy=net.createServer(client=>{
  if(offline){client.destroy();return;}
  const upstream=net.connect(56379,"127.0.0.1");
  connections.add(client);connections.add(upstream);
  client.on("error",()=>upstream.destroy());upstream.on("error",()=>client.destroy());
  client.on("close",()=>{connections.delete(client);upstream.destroy();});
  upstream.on("close",()=>{connections.delete(upstream);client.destroy();});
  client.pipe(upstream);upstream.pipe(client);
});
proxy.listen(5542,"127.0.0.1");await once(proxy,"listening");
const env={...process.env,NODE_ENV:"test",PORT:"5541",DATABASE_URL:"postgresql://nushub_test:local_fixture_only@127.0.0.1:55433/nushub_integration_test",REDIS_URL:"redis://127.0.0.1:5542",JWT_SECRET:secret,CLIENT_URL:base,AI_ENABLED:"false",OTEL_METRICS_URL:"",RECOVERY_MAIL_URL:"",ACCOUNT_FILE_CLEANUP_ENABLED:"false"};
function launch(file){const child=spawn(process.execPath,["--import","tsx",file],{cwd:fileURLToPath(new URL("../server/",import.meta.url)),env,stdio:["ignore","ignore","inherit"]});children.push(child);return child;}
function token(user){return jwt.sign({id:user,token_type:"access",session_version:0},secret,{subject:user,issuer:"nushub-api",audience:"nushub-web",expiresIn:"1h"});}
const headers=user=>({Authorization:"Bearer "+token(user),"Idempotency-Key":randomUUID(),"Content-Type":"application/json"});
async function waitFor(check,timeout=15000){const end=Date.now()+timeout;while(Date.now()<end){if(await check())return;await delay(100);}throw new Error("Recovery deadline exceeded");}
try{
  launch("database/communityBrowserServer.ts");
  await waitFor(async()=>{try{return (await fetch(base+"/health/ready")).ok;}catch{return false;}});
  for(const user of users)await pool.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'fixture')",[user,user,user+"@example.test"]);
  const direct=await fetch(base+"/api/conversations/direct/"+users[1],{method:"POST",headers:headers(users[0])});
  assert.equal(direct.status,200);conversation=(await direct.json()).conversation.id;
  socket=io(base,{auth:{token:token(users[1])},transports:["websocket"]});
  await waitFor(()=>socket.connected);
  const worker=launch("messageWorker.ts");
  const warmup=await fetch(base+"/api/conversations/"+conversation+"/messages",{method:"POST",headers:headers(users[0]),body:JSON.stringify({body:"worker readiness fixture"})});
  assert.equal(warmup.status,201);const warmupMessage=await warmup.json();
  await waitFor(async()=>Boolean((await pool.query("SELECT published_at FROM message_outbox WHERE message_id=$1",[warmupMessage.id])).rows[0].published_at),30000);
  assert.equal(worker.exitCode,null);
  offline=true;for(const connection of connections)connection.destroy();
  const path=base+"/api/conversations/"+conversation+"/messages";
  const saved=await fetch(path,{method:"POST",headers:headers(users[0]),body:JSON.stringify({body:"redis outage fixture"})});
  assert.equal(saved.status,201);const message=await saved.json();
  await waitFor(async()=>{const row=await pool.query("SELECT attempts,published_at FROM message_outbox WHERE message_id=$1",[message.id]);return row.rows[0].attempts>0&&!row.rows[0].published_at;});
  const history=await fetch(path,{headers:headers(users[1])});
  assert.equal(history.status,200);assert.ok((await history.json()).some(item=>item.id===message.id));
  const notices=[];
  socket.on("message:new",notice=>{if(notice.id===message.id)notices.push(notice);});
  const restored=performance.now();offline=false;
  await waitFor(()=>notices.length>0,10000);
  await waitFor(async()=>Boolean((await pool.query("SELECT published_at FROM message_outbox WHERE message_id=$1",[message.id])).rows[0].published_at),5000);
  assert.equal(worker.exitCode,null);
  assert.deepEqual(Object.keys(notices[0]).sort(),["conversation_id","id","sequence"]);
  const report={redisOutageRecoveryMs:performance.now()-restored,workerRestarted:false,notices:notices.length,historyAvailableDuringOutage:true};
  if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(report,null,2)+"\n");
  console.log(JSON.stringify(report));
}finally{
  socket?.disconnect();offline=true;for(const connection of connections)connection.destroy();proxy.close();
  for(const child of children)if(child.exitCode===null&&child.signalCode===null){const ended=once(child,"exit");child.kill("SIGKILL");await ended;}
  if(conversation)await pool.query("DELETE FROM conversations WHERE id=$1",[conversation]);
  await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])",[users]);
  await pool.end();
}
