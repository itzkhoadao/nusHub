import { OAuth2Client } from "google-auth-library";
import { env } from "../config/env";
import bcrypt from "bcryptjs";
import { getSocketServer } from "../socket";
import express from "express";
import { z } from "zod";
import authenticate from "../middleware/authenticate";
import { pool } from "../db";
import { lockContactPair } from "../auth/contactPolicy";

const router=express.Router();
router.use(authenticate);
router.get("/blocks",async(req,res,next)=>{
  try{
    const result=await pool.query("SELECT b.blocked_id,u.username,b.created_at FROM user_blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=$1 ORDER BY b.created_at DESC",[req.user.id]);
    res.set("Cache-Control","private, no-store").json({blocks:result.rows});
  }catch(error){next(error);}
});
router.put("/blocks/:id",async(req,res,next)=>{
  const id=z.string().uuid().safeParse(req.params.id);
  if(!id.success||id.data===req.user.id){res.status(400).json({error:"Invalid account"});return;}
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    await lockContactPair(client,req.user.id,id.data);
    const result=await client.query(`INSERT INTO user_blocks(blocker_id,blocked_id)
      SELECT $1,id FROM users WHERE id=$2 ON CONFLICT DO NOTHING`,[req.user.id,id.data]);
    if(!result.rowCount && !(await client.query("SELECT 1 FROM users WHERE id=$1",[id.data])).rowCount){
      await client.query("ROLLBACK");res.status(404).json({error:"Account not found"});return;
    }
    await client.query("COMMIT");res.status(204).end();
  }catch(error){await client.query("ROLLBACK");next(error);}
  finally{client.release();}
});
router.delete("/blocks/:id",async(req,res,next)=>{
  const id=z.string().uuid().safeParse(req.params.id);
  if(!id.success){res.status(400).json({error:"Invalid account"});return;}
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    await lockContactPair(client,req.user.id,id.data);
    await client.query("DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_id=$2",[req.user.id,id.data]);
    await client.query("COMMIT");res.status(204).end();
  }catch(error){await client.query("ROLLBACK");next(error);}
  finally{client.release();}
});
router.delete("/account",async(req,res,next)=>{
  const input=z.object({password:z.string().min(1).max(72).optional(),googleCredential:z.string().min(1).max(10000).optional(),confirmation:z.literal("DELETE")}).strict().refine(value=>Boolean(value.password)!==Boolean(value.googleCredential)).safeParse(req.body);
  if(!input.success){res.status(400).json({error:"Reauthentication and DELETE confirmation required"});return;}
  let googleSubject:string|undefined;
  if(input.data.googleCredential && env.GOOGLE_CLIENT_ID){
    try{const ticket=await new OAuth2Client(env.GOOGLE_CLIENT_ID).verifyIdToken({idToken:input.data.googleCredential,audience:env.GOOGLE_CLIENT_ID});const payload=ticket.getPayload();if(payload?.email_verified && payload.sub && typeof payload.iat==="number" && payload.iat<=Date.now()/1000 && Date.now()/1000-payload.iat<300)googleSubject=payload.sub;}catch{/* Invalid identity */}
  }
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const user=await client.query("SELECT password_hash, google_id, avatar_storage_key, cover_storage_key FROM users WHERE id=$1 AND session_version=$2 FOR UPDATE",[req.user.id,req.user.session_version??0]);
    const row=user.rows[0];
    const passwordValid=Boolean(row?.password_hash && input.data.password && await bcrypt.compare(input.data.password,row.password_hash));
    const googleValid=Boolean(googleSubject && row?.google_id===googleSubject);
    if(!passwordValid&&!googleValid){
      await client.query("ROLLBACK");res.status(403).json({error:"Reauthentication required"});return;
    }
    // Shared text remains anonymized. Remove user-owned attachments and queue object cleanup.
    await client.query(`INSERT INTO account_file_cleanup(storage_key)
       SELECT storage_key FROM post_attachments WHERE post_id IN (SELECT id FROM posts WHERE user_id=$1)
       UNION SELECT storage_key FROM message_attachments WHERE message_id IN (SELECT id FROM messages WHERE sender_id=$1)
       UNION SELECT avatar_storage_key FROM users WHERE id=$1 AND avatar_storage_key IS NOT NULL
       UNION SELECT cover_storage_key FROM users WHERE id=$1 AND cover_storage_key IS NOT NULL
       ON CONFLICT DO NOTHING`,[req.user.id]);
    await client.query("DELETE FROM post_attachments WHERE post_id IN (SELECT id FROM posts WHERE user_id=$1)",[req.user.id]);
    await client.query("DELETE FROM message_attachments WHERE message_id IN (SELECT id FROM messages WHERE sender_id=$1)",[req.user.id]);
    await client.query("UPDATE study_groups g SET creator_id=(SELECT user_id FROM group_members WHERE group_id=g.id AND user_id<>$1 ORDER BY (role='admin') DESC,joined_at,user_id LIMIT 1) WHERE creator_id=$1",[req.user.id]);
    await client.query("UPDATE group_members gm SET role='admin' FROM study_groups g WHERE gm.group_id=g.id AND gm.user_id=g.creator_id");
    await client.query("DELETE FROM idempotency_keys WHERE scope=$1",["user:"+req.user.id]);
    await client.query("DELETE FROM users WHERE id=$1",[req.user.id]);
    await client.query("COMMIT");
    getSocketServer()?.in("user:"+req.user.id).disconnectSockets(true);
    res.status(204).end();
  }catch(error){await client.query("ROLLBACK");next(error);}
  finally{client.release();}
});
export default router;
