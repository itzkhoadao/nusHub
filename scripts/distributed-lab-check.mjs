import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { writeFile } from "node:fs/promises";

const require = createRequire(new URL("../client/package.json", import.meta.url));
const { io } = require("socket.io-client");
const base = "http://127.0.0.1:5580";
const prometheus = "http://127.0.0.1:5581";
const accounts = [];
const startedAt = new Date().toISOString();
const report = {};
const sockets = [];
const docker = process.env.DOCKER_BIN || "docker";
function compose(...args) {
  return execFileSync(docker, ["compose", "-f", "infra/distributed/compose.yaml", ...args], { encoding: "utf8", timeout: 60000 });
}
async function waitFor(check, timeout = 45000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { if (await check()) return; } catch {}
    await delay(500);
  }
  throw new Error("Acceptance condition timed out");
}
async function query(expression) {
  const response = await fetch(prometheus + "/api/v1/query?query=" + encodeURIComponent(expression));
  assert.equal(response.status, 200);
  return (await response.json()).data.result;
}
async function call(path, method = "GET", body, account) {
  const response = await fetch(base + path, {
    method, headers: { "Content-Type": "application/json", "Idempotency-Key": randomUUID(), ...(account ? { Authorization: "Bearer " + account.token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000)
  });
  return { requestId:response.headers.get("x-request-id"), status: response.status, upstream: response.headers.get("x-lab-upstream"), data: await response.json().catch(() => null) };
}
function expect(result, status) { assert.equal(result.status, status, JSON.stringify(result.data)); return result.data; }
async function receiverHas(alert, status) {
  return compose("logs", "--no-color", "--since", startedAt, "alert-receiver").includes(JSON.stringify({alert,status}));
}
let workerStopped = false;
try {
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(base + "/internal/metrics")).status, 404);
  const upstreams = new Set();
  for (let i = 0; i < 8; i++) {
    const result = await call("/health/ready");
    expect(result, 200);
    upstreams.add(result.upstream);
  }
  assert.equal(upstreams.size, 2);
  report.gatewayReplicas = upstreams.size;
  for (let i = 0; i < 3; i++) {
    const username = "lab_" + randomUUID().slice(0, 12);
    const password = randomUUID() + randomUUID();
    const data = expect(await call("/api/auth/register", "POST", { username, email: username + "@example.test", password }), 200);
    accounts.push({ id: data.user.id, token: data.token, password });
  }
  const [a, b, outsider] = accounts;
  const conversation = expect(await call("/api/conversations/direct/" + b.id, "POST", undefined, a), 200).conversation.id;
  const path = "/api/conversations/" + conversation + "/messages";
  for (const account of [a, b]) {
    const socket = io(base, { auth: { token: account.token }, transports: ["websocket"], autoConnect: false });
    sockets.push(socket);
    await new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("connect_error", reject); socket.connect(); });
  }
  const notices = [];
  sockets[1].on("message:new", notice => notices.push(notice));
  const firstResponse=await call(path,"POST",{body:"synthetic distributed notice"},a);
  const first=expect(firstResponse,201);
  await waitFor(() => notices.some(item => item.id === first.id));
  assert.deepEqual(Object.keys(notices.find(item => item.id === first.id)).sort(), ["conversation_id", "id", "sequence"]);
  assert.equal(expect(await call(path + "/" + first.id, "GET", undefined, b), 200).id, first.id);
  expect(await call(path + "/" + first.id, "GET", undefined, outsider), 404);
  report.authorizedIdentifierOnlyDelivery = true;
  let traceEvidence;
  await waitFor(async()=>{
    const response=await fetch("http://127.0.0.1:5584/api/traces?service=nushub-api&lookback=1h&limit=100");
    if(!response.ok)return false;
    const traces=(await response.json()).data;
    traceEvidence=traces.find(item=>item.spans.some(span=>span.tags.some(tag=>tag.key==="nushub.request_id"&&tag.value===firstResponse.requestId))&&item.spans.some(span=>span.operationName==="outbox.dispatch"));
    return Boolean(traceEvidence);
  },45000);
  const root=traceEvidence.spans.find(span=>span.tags.some(tag=>tag.key==="nushub.request_id"&&tag.value===firstResponse.requestId));
  const worker=traceEvidence.spans.find(span=>span.operationName==="outbox.dispatch");
  assert.ok(worker.references.some(ref=>ref.spanID===root.spanID));
  assert.equal(traceEvidence.processes[worker.processID].serviceName,"nushub-message-worker");
  assert.ok(traceEvidence.spans.some(span=>span.operationName==="db.query"&&span.references.some(ref=>ref.spanID===root.spanID)));
  assert.ok(traceEvidence.spans.some(span=>span.operationName==="redis.publish"&&span.references.some(ref=>ref.spanID===worker.spanID)));
  assert.ok(!JSON.stringify(traceEvidence).includes("synthetic distributed notice"));
  report.correlatedTrace={services:[...new Set(Object.values(traceEvidence.processes).map(p=>p.serviceName))],spanCount:traceEvidence.spans.length,requestDatabaseWorkerParentage:true,contentExcluded:true};
  await waitFor(async () => (await query('up{job=~"nushub|otel"}')).filter(item => item.value[1] === "1").length === 4);
  await waitFor(async () => (await query('http_requests_total')).length >= 2);
  report.prometheusTargets = 4;
  report.otelApiSeries = (await query("http_requests_total")).length;
  const dashboard = await fetch("http://127.0.0.1:5583/api/dashboards/uid/nushub-lab", { headers: { Authorization: "Basic " + Buffer.from("lab:local_fixture_only").toString("base64") } });
  assert.equal(dashboard.status, 200);
  report.grafanaPanels = (await dashboard.json()).dashboard.panels.length;
  assert.ok(report.grafanaPanels>=18);
  await waitFor(async()=> (await query('nushub_http_duration_seconds_count{family="chat"}')).length>0);
  assert.ok((await query("nushub_pool_max")).length>=3);
  assert.ok((await query("nushub_ai_active_leases")).length>=3);
  report.prometheusHistogramAndAiGauges=true;
  compose("stop", "worker");
  workerStopped = true;
  const delayed = expect(await call(path, "POST", { body: "synthetic alert recovery" }, a), 201);
  assert.ok(expect(await call(path, "GET", undefined, b), 200).some(item => item.id === delayed.id));
  await waitFor(() => receiverHas("NushubOutboxDelayed", "firing"), 60000);
  await waitFor(() => receiverHas("NushubScrapeUnavailable", "firing"), 60000);
  compose("start", "worker");
  workerStopped = false;
  await waitFor(() => notices.some(item => item.id === delayed.id), 30000);
  await waitFor(() => receiverHas("NushubOutboxDelayed", "resolved"), 60000);
  await waitFor(() => receiverHas("NushubScrapeUnavailable", "resolved"), 60000);
  report.alerts = ["NushubOutboxDelayed firing/resolved", "NushubScrapeUnavailable firing/resolved"];
  report.workerRecovery = true;
  compose("stop", "api-a");
  try {
    await waitFor(async () => (await call("/health/ready")).status === 200);
    for (let i = 0; i < 6; i++) expect(await call("/health/ready"), 200);
    report.gatewayFailover = true;
  } finally { compose("start", "api-a"); }
  const replicaStatus = (name, probe) => Number(compose("exec", "-T", name, "node", "-e", `fetch('http://127.0.0.1:5000/health/${probe}').then(r=>console.log(r.status))`).trim());
  const replicaReady = name => replicaStatus(name, "ready") === 200;
  await waitFor(()=>replicaReady("api-a")&&replicaReady("api-b"),60000);
  compose("stop","postgres");
  const outageStart=performance.now();
  try{
    await waitFor(()=>replicaStatus("api-a", "ready")===503 && replicaStatus("api-b", "ready")===503);
    report.databaseUnavailableReadiness=true;
    assert.equal(replicaStatus("api-a", "live"), 200);
    assert.equal(replicaStatus("api-b", "live"), 200);
    const failedRead=await call(path,"GET",undefined,b);
    assert.ok(failedRead.status>=500);
  }finally{compose("start","postgres");}
  const restoredAt=performance.now();
  await waitFor(()=>replicaReady("api-a")&&replicaReady("api-b"),60000);
  await waitFor(async()=> (await call("/health/ready")).status===200,60000);
  await waitFor(async()=> (await call(path,"GET",undefined,b)).status===200,60000);
  assert.ok(expect(await call(path,"GET",undefined,b),200).some(item=>item.id===delayed.id));
  report.databaseOutageAndRecoveryMs=performance.now()-outageStart;
  report.databaseRecoveryAfterStartMs=performance.now()-restoredAt;
  report.committedHistoryRecovered=true;
} finally {
  if (workerStopped) compose("start", "worker");
  for (const socket of sockets) socket.disconnect();
  if (accounts.length) await waitFor(async () => (await call("/health/ready")).status === 200, 60000);
  for (const account of accounts) expect(await call("/api/privacy/account", "DELETE", { password: account.password, confirmation: "DELETE" }, account), 204);
}
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));

