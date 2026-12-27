import assert from "node:assert/strict";
import http from "node:http";
import {createRequire} from "node:module";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {fileURLToPath} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";

const require=createRequire(new URL("../server/package.json",import.meta.url));
const {Pool}=require("pg");
const database="postgresql://nushub_test:local_fixture_only@127.0.0.1:55433/nushub_integration_test";
const pool=new Pool({connectionString:database});
const origin="http://127.0.0.1:5531";
const email=randomUUID()+"@example.test";
const invite=randomBytes(32).toString("base64url");
let accountId;
const messages=[];
const mailToken=randomBytes(32).toString("hex");
const mail=http.createServer(async(req,res)=>{
  if(req.method!=="POST"||req.headers.authorization!=="Bearer "+mailToken){res.writeHead(403).end();return;}
  let body="";for await(const chunk of req)body+=chunk;
  messages.push(JSON.parse(body));
  res.writeHead(202).end();
});
mail.listen(0,"127.0.0.1");await once(mail,"listening");
const mailAddress=mail.address();
const env={...process.env,NODE_ENV:"test",DATABASE_URL:database,JWT_SECRET:randomBytes(32).toString("hex"),CLIENT_URL:origin,PORT:"5531",
  REDIS_URL:"redis://127.0.0.1:56379",REGISTRATION_MODE:"invite_only",AI_ENABLED:"false",GEMINI_API_KEY:"",OTEL_METRICS_URL:"",
  RECOVERY_MAIL_URL:"http://127.0.0.1:"+mailAddress.port+"/send",RECOVERY_MAIL_TOKEN:mailToken,ACCOUNT_FILE_CLEANUP_ENABLED:"false",
  R2_ACCOUNT_ID:"",R2_ACCESS_KEY_ID:"",R2_SECRET_ACCESS_KEY:"",R2_BUCKET_NAME:"",R2_PUBLIC_BASE_URL:""};
const child=spawn(process.execPath,["dist/index.js"],{cwd:fileURLToPath(new URL("../server/",import.meta.url)),env,stdio:"inherit"});
async function ready(){for(let i=0;i<100;i++){try{if((await fetch(origin+"/health/ready")).ok)return;}catch{}await sleep(100);}throw new Error("Deployment unavailable");}
async function request(path,method="GET",body,token){
  return fetch(origin+path,{method,headers:{"Content-Type":"application/json","Idempotency-Key":randomUUID(),...(token?{Authorization:"Bearer "+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
}
try{
  await ready();
  assert.equal((await request("/api/posts")).status,401);
  await pool.query("INSERT INTO pilot_invites(token_hash,email,expires_at) VALUES($1,$2,NOW()+interval '1 hour')",[createHash("sha256").update(invite).digest("hex"),email]);
  const register=await request("/api/auth/register","POST",{username:"pilot_"+randomUUID().slice(0,8),email,password:"local fixture password",inviteToken:invite});
  assert.equal(register.status,200);
  const registered=await register.json();accountId=registered.user.id;
  assert.equal((await request("/api/posts","GET",undefined,registered.token)).status,200);
  assert.equal((await request("/api/auth/forgot-password","POST",{email})).status,202);
  assert.equal(messages.length,1);
  assert.equal(messages[0].to,email);
  const link=new URL(messages[0].text.split(" ").at(-1));
  assert.equal(link.origin,origin);assert.equal(link.pathname,"/reset-password");
  const token=new URLSearchParams(link.hash.slice(1)).get("token");
  assert.ok(token);
  assert.equal((await request("/api/auth/reset-password","POST",{token,password:"local replacement password"})).status,204);
  assert.equal((await request("/api/posts","GET",undefined,registered.token)).status,401);
  const login=await request("/api/auth/login","POST",{email,password:"local replacement password"});
  assert.equal(login.status,200);
  const fresh=(await login.json()).token;
  assert.equal((await request("/api/privacy/account","DELETE",{password:"local replacement password",confirmation:"DELETE"},fresh)).status,204);
  assert.equal((await request("/api/posts","GET",undefined,fresh)).status,401);
  console.log("Compiled deployment rehearsal passed: readiness, invite, private feed, HTTP mail relay, reset, session revocation and deletion");
}finally{
  if(child.exitCode===null&&child.signalCode===null){const ended=once(child,"exit");child.kill();await ended;}
  mail.close();
  if(accountId)await pool.query("DELETE FROM users WHERE id=$1",[accountId]);
  await pool.query("DELETE FROM pilot_invites WHERE email=$1",[email]);
  await pool.end();
}
