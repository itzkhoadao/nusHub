# NUSHub v1.0.0 — portfolio release

This release packages the completed no-cost development scope of the 12-milestone plan. It is a stable engineering and synthetic-demo checkpoint for an independent student project. Production AI and a real-student pilot remain gated.

## Highlights

- Reliable community messaging with PostgreSQL transactions, idempotent sends, ordered history, Redis Socket.IO fan-out and a separately restartable outbox worker.
- Search, year-specific module discovery, follow-based recommendations, private bookmarks and notification preferences; membership checks for private content.
- Distributed AI admission and streaming backpressure, hybrid retrieval and source freshness/citation validation. Live generation remains disabled by default.
- Account lifecycle and moderation, session revocation, signed attachment access, local recovery relay and storage lifecycle validation.
- Docker Compose distributed lab with two APIs, PostgreSQL/pgvector, Redis, NGINX, Jaeger, OpenTelemetry, Prometheus, Grafana and Alertmanager.
- Reproducible loopback demo, screenshots, technical case study, benchmark reports and measured CV examples.

## Verified scope and upgrade

The server applies numbered migrations through 022 automatically. Use a backup and verify the migration ledger on a separate staging database before any production change. For a clean local instance, follow [README](README.md) and the [distributed lab](docs/DISTRIBUTED_LAB.md). The [portfolio](docs/PORTFOLIO.md) links test methodology and limitations. Use `git checkout v1.0.0` to reproduce this source revision once tagged.

The 100-user 30-minute local soak recorded 1,147,760 requests at 151.45 ms p95 and 0.0074% failure rate. The archived retrieval benchmark hit@5 was 44/45 held-out positives. The main JS entry shrank 39.7%. Those are scoped local measurements. No real-student adoption or live model quality claim is made.

## Operational gates

AI activation requires a new bound Gemini evaluation, provider data-setting review, confirmed token/capacity budget and approved fresh-source delivery. Source expiry and monthly manual approval remain enforced. Real pilot admission requires genuine recovery mailbox delivery, Google identity and reauthentication verification, live private R2 signed access and physical cleanup verification, approved privacy/retention/support process, isolated infrastructure and explicit owner approval. Public multi-replica scale and hosted telemetry require separate capacity and budget decisions. See [gate ledger](docs/RELEASE_READINESS.md) and [pilot protocol](docs/PILOT_READINESS.md).

Security issues should be reported privately using [SECURITY.md](SECURITY.md). The current `main` branch receives fixes; the release tag is a reproducible checkpoint.
