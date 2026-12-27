import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import request from "supertest";

async function main(){
  const db=new URL(process.env.DATABASE_URL??"");
  assert.equal(db.pathname,"/nushub_integration_test");assert.ok(["localhost","127.0.0.1"].includes(db.hostname));
  process.env.REGISTRATION_MODE="invite_only";
  const {pool}=await import("../db");
  const {runMigrations}=await import("./migrate");
  const {createApp}=await import("../app");
  const {issuePilotInvite}=await import("../auth/pilotInvites");
  const {createAccessToken}=await import("../auth/tokens");
  const emails=Array.from({length:2},()=>randomUUID()+"@example.test");
  const username="pilot"+randomUUID().slice(0,8);
  const app=createApp();
  const register=(email:string,inviteToken?:string)=>request(app).post("/api/auth/register").set("Idempotency-Key",randomUUID()).send({email,username,password:"fixture password 123",inviteToken});
  try{
    await runMigrations();
    await register(emails[0]).expect(403);
    await request(app).get("/api/posts").expect(401);
    await request(app).get("/api/groups").expect(401);
    const existing=(await pool.query("INSERT INTO users(username,email,password_hash) VALUES($1,$2,'fixture') RETURNING id",["existing"+randomUUID().slice(0,8),emails[1]])).rows[0].id;
    await request(app).get("/api/privacy/blocks").set("Authorization","Bearer "+createAccessToken(existing)).expect(401);
    const token=await issuePilotInvite(emails[0]);
    await register(emails[1],token).expect(403);
    const results=await Promise.all([register(emails[0],token),register(emails[0],token)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,403]);
    const account=await pool.query("SELECT pilot_admitted_at FROM users WHERE email=$1",[emails[0]]);
    assert.equal(account.rowCount,1);assert.ok(account.rows[0].pilot_admitted_at);
    await request(app).get("/api/privacy/blocks").set("Authorization","Bearer "+results.find(r=>r.status===200)!.body.token).expect(200);
    await request(app).get("/api/posts").set("Authorization","Bearer "+results.find(r=>r.status===200)!.body.token).expect(200);
    const expired=await issuePilotInvite(emails[1]);
    await pool.query("UPDATE pilot_invites SET expires_at=NOW()-interval '1 second' WHERE email=$1",[emails[1]]);
    await register(emails[1],expired).expect(403);
    console.log("Pilot invitation integration passed: missing, wrong email, concurrent one-time redemption and expiry");
  }finally{
    await pool.query("DELETE FROM users WHERE email=ANY($1::text[])",[emails]);
    await pool.query("DELETE FROM pilot_invites WHERE email=ANY($1::text[])",[emails]);
    await pool.end();
  }
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
