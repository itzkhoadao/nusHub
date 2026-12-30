import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

const serverRoot = fileURLToPath(new URL("../../server/", import.meta.url));
const require = createRequire(new URL("../../server/package.json", import.meta.url));
const { Pool } = require("pg");
const jwt = require("jsonwebtoken");
const databaseUrl = "postgresql://nushub_test:local_fixture_only@127.0.0.1:55433/nushub_integration_test";
const api = "http://127.0.0.1:5501";
const web = "http://127.0.0.1:5502";
const recording=process.env.RECORD_DEMO==="true";
const mobile=process.env.MOBILE_ACCEPTANCE==="true";
const secret = "synthetic-browser-integration-fixture-only";
const env = { ...process.env, NODE_ENV: "test", DATABASE_URL: databaseUrl, JWT_SECRET: secret,
  JWT_ISSUER: "nushub-api", JWT_AUDIENCE: "nushub-web", CLIENT_URL: web, PORT: "5501", AI_ENABLED: "false",
  GEMINI_API_KEY: "", OTEL_METRICS_URL:"", RECOVERY_MAIL_URL:"", RECOVERY_MAIL_TOKEN:"", ACCOUNT_FILE_CLEANUP_ENABLED:"false", R2_ACCOUNT_ID: "", R2_ACCESS_KEY_ID: "", R2_SECRET_ACCESS_KEY: "", R2_BUCKET_NAME: "", R2_PUBLIC_BASE_URL: "" };
const pool = new Pool({ connectionString: databaseUrl });
let server, replica, worker, frontend, browser, conversationId, groupId;
const users = Array.from({ length: 3 }, (_, i) => {
  const id = randomUUID();
  const user = { id, username: "fixture" + i + id.slice(0, 8), email: id + "@example.test", onboarding_completed: true };
  const token = jwt.sign({ id, token_type: "access" }, secret, { subject: id, issuer: "nushub-api", audience: "nushub-web", expiresIn: "1h" });
  return { user, token };
});

