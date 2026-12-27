import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import test from "node:test";
import { startOpenTelemetry, stopOpenTelemetry, flushOpenTelemetry } from "./openTelemetry";
import { count, observe, adjust } from "./metrics";

test("exports content-free OTLP metrics to a local HTTP receiver",async()=>{
  const payloads:string[]=[];
  const receiver=http.createServer(async(req,res)=>{
    let body="";
    for await(const chunk of req)body+=chunk.toString();
    if(req.url!=="/v1/metrics"){res.writeHead(404).end();return;}
    payloads.push(body);
    res.writeHead(200,{"Content-Type":"application/json"}).end("{}");
  });
  receiver.listen(0,"127.0.0.1");
  await once(receiver,"listening");
  const address=receiver.address();
  assert.ok(address&&typeof address==="object");
  try{
    startOpenTelemetry("http://127.0.0.1:"+address.port+"/v1/metrics","nushub-message-worker-test");
    count("test.otel.requests",2);
    observe("test.otel.latency",42);
    adjust("test.otel.active",1);
    await flushOpenTelemetry();
    assert.ok(payloads.some(p=>p.includes("test.otel.requests")&&p.includes("test.otel.latency")&&p.includes("test.otel.active")));
    assert.ok(payloads.some(p=>p.includes("service.name")&&p.includes("nushub-message-worker-test")&&p.includes("service.instance.id")));
    assert.ok(payloads.every(p=>!p.includes("user_id")&&!p.includes("prompt")));
  }finally{
    await stopOpenTelemetry();
    receiver.close();
  }
});
