# Milestone 15 — Offline retrieval and regression audit

The pinned local RoBERTa SQuAD2 ONNX model was rerun against the existing 100 archived cases and selected retrieval candidates. Model file hashes and dataset hash match the frozen baseline. Per-passage span scores remain available locally; the public experiment exposes aggregate scores only. `localRerankingCli.ts` compares a bounded QA-margin reranker against original retrieval order, selecting its weight using 40 development positives before evaluating the frozen 45 held-out positives and 15 negatives. No provider calls were made.

| Held-out retrieval metric | Baseline | QA reranking |
| --- | ---: | ---: |
| MRR | 0.9259 | 0.9556 |
| Hit@1 | 88.9% | 93.3% |
| Hit@5 | 97.8% | 97.8% |

The selected weight is 0.25. Reranking reorders five existing candidates and cannot recover a missing candidate. The conservative threshold of 3 remains selected under development labeled-passage precision; held-out extraction answers 8/45 positives, abstains on all 15 negatives, and prior semantic review identified incomplete answers. Development has no negatives, so threshold calibration remains limited. No production changes or accuracy claims are made. [Raw experiment](milestone15-reranking.json).

## Regression coverage review

| Surface | Executable evidence | Result/scope |
| --- | --- | --- |
| Identity, recovery, deletion | accountSafetyIntegrationCli, googleIdentityIntegrationCli, pilotIntegrationCli | Local token lifecycle, signature and invitation checks; real providers deferred |
| Private search, bookmarks, group content | moduleIntegrationCli and community browser tests | Membership revocation and outsider denial |
| Message ordering, retries, crash recovery | concurrencyPropertiesCli, outboxFailureIntegrationCli, distributed lab | Generated concurrent sends and actual failure drills |
| AI quota and slow consumers | aiAdmissionIntegrationCli, SSE tests, Redis outage | Simulated provider, lease and backpressure regressions |
| Source freshness, citation, immutable data | knowledgeVersionIntegrationCli, retrieval benchmark, existing unit tests | Archived evidence and enforced expiry; live fresh source gate remains |
| Backup/upgrade | migrationCompatibilityCli, database-recovery-drill | Isolated SQL and restore rehearsal |
| Frontend | community and frontend quality scripts | Desktop/mobile targeted audit |

The CI review exposed a local gateway WebSocket reset error. The demo now handles read errors and closes both socket ends so browser disconnects do not crash the gateway. The deployment documentation was corrected to reflect actual migration ledger refusal of older versions. Security scanning flagged ordinary roadmap prose and the ambiguous wording was removed. Existing production provider gates remain in the release ledger.
