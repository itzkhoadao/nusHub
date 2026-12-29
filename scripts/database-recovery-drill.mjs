import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { Pool } = createRequire(new URL("../server/package.json", import.meta.url))("pg");
const docker = process.env.DOCKER_BIN || "docker";
const container = "nushub-community-integration-postgres-1";
const source = "nushub_integration_test";
const restored = "nushub_restore_" + randomUUID().replaceAll("-", "");
const config = { host:"127.0.0.1",port:55433,user:"nushub_test",password:"local_fixture_only" };
const pool = new Pool({...config,database:source});
const user = randomUUID();
const directory = await mkdtemp(join(tmpdir(),"nushub-backup-"));
let recovery;
function run(...args) {
  return execFileSync(docker,["exec",container,...args],{encoding:"utf8",timeout:120000});
}
try {
  const fixture = await pool.query("SELECT current_database() AS name");
  assert.equal(fixture.rows[0].name,source);
  await pool.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'synthetic fixture')",[user,user,user+"@example.test"]);
  const dump = execFileSync(docker,["exec",container,"pg_dump","-U",config.user,"-Fc",source],{timeout:120000,maxBuffer:128*1024*1024});
  assert.ok(dump.length>0);
  await writeFile(join(directory,"fixture.dump"),dump);
  const start = performance.now();
  run("createdb","-U",config.user,restored);
  execFileSync(docker,["exec","-i",container,"pg_restore","-U",config.user,"--exit-on-error","-d",restored],{input:dump,timeout:120000});
  recovery = new Pool({...config,database:restored});
  assert.equal((await recovery.query("SELECT username FROM users WHERE id=$1",[user])).rows[0].username,user);
  const original=(await pool.query("SELECT version,checksum FROM schema_migrations ORDER BY version")).rows;
  const recovered=(await recovery.query("SELECT version,checksum FROM schema_migrations ORDER BY version")).rows;
  assert.deepEqual(recovered,original);
  assert.ok(recovered.length>=19);
  assert.equal((await recovery.query("SELECT extname FROM pg_extension WHERE extname='vector'")).rowCount,1);
  const report={backupBytes:dump.length,recoveryTimeMs:performance.now()-start,recoveredMigrations:recovered.length,syntheticRecordRecovered:true,pgvectorRecovered:true};
  console.log(JSON.stringify(report,null,2));
  if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(report,null,2)+"\n");
} finally {
  await recovery?.end();
  try{run("dropdb","-U",config.user,"--if-exists",restored);}finally{await pool.query("DELETE FROM users WHERE id=$1",[user]);await pool.end();await rm(directory,{recursive:true,force:true});}
}
