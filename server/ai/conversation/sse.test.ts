import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import type { Response } from "express";
import { writeEvent } from "./sse";

class BackpressuredResponse extends EventEmitter {
  writableNeedDrain = true;
  writableEnded = false;
  destroyed = false;
  writes = 0;
  write() { this.writes++; return !this.writableNeedDrain; }
  drain() { this.writableNeedDrain = false; this.emit("drain"); }
}

test("SSE pauses on backpressure and resumes after drain", async () => {
  const sink = new BackpressuredResponse();
  const response = sink as unknown as Response;
  const stream = (async () => {
    await writeEvent(response, "fixture", "response.started", {});
    await writeEvent(response, "fixture", "response.completed", {});
  })();
  assert.equal(sink.writes, 1);
  sink.drain();
  await stream;
  assert.equal(sink.writes, 2);
  for (const event of ["drain", "close", "error"]) assert.equal(sink.listenerCount(event), 0);
});

test("SSE abort and disconnect remove drain listeners", async () => {
  for (const cancellation of ["abort", "close"]) {
    const sink = new BackpressuredResponse();
    const controller = new AbortController();
    const stream = writeEvent(sink as unknown as Response, "fixture", "response.started", {}, controller.signal);
    if (cancellation === "abort") controller.abort();
    else sink.emit("close");
    await assert.rejects(stream);
    for (const event of ["drain", "close", "error"]) assert.equal(sink.listenerCount(event), 0);
  }
});
