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
      const alerts=[...(queueStatus.oldest_ms>10000?["outbox_oldest_over_10s"]:[]),...(queueStatus.failed>0?["outbox_quarantined_events"]:[]),...(pool.waitingCount>0?["database_pool_waiting"]:[])];
      const requests=metrics.counters["http.requests"]??0;
      res.set("Cache-Control","private, no-store").json({...metrics,alerts,rates:{errors:requests?(metrics.counters["http.errors"]??0)/requests:0,rejections:requests?(metrics.counters["http.rejected"]??0)/requests:0},queue:queue.rows[0],pool:{total:pool.totalCount,idle:pool.idleCount,waiting:pool.waitingCount}});
    }catch(error){next(error);}
  });return router;
}
