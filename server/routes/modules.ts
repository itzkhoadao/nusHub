import express from "express";
import authenticate from "../middleware/authenticate";
import { pool } from "../db";
import { env } from "../config/env";
import { NusModsClient } from "../ai/retrieval/NusModsClient";
import { parseAcademicYear } from "../ai/domain/moduleInput";
import { moduleIdentity, validTopic } from "../utils/moduleIdentity";
import { respondWithCaughtError } from "../middleware/errorHandler";

const provider = new NusModsClient({
  cacheMaxEntries: env.AI_NUSMODS_CACHE_MAX_ENTRIES,
  cacheTtlMs: env.AI_NUSMODS_CACHE_TTL_MS,
  maxStalenessMs: env.AI_NUSMODS_MAX_STALENESS_MS,
  maxDocumentBytes: env.AI_NUSMODS_MAX_DOCUMENT_BYTES,
  timeoutMs: env.AI_NUSMODS_FETCH_TIMEOUT_MS,
});

export function createModuleRouter(client: Pick<NusModsClient,"getModule"|"listModules"> = provider) {
  const router = express.Router();

  router.get("/:year", async (req,res) => {
    let year: string;
    try { year = parseAcademicYear(req.params.year).apiValue; }
    catch { return res.status(400).json({error:"Invalid academic year"}); }
    const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
    if (search.length > 100) return res.status(400).json({error:"Search is too long"});
    try {
      const result = await client.listModules(year);
      const matches = result.modules.filter(item=> /^[A-Z]{1,4}[0-9]{4}[A-Z]{0,2}$/.test(item.moduleCode) && (!search || item.moduleCode.toLowerCase().includes(search) || item.title.toLowerCase().includes(search)));
      matches.sort((a,b)=>{
        const rank=(item:typeof a)=>item.moduleCode.toLowerCase()===search?0:item.moduleCode.toLowerCase().startsWith(search)?1:2;
        return rank(a)-rank(b)||a.moduleCode.localeCompare(b.moduleCode);
      });
      res.json({status:"found",modules:matches.slice(0,50),total:matches.length,source:result.source});
    } catch {
      res.json({status:"unavailable",modules:[],total:0});
    }
  });

  router.get("/:year/:code", async (req,res) => {
    let identity: ReturnType<typeof moduleIdentity>;
    try { identity = moduleIdentity(req.params.year,req.params.code); }
    catch { return res.status(400).json({error:"Invalid module or academic year"}); }
    try {
      const result = await client.getModule(identity.year,identity.code);
      if(result.status !== "found") return res.json(result);
      const m = result.module;
      res.json({status:"found", source:result.source, module:{
        moduleCode:m.moduleCode,title:m.title,description:m.description,moduleCredit:m.moduleCredit,
        department:m.department,faculty:m.faculty, prerequisite:m.prerequisite,prerequisiteRule:m.prerequisiteRule,
        prereqTree:m.prereqTree,preclusion:m.preclusion,corequisite:m.corequisite,
        semesters:m.semesterData.map(s=>({semester:s.semester,examDate:s.examDate,examDuration:s.examDuration})),
      }});
    } catch {
      res.json({status:"unavailable"});
    }
  });
  return router;
}

export function createFollowsRouter() {
  const router = express.Router();
  router.use(authenticate);
  router.use((_req,res,next)=>{res.set("Cache-Control","private, no-store");next();});
  router.get("/", async (req,res)=>{
    try {
      const [modules,topics] = await Promise.all([
        pool.query("SELECT module_year,module_code FROM module_follows WHERE user_id=$1 ORDER BY module_year DESC,module_code",[req.user.id]),
        pool.query("SELECT topic FROM topic_follows WHERE user_id=$1 ORDER BY topic",[req.user.id]),
      ]);
      res.json({modules:modules.rows,topics:topics.rows.map(row=>row.topic)});
    } catch(error){respondWithCaughtError(req,res,error);}
  });
  for(const method of ["put","delete"] as const){
    router[method]("/modules/:year/:code",async(req,res)=>{
      let identity: ReturnType<typeof moduleIdentity>;
      try{identity=moduleIdentity(req.params.year,req.params.code);}
      catch{return res.status(400).json({error:"Invalid module or academic year"});}
      try{
        await pool.query(method==="put" ?
          "INSERT INTO module_follows(user_id,module_year,module_code) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING":
          "DELETE FROM module_follows WHERE user_id=$1 AND module_year=$2 AND module_code=$3",
          [req.user.id,identity.year,identity.code]);
        res.json({followed:method==="put"});
      }catch(error){respondWithCaughtError(req,res,error);}
    });
    router[method]("/topics/:topic",async(req,res)=>{
      if(!validTopic(req.params.topic))return res.status(400).json({error:"Invalid topic"});
      try{
        await pool.query(method==="put"?
          "INSERT INTO topic_follows(user_id,topic) VALUES ($1,$2) ON CONFLICT DO NOTHING":
          "DELETE FROM topic_follows WHERE user_id=$1 AND topic=$2",[req.user.id,req.params.topic]);
        res.json({followed:method==="put"});
      }catch(error){respondWithCaughtError(req,res,error);}
    });
  }
  return router;
}
