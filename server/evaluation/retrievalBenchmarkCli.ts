import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { writeFile } from "node:fs/promises";
import { PostgresKnowledgeRepository } from "../ai/knowledge/PostgresKnowledgeRepository";
import { getSourceAvailability } from "../ai/knowledge/sourceAvailability";

// Fixed fictional topic families, with passage labels determined before search.
const version = "synthetic-retrieval-v1";
const families = [
  ["library borrowing","book loans","renewal","loan renewal"],
  ["campus shuttle","bus travel","route","transport route"],
  ["calendar reading","study break","reading","reading week"],
  ["student housing","residence rooms","housing","room allocation"],
  ["IT password","account access","password","credential reset"],
  ["student clubs","society activities","clubs","club registration"],
  ["module registration","course enrollment","module","course selection"],
  ["career guidance","job coaching","career","internship advice"],
  ["sports facilities","exercise venues","sports","gym access"],
  ["financial assistance","study funding","financial","aid application"],
];
const variants = (topic:string, synonym:string, term:string, phrase:string) => [
  topic, synonym, phrase, term, "where "+topic, "how "+synonym,
  topic+" procedure", phrase+" details", synonym+" information", term+" guidance",
];
const hash = (text:string)=>createHash("sha256").update(text).digest("hex");
const vector = (family:number) => Array.from({length:768}, (_,i)=>i===family ? 1 : 0);
// A deterministic synonym dictionary simulates semantic similarity without provider calls.
function embed(text:string) {
  const matched=families.findIndex(family=>family.some(term=>text.includes(term)));
  return vector(matched<0?20:matched);
}
const literal = (v:number[])=>"["+v.join(",")+"]";
const modes = ["keyword","vector","hybrid"] as const;

