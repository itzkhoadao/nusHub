import express from "express";
import { z } from "zod";
import authenticate from "../middleware/authenticate";
import { pool } from "../db";
import { postLinkPath } from "../utils/groupPostAccess";

const visible = `(p.group_id IS NULL OR p.group_privacy='public' OR EXISTS (
  SELECT 1 FROM group_members gm WHERE gm.group_id=p.group_id AND gm.user_id=$1))`;
const postDocument = `to_tsvector('simple', p.title || ' ' || coalesce(p.content, '') || ' ' || coalesce(p.module_code, ''))`;
const groupDocument = `to_tsvector('simple', g.name || ' ' || coalesce(g.description, '') || ' ' || coalesce(g.module_code, ''))`;
const postResult = `p.id,p.title,p.group_id,p.topic,p.module_code`;
const preferences = z.object({upvotes:z.boolean(),comments:z.boolean(),replies:z.boolean()}).strict();
const defaults = {upvotes:true,comments:true,replies:true};
function links(rows: {id:string;group_id:string|null}[]) {
  return rows.map(row=>({...row,path:postLinkPath(row.id,row.group_id)}));
}

const router=express.Router();
router.use(authenticate);
router.use((_req,res,next)=>{res.set("Cache-Control","private, no-store");next();});
router.get("/search",async(req,res)=>{
  const input=z.object({q:z.string().trim().min(2).max(100)}).safeParse(req.query);
  if(!input.success)return res.status(400).json({error:"Enter 2–100 search characters"});
  const [posts,groups]=await Promise.all([
    pool.query(`SELECT ${postResult} FROM posts p WHERE ${visible}
      AND ${postDocument} @@ plainto_tsquery('simple',$2)
      ORDER BY ts_rank(${postDocument},plainto_tsquery('simple',$2)) DESC,p.published_at DESC NULLS LAST,p.id LIMIT 20`,[req.user.id,input.data.q]),
    pool.query(`SELECT g.id,g.name,g.module_code FROM study_groups g WHERE ${groupDocument} @@ plainto_tsquery('simple',$1)
      ORDER BY ts_rank(${groupDocument},plainto_tsquery('simple',$1)) DESC,g.created_at DESC,g.id LIMIT 20`,[input.data.q]),
  ]);
  res.json({posts:links(posts.rows),groups:groups.rows});
});
router.get("/recommendations",async(req,res)=>{
  const posts=await pool.query(`SELECT ${postResult}, CASE WHEN EXISTS (SELECT 1 FROM module_follows f WHERE f.user_id=$1 AND f.module_year=p.module_year AND f.module_code=p.module_code) THEN 'module' ELSE 'topic' END AS reason
    FROM posts p WHERE p.group_id IS NULL AND (EXISTS (SELECT 1 FROM module_follows f WHERE f.user_id=$1 AND f.module_year=p.module_year AND f.module_code=p.module_code) OR EXISTS (SELECT 1 FROM topic_follows f WHERE f.user_id=$1 AND f.topic=p.topic))
    ORDER BY (EXISTS (SELECT 1 FROM module_follows f WHERE f.user_id=$1 AND f.module_year=p.module_year AND f.module_code=p.module_code)) DESC,p.published_at DESC NULLS LAST,p.id LIMIT 20`,[req.user.id]);
  res.json({posts:links(posts.rows)});
});
router.get("/bookmarks",async(req,res)=>{
  const posts=await pool.query(`SELECT ${postResult} FROM post_bookmarks b JOIN posts p ON p.id=b.post_id WHERE b.user_id=$1 AND ${visible} ORDER BY b.created_at DESC,b.post_id LIMIT 100`,[req.user.id]);
  res.json({posts:links(posts.rows)});
});
router.get("/bookmarks/:id",async(req,res)=>{
  const id=z.uuid().safeParse(req.params.id);
  if(!id.success)return res.status(400).json({error:"Invalid post"});
  const result=await pool.query(`SELECT EXISTS(SELECT 1 FROM post_bookmarks b WHERE b.user_id=$1 AND b.post_id=p.id) AS saved FROM posts p WHERE p.id=$2 AND ${visible}`,[req.user.id,id.data]);
  if(!result.rowCount)return res.status(404).json({error:"Post not found"});
  res.json(result.rows[0]);
});
router.put("/bookmarks/:id",async(req,res)=>{
  const id=z.uuid().safeParse(req.params.id);
  if(!id.success)return res.status(400).json({error:"Invalid post"});
  const result=await pool.query(`INSERT INTO post_bookmarks(user_id,post_id) SELECT $1,p.id FROM posts p WHERE p.id=$2 AND ${visible} ON CONFLICT(user_id,post_id) DO UPDATE SET post_id=excluded.post_id RETURNING post_id`,[req.user.id,id.data]);
  if(!result.rowCount)return res.status(404).json({error:"Post not found"});
  res.json({saved:true});
});
router.delete("/bookmarks/:id",async(req,res)=>{
  const id=z.uuid().safeParse(req.params.id);
  if(!id.success)return res.status(400).json({error:"Invalid post"});
  await pool.query("DELETE FROM post_bookmarks WHERE user_id=$1 AND post_id=$2",[req.user.id,id.data]);
  res.json({saved:false});
});
router.get("/preferences",async(req,res)=>{
  const result=await pool.query("SELECT upvotes,comments,replies FROM notification_preferences WHERE user_id=$1",[req.user.id]);
  res.json(result.rows[0]??defaults);
});
router.put("/preferences",async(req,res)=>{
  const input=preferences.safeParse(req.body);
  if(!input.success)return res.status(400).json({error:"Invalid notification preferences"});
  const {upvotes,comments,replies}=input.data;
  await pool.query(`INSERT INTO notification_preferences(user_id,upvotes,comments,replies) VALUES($1,$2,$3,$4)
    ON CONFLICT(user_id) DO UPDATE SET upvotes=excluded.upvotes,comments=excluded.comments,replies=excluded.replies`,[req.user.id,upvotes,comments,replies]);
  res.json(input.data);
});
export default router;
