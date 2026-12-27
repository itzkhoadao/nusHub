import express from "express";
import { z } from "zod";
import authenticate from "../middleware/authenticate";
import { pool } from "../db";

const router = express.Router();
const resolution = z.object({
  status: z.enum(["reviewing","resolved","dismissed"]),
  reason: z.string().trim().min(1).max(1000),
}).strict();

router.use(authenticate);
router.get("/reports", async (req,res,next)=>{
  try {
    const result=await pool.query(
      `SELECT r.id,r.target_type,r.reason,r.details,r.immediate_risk,r.content_snapshot,r.status,r.created_at
       FROM content_reports r
       WHERE EXISTS(SELECT 1 FROM users WHERE id=$1 AND moderation_role='moderator')
       ORDER BY r.immediate_risk DESC,r.created_at ASC,r.id LIMIT 100`,[req.user.id]);
    const allowed=await pool.query("SELECT 1 FROM users WHERE id=$1 AND moderation_role='moderator'",[req.user.id]);
    if(!allowed.rowCount){res.status(403).json({error:"Moderator access required"});return;}
    res.set("Cache-Control","private, no-store").json({reports:result.rows});
  }catch(error){next(error);}
});

router.patch("/reports/:id",async(req,res,next)=>{
  const parsed=resolution.safeParse(req.body);
  const id=z.string().uuid().safeParse(req.params.id);
  if(!parsed.success||!id.success){res.status(400).json({error:"Invalid resolution"});return;}
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const allowed=await client.query("SELECT 1 FROM users WHERE id=$1 AND moderation_role='moderator' FOR SHARE",[req.user.id]);
    if(!allowed.rowCount){await client.query("ROLLBACK");res.status(403).json({error:"Moderator access required"});return;}
    const report=await client.query("SELECT status FROM content_reports WHERE id=$1 FOR UPDATE",[id.data]);
    if(!report.rowCount){await client.query("ROLLBACK");res.status(404).json({error:"Report not found"});return;}
    const previous=report.rows[0].status;
    if(!["pending","reviewing"].includes(previous)){await client.query("ROLLBACK");res.status(409).json({error:"Report is already closed"});return;}
    await client.query("UPDATE content_reports SET status=$2 WHERE id=$1",[id.data,parsed.data.status]);
    await client.query("INSERT INTO moderation_audit(report_id,actor_id,previous_status,next_status,reason) VALUES($1,$2,$3,$4,$5)",[id.data,req.user.id,previous,parsed.data.status,parsed.data.reason]);
    await client.query("COMMIT");
    res.json({id:id.data,status:parsed.data.status});
  }catch(error){await client.query("ROLLBACK");next(error);}
  finally{client.release();}
});
export default router;