function launch(args, cwd, extra = {}) {
  const child = spawn(process.execPath, args, { cwd, env: { ...env, ...extra }, stdio: "inherit" });
  return child;
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const ended = new Promise(resolve => child.once("exit", resolve));
  child.kill("SIGKILL");
  await ended;
}
async function waitFor(url) {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(url)).ok) return; } catch { /* startup */ }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("Server not ready: " + url);
}
async function startServer(paused = false) {
  server = launch(["--import", "tsx", "database/communityBrowserServer.ts"], serverRoot, { TEST_PAUSE_DISPATCH: paused ? "1" : "0" });
  await waitFor(api + "/health/ready");
}
async function request(path, index, method = "GET", body) {
  return fetch(api + path, { method, headers: { Authorization: "Bearer " + users[index].token, "Idempotency-Key": randomUUID(), "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
}

try {
  await startServer(true);
  frontend = launch(["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "5502", "--strictPort"], fileURLToPath(new URL("../", import.meta.url)), { VITE_API_URL: api });
  await waitFor(web);
  for (const { user } of users) await pool.query("INSERT INTO users(id,username,email,password_hash,onboarding_completed_at) VALUES($1,$2,$3,'fixture',now())",[user.id,user.username,user.email]);
  const direct = await request("/api/conversations/direct/" + users[1].user.id,0,"POST");
  assert.equal(direct.status,200);
  conversationId = (await direct.json()).conversation.id;
  const path = "/api/conversations/" + conversationId + "/messages";
  await pool.query("INSERT INTO messages(conversation_id,sender_id,body) SELECT $1,$2,'history '||n FROM generate_series(1,250) n", [conversationId, users[0].user.id]);
  // Existing fixtures represent already-delivered history. Only new messages should be pending.
  await pool.query("UPDATE message_outbox SET published_at=now() WHERE message_id IN (SELECT id FROM messages WHERE conversation_id=$1)",[conversationId]);
  browser = await chromium.launch({ headless: true });
  const pages = [];
  for (const {user,token} of users.slice(0,2)) {
    const context = await browser.newContext(mobile?{viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true}:recording?{viewport:{width:1280,height:720},recordVideo:{dir:fileURLToPath(new URL("../../docs/demo-recordings/",import.meta.url)),size:{width:1280,height:720}}}:{});
    await context.route("**/*",route=>{
      const url=new URL(route.request().url());
      return ["127.0.0.1","localhost"].includes(url.hostname)?route.continue():route.abort();
    });
    await context.addInitScript(({user, token}) => {
      sessionStorage.setItem("token",token);
      sessionStorage.setItem("user",JSON.stringify(user));
    }, {user,token});
    const page = await context.newPage();
    await page.goto(web + "/chat/" + conversationId);
    await page.getByText("history 250", { exact: true }).first().waitFor();
    if(mobile)assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"Mobile chat viewport overflows");
    pages.push(page);
  }
  const [sender, recipient] = pages;
  const recordingStarted=Date.now();
  if(recording)await sender.waitForTimeout(2000);
  // Real community requests with a deterministic external source failure.
  const moduleYear="2026-2027", moduleCode="CS2103T";
  const moduleUrl=web+"/modules/"+moduleYear+"/"+moduleCode;
  const modulePattern="**/api/modules/"+moduleYear+"/"+moduleCode;
  const fixtureSource={url:"https://api.nusmods.com/v2/2026-2027/modules/CS2103T.json",fetchedAt:"2026-12-01T00:00:00Z",stale:false};
  await sender.route(url=>url.pathname==="/api/modules/"+moduleYear,route=>route.fulfill({json:{status:"found",modules:[{moduleCode,title:"Software Engineering (synthetic fixture)",semesters:[1,2]}],total:1,source:fixtureSource}}));
  await sender.route(modulePattern,route=>route.fulfill({json:{status:"found",module:{moduleCode,title:"Software Engineering (synthetic fixture)",description:"Fictional demonstration only.",moduleCredit:4,prerequisite:"Synthetic prerequisite",semesters:[{semester:1}]},source:fixtureSource}}));
  await sender.goto(web+"/modules");
  await sender.getByPlaceholder("2026-2027").fill(moduleYear);
  await sender.getByPlaceholder("CS2103T").fill(moduleCode);
  await sender.getByRole("button",{name:"Search modules"}).click();
  await sender.getByRole("link",{name:/CS2103T.*Software Engineering/}).click();
  await sender.getByText("Synthetic prerequisite",{exact:false}).waitFor();
  if(recording)await sender.waitForTimeout(3000);
  if(mobile)assert.ok(await sender.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"Mobile module facts overflow");
  await sender.unroute(modulePattern);
  await sender.route(modulePattern,route=>route.fulfill({json:{status:"unavailable"}}));
  await sender.goto(moduleUrl);
  await sender.getByText("Course facts are currently unavailable.",{exact:false}).waitFor();
  if(mobile)assert.ok(await sender.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"Mobile module viewport overflows");
  await sender.getByRole("button",{name:"Follow module",exact:true}).click();
  await sender.getByRole("button",{name:"Unfollow module",exact:true}).waitFor();
  await sender.reload();
  await sender.getByRole("button",{name:"Unfollow module",exact:true}).waitFor();
  await sender.goto(web+"/profile");
  await sender.getByRole("button",{name:/Topics/}).click();
  await sender.getByText("Your followed topics and modules",{exact:true}).waitFor();
  await sender.getByRole("button",{name:"Housing",exact:true}).click();
  await sender.getByRole("button",{name:"Housing",exact:true,pressed:true}).waitFor();
  await sender.reload();
  await sender.getByRole("button",{name:/Topics/}).click();
  await sender.getByRole("button",{name:"Housing",exact:true,pressed:true}).waitFor();
  await sender.getByRole("button",{name:"Housing",exact:true,pressed:true}).click();
  await sender.getByRole("button",{name:"Housing",exact:true,pressed:false}).waitFor();
  await sender.goto(moduleUrl);
  await recipient.goto(moduleUrl);
  await recipient.getByRole("button",{name:"Follow module",exact:true}).waitFor();
  const groupName="Module study fixture "+randomUUID().slice(0,8);
  const createdGroup=await request("/api/groups",1,"POST",{name:groupName,module_code:moduleCode});
  assert.equal(createdGroup.status,201);
  groupId=(await createdGroup.json()).id;
  await sender.reload();
  await sender.getByText(groupName,{exact:true}).click();
  await sender.getByRole("button",{name:"Join group"}).click();
  await sender.getByRole("button",{name:"Leave group"}).waitFor();
  if(recording)await sender.waitForTimeout(3000);
  await sender.goto(moduleUrl);
  await pool.query("DELETE FROM study_groups WHERE id=$1",[groupId]);
  groupId=undefined;
  const question="Module browser fixture "+randomUUID();
  await sender.getByRole("link",{name:"Ask a question"}).click();
  await sender.locator("#post-title").fill(question);
  await sender.getByRole("button",{name:"Publish post"}).click();
  await sender.waitForURL("**/posts/*");
  await sender.goto(moduleUrl);
  await sender.getByText(question,{exact:true}).waitFor();
  await sender.goto(web);
  await sender.getByRole("button",{name:"Following",exact:true}).click();
  await sender.getByText(question,{exact:true}).waitFor();
  await sender.goto(web+"/discover");
  await sender.getByRole("heading",{name:"Discover NUSHub"}).waitFor();
  await sender.getByRole("link",{name:question,exact:true}).waitFor();
  const recommended=sender.getByRole("link",{name:question,exact:true});
  await recommended.locator("..").locator("..").getByRole("button",{name:"Bookmark",exact:true}).click();
  await recommended.locator("..").locator("..").getByRole("button",{name:"Remove bookmark"}).waitFor();
  await sender.getByLabel("Search all community content").fill(question);
  const cataloguePattern=url=>url.pathname.startsWith("/api/modules/");
  await sender.route(cataloguePattern,route=>route.fulfill({json:{status:"found",modules:[],total:0}}));
  await sender.getByRole("button",{name:"Search",exact:true}).click();
  await expect(sender.getByRole("link",{name:question,exact:true})).toHaveCount(2);
  await sender.unroute(cataloguePattern);
  await sender.goto(web+"/saved");
  await sender.getByRole("link",{name:question,exact:true}).waitFor();
  await sender.getByRole("checkbox",{name:"Upvotes",exact:true}).uncheck();
  await sender.getByText("Preferences saved.").waitFor();
  await sender.reload();
  await expect(sender.getByRole("checkbox",{name:"Upvotes",exact:true})).not.toBeChecked();
  await sender.getByRole("link",{name:question,exact:true}).waitFor();
  await recipient.goto(web+"/saved");
  await recipient.getByText("No bookmarks yet.",{exact:false}).waitFor();
  await expect(recipient.getByRole("checkbox",{name:"Upvotes",exact:true})).toBeChecked();
  await sender.getByRole("button",{name:"Remove bookmark"}).click();
  await sender.getByText("No bookmarks yet.",{exact:false}).waitFor();
  await sender.keyboard.press("Tab");
  await sender.getByRole("link",{name:"Skip to content"}).focus();
  await sender.keyboard.press("Enter");
  assert.equal(await sender.evaluate(()=>document.activeElement.id),"main-content");
  await sender.context().setOffline(true);
  await sender.getByText("You are offline.",{exact:false}).waitFor();
  await sender.context().setOffline(false);
  if(mobile)assert.ok(await sender.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"Mobile discovery viewport overflows");
  await sender.goto(web+"/discover");
  await sender.route("**/api/discovery/search?*",route=>route.fulfill({status:503,json:{error:"fixture unavailable"}}));
  await sender.route(cataloguePattern,route=>route.fulfill({json:{status:"found",modules:[],total:0}}));
  await sender.getByLabel("Search all community content").fill(question);
  await sender.getByRole("button",{name:"Search",exact:true}).click();
  await sender.getByRole("button",{name:"Retry",exact:true}).first().waitFor();
  await sender.unroute("**/api/discovery/search?*");
  await sender.getByRole("button",{name:"Retry",exact:true}).first().click();
  await expect(sender.getByRole("link",{name:question,exact:true})).toHaveCount(2);
  await sender.unroute(cataloguePattern);
  console.log("Discovery browser acceptance passed: search, recommendation, persisted bookmarks/settings, account isolation, keyboard, offline and retry.");
  await sender.goto(moduleUrl);
  await sender.getByRole("button",{name:"Unfollow module",exact:true}).click();
  await sender.getByRole("button",{name:"Follow module",exact:true}).waitFor();
  await sender.goto(web+"/chat/"+conversationId);
  await recipient.goto(web+"/chat/"+conversationId);
  await sender.getByText("history 250",{exact:true}).first().waitFor();
  await recipient.getByText("history 250",{exact:true}).first().waitFor();
  console.log("Module browser acceptance passed: follow persisted across reload, isolated users, question creation during provider outage and personalized feed.");
  await sender.getByRole("button",{name:"Load older messages"}).click();
  await sender.getByText("history 151",{exact:true}).first().waitFor();
  await expect(sender.locator(".chat-message-body")).toHaveCount(100);
  for (const oldest of [101,51,1]) {
    await sender.getByRole("button",{name:"Load older messages"}).click();
    await sender.getByText("history "+oldest,{exact:true}).first().waitFor();
    await expect(sender.locator(".chat-message-body")).toHaveCount(251-oldest);
  }
  await expect(sender.locator(".chat-message-body")).toHaveCount(250,{timeout:10000});
  const uniqueHistory = new Set(await sender.locator(".chat-message-body").allTextContents());
  assert.equal(uniqueHistory.size,250);
  const message = "crash recovery " + randomUUID();
  await sender.getByPlaceholder("Write a message...").fill(message);
  await sender.getByRole("button",{name:"Send",exact:true}).click();
  await sender.locator(".chat-message-body").filter({hasText:message}).waitFor();
  const pending = await pool.query("SELECT o.published_at FROM message_outbox o JOIN messages m ON m.id=o.message_id WHERE m.conversation_id=$1 AND m.body=$2",[conversationId,message]);
  assert.equal(pending.rowCount,1);
  assert.equal(pending.rows[0].published_at,null);
  await stop(server);
  await startServer();
  await recipient.locator(".chat-message-body").filter({hasText:message}).waitFor({timeout:20000});
  assert.equal(await recipient.locator(".chat-message-body").filter({hasText:message}).count(),1);
  for (let i = 0; i < 40; i++) {
    const result = await pool.query("SELECT published_at FROM message_outbox o JOIN messages m ON m.id=o.message_id WHERE m.conversation_id=$1 AND m.body=$2",[conversationId,message]);
    if (result.rows[0]?.published_at) break;
    if (i === 39) throw new Error("Restarted dispatcher failed to publish the pending event");
    await new Promise(resolve => setTimeout(resolve,250));
  }
  const live = "live delivery " + randomUUID();
  await sender.getByPlaceholder("Write a message...").fill(live);
  await sender.getByRole("button",{name:"Send",exact:true}).click();
  await recipient.locator(".chat-message-body").filter({hasText:live}).waitFor({timeout:20000});
  await new Promise(resolve => setTimeout(resolve,1500));
  assert.equal(await recipient.locator(".chat-message-body").filter({hasText:live}).count(),1);
  assert.equal((await request(path,2)).status,404);
  const group = await pool.query("INSERT INTO study_groups(name,creator_id) VALUES ('browser fixture',$1) RETURNING id",[users[0].user.id]);
  groupId = group.rows[0].id;
  await pool.query("INSERT INTO group_members(group_id,user_id,role) VALUES ($1,$2,'admin')",[groupId,users[0].user.id]);
  const post = await pool.query("INSERT INTO posts(user_id,title,content,group_id,group_privacy) VALUES ($1,'private fixture','secret',$2,'private') RETURNING id",[users[0].user.id,groupId]);
  await pool.query("INSERT INTO post_attachments(id,post_id,original_name,storage_key,mime_type,file_size) VALUES ($1,$2,'fixture.txt','private/fixture.txt','text/plain',7)",[randomUUID(),post.rows[0].id]);
  const response = await request("/api/groups/"+groupId+"/posts",2);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),[]);
  // Redis mode: start two API replicas and a separately restartable worker.
  await stop(server);
  const redis = "redis://127.0.0.1:56379";
  server = launch(["--import","tsx","database/communityBrowserServer.ts"],serverRoot,{REDIS_URL:redis,TEST_PAUSE_DISPATCH:"1"});
  replica = launch(["--import","tsx","database/communityBrowserServer.ts"],serverRoot,{REDIS_URL:redis,PORT:"5503",TEST_PAUSE_DISPATCH:"1"});
  await Promise.all([waitFor(api+"/health/ready"),waitFor("http://127.0.0.1:5503/health/ready")]);
  // Use an actual Socket.IO connection to the second API. The first API accepts the message.
  const {io} = await import("socket.io-client");
  const remote = io("http://127.0.0.1:5503",{auth:{token:users[1].token},transports:["websocket"],autoConnect:false});
  try {
    await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error("Second replica socket timeout")),10000);
      remote.once("connect",()=>{clearTimeout(timeout);resolve();});
      remote.once("connect_error",error=>{clearTimeout(timeout);reject(error);});
      remote.connect();
    });
    const peer=io("http://127.0.0.1:5501",{auth:{token:users[2].token},transports:["websocket"],autoConnect:false});
    try{
      let currentPresence=[];
      remote.on("presence:snapshot",ids=>{currentPresence=ids;});
      peer.connect();
      for(let i=0;i<50&&!currentPresence.includes(users[2].user.id);i++)await new Promise(resolve=>setTimeout(resolve,200));
      assert.ok(currentPresence.includes(users[2].user.id),"Cross-replica presence missing");
      peer.disconnect();
      for(let i=0;i<50&&currentPresence.includes(users[2].user.id);i++)await new Promise(resolve=>setTimeout(resolve,200));
      assert.ok(!currentPresence.includes(users[2].user.id),"Cross-replica offline state missing");
    }finally{peer.disconnect();}
    const distributed="worker restart "+randomUUID();
    const saved=await request(path,0,"POST",{body:distributed});
    assert.equal(saved.status,201);
    const item=await saved.json();
    const leased=await pool.query("SELECT published_at FROM message_outbox WHERE message_id=$1",[item.id]);
    assert.equal(leased.rows[0].published_at,null);
    const delivery=new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error("Cross-replica delivery timeout")),15000);
      remote.on("message:new",message=>{
        if(message.id===item.id){clearTimeout(timeout);resolve(message);}
      });
    });
    worker = launch(["--import","tsx","messageWorker.ts"],serverRoot,{REDIS_URL:redis});
    assert.equal((await delivery).id,item.id);
    const fetched=await request(path+"/"+item.id,1);
    assert.equal(fetched.status,200);
    assert.equal((await fetched.json()).body,distributed);
    assert.equal((await request(path+"/"+item.id,2)).status,404);
    for(let i=0;i<40;i++){
      const row=await pool.query("SELECT published_at FROM message_outbox WHERE message_id=$1",[item.id]);
      if(row.rows[0].published_at) break;
      if(i===39) throw new Error("Worker did not acknowledge delivery");
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    await stop(worker);
    worker=undefined;
    // Reproduce a worker crash with an outstanding expired claim. A new worker
    // must reclaim the event and acknowledge it with its own lease token.
    const abandoned = await request(path,0,"POST",{body:"expired worker lease "+randomUUID()});
    assert.equal(abandoned.status,201);
    const abandonedMessage = await abandoned.json();
    await pool.query("UPDATE message_outbox SET lease_token=$2, lease_until=now()-interval '1 second', attempts=1 WHERE message_id=$1",[abandonedMessage.id, randomUUID()]);
    const recoveredDelivery = new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error("Lease recovery timeout")),15000);
      remote.on("message:new",message=>{
        if(message.id===abandonedMessage.id){clearTimeout(timeout);resolve(message);}
      });
    });
    worker=launch(["--import","tsx","messageWorker.ts"],serverRoot,{REDIS_URL:redis});
    assert.equal((await recoveredDelivery).id,abandonedMessage.id);
    for(let i=0;i<40;i++){
      const row=await pool.query("SELECT published_at,attempts,lease_token FROM message_outbox WHERE message_id=$1",[abandonedMessage.id]);
      if(row.rows[0].published_at){
        assert.equal(row.rows[0].attempts,2);
        assert.equal(row.rows[0].lease_token,null);
        break;
      }
      if(i===39) throw new Error("Expired lease was not acknowledged");
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    await stop(worker);
    worker=undefined;
    console.log("Cross-replica acceptance passed: queued send through API A, independent worker published through Redis to API B.");
  } finally {
    remote.disconnect();
  }
  if(recording||mobile){
    await sender.goto(web+"/assistant");
    await sender.getByText("Official source availability",{exact:true}).click();
    await sender.getByText("NUS Registrar Academic Calendar",{exact:true}).waitFor();
    if(mobile)assert.ok(await sender.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"Mobile assistant viewport overflows");
  }
  if(recording){
    await sender.waitForTimeout(Math.max(5000,90000-(Date.now()-recordingStarted)));
    const video=sender.video();
    const recipientVideo=recipient.video();
    for(const page of pages)await page.context().close();
    await video.saveAs(fileURLToPath(new URL("../../docs/nushub-demo.webm",import.meta.url)));
    await recipientVideo.saveAs(fileURLToPath(new URL("../../docs/nushub-recipient-demo.webm",import.meta.url)));
  }
  console.log("Browser acceptance passed: 2 authenticated browser contexts, history paging, actual API kill/restart, live and recovered delivery, duplicate-free UI, outsider denied, private attachment hidden.");
} finally {
  await browser?.close();
  await stop(frontend);
  await stop(worker);
  await stop(replica);
  await stop(server);
  if (conversationId) await pool.query("DELETE FROM conversations WHERE id=$1",[conversationId]);
  if (groupId) await pool.query("DELETE FROM study_groups WHERE id=$1",[groupId]);
  await pool.query("DELETE FROM posts WHERE user_id=ANY($1::uuid[])",[users.map(({user})=>user.id)]);
  await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])",[users.map(({user})=>user.id)]);
  await pool.end();
}
