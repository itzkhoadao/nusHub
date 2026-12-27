import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { cpus,totalmem,platform,release,tmpdir } from "node:os";
import { writeFile, readFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const require=createRequire(new URL("../server/package.json",import.meta.url));
const clientRequire=createRequire(new URL("../client/package.json",import.meta.url));
const {Pool}=require("pg");
const jwt=require("jsonwebtoken");
const {io}=clientRequire("socket.io-client");
const serverRoot=fileURLToPath(new URL("../server/",import.meta.url));
const database="postgresql://nushub_test:local_fixture_only@127.0.0.1:55433/nushub_integration_test";
const redis="redis://127.0.0.1:56379";
const secret=randomUUID()+randomUUID();
const pool=new Pool({connectionString:database});
const users=Array.from({length:100},()=>randomUUID());
const conversations=[];
const children=[];
const metricsToken=randomUUID()+randomUUID();
const env={...process.env,NODE_ENV:"test",DATABASE_URL:database,REDIS_URL:redis,JWT_SECRET:secret,CLIENT_URL:"http://127.0.0.1:5520",
  METRICS_TOKEN:metricsToken,OTEL_METRICS_URL:"",API_RATE_LIMIT_MAX:"100000",AI_ENABLED:"false",GEMINI_API_KEY:"",R2_ACCOUNT_ID:"",R2_ACCESS_KEY_ID:"",R2_SECRET_ACCESS_KEY:"",R2_BUCKET_NAME:"",R2_PUBLIC_BASE_URL:"",ACCOUNT_FILE_CLEANUP_ENABLED:"false"};
const bases=["http://127.0.0.1:5521","http://127.0.0.1:5522"];
function launch(file,extra={}){
  const child=spawn(process.execPath,["--import","tsx",file],{cwd:serverRoot,env:{...env,...extra},stdio:["ignore","ignore","inherit"]});children.push(child);return child;
}
async function stop(child){if(child&&child.exitCode===null&&child.signalCode===null){const ended=once(child,"exit");child.kill("SIGKILL");await ended;}}
async function ready(base){for(let i=0;i<100;i++){try{if((await fetch(base+"/health/ready")).ok)return;}catch{}await sleep(100);}throw new Error("API startup timeout");}
const token=id=>jwt.sign({id,token_type:"access",session_version:0},secret,{subject:id,audience:process.env.JWT_AUDIENCE??"nushub-web",issuer:process.env.JWT_ISSUER??"nushub-api",expiresIn:"1h"});
const headers=id=>({Authorization:"Bearer "+token(id),"Content-Type":"application/json","Idempotency-Key":randomUUID()});
const percentile=(values,p)=>{const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.max(0,Math.ceil(sorted.length*p)-1)]??null;};
const sockets=[];
const reports=[];
let worker;
async function main(){
try{
  for(let i=0;i<2;i++)launch("database/communityBrowserServer.ts",{PORT:String(5521+i)});
  await Promise.all(bases.map(ready));
  for(const user of users)await pool.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'fixture')",[user,user,user+"@example.test"]);
  for(let i=0;i<100;i+=2){
    const response=await fetch(bases[0]+"/api/conversations/direct/"+users[i+1],{method:"POST",headers:headers(users[i])});
    assert.equal(response.status,200);conversations.push((await response.json()).conversation.id);
  }
  await pool.query("INSERT INTO posts(user_id,title,content,topic) SELECT $1,'Benchmark post '||n,'Synthetic fixture','General' FROM generate_series(1,250) n",[users[0]]);
  for(const conversation of conversations)await pool.query("INSERT INTO messages(conversation_id,sender_id,body) SELECT $1,$2,'History '||n FROM generate_series(1,250) n",[conversation,users[conversations.indexOf(conversation)*2]]);
  await pool.query("UPDATE message_outbox SET published_at=NOW() WHERE message_id IN (SELECT id FROM messages WHERE conversation_id=ANY($1::uuid[]))",[conversations]);
  if(process.env.K6_BINARY){
    const temporary=await mkdtemp(join(tmpdir(),"nushub-k6-"));
    const fixtures=join(temporary,"fixtures.json");
    try{
      await writeFile(fixtures,JSON.stringify(users.map((id,index)=>({token:token(id),conversationId:conversations[Math.floor(index/2)]}))));
      const results=[];
      for(const count of [10,50,100])for(let run=0;run<3;run++){
        const output=join(temporary,"summary.json");
        const processHandle=spawn(process.env.K6_BINARY,["run","--quiet","--summary-export",output,"scripts/http-load.k6.js"],{cwd:fileURLToPath(new URL("../",import.meta.url)),env:{...process.env,K6_NO_USAGE_REPORT:"true",FIXTURES_FILE:fixtures,VUS:String(count),DURATION:"5s",BASE_URL:bases[0]},stdio:"inherit"});
        const [code]=await once(processHandle,"exit");
        const metrics=JSON.parse(await readFile(output,"utf8")).metrics;
        results.push({users:count,repetition:run+1,exitCode:code,requests:metrics.http_reqs.count,p95:metrics.http_req_duration["p(95)"],failedRate:metrics.http_req_failed.value});
      }
      await writeFile(new URL("../docs/k6-load-report.json",import.meta.url),JSON.stringify({version:"k6 1.2.3",duration:"5s",dataset:{users:100,conversations:50,messages:12500,posts:250},results},null,2)+"\n");
    }finally{await rm(temporary,{recursive:true,force:true});}
    if(process.env.K6_ONLY==="true")return;
  }
  worker=launch("messageWorker.ts",{WORKER_METRICS_PORT:"5523"});
  for(let i=0;i<100;i++){
    const socket=io(bases[i%2],{auth:{token:token(users[i])},transports:["websocket"],reconnection:false,autoConnect:false});
    sockets.push(socket);const connected=once(socket,"connect");socket.connect();await Promise.race([connected,sleep(5000,undefined,{ref:false}).then(()=>{throw new Error("Socket timeout");})]);
  }
  const data=new Map();
  sockets.forEach((socket,index)=>socket.on("message:new",message=>{
    if(index%2===1&&message.body?.startsWith("bench:")){
      const entry=data.get(message.body);
      if(entry){entry.received++;entry.lag??=performance.now()-entry.start;}
    }
  }));
  async function run(count,seconds,measure){
    const samples={feed:[],history:[],send:[]};
    let errors=0,rejected=0,total=0;
    const sent=[];
    const deadline=performance.now()+seconds*1000;
    await Promise.all(Array.from({length:count},(_,index)=>(async()=>{
      let iteration=0;
      while(performance.now()<deadline){
        const type=iteration++%10===9&&index%2===0?"send":iteration%2===0?"feed":"history";
        const body="bench:"+randomUUID();
        const start=performance.now();
        if(type==="send"){data.set(body,{start,received:0});sent.push(body);}
        const url=type==="feed"?"/api/posts":"/api/conversations/"+conversations[Math.floor(index/2)]+"/messages";
        try{
          const response=await fetch(bases[index%2]+url,{method:type==="send"?"POST":"GET",headers:headers(users[index]),body:type==="send"?JSON.stringify({body}):undefined,signal:AbortSignal.timeout(8000)});
          await response.text();total++;
          if(response.status===429||response.status===503)rejected++;
          else if(!response.ok)errors++;
          else samples[type].push(performance.now()-start);
        }catch{errors++;total++;}
        await sleep(50);
      }
    })()));
    const deliveryDeadline=Date.now()+10000;
    while(sent.some(id=>data.get(id).received===0)&&Date.now()<deliveryDeadline)await sleep(100);
    const entries=sent.map(id=>data.get(id));
    const report={users:count,seconds,total,errors,rejected,unexpectedErrorRate:errors/total,feedP95:percentile(samples.feed,.95),historyP95:percentile(samples.history,.95),sendP95:percentile(samples.send,.95),deliveryP95:percentile(entries.map(e=>e.lag).filter(Number.isFinite),.95),sent:entries.length,missing:entries.filter(e=>!e.received).length,duplicateEvents:entries.reduce((sum,e)=>sum+Math.max(0,e.received-1),0)};
    for(const id of sent)data.delete(id);
    if(measure){reports.push(report);console.log(JSON.stringify(report));}
  }
  await run(10,2,false);
  for(const count of [10,50,100])for(let repetition=0;repetition<3;repetition++)await run(count,3,true);
  await stop(worker);worker=undefined;
  const body="bench:recovery-"+randomUUID();
  const sentAt=performance.now();data.set(body,{start:sentAt,received:0});
  const response=await fetch(bases[0]+"/api/conversations/"+conversations[0]+"/messages",{method:"POST",headers:headers(users[0]),body:JSON.stringify({body})});
  assert.equal(response.status,201);
  assert.equal(data.get(body).received,0);
  const restored=performance.now();worker=launch("messageWorker.ts",{WORKER_METRICS_PORT:"5523"});
  while(!data.get(body).received&&performance.now()-restored<10000)await sleep(100);
  assert.ok(data.get(body).received);
  const recoveryMs=performance.now()-restored;
  for(let retries=0;retries<30;retries++){try{if((await fetch("http://127.0.0.1:5523/internal/metrics",{headers:{Authorization:"Bearer "+metricsToken}})).ok)break;}catch{} await sleep(100);}
  const metrics=await Promise.all([...bases,"http://127.0.0.1:5523"].map(async base=>(await fetch(base+"/internal/metrics",{headers:{Authorization:"Bearer "+metricsToken}})).json()));
  const report={version:1,platform:platform(),release:release(),cpu:cpus()[0]?.model,logicalCpus:cpus().length,memoryGiB:totalmem()/1024**3,node:process.version,dataset:{users:100,conversations:50,messages:12500,posts:250},warmupSeconds:2,requestMix:"alternating feed/history, every tenth iteration sends for even-index users; closed loop with 50 ms think time",reports,recoveryMs,metrics};
  await writeFile(new URL("../docs/local-load-report.json",import.meta.url),JSON.stringify(report,null,2)+"\n");
  console.log("Recovery ms:",recoveryMs);
}finally{
  for(const socket of sockets)socket.disconnect();
  await Promise.all(children.map(stop));
  await pool.query("DELETE FROM conversations WHERE id=ANY($1::uuid[])",[conversations]);
  await pool.query("DELETE FROM posts WHERE user_id=ANY($1::uuid[])",[users]);
  await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])",[users]);
  await pool.end();
}

}
await main();
