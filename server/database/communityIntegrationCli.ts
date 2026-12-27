import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("Explicit DATABASE_URL required");
  const target = new URL(url);
  if (target.pathname !== "/nushub_integration_test" || !["localhost", "127.0.0.1"].includes(target.hostname)) {
    throw new Error("Integration tests require the isolated local fixture database");
  }
  const { pool } = await import("../db");
  const { runMigrations } = await import("../database/migrate");
  const { createApp } = await import("../app");
  const { createAccessToken } = await import("../auth/tokens");
  const ids: string[] = [];
  let conversationId: string | undefined;
  let groupId: string | undefined;
  let secondGroupId: string | undefined;
  try {
    await runMigrations();
    for (let i = 0; i < 3; i++) {
      const id = randomUUID();
      ids.push(id);
      await pool.query("INSERT INTO users(id,username,email,password_hash) VALUES ($1,$2,$3,'fixture')", [id, id, id + "@example.test"]);
    }
    const app = createApp();
    const auth = (id: string) => ({ Authorization: "Bearer " + createAccessToken(id), "Idempotency-Key": randomUUID() });
    const direct = await request(app).post("/api/conversations/direct/" + ids[1]).set(auth(ids[0])).expect(200);
    conversationId = direct.body.conversation.id;
    await pool.query("INSERT INTO messages(conversation_id,sender_id,body,created_at) SELECT $1,$2,'fixture '||n,'2026-01-01'::timestamptz FROM generate_series(1,250) n", [conversationId,ids[0]]);
    const path = "/api/conversations/" + conversationId + "/messages";
    const latest = await request(app).get(path).set(auth(ids[0])).expect(200);
    assert.equal(latest.body.length, 50);
    assert.equal(latest.body.at(-1).sequence, "250");
    const sequences = latest.body.map((m: { sequence: string }) => m.sequence);
    let cursor = latest.body[0].sequence;
    const inserts = await Promise.all(Array.from({length:20}, (_, i) =>
      request(app).post(path).set(auth(ids[i%2])).send({body:"parallel "+i}).expect(201)));
    assert.equal(new Set(inserts.map(response => response.body.sequence)).size,20);
    assert.deepEqual(inserts.map(response => Number(response.body.sequence)).sort((a,b)=>a-b),
      Array.from({length:20},(_,i)=>251+i));
    while (cursor !== "1") {
      const page = await request(app).get(path).query({ before: cursor }).set(auth(ids[0])).expect(200);
      assert.ok(page.body.length);
      sequences.push(...page.body.map((m: { sequence: string }) => m.sequence));
      cursor = page.body[0].sequence;
    }
    assert.equal(new Set(sequences).size, 250);
    await request(app).get(path).set(auth(ids[2])).expect(404);
    const sendHeaders = auth(ids[0]);
    const sent = await request(app).post(path).set(sendHeaders).send({ body: "durable" }).expect(201);
    // Simulate a crash after the domain transaction, before HTTP replay was stored.
    await pool.query("DELETE FROM idempotency_keys WHERE idempotency_key=$1", [sendHeaders["Idempotency-Key"]]);
    const replay = await request(app).post(path).set(sendHeaders).send({ body: "durable" }).expect(201);
    assert.equal(replay.body.id, sent.body.id);
    await pool.query("DELETE FROM idempotency_keys WHERE idempotency_key=$1", [sendHeaders["Idempotency-Key"]]);
    await request(app).post(path).set(sendHeaders).send({ body: "different" }).expect(409);
    const pending = await pool.query("SELECT published_at FROM message_outbox WHERE message_id=$1", [sent.body.id]);
    assert.equal(pending.rowCount, 1);
    assert.equal(pending.rows[0].published_at, null);
    const recovered = await request(app).get(path).query({after:"270"}).set(auth(ids[1])).expect(200);
    assert.equal(recovered.body[0].id, sent.body.id);
    await request(app).get(path+"/"+sent.body.id).set(auth(ids[1])).expect(200);
    await request(app).get(path+"/"+sent.body.id).set(auth(ids[2])).expect(404);
    const group = await pool.query("INSERT INTO study_groups(name,creator_id) VALUES ('fixture',$1) RETURNING id", [ids[0]]);
    groupId = group.rows[0].id;
    const secondGroup = await pool.query("INSERT INTO study_groups(name,creator_id) VALUES ('second fixture',$1) RETURNING id", [ids[0]]);
    secondGroupId = secondGroup.rows[0].id;
    const membership = "/api/groups/" + groupId + "/members/me";
    await Promise.all(Array.from({length:50}, () => request(app).put(membership).set(auth(ids[1])).expect(200)));
    const count = await pool.query("SELECT count(*)::int AS n FROM group_members WHERE group_id=$1 AND user_id=$2",[groupId,ids[1]]);
    assert.equal(count.rows[0].n,1);
    const notifications = await pool.query("SELECT count(*)::int AS n FROM notifications WHERE recipient_id=$1 AND actor_id=$2 AND type='group_join' AND link_path=$3", [ids[0],ids[1],"/groups/"+groupId]);
    assert.equal(notifications.rows[0].n,1);
    await request(app).delete(membership).set(auth(ids[0])).expect(400);
    await pool.query("INSERT INTO posts(user_id,title,content,published_at) SELECT $1,'fixture feed '||n,'fixture',now() FROM generate_series(1,101) n",[ids[0]]);
    const search = "fixture feed";
    const pages = await Promise.all([0,50,100].map(offset=>request(app).get("/api/posts").query({search,offset}).set(auth(ids[0])).expect(200)));
    assert.deepEqual(pages.map(page=>page.body.length),[50,50,1]);
    assert.equal(new Set(pages.flatMap(page=>page.body.map((post:{id:string})=>post.id))).size,101);
    await request(app).get("/api/posts").query({offset:-1}).expect(400);
    await request(app).delete(membership).set(auth(ids[1])).expect(200);
    await request(app).delete(membership).set(auth(ids[1])).expect(200);
    console.log("Integration checks passed: 250-message paging, 20 concurrent sends, authorization, durable outbox, catch-up, 50 concurrent joins, one notification, creator protection and 101-post paging");
  } finally {
    if (conversationId) await pool.query("DELETE FROM conversations WHERE id=$1",[conversationId]);
    if (groupId) await pool.query("DELETE FROM study_groups WHERE id=$1",[groupId]);
    if (secondGroupId) await pool.query("DELETE FROM study_groups WHERE id=$1",[secondGroupId]);
    await pool.query("DELETE FROM posts WHERE user_id=ANY($1::uuid[])",[ids]);
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])",[ids]);
    await pool.end();
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
