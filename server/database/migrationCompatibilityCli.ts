import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp,rm,writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";

async function main(){
  const target=new URL(process.env.DATABASE_URL??"");
  assert.equal(target.hostname,"127.0.0.1");assert.equal(target.pathname,"/nushub_integration_test");
  const {loadMigrations,runMigrations}=await import("./migrate");
  const {pool:defaultPool}=await import("../db");
  const database="nushub_migration_"+randomUUID().replaceAll("-","");
  const base=new Pool({connectionString:target.toString()});
  const directory=await mkdtemp(join(tmpdir(),"nushub-migration-"));
  const full=await mkdtemp(join(tmpdir(),"nushub-migration-"));
  let fixture:Pool|undefined;
  try{
    await base.query(`CREATE DATABASE ${database}`);
    target.pathname="/"+database;fixture=new Pool({connectionString:target.toString()});
    const migrations=await loadMigrations();
    for(const migration of migrations){
      await writeFile(join(full,migration.filename),migration.sql);
      if(migration.version<=12)await writeFile(join(directory,migration.filename),migration.sql);
    }
    await runMigrations(fixture,directory);
    const user=randomUUID(),conversation=randomUUID();
    await fixture.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'fixture')",[user,user,user+"@example.test"]);
    await fixture.query("INSERT INTO conversations(id,type,direct_key) VALUES($1,'direct',$2)",[conversation,user]);
    await fixture.query("INSERT INTO messages(conversation_id,sender_id,body) SELECT $1,$2,'legacy '||n FROM generate_series(1,5)n",[conversation,user]);
    const before=(await fixture.query("SELECT id,body FROM messages WHERE conversation_id=$1 ORDER BY created_at,id",[conversation])).rows;
    await Promise.all([runMigrations(fixture,full),runMigrations(fixture,full),runMigrations(fixture,full)]);
    const after=(await fixture.query("SELECT id,body,sequence::int AS sequence FROM messages WHERE conversation_id=$1 ORDER BY sequence",[conversation])).rows;
    assert.deepEqual(after.map(({id,body})=>({id,body})),before);
    assert.deepEqual(after.map(row=>row.sequence),[1,2,3,4,5]);
    assert.equal((await fixture.query("SELECT count(*)::int AS n FROM schema_migrations")).rows[0].n,migrations.length);
    await assert.rejects(runMigrations(fixture,directory),/not present in this release/);
    const last=migrations.at(-1)!;
    await writeFile(join(full,last.filename),last.sql+"\n-- intentional drift");
    await assert.rejects(runMigrations(fixture,full),/changed after it was applied/);
    await writeFile(join(full,last.filename),last.sql);
    const next=String(migrations.length+1).padStart(3,"0")+"_fixture_failure.sql";
    await writeFile(join(full,next),"CREATE TABLE migration_failure_fixture(id int); SELECT 1/0;");
    await assert.rejects(runMigrations(fixture,full),/Failed to apply migration/);
    assert.equal((await fixture.query("SELECT to_regclass('migration_failure_fixture') AS table_name")).rows[0].table_name,null);
    assert.equal((await fixture.query("SELECT count(*)::int AS n FROM schema_migrations")).rows[0].n,migrations.length);
    await writeFile(join(full,next),"CREATE TABLE migration_failure_fixture(id int);");
    await runMigrations(fixture,full);
    assert.equal((await fixture.query("SELECT to_regclass('migration_failure_fixture') AS table_name")).rows[0].table_name,"migration_failure_fixture");
    console.log(JSON.stringify({legacyVersion:12,currentVersion:migrations.length,legacyMessagesPreserved:5,concurrentMigrators:3,olderReleaseRefused:true,checksumDriftRefused:true,failedDdlRolledBack:true,retrySucceeded:true},null,2));
  }finally{
    await fixture?.end();await defaultPool.end();
    await base.query(`DROP DATABASE IF EXISTS ${database}`);await base.end();
    await rm(directory,{recursive:true,force:true});await rm(full,{recursive:true,force:true});
  }
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
