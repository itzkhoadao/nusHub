# Final release acceptance ledger

The portfolio release is scoped to the no-cost engineering delivery and synthetic verification. Earlier owner-approved production gates stay open. This ledger maps each development milestone to evidence.

| Milestone | Acceptance evidence | Scope |
| --- | --- | --- |
| 1 Reliable messaging | [Design and failure behavior](ARCHITECTURE_DECISIONS.md) and CI browser/outbox tests | Implemented locally |
| 2 Discovery and personalization | [Product report](MILESTONE11_PRODUCT.md), module integration and browser fixtures | Implemented locally |
| 3 Distributed AI admission | [Architecture](../server/ai/CHATBOT_ARCHITECTURE.md), AI admission integration | Simulated provider and Redis coordination |
| 4 Retrieval and freshness | [Benchmark](retrieval-benchmark.v1.json), [coverage](AI_RELEASE_COVERAGE.md) | Frozen offline evidence |
| 5 Account safety | [Security report](MILESTONE9_SECURITY.md) | Local synthetic lifecycle; provider gates open |
| 6 Deployment and stress | [Local demo](LOCAL_DEMO.md), [production smoke](PRODUCTION_SMOKE.md), [pilot rehearsal](PILOT_READINESS.md) | Synthetic users only |
| 7 Distributed performance | [Performance report](MILESTONE7_PERFORMANCE.md), [distributed lab](DISTRIBUTED_LAB.md) | Local two-replica topology |
| 8 Advanced RAG | [RAG report](MILESTONE8_RAG.md) | Owner-approved offline closure; AI gates open |
| 9 Production security | [Security report](MILESTONE9_SECURITY.md) | Owner-approved local closure; provider gates open |
| 10 Reliability | [Reliability report](MILESTONE10_RELIABILITY.md) | Local tracing, monitoring, soak and fault drills |
| 11 Product functionality | [Product report](MILESTONE11_PRODUCT.md) | Local SQL and desktop/mobile acceptance |
| 12 Portfolio | [Case study](PORTFOLIO.md), [demo acceptance](portfolio/acceptance.json), [release notes](../RELEASE_NOTES.md) | Local release and existing deployment smoke |

## Deferred gates and ownership

| Gate | Evidence still required | Condition |
| --- | --- | --- |
| Live AI | Fresh bound production-provider factual/citation evaluation, cost and capacity measurements, provider privacy review | Owner approves provider and budget |
| Source delivery | Authorized fresh official HTML/PDF delivery, reviewed source versions and monthly audit | Source access and review approval |
| Recovery relay | Genuine approved mailbox delivery and successful recovery | Owner supplies/approves configured relay |
| Google identity | Genuine sign-in and fresh reauthentication/deletion in a controlled account | Owner approves live identity test |
| Object storage | Private R2 signed access, revocation window and physical deletion on configured bucket | Owner verifies free usage and private bucket configuration |
| Real pilot | Approved support/moderation, privacy/retention/consent, isolated deployment and genuine opt-in aggregate feedback | Owner approval after provider gates |
| Expanded hosting | Capacity planning, production backup/restore, operational monitoring and budget | Separate owner approval |

All development claims are supported by repository evidence. No new paid provider or production infrastructure was provisioned. The demo and release use synthetic accounts; genuine pilot results are unavailable.


## Final code checkpoint

Commit `48ee669` passed [required CI](https://github.com/itzkhoadao/nusHub/actions/runs/52770410568), including the new automated portfolio walkthrough, local integration and browser acceptance, distributed lab and secret scan. [Security analysis](https://github.com/itzkhoadao/nusHub/actions/runs/52770410649) and [production readiness](https://github.com/itzkhoadao/nusHub/actions/runs/52770469759) passed. The separately executed [synthetic production smoke](portfolio/production-smoke.json) passed after rate-limit cooldown. The final documentation checkpoint adds the status-only evidence.
