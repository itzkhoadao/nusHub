# NUSHub

[![CI](https://github.com/itzkhoadao/nusHub/actions/workflows/ci.yml/badge.svg)](https://github.com/itzkhoadao/nusHub/actions/workflows/ci.yml)

A student community platform for discovering NUS modules, finding study groups, sharing campus knowledge and collaborating in real time.

NUSHub combines a React/TypeScript application with a modular Express backend, reliable distributed messaging, PostgreSQL/Redis coordination and a retrieval-augmented AI assistant. It began as a two-person project and is now maintained primarily by [Dao Anh Khoa](https://github.com/itzkhoadao).

This is an independent student project. The local demo supports open registration; an optional private-pilot mode requires email-bound invitations. NUS affiliation is not verified.

## Portfolio release

**v1.0.0** · [Technical case study and CV bullets](docs/PORTFOLIO.md) · [Recorded demo](docs/portfolio/portfolio-demo.webm) · [Release notes](RELEASE_NOTES.md) · [Acceptance and open gates](docs/RELEASE_READINESS.md)

![NUSHub discovery walkthrough](docs/portfolio/01-discovery.png)

## Product features

| Area | Capabilities |
| --- | --- |
| Community | Public discussions, search, filters, voting, threaded comments and reports |
| Module discovery | Year-specific NUSMods catalogue, prerequisites, tagged discussions and study groups |
| Personalization | Persistent module and topic follows, recommendations, bookmarks and notification settings |
| Study groups | Explicit join/leave, membership roles and group-only content |
| Messaging | Direct and group chat, history pagination, attachments and reconnect recovery |
| AI assistant | Streamed, cited module and campus-service answers, source availability, saved conversations and feedback |
| Privacy and safety | Blocking, moderator review with audit history, password recovery and account deletion for password accounts |

Core community and module features work with Gemini disabled. Optional integrations require configuration. Live recovery email delivery and cloud file cleanup require an approved service configuration.

## Architecture

```mermaid
flowchart LR
    Browser[React and TypeScript] --> API1[Express API A]
    Browser --> API2[Express API B]
    API1 --> DB[(PostgreSQL and pgvector)]
    API2 --> DB
    API1 --> Redis[(Redis)]
    API2 --> Redis
    DB --> Worker[Message outbox worker]
    Worker --> Redis
    Redis --> API1
    Redis --> API2
    API1 --> RAG[AI orchestration]
    API2 --> RAG
    RAG --> DB
    RAG --> Mods[NUSMods]
    RAG --> Gemini[Gemini - optional]
```

The deployment design supports two API replicas and a separately restartable message worker. A single API can run locally with an in-process dispatcher. PostgreSQL is the durable source of truth, and Redis coordinates realtime delivery and AI admission.

### Engineering highlights

| Challenge | Implementation |
| --- | --- |
| Reliable messaging | Transactional outbox, per-conversation sequence allocation, idempotent writes and cursor pagination |
| Distributed delivery | Redis-backed Socket.IO, expiring fenced worker leases, retries and failed-event quarantine |
| Concurrent operations | PostgreSQL transactional row locks, advisory locks and unique constraints |
| AI overload | Atomic Redis Lua token bucket, renewable per-user/global leases, bounded admission and early load shedding |
| Slow streaming clients | SSE flow control with socket drain, cancellation and deadlines |
| Grounded generation | Hybrid full-text/vector retrieval, weighted reciprocal rank fusion, immutable snapshots and exact citation validation |
| Account safety | Role-checked moderation, audit records, hashed single-use reset tokens, session revocation and durable file-cleanup records |
| Delivery quality | GitHub Actions, pinned dependencies, unit/integration/browser tests, secret scanning and security analysis |

## AI assistant and evaluation

The assistant routes exact module facts to the structured NUSMods client. Broader supported questions retrieve approved official NUS passages using PostgreSQL full-text search and pgvector. Gemini receives bounded context for stateless grounded generation. Citation validation, source expiry, user ownership and request agreements are enforced on the backend.

Official-source snapshots are manually reviewed monthly. HTML evidence expires after 24 hours, and the Registrar calendar after seven days. Expired sources are withheld from new factual answers. The interface displays verification dates, official source links and dated saved answers.

AI generation remains disabled by default. Production activation requires a separate release decision covering source governance, privacy, budget and evidence quality.

The offline retrieval experiment ran 116 synthetic queries against 30 fictional passages using real PostgreSQL and pgvector queries with deterministic synonym vectors.

| Held-out evaluation | Keyword | Vector | Hybrid |
| --- | ---: | ---: | ---: |
| Evidence hit@5 (40 positives) | 80% | 100% | 100% |
| Passage recall@5 | 56.25% | 100% | 100% |
| MRR | 0.80 | 1.00 | 1.00 |
| Unsupported/ambiguous queries returning candidates (16) | 4 | 4 | 4 |

These results measure the local retrieval pipeline. They do not establish live Gemini accuracy, production throughput or factual false-answer rates.

- [Retrieval benchmark results](docs/retrieval-benchmark.v1.json)
- [AI release coverage inventory](docs/AI_RELEASE_COVERAGE.md)
- [AI architecture](server/ai/CHATBOT_ARCHITECTURE.md)
- [Knowledge governance and release policy](server/ai/knowledge/README.md)

## Technology stack

| Layer | Tools |
| --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS, TanStack Query |
| Backend | Node.js, Express, TypeScript, Socket.IO |
| Persistence | PostgreSQL, pgvector, SQL migrations |
| Coordination | Redis, Lua scripts, Redis Socket.IO adapter |
| Authentication | JWT, bcrypt, optional Google Sign-In |
| AI/RAG | Gemini SDK, NUSMods, PostgreSQL full-text search, pgvector |
| Storage | Optional Cloudflare R2-compatible object storage |
| Testing and delivery | Node test runner, Supertest, Vitest, Playwright, Docker Compose, GitHub Actions |

## Run locally

Requires Node.js 22.3+, npm, Git and PostgreSQL with pgvector. Docker is recommended for the isolated development/test services. No Gemini, Google OAuth, mail or object storage credentials are required for basic local development.

### 1. Clone and start databases

```bash
git clone https://github.com/itzkhoadao/nusHub.git
cd nusHub/server
docker compose -p nushub-local -f compose.integration.yaml up -d --wait
npm ci
```

The Compose fixture binds PostgreSQL to localhost port 55433 and Redis to localhost port 56379. Use a separate project/database for personal data and destructive test scenarios.

Create `server/.env` using [the environment template](server/.env.example). For the disposable local fixture, set:

```env
PORT=5000
DATABASE_URL=postgresql://nushub_test:local_fixture_only@127.0.0.1:55433/nushub_integration_test
JWT_SECRET=replace_with_a_local_random_secret_at_least_32_characters
CLIENT_URL=http://localhost:5173
AI_ENABLED=false
ACCOUNT_FILE_CLEANUP_ENABLED=false
```

Leave unused Google, R2, Gemini and recovery relay configuration unset. Generate a separate strong JWT secret for each deployment.

```bash
npm run dev
```

The backend applies pending migrations automatically and listens on port 5000. Numbered SQL migrations are immutable after application.

The API exposes `/health/live` and `/health/ready`. Mutating API requests require an `Idempotency-Key` (8–128 URL-safe characters); the client handles bounded retries using the same key.

For Redis-backed distributed messaging, set `REDIS_URL=redis://127.0.0.1:56379` in the server environment and run the worker in a separate terminal from `server/`:

```bash
npm run worker:messages
```

### 2. Start the frontend

In another terminal, from the repository root:

```bash
cd client
npm ci
```

Create `client/.env` with `VITE_API_URL=http://localhost:5000`, then:

```bash
npm run dev
```

Open http://localhost:5173.

### 3. Optional integrations

| Configuration | Purpose |
| --- | --- |
| `GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID` | Google Sign-In |
| `REDIS_URL` | Shared AI admission and cross-replica messaging |
| R2 credentials | Attachment and profile media storage |
| `RECOVERY_MAIL_URL`, `RECOVERY_MAIL_TOKEN` | Approved private recovery-email relay |
| `ACCOUNT_FILE_CLEANUP_ENABLED=true` | Process pending storage deletions against configured object storage |
| `AI_ENABLED=true`, `GEMINI_API_KEY` | AI development after explicit provider and budget approval |

For production, keep AI disabled until its release gates are satisfied. See [deployment operations](.github/DEPLOYMENT.md) for infrastructure and configuration requirements.

## Testing

From `server/` run `npm run check` for lint, 204 unit/API tests and build. From `client/` run `npm run lint`, `npm test` and `npm run build` (8 client unit tests at the latest local checkpoint).

With an empty isolated Compose fixture and `DATABASE_URL` set as above, `AI_ENABLED=false`, run:

```bash
npx tsx database/communityIntegrationCli.ts
npx tsx database/moduleIntegrationCli.ts
npx tsx database/aiAdmissionIntegrationCli.ts
npx tsx evaluation/retrievalBenchmarkCli.ts
npx tsx database/accountSafetyIntegrationCli.ts
```

The integration suite covers concurrent membership, 250-message paging, module follows, AI overload and lease recovery, evidence expiry, moderation, blocking, single-use reset and anonymized account deletion. It uses local PostgreSQL/Redis and simulated providers. GitHub CI additionally runs authenticated Chromium acceptance tests with disposable accounts and dependency/security checks. The account-safety implementation commit passed CI and security analysis.

## Production demonstration

The existing [public demo](https://nushub.vercel.app) passed synthetic desktop/mobile and API smoke verification with AI disabled. See [production evidence](docs/PRODUCTION_SMOKE.md). The private student pilot is prepared and real recruitment is deferred.

## Project status

| Milestone | Status |
| --- | --- |
| 1. Reliable messaging | Implemented and integration-tested |
| 2. Module discovery and personalization | Implemented and integration-tested |
| 3. Distributed AI admission and backpressure | Implemented and integration-tested |
| 4. Retrieval evaluation and freshness visibility | Offline benchmark and source status implemented |
| 5. Account safety | Core implementation and local tests passed; external delivery and Google-only deletion remain pending |
| 6. Deployment, observability, stress tests and student pilot | Local and production smoke, benchmark and mobile acceptance verified; real pilot deferred |
| 7. Distributed messaging and performance | Local distributed implementation, load tests, monitoring and recovery verified |
| 8. Advanced RAG evaluation | Completed under owner-approved no-cost scope; production AI release gates deferred |
| 9. Production security and account lifecycle | Completed under owner-approved no-cost scope; live provider release gates deferred |
| 10. Advanced observability and reliability | Completed locally; distributed tracing, monitoring, soak and fault drills verified |
| 11. Product functionality and UX | Indexed discovery, recommendations, bookmarks, notification preferences and desktop/mobile acceptance verified |
| 12. Final release and portfolio evidence | Portfolio release, reproducible demo and evidence ledger; real pilot deferred |

The current engineering delivery plan and acceptance evidence are maintained in [plan.md](plan.md). Production readiness and real-provider benchmarks remain open.

## Post-release engineering

The post-v1.0 plan adds generative concurrency tests, migration compatibility and recovery automation, accessibility and browser performance auditing, offline RAG improvements and release automation. See [advanced testing and recovery](docs/MILESTONE13_ENGINEERING.md), [compiled-browser quality](docs/MILESTONE14_QUALITY.md), [offline reranking and regression audit](docs/MILESTONE15_OFFLINE_AUDIT.md), [release automation](docs/MILESTONE16_RELEASE_AUTOMATION.md) and [the roadmap](plan.md).

## Community discovery and personalization

Signed-in users can search modules, discussion text and study groups from Discover. Recommendations use followed modules and topics, and Saved stores bookmarks and notification preferences across sessions. Private group discussion results require current membership. Route-level code splitting reduced the main JavaScript chunk by approximately 40%; see the [product and UX report](docs/MILESTONE11_PRODUCT.md) for the search index experiment, browser acceptance and bundle measurements.

## Distributed architecture lab

Run two compiled API replicas, an independent worker, PostgreSQL, Redis, NGINX, OpenTelemetry, Jaeger, Prometheus, Grafana and Alertmanager locally with Docker Compose. See the [distributed lab guide](docs/DISTRIBUTED_LAB.md) for setup, acceptance checks and operational instructions.

## Advanced RAG evaluation

A frozen official-archive benchmark compares PostgreSQL keyword, vector and hybrid retrieval using local semantic embeddings. On 45 held-out positives, vector and hybrid hit@5 were 97.8%; keyword hit@5 was 22.2%. An independent local extractive QA experiment abstained on 15/15 unsupported questions with low answerable coverage. See the [evaluation report](docs/MILESTONE8_RAG.md) for methodology, raw evidence and release boundaries.

## Reliability benchmark

Milestone 10 adds cross-process HTTP, database and outbox tracing, 18 monitoring panels, SLO alert rules and a 30-minute synthetic soak. The soak processed 1,147,760 requests at 151 ms p95 and a 0.0074% HTTP failure rate. See [observability and reliability evidence](docs/MILESTONE10_RELIABILITY.md).

Milestone 7 extended the local benchmark to 100 users across two API replicas. The 15-minute soak processed 615,738 requests with zero HTTP failures and combined p95 181 ms. See the [performance engineering report](docs/MILESTONE7_PERFORMANCE.md) for SQL plans, pool experiments, hot-room contention and Redis outage recovery.

A local two-replica stress drill at 50 simulated users measured feed p95 55–84 ms, history p95 75–106 ms and delivery p95 382–504 ms across three tuned runs. There were no missing deliveries or duplicate socket notifications. Worker restart recovery took about 1.43 seconds. See [raw results](docs/local-load-report.json), [incident drill](docs/LOCAL_INCIDENT_DRILL.md), [architecture decisions](docs/ARCHITECTURE_DECISIONS.md) and [local demo](docs/LOCAL_DEMO.md).

The [recorded browser demo](docs/nushub-demo.webm) shows the community and recovery journey. See [k6 results](docs/k6-load-report.json) for the single-replica HTTP stress tests and [local demo guide](docs/LOCAL_DEMO.md) for reproduction.

## Repository layout

```text
nusHub/
  client/                 React application
  server/
    ai/                   Provider, retrieval and conversation orchestration
    auth/                 Authentication and account-safety policies
    database/             Worker and integration scenarios
    evaluation/           Reproducible AI evaluation
    migrations/           Immutable SQL schema migrations
    routes/               HTTP endpoints
  .github/                CI and deployment operations
  docs/                   Published benchmark and release coverage evidence
  plan.md                 Engineering roadmap and acceptance records
```

## Security and license

Report vulnerabilities privately through the process in [SECURITY.md](SECURITY.md).

No formal license has been added yet.
