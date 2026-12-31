import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const { Pool } = createRequire(new URL("../server/package.json", import.meta.url))("pg");
const docker = process.env.DOCKER_BIN || "docker";
const container = "nushub-community-integration-postgres-1";
const source = "nushub_integration_test";
const restored = "nushub_restore_" + randomUUID().replaceAll("-", "");
const config = { host:"127.0.0.1",port:55433,user:"nushub_test",password:"local_fixture_only" };
const pool = new Pool({...config,database:source});
const user = randomUUID();
const directory = await mkdtemp(join(tmpdir(),"nushub-backup-"));
let recovery, child;
function run(...args) {
  return execFileSync(docker,["exec",container,...args],{encoding:"utf8",timeout:120000});
}
try {
  const fixture = await pool.query("SELECT current_database() AS name");
  assert.equal(fixture.rows[0].name,source);
  await pool.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'synthetic fixture')",[user,user,user+"@example.test"]);
  const dump = execFileSync(docker,["exec",container,"pg_dump","-U",config.user,"-Fc",source],{timeout:120000,maxBuffer:128*1024*1024});
  assert.ok(dump.length>0);
  const archive=join(directory,"fixture.dump");
  const sha256=value=>createHash("sha256").update(value).digest("hex");
  const checksum=sha256(dump);
  await writeFile(archive,dump,{mode:0o600});
  const verified=await readFile(archive);
  assert.equal(sha256(verified),checksum,"Backup archive integrity mismatch");
  const corrupted=Buffer.from(verified);corrupted[0]^=1;
  assert.notEqual(sha256(corrupted),checksum,"Corrupted archive should fail integrity validation");
  const start = performance.now();
  run("createdb","-U",config.user,restored);
  execFileSync(docker,["exec","-i",container,"pg_restore","-U",config.user,"--exit-on-error","-d",restored],{input:verified,timeout:120000});
  recovery = new Pool({...config,database:restored});
  assert.equal((await recovery.query("SELECT username FROM users WHERE id=$1",[user])).rows[0].username,user);
  const original=(await pool.query("SELECT version,checksum FROM schema_migrations ORDER BY version")).rows;
  const recovered=(await recovery.query("SELECT version,checksum FROM schema_migrations ORDER BY version")).rows;
  assert.deepEqual(recovered,original);
  assert.ok(recovered.length>=20);
  assert.equal((await recovery.query("SELECT extname FROM pg_extension WHERE extname='vector'")).rowCount,1);
  const base="http://127.0.0.1:5565";
  const secret=randomUUID()+randomUUID();
  const env={...process.env,NODE_ENV:"test",DATABASE_URL:"postgresql://nushub_test:local_fixture_only@127.0.0.1:55433/"+restored,JWT_SECRET:secret,CLIENT_URL:base,PORT:"5565",REDIS_URL:"",AI_ENABLED:"false",GEMINI_API_KEY:"",OTEL_METRICS_URL:"",OTEL_TRACES_URL:"",GOOGLE_CLIENT_ID:"",RECOVERY_MAIL_URL:"",RECOVERY_MAIL_TOKEN:"",R2_ACCOUNT_ID:"",R2_ACCESS_KEY_ID:"",R2_SECRET_ACCESS_KEY:"",R2_BUCKET_NAME:"",R2_PUBLIC_BASE_URL:"",R2_TEST_ENDPOINT:"",ACCOUNT_FILE_CLEANUP_ENABLED:"false"};
  child=spawn(process.execPath,["dist/index.js"],{cwd:fileURLToPath(new URL("../server/",import.meta.url)),env,stdio:"inherit"});
  let ready=false;
  for(let i=0;i<300;i++){try{if((await fetch(base+"/health/ready")).ok){ready=true;break;}}catch{}await delay(100);}
  assert.ok(ready,"Restored application did not become ready");
  const jwt=createRequire(new URL("../server/package.json",import.meta.url))("jsonwebtoken");
  const token=jwt.sign({id:user,token_type:"access",session_version:0},secret,{subject:user,issuer:"nushub-api",audience:"nushub-web",expiresIn:"1h"});
  assert.equal((await fetch(base+"/api/privacy/blocks",{headers:{Authorization:"Bearer "+token}})).status,200);
  const report={restoredApplicationReady:true,authenticatedAccessRestored:true,backupBytes:dump.length,archiveSha256:checksum,integrityVerified:true,corruptionDetected:true,recoveryTimeMs:performance.now()-start,recoveredMigrations:recovered.length,syntheticRecordRecovered:true,pgvectorRecovered:true};
  console.log(JSON.stringify(report,null,2));
  if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(report,null,2)+"\n");
} finally {
  if(child&&child.exitCode===null&&child.signalCode===null){const ended=once(child,"exit");child.kill("SIGKILL");await ended;}
  await recovery?.end();
  try{run("dropdb","-U",config.user,"--if-exists",restored);}finally{await pool.query("DELETE FROM users WHERE id=$1",[user]);await pool.end();await rm(directory,{recursive:true,force:true});}
}
