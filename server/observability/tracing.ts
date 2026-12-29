import { context, trace, ROOT_CONTEXT, SpanKind, SpanStatusCode, type Context, type Attributes } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { TracerProvider, BatchSpanProcessor, ParentBasedSampler, TraceIdRatioBasedSampler } from "@opentelemetry/sdk-trace";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { env } from "../config/env";

const propagator = new W3CTraceContextPropagator();
let provider: TracerProvider | undefined;
let manager: AsyncLocalStorageContextManager | undefined;

export function startTracing(url=env.OTEL_TRACES_URL, serviceName="nushub-api") {
  if(provider || !url) return;
  manager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(manager);
  provider = new TracerProvider({
    resource: resourceFromAttributes({"service.name":serviceName,"service.instance.id":randomUUID()}),
    sampler: new ParentBasedSampler({root:new TraceIdRatioBasedSampler(env.OTEL_TRACE_SAMPLE_RATE)}),
    spanProcessors:[new BatchSpanProcessor({exporter:new OTLPTraceExporter({url,timeoutMillis:2000}),maxQueueSize:2048,maxExportBatchSize:256,scheduledDelayMillis:1000,exportTimeoutMillis:2500})],
  });
}

export async function stopTracing() {
  await provider?.shutdown();
  provider=undefined;
  if(manager){context.disable();manager.disable();manager=undefined;}
}

export async function flushTracing(){await provider?.forceFlush();}

export function routeFamily(path:string) {
  return path.startsWith("/api/ai/")?"ai":path.startsWith("/api/conversations")?"chat":path.startsWith("/api/posts")?"feed":path.startsWith("/api/groups")?"groups":path.startsWith("/api/auth")?"auth":path.startsWith("/api/privacy")?"privacy":"other";
}

export function markSpanFailed(){trace.getSpan(context.active())?.setStatus({code:SpanStatusCode.ERROR});}
export function traceId(){return trace.getSpan(context.active())?.spanContext().traceId;}

export function currentTraceparent(){
  const carrier:Record<string,string>={};
  propagator.inject(context.active(),carrier,{set:(value,key,header)=>{value[key]=header;}});
  return carrier.traceparent??null;
}

export function contextFromTraceparent(value:string|null):Context {
  return value ? propagator.extract(ROOT_CONTEXT,{traceparent:value},{keys:carrier=>Object.keys(carrier),get:(carrier,key)=>carrier[key]}) : ROOT_CONTEXT;
}

export function traceCallback<T>(name:string,operation:(finish:(error?:unknown)=>void)=>T):T {
  if(!provider)return operation(()=>undefined);
  const parent=context.active();
  const span=provider.getTracer("nushub").startSpan(name,{},parent);
  const finish=(error?:unknown)=>{if(error)span.setStatus({code:SpanStatusCode.ERROR});span.end();};
  try{return context.with(trace.setSpan(parent,span),()=>operation(finish));}catch(error){finish(error);throw error;}
}

export async function withSpan<T>(name:string,operation:()=>Promise<T>,attributes:Attributes={},parent=context.active()):Promise<T>{
  if(!provider)return operation();
  const span=provider.getTracer("nushub").startSpan(name,{attributes},parent);
  try{return await context.with(trace.setSpan(parent,span),operation);}
  catch(error){span.setStatus({code:SpanStatusCode.ERROR});throw error;}
  finally{span.end();}
}

export const requestTracing:RequestHandler=(req,res,next)=>{
  if(!provider || !req.path.startsWith("/api/"))return next();
  // Start a server-owned trace; never trust browser-supplied correlation IDs or baggage.
  const span=provider.getTracer("nushub").startSpan("http."+routeFamily(req.path),{kind:SpanKind.SERVER,attributes:{"http.request.method":req.method,"nushub.request_id":req.requestId}},ROOT_CONTEXT);
  let ended=false;
  const finish=()=>{
    if(ended)return;ended=true;
    span.setAttribute("http.response.status_code",res.statusCode);
    if(res.statusCode>=500 || !res.writableFinished)span.setStatus({code:SpanStatusCode.ERROR});
    span.end();
  };
  res.once("finish",finish);res.once("close",finish);
  context.with(trace.setSpan(ROOT_CONTEXT,span),next);
};

export function logIncident(event:string,fields:{requestId?:string;route?:string;status?:number}={}){
  console.error(JSON.stringify({level:"error",event,...fields,traceId:traceId()}));
}