async function main() {
  const url=new URL(process.env.DATABASE_URL??"");
  assert.equal(url.pathname,"/nushub_integration_test");
  assert.ok(["127.0.0.1","localhost"].includes(url.hostname));
  const {pool}=await import("../db");
  const {runMigrations}=await import("../database/migrate");
  await runMigrations();
  const client=await pool.connect();
  try {
    await client.query("BEGIN");
    const repository=new PostgresKnowledgeRepository(client as unknown as Pool);
    const source="nus_libraries";
    assert.equal((await client.query("SELECT id FROM ai_sources WHERE id=$1",[source])).rowCount,0,"Use an empty isolated evaluation database");
    await client.query(`INSERT INTO ai_sources(id,name,owner,trust_tier,base_url,allowed_domains,content_types,max_staleness_hours,enabled,registry_version) VALUES($1,'Fictional benchmark','Fixture','T1','https://example.test',ARRAY['example.test'],ARRAY['text/html'],24,true,'fixture')`,[source]);
    const run=(await client.query("INSERT INTO ai_ingestion_runs(source_id,requested_url) VALUES($1,'https://example.test') RETURNING id",[source])).rows[0].id;
    const snapshot=(await client.query(`INSERT INTO ai_source_versions(source_id,ingestion_run_id,status,content_hash,fetched_at,verified_at,published_at,embedding_model,embedding_dimensions) VALUES($1,$2,'published',$3,NOW(),NOW(),NOW(),'gemini-embedding-001',768) RETURNING id`,[source,run,hash(version)])).rows[0].id;
    const labels=new Map<number,string[]>();
    for(const [i,[topic,synonym,term,phrase]] of families.entries()){
      const document=(await client.query(`INSERT INTO ai_documents(source_version_id,canonical_url,title,content_type,content_hash,fetched_at) VALUES($1,$2,$3,'text/html',$4,NOW()) RETURNING id`,[snapshot,"https://example.test/"+i,topic,hash(topic)])).rows[0].id;
      for(const [j,content] of [topic+" "+phrase+" procedure fictional alpha",synonym+" "+term+" guidance fictional beta",topic+" historical obsolete policy"].entries()){
        const year=j===2?"2025-2026":"2026-2027";
        const result=await client.query(`INSERT INTO ai_chunks(document_id,source_version_id,source_id,chunk_index,heading,content,content_hash,token_estimate,metadata,embedding_model,embedding_dimensions,embedding) VALUES($1,$2,$3,$4,$5,$6,$7,12,$8,'gemini-embedding-001',768,$9::vector) RETURNING id::text`,[document,snapshot,source,j,topic,content,hash(content),JSON.stringify({academic_year:year}),literal(embed(content))]);
        if(j<2) labels.set(i,[...(labels.get(i)??[]),result.rows[0].id]);
      }
    }
    const cases=families.flatMap((family,i)=>variants(...family as [string,string,string,string]).map((text,j)=>({id:`F${i}-${j}`,text,family:i,relevant:labels.get(i)!,split:i<6?"development":"held-out"})));
    for(let i=0;i<12;i++) cases.push({id:"N"+i,text:"unrelated fictional astronomy "+i,family:20,relevant:[],split:"held-out"});
    // Ambiguous cross-topic questions have no single labeled answer.
    for(let i=0;i<4;i++) cases.push({id:"A"+i,text:families[i][0]+" or "+families[i+1][0],family:20,relevant:[],split:"held-out"});
    const reports=[];
    for(const mode of modes){
      const rows=[];
      for(const item of cases){
        const start=performance.now();
        const retrieved=await repository.hybridSearch({candidateLimit:50,embedding:embed(item.text),embeddingDimensions:768,embeddingModel:"gemini-embedding-001",filters:{sourceIds:[source],academicYear:"2026-2027"},limit:5,maxSemanticDistance:0.55,text:item.text,rankingMode:mode});
        const hits=retrieved.map(row=>item.relevant.includes(row.chunkId));
        const rank=hits.indexOf(true)+1;
        rows.push({...item, retrieved:retrieved.map(r=>r.content),hit1:!!hits[0],hit5:rank>0,recall:item.relevant.length?hits.filter(Boolean).length/item.relevant.length:0,rr:rank?1/rank:0,unsupportedCandidates:item.relevant.length===0&&retrieved.length>0,ms:performance.now()-start});
        assert.ok(retrieved.every(r=>r.metadata.academic_year==="2026-2027"));
      }
      for(const split of ["development","held-out"]){
        const selected=rows.filter(row=>row.split===split);
        const positive=selected.filter(row=>row.relevant.length);
        const negative=selected.filter(row=>!row.relevant.length);
        const mean=(key:"hit1"|"hit5"|"recall"|"rr")=>positive.reduce((sum,row)=>sum+Number(row[key]),0)/positive.length;
        const times=selected.map(row=>row.ms).sort((a,b)=>a-b);
        reports.push({mode,split,positive:positive.length,negative:negative.length,hit1:mean("hit1"),hit5:mean("hit5"),recall5:mean("recall"),mrr:mean("rr"),unsupportedCandidates:negative.filter(row=>row.unsupportedCandidates).length,p95Ms:times[Math.ceil(times.length*.95)-1],exampleFailures:positive.filter(row=>!row.hit5).slice(0,3).map(row=>({id:row.id,text:row.text,retrieved:row.retrieved})),paidApiCost:0});
      }
    }
    assert.equal((await getSourceAvailability(client as unknown as Pool)).find(s=>s.id===source)?.status,"available");
    await client.query("UPDATE ai_source_versions SET verified_at=NOW()-interval '25 hours' WHERE id=$1",[snapshot]);
    for(const rankingMode of modes) assert.equal((await repository.hybridSearch({candidateLimit:50,embedding:vector(0),embeddingDimensions:768,embeddingModel:"gemini-embedding-001",filters:{sourceIds:[source]},limit:5,maxSemanticDistance:.55,text:families[0][0],rankingMode})).length,0);
    const expired=(await getSourceAvailability(client as unknown as Pool)).find(s=>s.id===source);
    assert.equal(expired?.status,"expired");
    assert.ok(expired?.lastVerifiedAt);
    assert.match(expired?.url??"",/^https:\/\/nus.edu.sg\//);
    const report={version,caseCount:cases.length,method:"Real PostgreSQL full-text and pgvector SQL; deterministic topic vectors. Fictional dataset, synonym dictionary vectors, no provider generation. Unsupported candidates are a retrieval proxy; false-answer rate is not measured; ambiguous queries require clarification at answer time.",reports};
    console.log(JSON.stringify(report,null,2));
    if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(report,null,2)+"\n");
  } finally {await client.query("ROLLBACK");client.release();await pool.end();}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
