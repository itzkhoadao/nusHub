import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { pool } from "../db";
import { env } from "../config/env";
import { snapshot } from "./metrics";

export function createMetricsRouter(){
  const router=Router();
  router.get("/",async(req,res,next)=>{
    const token=env.METRICS_TOKEN;
    const credential=req.get("Authorization")??"";
    const expected=Buffer.from("Bearer "+token);
    const supplied=Buffer.from(credential);
    if(!token||supplied.length!==expected.length||!timingSafeEqual(expected,supplied)){res.sendStatus(404);return;}
    try{
      const queue=await pool.query(`SELECT count(*) FILTER(WHERE published_at IS NULL AND failed_at IS NULL)::int AS pending,
        count(*) FILTER(WHERE failed_at IS NOT NULL)::int AS failed,
        COALESCE(EXTRACT(EPOCH FROM (NOW()-min(created_at) FILTER(WHERE published_at IS NULL AND failed_at IS NULL)))*1000,0)::float AS oldest_ms,
        COALESCE(avg(EXTRACT(EPOCH FROM (published_at-created_at))*1000) FILTER(WHERE published_at>NOW()-interval '5 minutes'),0)::float AS recent_delivery_ms
        FROM message_outbox`);
      const metrics=snapshot();
      const queueStatus=queue.rows[0];
      if(req.query.format==="prometheus"){
        const values:Record<string,number>={
          nushub_outbox_pending:queueStatus.pending,
          nushub_outbox_failed:queueStatus.failed,
          nushub_outbox_oldest_seconds:queueStatus.oldest_ms/1000,
          nushub_outbox_recent_delivery_seconds:queueStatus.recent_delivery_ms/1000,
          nushub_pool_waiting:pool.waitingCount,
          nushub_pool_total:pool.totalCount,
          nushub_pool_active:pool.totalCount-pool.idleCount,
          nushub_pool_max:env.DB_POOL_MAX,
          nushub_ai_active_leases:metrics.gauges["ai.active_local_leases"]??0,
          nushub_runtime_rss_bytes:metrics.runtime.rssBytes,
          nushub_runtime_heap_bytes:metrics.runtime.heapUsedBytes,
          nushub_runtime_event_loop_p95_seconds:metrics.runtime.eventLoopP95Ms/1000,
        };
        const counters:Record<string,number>={
          nushub_http_requests_total:metrics.counters["http.requests"]??0,
          nushub_http_errors_total:metrics.counters["http.errors"]??0,
          nushub_http_rejections_total:metrics.counters["http.rejected"]??0,
          nushub_runtime_cpu_seconds_total:metrics.runtime.cpuTimeMs/1000,
          nushub_ai_tokens_input_total:metrics.counters["ai.tokens.input"]??0,
          nushub_ai_tokens_output_total:metrics.counters["ai.tokens.output"]??0,
          nushub_ai_admitted_total:metrics.counters["ai.admitted"]??0,
        };
        const histogramLines:string[]=[];
        const families=["feed","chat","ai","groups","auth","privacy","other"];
        histogramLines.push("# TYPE nushub_http_duration_seconds histogram");
        for(const family of families){
          const h=metrics.histograms["http."+family];
          if(!h)continue;
          for(const [index,bound] of h.bounds.entries())histogramLines.push(`nushub_http_duration_seconds_bucket{family="${family}",le="${bound/1000}"} ${h.buckets[index]}`);
          histogramLines.push(`nushub_http_duration_seconds_bucket{family="${family}",le="+Inf"} ${h.count}`,`nushub_http_duration_seconds_count{family="${family}"} ${h.count}`,`nushub_http_duration_seconds_sum{family="${family}"} ${h.sumMs/1000}`);
        }
        const exposition=[...Object.entries(values).map(([name,value])=>`# TYPE ${name} gauge\n${name} ${value}`),...Object.entries(counters).map(([name,value])=>`# TYPE ${name} counter\n${name} ${value}`),...histogramLines].join("\n")+"\n";
        res.set("Cache-Control","private, no-store").type("text/plain; version=0.0.4; charset=utf-8").send(exposition);return;
      }
      const alerts=[...(queueStatus.oldest_ms>10000?["outbox_oldest_over_10s"]:[]),...(queueStatus.failed>0?["outbox_quarantined_events"]:[]),...(pool.waitingCount>0?["database_pool_waiting"]:[])];
      const requests=metrics.counters["http.requests"]??0;
      res.set("Cache-Control","private, no-store").json({...metrics,alerts,rates:{errors:requests?(metrics.counters["http.errors"]??0)/requests:0,rejections:requests?(metrics.counters["http.rejected"]??0)/requests:0},queue:queue.rows[0],pool:{total:pool.totalCount,idle:pool.idleCount,waiting:pool.waitingCount}});
    }catch(error){next(error);}
  });return router;
}
