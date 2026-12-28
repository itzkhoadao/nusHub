# Milestone 8 — Advanced RAG evaluation

**Status: completed under the owner-approved no-cost scope.** The owner deferred real Gemini evaluation and verified production source delivery. All 200 server tests, required CI checks, security analysis and production smoke tests passed at commit 981f2b3. No additional paid services were used.

## Results

The frozen official-document benchmark contains 100 questions (40 development positives, 45 held-out positives, 15 held-out unsupported or ambiguous questions). Seven official document previews and one synthetic wrong-year distractor produce 104 passages across two chunk configurations. Six previews were captured in October 2026 and one library homepage was inspected on December 28. The archives are historical evaluation material, never fresh production evidence. Exact document hashes, source URLs, timestamps and model identities are in [the lock file](../server/evaluation/official-corpus.v1.lock.json). The full source bytes stay local under the existing ignored evaluation-results directory.

| Held-out retrieval mode | Hit@1 | Hit@5 | Passage recall@5 | MRR | Negative candidates |
| --- | ---: | ---: | ---: | ---: | ---: |
| Keyword | 22.2% | 22.2% | 22.2% | .222 | 1/15 |
| Vector | 88.9% | 97.8% | 97.8% | .926 | 15/15 |
| Hybrid (55/45) | 88.9% | 97.8% | 97.8% | .926 | 15/15 |

The smaller 700-character chunks underperformed 1800-character chunks on development MRR. Vector-only tied with hybrid across the tested fusion weights; it was selected by the predefined deterministic tie-break. The one held-out miss was R13-3, a disability/accessibility email question retrieved unrelated material. The lexical baseline uses PostgreSQL websearch_to_tsquery, which is strict for multiword paraphrases. A second run with the same locked corpus reproduced these ranking metrics. The original p95 SQL retrieval was approximately 1–3 ms; offline BGE query inference took about 1.1 seconds for all 100 queries, and passage embedding about 34 seconds. This tiny, topic-partitioned corpus experiment does not measure hosted latency. Production Gemini indexing and ranking settings remain unchanged.

## Answer experiment

A separate local quantized RoBERTa SQuAD2 model extracted spans from the selected retrieval candidates. A fixed no-answer margin of 3 was used. The agent reviewed all 10 emitted spans and assessed their completeness against the original questions and passage labels. On held-out questions, eight of 45 answerable questions were answered; seven were complete and supported, one incomplete. All 15 unsupported questions abstained. On development, both emitted answers were incomplete. Held-out p95 CPU inference was 2.46 seconds with 68,921 input tokens across all 60 questions. The conservative model is therefore unsuitable as a drop-in production answer engine. Its outputs are directly extracted spans, so no generative output token count was measured. Paid API spend was zero. The results are scoped to this model and dataset.

- [Retrieval report](official-retrieval-report.v1.json)
- [Answer report](official-answer-report.v1.json)
- [Agent review](official-answer-review.v1.json)
- [E001–E150 coverage ledger](AI_RELEASE_COVERAGE.md)

## Reproduction

Run the existing isolated PostgreSQL/pgvector fixture. With approval for the free model downloads, install fastembed 0.7.4 in a local Python virtual environment. The scripts load pinned BGE-small and RoBERTa ONNX revisions from .local-tools/rag-models. Use RAG_PYTHON to point to the Python executable. The local model cache and exact source previews must be present. The retrieval script rejects mismatched corpus/model hashes and refuses non-loopback database targets. The model inference is local; the QA runtime loads files directly and the embedding runtime uses its offline setting. Never provide production credentials or enable Gemini for this experiment.

From server/:

```sh
npm run eval:official -- evaluation-results/official-retrieval-repeat.json
npx tsx evaluation/officialAnswerBenchmarkCli.ts
npx tsx evaluation/verifyOfficialRetrievalCli.ts
npx tsx database/knowledgeVersionIntegrationCli.ts
npm run ai:freshness
```

The answer CLI writes a new report under evaluation-results and an adjacent private output containing extracted spans. It refuses to overwrite existing files. Provide a new output path for each repeat and generate a new bound review if publishing results. The CI verifier recomputes retrieval metrics, validates dataset and corpus/model identities, checks answer totals and agent-review bindings, and covers all 150 release inventory IDs. CI also runs the fictional real-SQL ranking benchmark and the approved publication/failed-drift/fresh-reapproval rollback drill. The local official benchmark requires archive/model files that are intentionally not committed. The ledger now maps 72 case IDs to scoped local or historical evidence, including 24 new empty-evidence abstention scenarios, live library opening abstention, oversized input rejection and a private-record joining refusal. The remaining 78 are explicitly unsupported or unverified; these checks do not certify factual answers when evidence exists.

## Monthly operator workflow and deferred production AI gates

Use `npm run ai:freshness` against an explicitly selected database as a read-only inventory of last verification, expiry and next action. Monthly inspect the registered manifests, review changed content, generate a fresh source approval and publish only through the approved ingestion service. Republish a previous immutable version only after refetch and fresh content approval. The local database drill confirms changed-content rejection leaves the previous version published, a new reviewed version supersedes it, and fresh approval of the original bytes restores the original version without redundant embedding. The production retrieval freshness checks remain authoritative.

Direct inspection of the Registrar PDF and a library homepage succeeded on December 28; the five curated HTML source manifests returned access-control pages. No attempted bypass was used. The local snapshots therefore remain archival, and the production ingestion channel for those protected pages remains unresolved. The library homepage preview is experimental and does not replace the curated library manifest.

Production AI remains disabled. The Phase 5 release policy requires a fresh full bound provider evaluation after safety or retrieval changes; Gemini use is outside the latest owner authorization. Live generation quality, actual provider token cost and concurrency capacity, live E-case factual evidence, authorized production source delivery and provider data-setting review are deferred by the owner until production AI release. They remain release prerequisites and production AI stays disabled. The local milestone is closed.
