import assert from "node:assert/strict";
import { readFile,writeFile } from "node:fs/promises";
import { sha256 } from "../ai/knowledge/chunkDocument";

type Candidate={passage:string;margin:number;spanSha256:string};
type Row={id:string;split:string;positive:boolean;candidate:Candidate|null;passageCandidates:Candidate[]};
type Ranking={id:string;labels:string[];returned:string[]};
async function main(){
  const source=JSON.parse(await readFile(process.argv[2]??"evaluation-results/m15-local-qa.json","utf8"));
  const raw=await readFile("evaluation/official-retrieval-cases.v1.json","utf8");
  const retrieval=JSON.parse(await readFile("../docs/official-retrieval-report.v1.json","utf8"));
  assert.equal(source.datasetSha256,sha256(raw.replace(/\r\n/g,"\n")));
  assert.equal(source.datasetSha256,retrieval.datasetSha256);
  const baseline=JSON.parse(await readFile("../docs/official-answer-report.v1.json","utf8"));
  assert.equal(source.model,baseline.model);assert.equal(source.revision,baseline.revision);assert.deepEqual(source.modelFiles,baseline.modelFiles);
  const cases=source.results as Row[];
  assert.equal(cases.length,100);
  const ranks=new Map<string,Ranking>(retrieval.results.filter(r=>r.config===retrieval.selection.config&&r.weight===retrieval.selection.weight).flatMap(r=>r.rows).map((r:Ranking)=>[r.id,r]));
  const score=(row:Row,weight:number)=>{
    const initial=ranks.get(row.id)!;const candidates=new Map(row.passageCandidates.map(c=>[c.passage,c]));
    const sorted=initial.returned.map((id,index)=>({id,value:index-weight*Math.max(-10,Math.min(10,candidates.get(id)?.margin??-10))})).sort((a,b)=>a.value-b.value);
    const position=sorted.findIndex(item=>initial.labels.includes(item.id));
    return {mrr:position<0?0:1/(position+1),hit1:Number(position===0)};
  };
  const ranking=(split:string,weight:number)=>{
    const positive=cases.filter(r=>r.split===split&&r.positive);
    return {weight,mrr:positive.reduce((sum,row)=>sum+score(row,weight).mrr,0)/positive.length,hit1:positive.reduce((sum,row)=>sum+score(row,weight).hit1,0)/positive.length};
  };
  const weights=[0,0.1,0.25,0.5,1];
  const development=weights.map(weight=>ranking("development",weight));
  const selected=[...development].sort((a,b)=>b.mrr-a.mrr||a.weight-b.weight)[0];
  const qa=(split:string,threshold:number)=>{
    const rows=cases.filter(row=>row.split===split);const answered=rows.filter(row=>row.candidate&&row.candidate.margin>=threshold);
    return {threshold,answered:answered.length,labeled:answered.filter(row=>row.positive&&ranks.get(row.id)!.labels.includes(row.candidate!.passage)).length,falseAnswers:answered.filter(row=>!row.positive).length};
  };
  const thresholdTrials=[3,2,1,0,-1,-2].map(threshold=>qa("development",threshold));
  // Development contains no negatives. Preserve the conservative baseline unless a candidate maintains perfect evidence precision.
  const threshold=[...thresholdTrials].filter(r=>r.labeled===r.answered).sort((a,b)=>b.answered-a.answered||b.threshold-a.threshold)[0].threshold;
  const report={datasetSha256:source.datasetSha256,model:source.model,revision:source.revision,ranking:{development,selectedWeight:selected.weight,heldOutBaseline:ranking("held-out",0),heldOutSelected:ranking("held-out",selected.weight)},abstention:{development:thresholdTrials,selectedThreshold:threshold,heldOutBaseline:qa("held-out",3),heldOutSelected:qa("held-out",threshold),limitation:"Development contains no negative examples; threshold selection uses labeled passage precision, not correctness."}};
  if(process.argv[3])await writeFile(process.argv[3],JSON.stringify(report,null,2)+"\n");
  console.log(JSON.stringify(report,null,2));
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
