import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(new URL("../server/package.json",import.meta.url));
const {S3Client,CreateBucketCommand,DeleteBucketCommand,ListObjectsV2Command,DeleteObjectCommand}=require("@aws-sdk/client-s3");
const {Pool}=require("pg");
const database="postgresql://nushub_test:local_fixture_only@127.0.0.1:55433/nushub_integration_test";
const pool=new Pool({connectionString:database});
const endpoint="http://127.0.0.1:5563";
const base="http://127.0.0.1:5564";
const bucket="fixture-"+randomUUID();
const accessKeyId="local-fixture-access",secretAccessKey="local-fixture-secret-only";
const s3=new S3Client({endpoint,forcePathStyle:true,region:"auto",credentials:{accessKeyId,secretAccessKey}});
let child,conversation;
const accounts=[];
async function call(path,method="GET",body,token){
 const response=await fetch(base+path,{method,headers:{"Content-Type":"application/json","Idempotency-Key":randomUUID(),...(token?{Authorization:"Bearer "+token}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 return {status:response.status,data:await response.json().catch(()=>null)};
}
function expect(result,status){assert.equal(result.status,status,JSON.stringify(result.data));return result.data;}
let created=false;
try{
 for(let i=0;i<30;i++){
  try{await s3.send(new CreateBucketCommand({Bucket:bucket}));created=true;break;}catch{await delay(1000);}
 }
 assert.ok(created,"Local S3 fixture unavailable");
 const env={...process.env,NODE_ENV:"test",DATABASE_URL:database,JWT_SECRET:randomUUID()+randomUUID(),CLIENT_URL:base,PORT:"5564",REDIS_URL:"",AI_ENABLED:"false",GOOGLE_CLIENT_ID:"",RECOVERY_MAIL_URL:"",RECOVERY_MAIL_TOKEN:"",R2_ACCOUNT_ID:"fixture",R2_ACCESS_KEY_ID:accessKeyId,R2_SECRET_ACCESS_KEY:secretAccessKey,R2_BUCKET_NAME:bucket,R2_TEST_ENDPOINT:endpoint,R2_PUBLIC_BASE_URL:"",ACCOUNT_FILE_CLEANUP_ENABLED:"true"};
 child=spawn(process.execPath,["dist/index.js"],{cwd:fileURLToPath(new URL("../server/",import.meta.url)),env,stdio:"inherit"});
 for(let i=0;i<300;i++){try{if((await call("/health/ready")).status===200)break;}catch{}await delay(100);}
 for(let i=0;i<3;i++){
  const username="storage_"+randomUUID().slice(0,8),password="local fixture password";
  const account=expect(await call("/api/auth/register","POST",{username,email:username+"@example.test",password}),200);
  accounts.push({...account,password});
 }
 const [owner,recipient,outsider]=accounts;
 conversation=expect(await call("/api/conversations/direct/"+recipient.user.id,"POST",undefined,owner.token),200).conversation.id;
 const path="/api/conversations/"+conversation;
 const bytes="fixture attachment";
 const metadata={original_name:"fixture.txt",mime_type:"text/plain",file_size:Buffer.byteLength(bytes)};
 expect(await call(path+"/attachments/presign","POST",{files:[metadata]},outsider.token),404);
 expect(await call(path+"/attachments/presign","POST",{files:[{...metadata,file_size:-1}]},owner.token),400);
 const upload=expect(await call(path+"/attachments/presign","POST",{files:[metadata]},owner.token),200).uploads[0];
 assert.equal(upload.file_url,"");
 let uploaded;
 for(let attempt=0;attempt<30;attempt++){
  uploaded=await fetch(upload.upload_url,{method:"PUT",headers:{"Content-Type":metadata.mime_type},body:bytes});
  if(uploaded.ok || uploaded.status<500)break;
  await uploaded.arrayBuffer();
  await delay(1000);
 }
 assert.ok(uploaded.ok, "Signed upload failed with HTTP "+uploaded.status);
 const message=expect(await call(path+"/messages","POST",{body:"fixture",attachments:[{...metadata,storage_key:upload.storage_key,file_url:"https://example.test/ignored"}]},owner.token),201);
 const read=expect(await call(path+"/messages/"+message.id,"GET",undefined,recipient.token),200);
 const signed=read.attachments[0].file_url;
 assert.equal(new URL(signed).origin,endpoint);
 assert.equal(new URL(signed).searchParams.get("X-Amz-Expires"),"300");
 assert.equal(await(await fetch(signed)).text(),bytes);
 expect(await call(path+"/messages/"+message.id,"GET",undefined,outsider.token),404);
 const unsigned=new URL(signed);unsigned.search="";
 assert.ok([401,403].includes((await fetch(unsigned)).status));
 expect(await call("/api/privacy/account","DELETE",{password:owner.password,confirmation:"DELETE"},owner.token),204);
 for(let i=0;i<100;i++){if((await fetch(signed)).status===404)break;await delay(100);}
 assert.equal((await fetch(signed)).status,404);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM message_attachments WHERE message_id=$1",[message.id])).rows[0].n,0);
 assert.equal((await pool.query("SELECT 1 FROM account_file_cleanup WHERE storage_key=$1",[upload.storage_key])).rowCount,0);
 console.log("Real signed S3 PUT/GET, private authorization, URL tampering rejection, account deletion and physical cleanup passed");
}finally{
 if(child&&child.exitCode===null&&child.signalCode===null){const ended=once(child,"exit");child.kill("SIGKILL");await ended;}
 if(conversation)await pool.query("DELETE FROM conversations WHERE id=$1",[conversation]);
 for(const account of accounts)await pool.query("DELETE FROM users WHERE id=$1",[account.user.id]);
 await pool.end();
 if(created){
  const objects=await s3.send(new ListObjectsV2Command({Bucket:bucket}));
  for(const object of objects.Contents??[])await s3.send(new DeleteObjectCommand({Bucket:bucket,Key:object.Key}));
  await s3.send(new DeleteBucketCommand({Bucket:bucket}));
 }
 s3.destroy();
}
