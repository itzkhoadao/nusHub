import assert from "node:assert/strict";
import { randomUUID, generateKeyPairSync } from "node:crypto";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import request from "supertest";

async function main() {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(target.pathname,"/nushub_integration_test");
  assert.ok(["127.0.0.1","localhost"].includes(target.hostname));
  const { pool } = await import("../db");
  const { runMigrations } = await import("./migrate");
  const { createApp } = await import("../app");
  const { privateKey, publicKey } = generateKeyPairSync("rsa",{modulusLength:2048});
  const wrong = generateKeyPairSync("rsa",{modulusLength:2048});
  const audience = "local-google-signature-fixture";
  const issuer = "https://accounts.google.com";
  const identity = randomUUID();
  const email=identity+"@example.test";
  const client = new OAuth2Client();
  const certificates = { fixture: publicKey.export({type:"spki",format:"pem"}).toString() };
  const app = createApp({verifyGoogleIdentity: async credential => (await client.verifySignedJwtWithCertsAsync(credential,certificates,audience,[issuer])).getPayload()});
  function credential(options:{subject?:string;email?:string;verified?:boolean;age?:number;audience?:string;badSignature?:boolean}={}) {
    const now=Math.floor(Date.now()/1000);
    return jwt.sign({email:options.email??email,email_verified:options.verified??true,iat:now-(options.age??0),name:"Synthetic student",exp:now+3600},options.badSignature?wrong.privateKey:privateKey,{algorithm:"RS256",keyid:"fixture",subject:options.subject??identity,audience:options.audience??audience,issuer});
  }
  const google = (value:string)=>request(app).post("/api/auth/google").set("Idempotency-Key",randomUUID()).send({credential:value});
  await runMigrations();
  try {
    await google(credential({badSignature:true})).expect(401);
    await google(credential({audience:"different-audience"})).expect(401);
    await google(credential({verified:false})).expect(401);
    const replayKey=randomUUID();
    const loginCredential=credential();
    const first=await request(app).post("/api/auth/google").set("Idempotency-Key",replayKey).send({credential:loginCredential}).expect(200);
    assert.match(first.headers["cache-control"],/no-store/);
    assert.equal((await pool.query("SELECT 1 FROM idempotency_keys WHERE idempotency_key=$1",[replayKey])).rowCount,0);
    const again=await google(credential()).expect(200);
    assert.equal(again.body.user.id,first.body.user.id);
    await google(credential({subject:randomUUID()})).expect(401);
    const remove=(value:string)=>request(app).delete("/api/privacy/account").set("Idempotency-Key",randomUUID()).set("Authorization","Bearer "+first.body.token).send({confirmation:"DELETE",googleCredential:value});
    await remove(credential({subject:randomUUID()})).expect(403);
    await remove(credential({age:301})).expect(403);
    await remove(credential({age:-60})).expect(403);
    await remove(credential({verified:false})).expect(403);
    await remove(credential()).expect(204);
    await request(app).get("/api/privacy/blocks").set("Authorization","Bearer "+first.body.token).expect(401);
    assert.equal((await pool.query("SELECT 1 FROM users WHERE google_id=$1",[identity])).rowCount,0);
    console.log("Local RSA-signed Google-shaped identity lifecycle passed: signature, audience, verified email, subject collision, freshness and revocation");
  } finally {
    await pool.query("DELETE FROM users WHERE google_id=$1 OR email=$2",[identity,email]);
    await pool.end();
  }
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
