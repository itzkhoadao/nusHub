import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const requireServer = createRequire(new URL("../server/package.json", import.meta.url));
const requireClient = createRequire(new URL("../client/package.json", import.meta.url));
const { Pool } = requireServer("pg");
const jwt = requireServer("jsonwebtoken");
const { io } = requireClient("socket.io-client");
const database = "postgresql://nushub_test:local_fixture_only@127.0.0.1:55433/nushub_integration_test";
const pool = new Pool({ connectionString: database });
const secret = randomBytes(32).toString("hex");
const bases = ["http://127.0.0.1:5561", "http://127.0.0.1:5562"];
const children = [];
const sockets = [];
let account;
const env = {...process.env, NODE_ENV:"test", DATABASE_URL:database, REDIS_URL:"redis://127.0.0.1:56379", JWT_SECRET:secret, CLIENT_URL:bases[0], AI_ENABLED:"false", GOOGLE_CLIENT_ID:"", RECOVERY_MAIL_URL:"", RECOVERY_MAIL_TOKEN:"", R2_ACCOUNT_ID:"", R2_ACCESS_KEY_ID:"", R2_SECRET_ACCESS_KEY:"", R2_BUCKET_NAME:"", R2_PUBLIC_BASE_URL:"", ACCOUNT_FILE_CLEANUP_ENABLED:"false", API_RATE_LIMIT_MAX:"100", AUTH_RATE_LIMIT_MAX:"4"};
async function call(index,path,method="GET",body,token,extra={}) {
  return fetch(bases[index]+path,{method,headers:{"Content-Type":"application/json","Idempotency-Key":randomUUID(),...(token?{Authorization:"Bearer "+token}:{}),...extra},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
}
async function ready(index) {
  for(let i=0;i<300;i++){try{if((await call(index,"/health/ready")).ok)return;}catch{}await delay(100);}
  throw new Error("Fixture API startup deadline");
}
try {
  for(let i=0;i<2;i++) children.push(spawn(process.execPath,["--import","tsx","database/communityBrowserServer.ts"],{cwd:fileURLToPath(new URL("../server/",import.meta.url)),env:{...env,PORT:String(5561+i)},stdio:"inherit"}));
  await Promise.all([ready(0),ready(1)]);
  const id=randomUUID(), password="local-only fixture password";
  const register=await call(0,"/api/auth/register","POST",{username:"lab_"+id.slice(0,8),email:id+"@example.test",password});
  assert.equal(register.status,200);account=await register.json();
  for(let i=0;i<2;i++){
    const socket=io(bases[i],{auth:{token:account.token},transports:["websocket"],autoConnect:false,reconnection:false});
    sockets.push(socket);
    await new Promise((resolve,reject)=>{socket.once("connect",resolve);socket.once("connect_error",reject);socket.connect();});
  }
  assert.equal((await call(1,"/api/privacy/blocks","GET",undefined,account.token)).status,200);
  await pool.query("UPDATE users SET session_version=session_version+1 WHERE id=$1",[account.user.id]);
  // Direct DB change intentionally omits adapter broadcast, exercising reconciliation.
  for(let i=0;i<75&&sockets.some(socket=>socket.connected);i++)await delay(100);
  assert.ok(sockets.every(socket=>!socket.connected));
  assert.equal((await call(0,"/api/privacy/blocks","GET",undefined,account.token)).status,401);
  assert.equal((await call(1,"/api/privacy/blocks","GET",undefined,account.token)).status,401);
  const token=jwt.sign({id:account.user.id,token_type:"access",session_version:1},secret,{subject:account.user.id,issuer:"nushub-api",audience:"nushub-web",expiresIn:"1h"});
  assert.equal((await call(1,"/api/privacy/blocks","GET",undefined,token)).status,200);
  assert.equal((await call(0,"/api/privacy/blocks","GET",undefined,token,{Origin:"https://untrusted.example"})).status,403);
  assert.equal((await call(1,"/api/auth/login","POST",{email:{invalid:true},password:"x"})).status,400);
  for(let i=0;i<2;i++)assert.equal((await call(i,"/api/auth/login","POST",{email:"unknown@example.test",password:"incorrect"})).status,401);
  assert.equal((await call(1,"/api/auth/login","POST",{email:"unknown@example.test",password:"incorrect"})).status,429);
  assert.equal((await call(0,"/api/privacy/account","DELETE",{password,confirmation:"DELETE"},token)).status,204);
  assert.equal((await call(1,"/api/privacy/blocks","GET",undefined,token)).status,401);
  console.log("Two-replica session reconciliation, shared auth limit, CORS, input validation, deletion and revocation passed");
} finally {
  for(const socket of sockets)socket.disconnect();
  for(const child of children)if(child.exitCode===null&&child.signalCode===null){const ended=once(child,"exit");child.kill("SIGKILL");await ended;}
  if(account)await pool.query("DELETE FROM users WHERE id=$1",[account.user.id]);
  await pool.end();
}
