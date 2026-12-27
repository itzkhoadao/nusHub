import { otelCount, otelObserve, otelAdjust } from "./openTelemetry";
import { performance, monitorEventLoopDelay } from "node:perf_hooks";
import type { RequestHandler } from "express";

const eventLoopDelay=monitorEventLoopDelay({resolution:20});
eventLoopDelay.enable();
const initialCpu=process.cpuUsage();
const initialTime=performance.now();
const bounds=[5,10,25,50,100,200,300,500,1000,2000,5000,10000,30000];
type Histogram={count:number;sum:number;buckets:number[]};
const histograms=new Map<string,Histogram>();
const counters=new Map<string,number>();
const gauges=new Map<string,number>();
export function adjust(name:string,delta:number){gauges.set(name,(gauges.get(name)??0)+delta);otelAdjust(name,delta);}
export function count(name:string,value=1){counters.set(name,(counters.get(name)??0)+value);otelCount(name,value);}
export function observe(name:string,ms:number){
  otelObserve(name,ms);
  const metric=histograms.get(name)??{count:0,sum:0,buckets:bounds.map(()=>0)};
  metric.count++;metric.sum+=ms;
  for(let i=0;i<bounds.length;i++)if(ms<=bounds[i])metric.buckets[i]++;
  histograms.set(name,metric);
}
function quantile(metric:Histogram,q:number){
  const index=metric.buckets.findIndex(value=>value>=Math.ceil(metric.count*q));
  return index<0?null:bounds[index];
}
export function snapshot(){
  const cpu=process.cpuUsage(initialCpu);
  const memory=process.memoryUsage();
  return {runtime:{rssBytes:memory.rss,heapUsedBytes:memory.heapUsed,heapTotalBytes:memory.heapTotal,cpuTimeMs:(cpu.user+cpu.system)/1000,uptimeMs:performance.now()-initialTime,eventLoopP95Ms:eventLoopDelay.percentile(95)/1e6,eventLoopP99Ms:eventLoopDelay.percentile(99)/1e6},gauges:Object.fromEntries(gauges),counters:Object.fromEntries(counters),histograms:Object.fromEntries([...histograms].map(([name,metric])=>[name,{count:metric.count,meanMs:metric.sum/metric.count,p95Ms:quantile(metric,.95),p99Ms:quantile(metric,.99),bounds,buckets:metric.buckets}]))};
}
export const requestMetrics:RequestHandler=(req,res,next)=>{
  const start=performance.now();
  res.once("finish",()=>{
    // Fixed route families only; never record URLs, IDs or query strings.
    const family=req.path.startsWith("/api/ai/")?"ai":req.path.startsWith("/api/conversations")?"chat":req.path.startsWith("/api/posts")?"feed":req.path.startsWith("/api/groups")?"groups":"other";
    observe("http."+family,performance.now()-start);
    count("http.requests");
    if(res.statusCode===429||res.statusCode===503)count("http.rejected");
    else if(res.statusCode>=500)count("http.errors");
  });
  next();
};
