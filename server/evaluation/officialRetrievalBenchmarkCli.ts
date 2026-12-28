import assert from "node:assert/strict";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { chunkDocument, sha256 } from "../ai/knowledge/chunkDocument";
import { getKnowledgeSource } from "../ai/knowledge/sourceRegistry";
import type { PoolClient } from "pg";


type Question = {id:string; source:string|null; split:string; family:string; terms:string[]; text:string; academicYear?:string};
type Document = {id:string; source:string; title:string; url:string; content:string; hash:string; fetchedAt:string; year?:string};
type Passage = {id:string; document:Document; content:string; heading:string|null};
type Ranked = {id:string; content:string; document_id:string; score:number};
const options = [{maxCharacters:1800,minimumCharacters:120,overlapCharacters:180},{maxCharacters:700,minimumCharacters:80,overlapCharacters:80}];
const weights = [0,0.25,0.55,0.75,1];
const normalize = (text:string) => text.toLowerCase().replace(/\s+/g," ").trim();
const matches = (question:Question, passage:Passage) => passage.document.source===question.source && (!question.academicYear || passage.document.year===question.academicYear) && question.terms.every(term=>normalize(passage.content).includes(normalize(term)));
async function rank(client:PoolClient, query:Question, vector:number[], weight:number, configuration:number) {
  const result=await client.query<Ranked>(`WITH q AS (SELECT websearch_to_tsquery('english',$1) AS text, $2::vector AS embedding),
  k AS (SELECT id,row_number() OVER (ORDER BY ts_rank_cd(search,q.text) DESC,id) AS rank FROM benchmark_passages CROSS JOIN q WHERE config=$4 AND ($3::text IS NULL OR year=$3) AND search @@ q.text ORDER BY rank LIMIT 50),
  v AS (SELECT id,row_number() OVER (ORDER BY benchmark_passages.embedding <=> q.embedding,id) AS rank FROM benchmark_passages CROSS JOIN q WHERE config=$4 AND ($3::text IS NULL OR year=$3) AND (benchmark_passages.embedding <=> q.embedding)<=0.65 ORDER BY rank LIMIT 50),
  fused AS (SELECT COALESCE(k.id,v.id) AS id,COALESCE($5::float/(60+k.rank),0)+COALESCE((1-$5::float)/(60+v.rank),0) AS score FROM k FULL OUTER JOIN v ON k.id=v.id WHERE ($5::float>0 AND k.id IS NOT NULL) OR ($5::float<1 AND v.id IS NOT NULL))
  SELECT p.id,p.content,p.document_id,f.score FROM fused f JOIN benchmark_passages p ON p.id=f.id ORDER BY f.score DESC,p.id LIMIT 5`,[query.text,JSON.stringify(vector),query.academicYear??null,configuration,weight]);
  return result.rows;
}
async function main(){
 const target=new URL(process.env.DATABASE_URL??"");
 assert.equal(target.pathname,"/nushub_integration_test");assert.ok(["localhost","127.0.0.1"].includes(target.hostname));
 const datasetRaw=await readFile(resolve("evaluation/official-retrieval-cases.v1.json"),"utf8");
 const dataset=JSON.parse(datasetRaw) as {version:string;cases:Question[]};
 assert.equal(new Set(dataset.cases.map(q=>q.id)).size,dataset.cases.length);
 const documents:Document[]=[];
 const lock=JSON.parse(await readFile(resolve("evaluation/official-corpus.v1.lock.json"),"utf8"));
 for(const entry of lock.documents){
  const file=entry.file;
  const preview=JSON.parse(await readFile(resolve("evaluation-results",file),"utf8"));
  const source=getKnowledgeSource(preview.sourceId);
  assert.equal(preview.sourceId,entry.source);assert.equal(preview.documents.length,1);
  for(const doc of preview.documents){
   assert.ok(source.allowedDomains.includes(new URL(doc.canonicalUrl).hostname));
   assert.equal(doc.canonicalUrl,entry.url);assert.equal(Date.parse(doc.fetchedAt),Date.parse(entry.fetchedAt));assert.equal(sha256(doc.content),entry.hash);assert.equal(doc.contentHash,entry.hash);
   // Archived inspection hashes bind the exact parsed bytes used by this experiment.
   documents.push({id:String(documents.length),source:source.id,title:doc.title,url:doc.canonicalUrl,content:doc.content,hash:sha256(doc.content),fetchedAt:doc.fetchedAt,year:doc.metadata.academic_year});
  }
 }
 // A synthetic prior-year duplicate is intentionally not presented as official.
 const calendar=documents.find(d=>d.source==="nus_registrar_calendar")!;
 documents.push({...calendar,id:"old-year-fixture",year:"AY2024/25",url:"https://example.test/fictional-old-calendar",content:"Fictional historical distractor. "+calendar.content.replaceAll("2026","2024").replaceAll("2027","2025"),hash:sha256("Fictional historical distractor. "+calendar.content.replaceAll("2026","2024").replaceAll("2027","2025"))});
 const passages=options.flatMap((option,config)=>documents.flatMap(document=>chunkDocument(document.content,{},option).map(chunk=>({id:config+":"+document.id+":"+chunk.index,document,content:chunk.content,heading:chunk.heading}))));
 const labels=options.map((_,config)=>Object.fromEntries(dataset.cases.map(question=>[question.id,passages.filter(p=>p.id.startsWith(config+":")&&matches(question,p)).map(p=>p.id)])));
 const work=await mkdtemp(join(tmpdir(),"nushub-rag-"));
 const {pool}=await import("../db");
 const client=await pool.connect();
 try{
  const input=join(work,"input.json"),output=join(work,"output.json");
  await writeFile(input,JSON.stringify({documents:passages.map(p=>p.document.title+" "+(p.heading??"")+" "+p.content),queries:dataset.cases.map(q=>q.text)}));
  execFileSync(process.env.RAG_PYTHON??"python",[resolve("evaluation/local_embeddings.py"),input,output,"--cache",resolve("../.local-tools/rag-models")],{stdio:"inherit",timeout:180000});
  const embedded=JSON.parse(await readFile(output,"utf8"));assert.equal(embedded.model,lock.model);assert.equal(embedded.revision,lock.revision);assert.deepEqual(embedded.modelFiles,lock.modelFiles);assert.equal(embedded.documents.length,passages.length);assert.equal(embedded.queries.length,dataset.cases.length);
  await client.query("BEGIN");await client.query("CREATE EXTENSION IF NOT EXISTS vector");
  await client.query(`CREATE TEMP TABLE benchmark_passages(id text PRIMARY KEY, config integer,document_id text,year text,content text, embedding vector(384),search tsvector) ON COMMIT DROP`);
  for(const [i,p] of passages.entries())await client.query("INSERT INTO benchmark_passages VALUES($1,$2,$3,$4,$5,$6::vector,setweight(to_tsvector('english',$7),'A')||setweight(to_tsvector('english',$5),'B'))",[p.id,Number(p.id.split(":")[0]),p.document.id,p.document.year??null,p.content,JSON.stringify(embedded.documents[i]),p.heading??""]);
  const results=[];
  async function evaluate(config:number,weight:number,split:string){
   const rows=[];
   for(const [index,q] of dataset.cases.entries()){
    if(q.split!==split)continue;
    const relevant=labels[config][q.id];const started=performance.now();
    const retrieved=await rank(client,q,embedded.queries[index],weight,config);
    const hits=retrieved.map(r=>relevant.includes(r.id));const first=hits.indexOf(true)+1;
    rows.push({id:q.id,positive:!!q.source,labels:relevant,returned:retrieved.map(r=>r.id),hit1:Number(!!hits[0]),hit5:Number(first>0),recall:relevant.length?hits.filter(Boolean).length/relevant.length:0,mrr:first?1/first:0,ms:performance.now()-started});
   }
   const positives=rows.filter(r=>r.positive),negatives=rows.filter(r=>!r.positive);
   const mean=(key:"hit1"|"hit5"|"recall"|"mrr")=>positives.reduce((sum,r)=>sum+r[key],0)/positives.length;
   const times=rows.map(r=>r.ms).sort((a,b)=>a-b);
   return {config,weight,split,positive:positives.length,negative:negatives.length,unlabelledPositives:positives.filter(r=>!r.labels.length).map(r=>r.id),hit1:mean("hit1"),hit5:mean("hit5"),recall5:mean("recall"),mrr:mean("mrr"),negativeCandidates:negatives.filter(r=>r.returned.length).length,p95Ms:times[Math.ceil(times.length*.95)-1],rows};
  }
  for(let config=0;config<options.length;config++)for(const weight of weights)results.push(await evaluate(config,weight,"development"));
  const selected=[...results].sort((a,b)=>b.mrr-a.mrr||b.recall5-a.recall5||a.config-b.config||a.weight-b.weight)[0];
  for(const weight of [0,0.55,1])results.push(await evaluate(0,weight,"held-out"));
  if(selected.config!==0||![0,0.55,1].includes(selected.weight))results.push(await evaluate(selected.config,selected.weight,"held-out"));
  const report={version:dataset.version,datasetSha256:sha256(datasetRaw.replace(/\r\n/g,"\n")),documentCount:documents.length,passageCount:passages.length,documents:documents.map(({content:_content,...doc})=>doc),options,selection:{config:selected.config,weight:selected.weight,metric:"development MRR then recall"},model:embedded.model,revision:embedded.revision,modelFiles:embedded.modelFiles,documentEmbeddingMs:embedded.documentMs,queryEmbeddingMs:embedded.queryMs,paidApiCost:0,results};
  await writeFile(resolve(process.argv[2]??"evaluation-results/official-retrieval-report.json"),JSON.stringify(report,null,2)+"\n");
  console.log(JSON.stringify(results.map(({rows:_rows,...result})=>result),null,2));
 }finally{await client.query("ROLLBACK");client.release();await pool.end();await rm(work,{recursive:true,force:true});}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
