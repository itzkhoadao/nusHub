import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "redis";
import request from "supertest";
import { AiAdmissionError, RedisAiAdmission } from "../ai/conversation/AiAdmission";
import { AiConcurrencyLimitError } from "../ai/conversation/AiRequestCoordinator";

async function main() {
  // This command uses the isolated Redis container only.
  const first = createClient({url:"redis://127.0.0.1:56379", disableOfflineQueue:true});
  const second = first.duplicate();
  first.on("error", () => undefined);
  second.on("error", () => undefined);
  await Promise.all([first.connect(), second.connect()]);
  const options = { perUser:1, global:2, burst:3, refillPerSecond:0.01, leaseMs:1200 };
  const prefix = "fixture:{"+randomUUID()+"}";
  const a = new RedisAiAdmission(first, options, prefix);
  const b = new RedisAiAdmission(second, options, prefix);
  try {
    const held = await a.acquire("one");
    await assert.rejects(b.acquire("one"), AiConcurrencyLimitError);
    const other = await b.acquire("two");
    const start = performance.now();
    const overload = await Promise.allSettled([a.acquire("three"),b.acquire("four")]);
    for (const result of overload) {
      assert.equal(result.status,"rejected");
      if (result.status === "rejected") assert.equal(result.reason.code,"AI_OVERLOADED");
    }
    console.log("Double-capacity rejection latency (ms)", Math.round(performance.now()-start));
    await delay(1500);
    await assert.rejects(b.acquire("one"), AiConcurrencyLimitError);
    await held.release();
    await other.release();
    const next = await b.acquire("one");
    await next.release();
    const last = await a.acquire("one");
    await last.release();
    await assert.rejects(b.acquire("one"), (error:unknown)=>error instanceof AiAdmissionError && error.code==="AI_RATE_LIMITED" && error.retryAfter>0);

    await verifyHttp(a, b);
    await verifyCrash(b, prefix);
    const lost = await a.acquire("crash");
    first.destroy();
    await assert.rejects(a.acquire("offline"), (error:unknown)=>error instanceof AiAdmissionError && error.code==="AI_COORDINATION_UNAVAILABLE");
    await delay(1500);
    assert.ok(lost.signal.aborted);
    const replacement = await b.acquire("crash");
    await lost.release();
    await assert.rejects(b.acquire("crash"), AiConcurrencyLimitError);
    await replacement.release();
    console.log("Redis admission passed across independent clients: shared burst, concurrency, overload, renewal, coordination failure, expiry and recovery");
  } finally {
    if (first.isOpen) first.destroy();
    if (second.isOpen) second.destroy();
  }
}


