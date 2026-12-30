# Distributed NUSHub lab (Milestones 7 and 10)

Run the complete distributed architecture on your computer using Docker Compose. It uses synthetic local data and disables AI. The existing public deployment stays on its current hosting configuration. No paid APIs or additional hosted services are required.

```mermaid
graph TD
  Browser --> Gateway[NGINX gateway and React build]
  Gateway --> A[API replica A]
  Gateway --> B[API replica B]
  A --> DB[(PostgreSQL + pgvector)]
  B --> DB
  Worker[Message worker] --> DB
  A <--> Redis[(Redis pub/sub)]
  B <--> Redis
  Worker --> Redis
  A --> Collector[OpenTelemetry Collector]
  B --> Collector
  Worker --> Collector
  Collector --> Prometheus
  Collector --> Jaeger
  A --> Prometheus
  B --> Prometheus
  Worker --> Prometheus
  Prometheus --> Grafana
  Prometheus --> Alertmanager --> Receiver[Local webhook log]
```

## Start

With Docker Engine or Docker Desktop running, from the repository root:

```sh
docker compose -f infra/distributed/compose.yaml up -d --build --wait
```

| Local address | Purpose |
| --- | --- |
| http://127.0.0.1:5580 | Compiled application and API gateway |
| http://127.0.0.1:5581 | Prometheus queries and rules |
| http://127.0.0.1:5582 | Alertmanager |
| http://127.0.0.1:5583 | Grafana (lab / local_fixture_only) |
| http://127.0.0.1:5584 | Jaeger trace search |

Open Grafana's provisioned NUSHub distributed lab dashboard to see 18 panels including p95/p99 latency, errors, rejections, queue age, delivery delay, pool saturation, active AI leases, token counters, CPU, memory and event-loop delay.

The gateway distributes HTTP and WebSocket requests across two API containers. The compiled frontend selects WebSocket-only transport, avoiding polling session affinity requirements. The separately tested Node demo proxy supports sticky polling. PostgreSQL stores durable messages and outbox events. Redis carries identifier-only notifications; authorized API queries retrieve message content. The worker is independently restartable. All infrastructure containers share a dedicated Docker network and only the five loopback ports above are exposed. The lab uses intentionally disposable credentials and must remain local. Public access to /internal/ is blocked by NGINX. The private metrics endpoint requires its bearer token.

## Verify

Install the client dependencies using npm --prefix client ci --ignore-scripts, and run:

```sh
node scripts/distributed-lab-check.mjs
```

The test creates three synthetic accounts, verifies both API replicas, authorized message retrieval, content-free notifications, private metrics, all four scrape targets, OTLP export, correlated API/database/outbox worker traces and the 18-panel dashboard. It stops the worker, checks committed history during the outage, waits for actual outbox-delay and scrape-unavailable webhook alerts, restores the worker, then checks delivery and resolution webhooks. It stops one API and checks repeated successful gateway requests before restoring it. It stops PostgreSQL, verifies both replicas stay live but become unready, restores the dependency and checks durable history. Synthetic accounts are removed afterward.

Check all alert rules, including quarantine and sustained pool waiting, using Prometheus promtool:

```sh
docker compose -f infra/distributed/compose.yaml exec prometheus promtool check rules /etc/prometheus/alerts.yaml
```

For the rule timing fixtures, run promtool test rules alerts.test.yaml with this directory mounted at /rules in the prom/prometheus:v3.5.0 image.

See the [Milestone 10 reliability report](MILESTONE10_RELIABILITY.md) for SLI/SLO targets, the longer soak and incident runbook. Independent load, contention, Redis outage, sticky polling and duration evidence is in the [performance report](MILESTONE7_PERFORMANCE.md). Those benchmarks use the isolated fixture and process-based two-replica topology; container resource limits, gateway and monitoring overhead can change throughput. The container acceptance test validates the complete packaged system and alerts.

## Operations

```sh
docker compose -f infra/distributed/compose.yaml ps
docker compose -f infra/distributed/compose.yaml logs -f alert-receiver
docker compose -f infra/distributed/compose.yaml down
```

Routine shutdown preserves the dedicated PostgreSQL volume. Alert receiver logs contain only alert name and status. Prometheus and Grafana are disposable lab instances. The HTTP scrape metric names are stable and contain no account or message identifiers. OTLP exports process-specific identities and content-free metrics. Queue metrics are global database values, so dashboards aggregate them with max rather than summing duplicate scrapes.

The no-cost lab meets the distributed engineering acceptance scope. An always-on multi-replica public serving topology remains an optional hosting upgrade, with separate capacity, security and monitoring configuration. No additional cloud resources have been provisioned.
