import assert from "node:assert/strict";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { chunkDocument, sha256 } from "../ai/knowledge/chunkDocument";

async function main() {
  const raw=await readFile(resolve("evaluation/official-retrieval-cases.v1.json"),"utf8");
  const cases=JSON.parse(raw).cases;
  const lock=JSON.parse(await readFile(resolve("evaluation/official-corpus.v1.lock.json"),"utf8"));
  const retrieval=JSON.parse(await readFile(resolve("../docs/official-retrieval-report.v1.json"),"utf8"));
  assert.equal(retrieval.datasetSha256,sha256(raw.replace(/\r\n/g,"\n")));
  const outputPath=resolve(process.argv[2]??"evaluation-results/official-answer-repeat.json");
  const privatePath=outputPath+".private.json";
  const passages=new Map<string,string>();
  const config=retrieval.selection.config;
  for(const [index,entry] of lock.documents.entries()){
    const preview=JSON.parse(await readFile(resolve("evaluation-results",entry.file),"utf8"));
    const doc=preview.documents[0];
    assert.equal(sha256(doc.content),entry.hash);
    for(const chunk of chunkDocument(doc.content,{},retrieval.options[config]))passages.set(config+":"+index+":"+chunk.index,chunk.content);
    if(index===0){
      const old="Fictional historical distractor. "+doc.content.replaceAll("2026","2024").replaceAll("2027","2025");
      for(const chunk of chunkDocument(old,{},retrieval.options[config]))passages.set(config+":old-year-fixture:"+chunk.index,chunk.content);
    }
  }
  const rows=retrieval.results.filter(r=>r.config===config&&r.weight===retrieval.selection.weight).flatMap(r=>r.rows);
  assert.equal(rows.length,cases.length);
  const input=rows.map(row=>({id:row.id,question:cases.find(c=>c.id===row.id).text,passages:row.returned.map(id=>({id,content:passages.get(id)}))}));
  const work=await mkdtemp(join(tmpdir(),"nushub-qa-"));
  try{
    await writeFile(join(work,"in.json"),JSON.stringify(input));
    execFileSync(process.env.RAG_PYTHON??"python",[resolve("evaluation/local_answers.py"),join(work,"in.json"),join(work,"out.json"),"--cache",resolve("../.local-tools/rag-models")],{stdio:"inherit",timeout:900000});
    const output=JSON.parse(await readFile(join(work,"out.json"),"utf8"));
    const results=output.results.map(result=>{
      const question=cases.find(c=>c.id===result.id);
      const row=rows.find(r=>r.id===result.id);
      const candidate=result.candidate;
      if(candidate)assert.equal(passages.get(candidate.passage)?.slice(candidate.start,candidate.end),candidate.answer);
      for(const span of result.passageCandidates??[]){if(span)assert.equal(passages.get(span.passage)?.slice(span.start,span.end),span.answer);}
      return {id:result.id,split:question.split,positive:!!question.source,answered:result.answered,passageLabeled:!!candidate&&row.labels.includes(candidate.passage),candidate: candidate?{passage:candidate.passage,margin:candidate.margin,spanLength:candidate.answer.length,spanSha256:sha256(candidate.answer)}:null,passageCandidates:result.passageCandidates?.filter(Boolean).map(c=>({passage:c.passage,margin:c.margin,spanLength:c.answer.length,spanSha256:sha256(c.answer)})),inputTokens:result.inputTokens,latencyMs:result.latencyMs};
    });
    const summarize=(split:string)=>{
      const selected=results.filter(r=>r.split===split),positive=selected.filter(r=>r.positive),negative=selected.filter(r=>!r.positive);
      const answers=selected.filter(r=>r.answered),times=selected.map(r=>r.latencyMs).sort((a,b)=>a-b);
      return {split,positive:positive.length,negative:negative.length,answered:answers.length,answeredFromLabeledPassage:positive.filter(r=>r.answered&&r.passageLabeled).length,falseAnswers:negative.filter(r=>r.answered).length,p95Ms:times[Math.ceil(times.length*.95)-1],inputTokens:selected.reduce((sum,r)=>sum+r.inputTokens,0)};
    };
    const report={model:output.model,revision:output.revision,modelFiles:output.modelFiles,threshold:output.threshold,datasetSha256:sha256(raw.replace(/\r\n/g,"\n")),paidApiCost:0,method:"Extractive QA, threshold fixed before inference. Labeled passage is evidence provenance, not semantic correctness. Raw answers retained locally for agent review.",summary:["development","held-out"].map(summarize),results};
    await writeFile(privatePath,JSON.stringify(output,null,2),{flag:"wx"});
    await writeFile(outputPath,JSON.stringify(report,null,2)+"\n",{flag:"wx"});
    console.log(report.summary);
  }finally{await rm(work,{recursive:true,force:true});}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
