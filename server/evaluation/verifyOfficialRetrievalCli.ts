import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { sha256 } from "../ai/knowledge/chunkDocument";

async function main() {
  const raw = await readFile(resolve("evaluation/official-retrieval-cases.v1.json"), "utf8");
  const dataset = JSON.parse(raw);
  const lock = JSON.parse(await readFile("evaluation/official-corpus.v1.lock.json", "utf8"));
  const report = JSON.parse(await readFile("../docs/official-retrieval-report.v1.json", "utf8"));
  assert.equal(report.datasetSha256, sha256(raw.replace(/\r\n/g, "\n")));
  assert.equal(report.version, dataset.version);
  assert.equal(report.model, lock.model);
  assert.equal(report.revision, lock.revision);
  assert.deepEqual(report.modelFiles, lock.modelFiles);
  assert.equal(report.paidApiCost, 0);
  assert.equal(report.documents.length, lock.documents.length + 1);
  for (const [index, document] of lock.documents.entries()) {
    assert.equal(report.documents[index].hash, document.hash);
    assert.equal(report.documents[index].url, document.url);
    assert.equal(Date.parse(report.documents[index].fetchedAt), Date.parse(document.fetchedAt));
  }
  assert.equal(dataset.cases.length, 100);
  assert.equal(new Set(dataset.cases.map(c => c.id)).size, 100);
  const byId = new Map(dataset.cases.map(c => [c.id, c]));
  const combinations = new Set();
  for (const result of report.results) {
    const key = [result.config, result.weight, result.split].join(":");
    assert.ok(!combinations.has(key)); combinations.add(key);
    const cases = dataset.cases.filter(c => c.split === result.split);
    assert.deepEqual(new Set(result.rows.map(r => r.id)), new Set(cases.map(c => c.id)));
    assert.equal(result.rows.length, cases.length);
    const positives = result.rows.filter(r => r.positive);
    const negatives = result.rows.filter(r => !r.positive);
    assert.equal(result.positive, positives.length);
    assert.equal(result.negative, negatives.length);
    for (const row of result.rows) {
      const question = byId.get(row.id) as {source: string|null};
      assert.equal(row.positive, Boolean(question.source));
      assert.ok(row.returned.length <= 5);
      assert.equal(new Set(row.returned).size, row.returned.length);
      const hits = row.returned.map(id => row.labels.includes(id));
      const rank = hits.indexOf(true) + 1;
      assert.equal(row.hit1, Number(Boolean(hits[0])));
      assert.equal(row.hit5, Number(rank > 0));
      assert.equal(row.recall, row.labels.length ? hits.filter(Boolean).length / row.labels.length : 0);
      assert.equal(row.mrr, rank ? 1 / rank : 0);
    }
    for (const [summary, field] of [["hit1","hit1"],["hit5","hit5"],["recall5","recall"],["mrr","mrr"]]) {
      const mean = positives.reduce((sum, row) => sum + row[field], 0) / positives.length;
      assert.equal(result[summary], mean);
    }
    assert.equal(result.negativeCandidates, negatives.filter(r => r.returned.length).length);
    assert.deepEqual(result.unlabelledPositives, positives.filter(r => !r.labels.length).map(r => r.id));
  }
  const dev = report.results.filter(r => r.split === "development").sort((a,b)=>b.mrr-a.mrr||b.recall5-a.recall5||a.config-b.config||a.weight-b.weight);
  assert.equal(dev.length, 10);
  assert.equal(report.selection.config, dev[0].config);
  assert.equal(report.selection.weight, dev[0].weight);
  for (const weight of [0,0.55,1]) assert.ok(combinations.has([0,weight,"held-out"].join(":")));
  assert.ok(combinations.has([report.selection.config,report.selection.weight,"held-out"].join(":")));
  const answerRaw = await readFile("../docs/official-answer-report.v1.json", "utf8");
  const answerReport = JSON.parse(answerRaw);
  const review = JSON.parse(await readFile("../docs/official-answer-review.v1.json", "utf8"));
  assert.equal(answerReport.datasetSha256, report.datasetSha256);
  assert.equal(answerReport.paidApiCost, 0);
  assert.equal(review.reportSha256, sha256(answerRaw.replace(/\r\n/g, "\n")));
  assert.deepEqual(new Set(answerReport.results.map(row => row.id)), new Set(dataset.cases.map(row => row.id)));
  assert.equal(answerReport.results.length, dataset.cases.length);
  const answered = answerReport.results.filter(row => row.answered);
  assert.deepEqual(new Set(review.reviews.map(row => row.id)), new Set(answered.map(row => row.id)));
  assert.equal(review.reviews.length, answered.length);
  for (const row of answered) {
    const decision = review.reviews.find(item => item.id === row.id);
    assert.equal(decision.spanSha256, row.candidate.spanSha256);
    assert.ok(["supported", "incomplete", "incorrect"].includes(decision.decision));
    assert.ok(decision.reason.length > 0);
  }
  for (const summary of answerReport.summary) {
    const rows = answerReport.results.filter(row => row.split === summary.split);
    assert.equal(summary.positive, rows.filter(row => row.positive).length);
    assert.equal(summary.negative, rows.filter(row => !row.positive).length);
    assert.equal(summary.answered, rows.filter(row => row.answered).length);
    assert.equal(summary.falseAnswers, rows.filter(row => !row.positive && row.answered).length);
    assert.equal(summary.answeredFromLabeledPassage, rows.filter(row => row.positive && row.answered && row.passageLabeled).length);
    assert.equal(summary.inputTokens, rows.reduce((sum,row)=>sum+row.inputTokens,0));
  }
  const ledger = await readFile("../docs/AI_RELEASE_COVERAGE.md", "utf8");
  const ids = [...ledger.matchAll(/^\| (E\d{3}) \|/gm)].map(match=>match[1]);
  assert.deepEqual(ids, Array.from({length:150},(_,index)=>"E"+String(index+1).padStart(3,"0")));
  console.log("Frozen retrieval and answer reports, review coverage, case ledger and ranking metrics verified");
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
