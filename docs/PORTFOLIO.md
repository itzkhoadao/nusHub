# NUSHub — software engineering portfolio

Independent student collaboration platform with React/TypeScript, Express, PostgreSQL/pgvector, Redis, Socket.IO and optional retrieval-augmented assistance. The application began as a two-person project and has been maintained primarily by Dao Anh Khoa. Engineering claims below describe implemented and tested project work. The public demo uses the existing deployment with generation disabled; the distributed architecture and measurements are local synthetic experiments.

## Demo

[Watch the silent v1.0 walkthrough](portfolio/portfolio-demo.webm) · [Reproduce locally](LOCAL_DEMO.md) · [Fault recovery recording](nushub-demo.webm)

| Discovery and search | Saved and preferences |
| --- | --- |
| ![Discovery](portfolio/01-discovery.png) | ![Saved](portfolio/02-saved.png) |
| ![Synthetic module facts](portfolio/03-module.png) | ![Chat history](portfolio/04-chat.png) |
| ![Source availability](portfolio/05-assistant.png) | ![Local operations](portfolio/06-operations.png) |

## System architecture

```mermaid
flowchart LR
    Browser[React / TanStack Query] --> Gateway[NGINX / local gateway]
    Gateway --> A[Express API A]
    Gateway --> B[Express API B]
    A --> DB[(PostgreSQL / pgvector)]
    B --> DB
    DB --> Worker[Independent outbox worker]
    Worker --> R[(Redis pub/sub)]
    R <--> A
    R <--> B
    A --> Collector[OpenTelemetry]
    B --> Collector
    Worker --> Collector
    Collector --> Jaeger
    Collector --> Prometheus
    Prometheus --> Grafana
    Prometheus --> Alertmanager
```

### Reliable messaging

```mermaid
sequenceDiagram
    participant C as Sending client
    participant A as API replica A
    participant D as PostgreSQL
    participant W as Outbox worker
    participant R as Redis
    participant B as API replica B
    participant P as Receiving client
    C->>A: POST + idempotency key
    A->>D: Transaction: sequence, message, outbox
    D-->>A: Commit
    A-->>C: 201 + durable message
    W->>D: Claim with expiring lease
    W->>R: Publish identifier
    R->>B: Notification
    B->>P: Authorized identifier event
    W->>D: Acknowledge matching lease
    P->>B: Fetch authorized message or missing history
    B->>D: Query by sequence
```

A transactional outbox closes the commit-to-publish crash window. A worker crash can redeliver an event; sequence reconciliation and client identity deduplication protect rendered history. Serialization on a single conversation is a deliberate ordering tradeoff. [Architecture decisions](ARCHITECTURE_DECISIONS.md) and [distributed reliability](MILESTONE10_RELIABILITY.md).

### AI admission and RAG

```mermaid
flowchart TD
    Q[Authenticated question] --> Gate[Redis atomic rate limit and lease]
    Gate -->|Admitted| Router[Intent and bounded request]
    Gate -->|Overloaded| Retry[429 or 503]
    Router -->|Exact module fact| Catalogue[NUSMods adapter]
    Router -->|Campus knowledge| Retrieve[Keyword + vector retrieval]
    Retrieve --> Fusion[Rank fusion and approved fresh passages]
    Fusion --> Model[Optional Gemini generation]
    Model --> Validate[Citation and output validation]
    Catalogue --> Validate
    Validate --> Stream[SSE response with backpressure]
    Stream --> Release[Release lease and persist exchange]
```

A shared token bucket and renewable ownership-token lease enforce admission across API replicas; PostgreSQL stores durable quotas and exchanges. Socket drain, deadlines and cancellation prevent slow consumers from retaining unbounded resources. Retrieval distinguishes verified source availability from generation; expired evidence is withheld. [RAG evaluation](MILESTONE8_RAG.md) and [AI architecture](../server/ai/CHATBOT_ARCHITECTURE.md).

## Technical case study