async function verifyCrash(admission: RedisAiAdmission, prefix: string) {
  const child = spawn(process.execPath, ["--import","tsx","database/aiAdmissionCrashFixture.ts",prefix], {stdio:["ignore","pipe","inherit"]});
  try {
    await Promise.race([
      once(child.stdout, "data"),
      once(child,"exit").then(()=>{throw new Error("Crash fixture exited before acquisition");}),
      delay(10000, undefined, {ref:false}).then(()=>{throw new Error("Crash fixture startup timed out");}),
    ]);
    await assert.rejects(admission.acquire("killed-replica"), AiConcurrencyLimitError);
    child.kill("SIGKILL");
    await once(child,"exit");
    await delay(1500);
    const replacement=await admission.acquire("killed-replica");
    await replacement.release();
    console.log("Real process termination recovered the distributed lease");
  } finally {
    if(child.exitCode===null && child.signalCode===null) child.kill("SIGKILL");
  }
}
async function verifyHttp(a: RedisAiAdmission, b: RedisAiAdmission) {
  const database = new URL(process.env.DATABASE_URL ?? "");
  if (database.pathname !== "/nushub_integration_test" || !["localhost","127.0.0.1"].includes(database.hostname)) throw new Error("Isolated fixture required");
  const { pool } = await import("../db");
  const { runMigrations } = await import("./migrate");
  const { createApp } = await import("../app");
  const { createAiRouter } = await import("../routes/ai");
  const { aiConfig } = await import("../ai/config/aiConfig");
  const { createAccessToken } = await import("../auth/tokens");
  const { PostgresAiConversationStore } = await import("../ai/conversation/PostgresAiConversationStore");
  const { AiProviderError } = await import("../ai/domain/errors");
  const ids = Array.from({length: 6}, () => randomUUID());
  const store = new PostgresAiConversationStore();
  let calls = 0;
  let resume!: () => void;
  const blocked = new Promise<void>(resolve => { resume = resolve; });
  const makeApp = (admission: RedisAiAdmission) => createApp({ aiRouter: createAiRouter({
    ...aiConfig, enabled:true, requestTimeoutMs: 2000,
  }, {
    admission, store,
    answerModuleQuestion: async question => {
      calls++;
      if (question.originalText === "hold") await blocked;
      if (question.originalText === "limited") throw new AiProviderError("AI_PROVIDER_RATE_LIMITED", "fixture");
      if (question.originalText === "invalid") return {academicYear:null,moduleCode:null,groundedAnswer:{answer:"",status:"not_verified",citations:[],warnings:[]}};
      if (question.originalText === "timeout") await delay(5000, undefined, {signal:question.signal});
      return {academicYear:null,moduleCode:null,groundedAnswer:{answer:"Fixture unavailable",status:"not_verified",citations:[],warnings:[]}};
    },
  }) });
  const apps=[makeApp(a),makeApp(b)];
  try {
    await runMigrations();
    for (const id of ids) await pool.query("INSERT INTO users(id,username,email,password_hash) VALUES($1,$2,$3,'fixture')",[id,id,id+"@example.test"]);
    const conversations = await Promise.all(ids.map(id=>store.createConversation(id)));
    const send = (index:number, content:string, key=randomUUID(), replica=index%2) => request(apps[replica])
      .post("/api/ai/conversations/"+conversations[index].id+"/messages")
      .set("Authorization","Bearer "+createAccessToken(ids[index]))
      .set("Idempotency-Key",key).set("Accept","text/event-stream").send({content});
    const active = [send(0,"hold").then(r=>r),send(1,"hold").then(r=>r)];
    try {
      const until = Date.now()+1500;
      while(calls<2 && Date.now()<until) await delay(10);
      assert.equal(calls,2);
      const rejected = await Promise.all([send(2,"overload"),send(3,"overload")]);
      for(const response of rejected) {
        assert.equal(response.status,503);
        assert.equal(response.headers["retry-after"],"1");
      }
      await request(apps[0]).get("/health/live").expect(200);
      await request(apps[1]).get("/api/groups").expect(200);
    } finally { resume(); await Promise.all(active); }
    const key=randomUUID();
    const failed=await send(2,"limited",key);
    assert.match(failed.text,/AI_PROVIDER_RATE_LIMITED/);
    const before=calls;
    assert.match((await send(2,"limited",key,1)).text,/AI_PROVIDER_RATE_LIMITED/);
    assert.equal(calls,before);
    const usage=await pool.query("SELECT request_count FROM ai_request_usage WHERE user_id=$1",[ids[2]]);
    assert.equal(usage.rows[0].request_count,1);
    assert.match((await send(3,"timeout")).text,/AI_REQUEST_TIMEOUT/);
    assert.match((await send(4,"invalid")).text,/AI_RESPONSE_FAILED/);
    assert.match((await send(4,"recovered")).text,/response.completed/);
    const abandoned=await store.beginExchange({content:"abandoned",conversationId:conversations[5].id,dailyLimit:50,idempotencyKey:randomUUID(),requestId:randomUUID(),processingTimeoutMs:20,userId:ids[5]});
    await delay(50);
    assert.equal((await store.getMessage(abandoned.assistantMessageId,ids[5]))?.delivery_status,"interrupted");
    console.log("HTTP admission passed: two replicas, 2x capacity, health and groups, provider 429, quota replay, timeout and abandoned message recovery");
  } finally {
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])",[ids]);
    await pool.end();
  }
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
