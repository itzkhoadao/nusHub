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