| Problem | Engineering decision | Verified outcome |
| --- | --- | --- |
| Lost messages on process crash | Transactional outbox, ordered cursors, fenced leases | Real worker/API crash recovery and duplicate-free browser rendering |
| Replica overload | Redis Lua admission, rate limits, bounded queues, SSE backpressure | Synthetic cross-replica quota, lease expiry and failure tests |
| Slow feed and history | SQL indexes, bounded pagination, pool sizing | 1,147,760 requests in 30 minutes, 100 virtual users, 151.45 ms combined p95, 0.0074% failed requests |
| Unreliable retrieval | Hybrid PostgreSQL/pgvector search and frozen benchmark | 44/45 held-out positive queries retrieved evidence in top five (97.8%); keyword alone 10/45 |
| Private search leaks | GIN text search with membership predicates | Membership revocation removes private results and saved entries; indexed selective discussion query 0.751 ms vs 19.470 ms forced scan |
| Frontend delivery | Lazy routes and asset compression | Initial JS entry 503,407 → 303,793 bytes; oversized image 1,831,765 → 335,983 bytes |
| Hard-to-diagnose failures | OTLP trace propagation, 18 Grafana panels, SLO alerts | Verified 31-span cross-process trace, live delay/scrape alert resolution, Redis and PostgreSQL recovery drills |

Benchmarks use synthetic local data and historical approved or archived source material. The RAG figure is retrieval evidence hit@5, not generation correctness. The 30-minute load test is a read-heavy HTTP workload and does not measure real-student adoption, live AI capacity or production scalability. See [raw load report](milestone10-soak.json), [SQL search plans](milestone11-discovery-plans.json), [trace and outage evidence](milestone10-lab-report.json) and [retrieval methodology](MILESTONE8_RAG.md).

## CV bullet options

Select two or three that match the role and accurately reflect your own contributions.

- Built a full-stack student community platform in TypeScript with React, Express, PostgreSQL and Redis, implementing searchable discussions, group authorization, personalization and real-time messaging.
- Designed transactional-outbox messaging with idempotent writes, fenced worker leases and sequence-based reconciliation; validated crash recovery across two API replicas using Docker Compose and Playwright.
- Profiled SQL and connection pools and load-tested two API replicas using k6, processing 1.15M synthetic requests over 30 minutes at 151 ms p95 and 0.0074% failures.
- Implemented distributed AI admission control using atomic Redis Lua token buckets, renewable leases, bounded concurrency and SSE backpressure; evaluated hybrid RAG retrieval on 45 held-out positives with 97.8% hit@5.
- Instrumented API, SQL and outbox operations with OpenTelemetry, Jaeger and Prometheus/Grafana, validating cross-process trace context and alert-driven database, Redis and worker recovery.
- Reduced the main JavaScript entry by 39.7% through route-level code splitting and verified desktop/mobile user journeys and access-control regressions in GitHub Actions.

## Interview preparation

**Why PostgreSQL and Redis together?** PostgreSQL owns durable state and transactions. Redis coordinates ephemeral delivery, rate limits and leases. Redis pub/sub can lose notifications; the application replays authorized durable history using sequence cursors.

**What does an idempotency key solve?** A client timeout can occur after a successful commit. Reusing a request key makes a retry return the prior logical result. Authentication is an exception: credentials are reevaluated and bearer tokens are never cached for replay.

**How do you avoid concurrent workers both acknowledging an event?** Atomic claims use row locks and expiring owner tokens. Only the current owner can acknowledge. Duplicates remain possible around publish/ack boundaries, so consumers deduplicate. This is a practical at-least-once pattern.

**How does backpressure differ from rate limiting?** Rate limiting bounds admissions per time window. Concurrency leases bound simultaneous active work. Backpressure waits for a slow stream's writable capacity and cancels work on disconnect/deadline. Redis coordination failure sheds optional AI work.

**Why hybrid retrieval?** Lexical search is strong for exact identifiers, vectors capture semantic similarity, and reciprocal rank fusion avoids comparing incompatible raw scores. Evaluate retrieval independently from generation, include unsupported questions, validate citations, expire sources and abstain when evidence is insufficient.

**What would change at real scale?** Measure workload mix and pool saturation, capacity-plan shared dependencies, add production backup restoration and approved monitoring, and verify provider budgets. Use the existing fault drills and SLOs as starting hypotheses. The project deliberately keeps live AI and student recruitment gated.

**How did you prove the features?** Unit and integration tests exercise concurrency and authorization; Chromium tests exercise actual UI and crash recovery; Docker verifies distributed topology, alerts and traces. The release includes reproducible fixtures and measured reports so reviewers can inspect evidence.

## Remaining operational gates

See [release notes](../RELEASE_NOTES.md) and [pilot readiness](PILOT_READINESS.md). The stable portfolio release covers local engineering and existing synthetic production smoke. Real student recruitment, unfrozen live Gemini evaluation, fresh production source delivery, provider privacy settings, Google identity, mailbox delivery and live R2 cleanup are deferred pending approval and verified configuration.
