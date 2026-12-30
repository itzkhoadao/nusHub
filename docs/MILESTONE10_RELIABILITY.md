# Milestone 10 — Observability and reliability

## Tracing and telemetry

The opt-in tracing SDK exports through the local OpenTelemetry Collector to Jaeger at http://127.0.0.1:5584. The lab samples every request; other environments default to 10% sampling when tracing is explicitly enabled. Migration 021 stores W3C trace context in the transactional message outbox. Worker delivery and Redis publication continue the API trace. Trace attributes contain server-generated request IDs, fixed route families, HTTP status, and bounded attempt counts. SQL text, message bodies, tokens and user IDs are excluded. The initial acceptance trace contained 31 spans across the API and worker, with verified parentage. See [trace evidence](milestone10-trace-report.json).

Grafana includes HTTP p95/p99 by route family, request errors and rejections, delivery lag, pool utilization, CPU, event-loop delay, active AI leases and AI token counters. AI remains disabled in the public demo and the local lab. Metrics are content-free and private. Prometheus aggregates cumulative histogram buckets across replicas. The queue is shared, so its size and age use max rather than sum.

## SLI and SLO definitions

| Indicator | Proposed local target | Measurement |
| --- | --- | --- |
| API availability | 99% | Completed API requests excluding probe traffic; all HTTP 5xx count against availability |
| Read latency | p95 under 300 ms | Feed and chat HTTP histogram, by route family |
| Delivery | p95 under one second | Socket.IO synthetic harness; outbox delay alert at ten seconds |
| Recovery | Committed history recovered within ten seconds of restored connectivity | Scripted local fault test |
| Runtime | Event-loop p95 under 100 ms | Per-process runtime metric |

These are local engineering objectives. Availability alerts use a five-minute window, a minimum 20 requests and 30 seconds persistence. Read latency and event-loop alerts require 60 seconds persistence. Existing queue, quarantine, pool and scrape alarms remain enabled. Rejections include 429 and 503; 503 also counts against availability.

## Thirty-minute sustained workload

100 concurrent synthetic users on two APIs with the same 12,500-message, 250-post fixture processed 1,147,760 requests in 30 minutes. Combined p95 was 151.45 ms, feed 121.38 ms, history 161.21 ms. The failure rate was 0.0074% (roughly 85 requests), below the 1% threshold. This run includes shared rate protection; tracing export was disabled for the throughput experiment. See [raw measurements](milestone10-soak.json).

| Runtime | API A | API B |
| --- | ---: | ---: |
| RSS first / final / peak | 244 / 289 / 289 MiB | 260 / 264 / 268 MiB |
| Heap first / final | 68 / 63 MiB | 67 / 56 MiB |
| Peak pool waiters | 36 | 33 |
| Final event-loop p95 | 31.4 ms | 31.3 ms |
| CPU time / elapsed | 1439 / 1808 seconds | 1397 / 1808 seconds |

Across 143 samples, final heap usage was below the initial value on both APIs. The pool waiters merit continued observation. This fixture does not establish cloud throughput or an indefinite leak-free guarantee.

## Fault injection

The Redis restart drill recovered delivery in 2.06 seconds without restarting the worker. Authorized history remained available throughout the outage, and exactly one notification was received. See [Redis evidence](milestone10-redis-report.json). The worker-stop and API-stop drills test alert firing, alert resolution and gateway failover. Promtool fixtures also exercise availability and latency alert thresholds. Both API replicas remained live and returned unavailable readiness during the PostgreSQL outage. Committed history recovered 1.43 seconds after the database restart, with 12.80 seconds elapsed from outage measurement. See [distributed lab evidence](milestone10-lab-report.json).

## Incident operating procedure

Consult Grafana and Alertmanager for the affected service, then use Jaeger and the server-generated request ID to correlate the request with database and worker activity. Check process health and queue age, restore the failed dependency, confirm readiness and replay authorized history. Verify that alerts resolve and record recovery latency, error rates and any remaining backlog. Do not manually acknowledge durable events before successful delivery. The lab offers a repeatable way to rehearse incidents without affecting real student data or using paid services.

Reproduce the lab with `docker compose -f infra/distributed/compose.yaml up -d --build --wait` and run `node scripts/distributed-lab-check.mjs`. After modifying mounted monitoring configurations, restart the collector, Prometheus and Grafana. For a 30-minute HTTP test use the existing `scripts/load-benchmark.mjs` k6 mode with 100 users and one repetition against the isolated fixture.
