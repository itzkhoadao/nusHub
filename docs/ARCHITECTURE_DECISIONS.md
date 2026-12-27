# Architecture decision records

## ADR 001 — Durable outbox for real-time messaging

**Context.** Direct Socket.IO emission immediately after a database commit can lose the notification if the API process exits in between. A network retry can also duplicate a user send.

**Decision.** Store the message and outbox row atomically. Allocate a monotonic sequence per conversation and persist a unique sender request key. Workers claim events with PostgreSQL row locks and expiring owner-token leases, then publish through Redis. Clients reconcile sequence gaps against PostgreSQL history.

**Tradeoffs.** The design adds a worker, queue latency, retries and potential duplicate notifications. PostgreSQL preserves committed history. Clients deduplicate message identities. Pub/sub does not provide exactly-once delivery; the design aims for eventually consistent rendering. A per-conversation sequence serializes writers in one hot conversation.

**Evidence.** The browser harness terminates API and worker processes, restores connectivity, and verifies ordered catch-up. The load harness measures notification delay across independent API replicas.

## ADR 002 — Shared AI leases and token bucket

**Context.** A process-local active request counter gives one replica no knowledge of requests admitted by another. Provider quotas can therefore be exceeded during a burst or replica restart.

**Decision.** Use a Redis Lua token bucket and atomic per-user/global lease acquisition. Renew and release only with the matching owner token, expire stale claims, reject excess work promptly and shed requests when coordination is unavailable. PostgreSQL continues to own the durable daily quota and idempotent exchange.

**Tradeoffs.** Redis becomes a coordination dependency. Immediate rejection provides bounded pending work but may reduce perceived availability. Lease loss aborts local work; provider operations already accepted upstream may continue. Stream backpressure and request deadlines limit resource retention.

**Evidence.** The local admission integration test exercises shared limits, provider failures, process termination, lease expiry, recovery and a quota-safe replay.
