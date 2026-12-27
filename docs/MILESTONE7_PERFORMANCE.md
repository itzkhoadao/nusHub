# Milestone 7 performance and reliability evidence

## HTTP workload

The same five-second k6 feed/history workload was repeated three times at 100 virtual users. Earlier baseline used one replica. The tuned query implementation was measured with one and two replicas. Both use a local PostgreSQL fixture.

| Scenario | Combined p95 | HTTP failures |
| --- | ---: | ---: |
| Previous one-replica baseline | 480–503 ms | 0% |
| Optimized one replica | 399–445 ms | 0% |
| Optimized two replicas, pool max 10 each | 182–198 ms | 0% |
| Optimized two replicas, pool max 20 each | 195–218 ms | 0% |
| Two replicas, 100 users, 15-minute soak | 181 ms | 0% |

The tuned one-replica workload improves on the earlier result but remains above the 300 ms target at 100 users. Horizontal scaling is necessary for this observed workload. Increasing the pool limit from 10 to 20 did not improve p95 consistently, so the default stays 10. Differences in local machine activity and run timing limit causal conclusions.

Raw reports: [short two-replica](k6-milestone7-report.json), [single-replica](k6-milestone7-single-replica.json), [pool 20](k6-milestone7-pool20.json), [15-minute soak](k6-milestone7-soak.json).

## Sustained runtime measurements

615,738 requests, 684 requests/s, zero HTTP failures, feed p95 150 ms and history p95 191 ms. 91 samples cover the run.

| Resource | API A | API B |
| --- | ---: | ---: |
| First sampled RSS | 236 MiB | 253 MiB |
| Final sampled RSS | 292 MiB | 260 MiB |
| Peak sampled RSS | 298 MiB | 319 MiB |
| First / final heap used | 50 / 69 MiB | 83 / 81 MiB |
| Max observed pool waiters | 39 | 39 |
| Final event loop delay p95 | 35.5 ms | 35.6 ms |

Memory remained within the sampled peaks; this 15-minute run does not prove unlimited leak-free operation. CPU time was approximately 900 and 912 seconds per process over approximately 908 seconds of process uptime, indicating near one logical core per replica. The queue of database waiters warrants monitoring, although latency targets passed.

## Query profiling

[EXPLAIN ANALYZE JSON](query-plan-report.json) captures the real local PostgreSQL ordering and cursor predicates with 5,000 seeded posts and messages. Feed ordering uses posts_public_recent_idx; latest and catch-up history use messages_conversation_sequence. PostgreSQL chose a sequential scan for the session predicate on the tiny user fixture. Reported execution times are query-plan timings, excluding HTTP/network and rendering.

## Messaging and durability

- [Hot room benchmark](hot-room-benchmark.json) compared 100 concurrent writes across one and ten rooms.
- Rollback before commit leaves neither a message nor outbox event.
- Partial publication failure allows retry and duplicate event delivery while preserving one committed message.
- [Redis outage drill](redis-outage-report.json) recovered delivery after restoring connectivity without restarting the worker.
- Content-free socket notifications contain message ID, conversation ID and sequence. Clients reconcile authorized history and sidebar summaries.
- Two polling-only clients passed sticky routing through the local proxy. Distributed presence is refreshed from the shared Socket.IO adapter.

## Production boundaries

The existing hosted deployment is verified at small synthetic smoke scale. Two production APIs, a separate worker and shared Redis require confirmed available capacity and a deployment topology. No additional paid hosting was provisioned. Queue-age/quarantine/pool-wait signals are exposed by the existing private metrics endpoint; a production alert receiver still requires deployment configuration.

## Mixed HTTP and Socket.IO workload

The [nine-run mixed workload](milestone7-socket-load.json) used two APIs, shared Redis and a standalone worker, with three repetitions each at 10, 50 and 100 concurrent users. At 100 users, feed p95 was 109–120 ms, history p95 143–172 ms, send p95 202–205 ms and notification delivery p95 628–762 ms. All nine runs recorded zero unexpected errors, missing messages or duplicate notices. Worker recovery took 1.60 seconds. The short mixed workload uses closed-loop clients and 50 ms think time.

## Deployment checklist

1. Confirm the database connection budget and available hosting capacity before changing any service. Two API processes with DB_POOL_MAX=10 and one worker with the same limit can allocate up to 30 connections, in addition to migration, administrative and other application connections.
2. Deploy the same tested revision to two API instances and one independent worker. Build with npm ci --ignore-scripts followed by npm run build from server/. Start APIs with npm start and the worker with node dist/messageWorker.js. Share DATABASE_URL, JWT_SECRET and REDIS_URL through the existing provider secret configuration. Keep AI disabled until its provider is approved.
3. Use VITE_SOCKET_WEBSOCKET_ONLY=true for the frontend when the production load balancer lacks Engine.IO polling affinity. Otherwise verify sticky sessions before enabling polling across replicas. Keep /health/ready as the API health check.
4. Set METRICS_TOKEN securely. Scrape API /internal/metrics with an Authorization Bearer token via HTTPS, and use a local worker scraper with WORKER_METRICS_PORT enabled or the optional private OTLP collector. Alert on pending events older than ten seconds, quarantine, sustained pool waiters, and unavailable scrapes. Verify alert recovery using synthetic staging events.
5. Run synthetic smoke tests across both replicas and the worker before wider admission. Verify history and delivery, then remove synthetic data. Keep production benchmarking within an explicitly approved capacity budget.

Render documents that free web services cannot scale beyond one instance and background workers are excluded from free compute. The hosted multi-instance deployment requires a capacity decision. See [Render scaling limits](https://render.com/docs/scaling) and [free service limits](https://render.com/docs/free).

## No-cost distributed deployment acceptance

The approved local distributed environment includes two compiled API containers, an external worker process, shared PostgreSQL and Redis, an NGINX gateway, OTLP exporter and collector, Prometheus, Grafana and Alertmanager with a local webhook receiver. [Acceptance results](distributed-lab-report.json) verify two gateway upstreams, authorization, four scrape targets, OTLP metrics, eight dashboard panels, firing and resolution webhooks, worker recovery and gateway failover. Promtool validated quarantine and pool-wait rule timing. See the [distributed lab guide](DISTRIBUTED_LAB.md). The public hosting topology remains a separately deferred upgrade under the no-additional-cost decision.
