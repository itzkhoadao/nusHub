import assert from "node:assert/strict";
import test from "node:test";
import {count,observe,adjust,snapshot} from "./metrics";

test("bounded histogram exposes quantiles and gauges with no dynamic identifiers",()=>{
  observe("test.duration",8);observe("test.duration",20);observe("test.duration",240);
  count("test.count",3);adjust("test.active",1);adjust("test.active",-1);
  const metrics=snapshot();
  assert.equal(metrics.histograms["test.duration"].p95Ms,300);
  assert.equal(metrics.histograms["test.duration"].count,3);
  assert.equal(metrics.counters["test.count"],3);
  assert.equal(metrics.gauges["test.active"],0);
});

test("route-family metrics survive nested routers and count 503 as both error and rejection", async()=>{
  const express=(await import("express")).default;
  const request=(await import("supertest")).default;
  const {requestMetrics}=await import("./metrics");
  const app=express();
  app.use(requestMetrics);
  const router=express.Router();
  router.get("/test",(_req,res)=>res.sendStatus(503));
  app.use("/api/conversations",router);
  const before=snapshot();
  await request(app).get("/api/conversations/test").expect(503);
  const after=snapshot();
  assert.equal(after.histograms["http.chat"].count,(before.histograms["http.chat"]?.count??0)+1);
  assert.equal(after.counters["http.errors"],(before.counters["http.errors"]??0)+1);
  assert.equal(after.counters["http.rejected"],(before.counters["http.rejected"]??0)+1);
});
