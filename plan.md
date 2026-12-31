# NUSHub | SWE portfolio and student beta plan

Based on main at 8c682a1. This is a proposed roadmap. Measurements below are targets until a benchmark report exists.

## Product goal

A student finds a module for a particular academic year, reads its prerequisites, asks a question, joins a study group and continues the discussion across devices. A second student can respond, leave and control unwanted contact. The core journey works with Gemini switched off.

Start with an invite-only student pilot and a public demo using synthetic accounts and content. Keep the TypeScript modular monolith. Run the same API twice behind a reverse proxy and add one independently restartable worker. This gives a solo maintainer realistic concurrency and failure modes with a modest deployment footprint.

## Evidence from the checkout

| Existing behavior | Why it matters |
| --- | --- |
| server/routes/conversations.ts orders messages ascending with LIMIT 100 and commits before emitting message:new | Long threads can lose sight of their newest messages. A crash can interrupt delivery after persistence. |
| server/middleware/idempotency.ts already stores request keys and response leases | Keep this for HTTP retries. A committed message also needs a durable identity if a process dies before recording the response. |
| server/routes/groups.ts toggles membership on POST /:id/join | A repeated intent with a different request key can undo a join. Separate desired states make concurrency easier to reason about. |
| server/routes/reports.ts accepts reports. Migration 008 already has status and snapshot fields | Complete the review and resolution workflow with authorized staff access. |
| server/routes/auth.ts registers and signs in. ProfilePage.tsx advertises unfinished topic following | Add recovery for password accounts. Ship working follows or remove the unfinished control. |
| server/ai/conversation/AiRequestCoordinator.ts counts requests in a process-local Map | Two replicas can each admit the same user independently. |
| server/ai/conversation/sse.ts returns the write result but its delivery loop ignores it | Slow readers need explicit flow control. Yielding the event loop does not wait for a drained buffer. |
| Phase 5 recorded 32/32 cases, including 14 positive retrieval cases, 12 factual answers and 24 agent-reviewed claims | A useful regression baseline. Only ten chunks were indexed, so ranking gains need a harder benchmark. |

## Delivery sequence

Each row is a reviewable change with code, tests and a short demo. The week numbers assume part-time solo development and are planning estimates.

| Order | Deliverable | Acceptance test |
| --- | --- | --- |
| 1 · week 1 | Add a disposable Postgres/pgvector test service, run migrations 001–012 plus new migrations, seed three students, two groups and 250 messages. Add Playwright to CI. | Two isolated browser sessions exchange a message. A third account cannot read the conversation or private group attachment. CI runs without paid API calls. [Playwright contexts](https://playwright.dev/docs/browser-contexts) |
| 2 · week 1 | Fix message history first. Fetch newest 50 in descending order, reverse for display and load older pages by cursor. Add bounded feed pagination. | Latest message 250 is visible immediately. Scrolling back returns all 250 exactly once even with equal timestamps and concurrent inserts. |
| 3 · week 2 | Build /modules/:year/:code from the existing NUSMods client, module groups and tagged public posts. Add follow/unfollow and a personalized feed. Keep module facts clearly separate from student posts. | Following CS2103T survives sign-in. A student finds a group and posts a question. An unavailable module provider leaves community features usable. |
| 4 · week 2 | Replace join toggling with PUT and DELETE on /groups/:id/members/me. Migrate the client. Enforce unique membership and creator rules in the database transaction. | 50 concurrent join intents with distinct keys leave one membership and one join notification. Repeated leave succeeds. A creator cannot abandon a group without transfer or closure. |
| 5 · weeks 3–4 | Implement durable messaging and cross-replica delivery as specified below. | Kill a process after commit, replay a send, disconnect the receiver, and show ordered catch-up with zero duplicate messages displayed. |
| 6 · week 5 | Add cross-replica AI admission control, cancellation, slow-reader handling and provider failure tests. | Requests split between two APIs respect a shared limit. Simulated Gemini overload leaves normal chat usable. |
| 7 · week 6 | Run a retrieval experiment and ship a source availability view. | Publish a comparison report with failing examples and show an expired source returning an official link without a stale factual claim. |
| 8 · week 7 | Finish account recovery, moderation, blocking and privacy controls before inviting students. | A reset link works once. A moderator can resolve a report. Regular users cannot inspect the queue. Blocking prevents new direct messages and socket delivery. |
| 9 · week 8 | Deploy a reproducible demo, run stress and recovery drills, then recruit a small pilot. | A second person can start the stack from the README, complete the journey on mobile and desktop, and reproduce the benchmark from a pinned commit. |

## Flagship 1 — reliable messaging

Browser → reverse proxy → API A or B → PostgreSQL messages and outbox in one transaction → worker → Redis pub/sub → Socket.IO on both replicas → browser. PostgreSQL owns history. Redis carries live notifications.

1. Generate a client message UUID once per send and retain it across retries. Enforce uniqueness on conversation, sender and client UUID. Reject reuse with different content. Check membership before replaying results.
2. Allocate a per-conversation sequence by updating a counter row within the send transaction. Index (conversation_id, sequence) uniquely. Backfill existing messages deterministically by creation time and ID during a controlled migration. Reuse the sequence for paging, catch-up and read receipts. A hot conversation serializes writers, so benchmark one busy room separately from many small rooms.
3. Insert the message and outbox row together. Workers claim batches using short transactions and FOR UPDATE SKIP LOCKED, record a lease, then publish outside the transaction. Acknowledge with the lease owner token. Retry failed claims with capped backoff and quarantine repeated failures. Monitor the oldest unpublished event. [PostgreSQL locking](https://www.postgresql.org/docs/current/sql-select.html) and [AWS transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html)
4. Emit IDs and sequence numbers. Fetch authorized message content through the API. Deduplicate by message ID, buffer gaps, and fetch after the highest contiguous sequence on reconnect, focus and periodic reconciliation. Publishing can repeat and clients can miss events. Test both. [Socket.IO delivery semantics](https://socket.io/docs/v4/delivery-guarantees/)
5. Use the Socket.IO Redis adapter and a compatible emitter for the worker. Configure proxy affinity when long polling is enabled. Recheck access when serving attachment URLs. [Socket.IO Redis adapter](https://socket.io/docs/v4/redis-adapter/)
6. Demonstrate failures before commit, after commit before publish, after publish before acknowledgement and during Redis downtime. Compare committed IDs with each authorized client's final timeline. Document precisely what is durable and when the UI catches up.

## Flagship 2 — AI under load

Keep the existing atomic daily PostgreSQL quota, request replay and cancellation. Add separate controls for different resource problems.

| Problem | Design | Proof |
| --- | --- | --- |
| Bursts | Shared per-user Redis token bucket with atomic Lua refill and debit. Preserve IP-based protection on anonymous routes. | A synchronized burst against both replicas spends the available tokens once. Return 429 with Retry-After on a user limit. [Redis rate limiting](https://redis.io/docs/latest/develop/use-cases/rate-limiter/) |
| Slow upstream | Acquire expiring distributed leases for one active exchange per user and an initially small global provider limit. Renew only with a matching owner token, abort on lease loss, release in finally. | Kill a replica mid-request. Capacity returns after expiry, stale owners cannot release a replacement lease, and abandoned exchanges transition to an explicit interrupted state. Leases cannot guarantee cancellation of work already accepted upstream. |
| Excess demand | Bound pending work and its waiting time. Reject overload early with 503 and Retry-After. Shed AI traffic if coordination is unavailable. Track embedding and generation demand independently. | At twice measured capacity queue depth stays bounded, other endpoints stay responsive and recovery requires no restart. Size concurrency using measured arrival rate × mean service time, then check tail latency. [Gemini project limits](https://ai.google.dev/gemini-api/docs/rate-limits) |
| Slow browser | When a stream write returns false, pause until drain, close, abort or timeout. Clean up listeners and avoid sending heartbeats into a full buffer. | A throttled client cannot grow buffered bytes indefinitely. Disconnect releases resources. [Node stream flow control](https://nodejs.org/api/stream.html#event-drain) |
| Provider failures | Inject deterministic delays, 429, invalid output and timeout in a local fake provider. Preserve the original deadline, avoid retry cascades and keep quota accounting explicit. | Trace one failed exchange end to end, verify no duplicate spend on replay and show chat remaining available. |

## AI engineering experiment

Ask whether hybrid retrieval improves evidence ranking compared with keyword-only and vector-only search.

- Build a versioned benchmark with similar documents, overlapping terminology, old-year distractors, paraphrases, ambiguous requests and unanswerable questions. Aim for 100+ questions with a held-out split by topic or question family. Label relevant passage IDs before tuning. Keep synthetic distractors in the evaluation database only.
- Fix the source snapshot, query set and filters. Compare keyword, vector and the current weighted rank fusion. Report evidence hit@1/5, passage recall@5, MRR, false answers on unanswerable questions, latency and cost per supported answer. Current recall measures documents. Add passage labels for the new metric. Show denominators and example failures.
- Test a heading-aware calendar parser or adjacent-passage expansion as one controlled change. Check that the date and heading are both present. Add a reranker only if the measured errors justify its cost.
- Preserve monthly manual refresh, 24-hour HTML and seven-day calendar expiry. Show last verified time and official links while unavailable. Keep module lookup independently usable. Historical replay should be explicitly dated and isolated from current answers.
- Inventory the broader E001–E150 product cases before production AI. Map each to an automated test, agent review or documented unsupported behavior. Keep the owner-approved review label. Verify provider data settings, budgets, rollback and a supported production ingestion path before enabling affected sources.

## Beta readiness and evidence

Use expiring single-use recovery links and consistent request responses. Define whether registration is open or restricted before claiming NUS affiliation. Provide account deletion with clear rules for shared posts, chat, files and moderation records. Restrict moderator actions by role, store an audit trail and test access revocation. Use short-lived signed downloads because previously issued links can remain usable until expiry. [OWASP recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html) and [Cloudflare R2 URL behavior](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)

Instrument API, worker, database waits and provider calls with OpenTelemetry. Start with a single dashboard showing p95/p99 latency, error and rejection rates, queue age, pool saturation, active leases, delivery lag and AI token usage. Avoid raw prompts, attachments, secrets and user IDs in telemetry.

Use k6 for HTTP workloads and a Socket.IO client harness for delivery checks. Start at 10, 50 and 100 concurrent simulated users. Record hardware, versions, dataset size, request mix, warm-up and duration. Run the same workload three times before and after changes. Separate intentional rejections from unexpected failures. [k6 thresholds](https://grafana.com/docs/k6/latest/using-k6/thresholds/)

Proposed first targets at 50 users on a documented test machine are p95 under 300 ms for feed/history reads, under one second for live message delivery, under 1% unexpected HTTP errors, zero duplicate displayed messages and full recovery of committed messages within 10 seconds of restored connectivity in the scripted drill. Report misses honestly. Benchmark real Gemini separately with a capped budget.

## Portfolio deliverables and cut line

Publish an architecture diagram, two short decision records covering outbox versus direct emit and shared leases versus local counters, a benchmark table with raw scripts, an incident write-up and a 90-second demo. Show a student finding a module, joining a group, receiving a missed message after a restart and seeing a cited answer or an explicit availability state.

If time is short, finish steps 1–5 and the messaging benchmark first. Use synthetic accounts for the demo until beta safeguards are ready. Defer Kubernetes, Kafka, a separate vector database and additional microservices until a measured requirement justifies their operating cost.

CV bullet templates after measurement

- Built a TypeScript messaging service across two API replicas using PostgreSQL transactional outbox and Redis, recovering [N] committed messages across [M] failure drills with [D] duplicate renders.
- Evaluated hybrid RAG on [N] held-out questions, improving passage recall@5 from [A] to [B] at [p95] latency and [cost] per supported answer.

Use the second wording only if measured recall improves. If it does not, explain which simpler method won and why.

## First development milestone implementation contract

- Migration 013 adds per-conversation ordering, durable send identity and a transactional outbox.
- Existing HTTP clients keep the array response. Cursor parameters select older or newer pages.
- The browser loads the latest page and can request earlier pages. Reconnection reconciles saved messages through the authenticated API.
- Explicit PUT/DELETE group membership replaces toggling in the UI. Existing toggle callers remain compatible.
- A local dispatcher claims committed outbox events with transactional row locks. Multi-replica Redis transport remains the following infrastructure milestone.
- Integration tests exercise the real database, duplicate requests, concurrent membership, pagination and recovery with synthetic accounts.
- Completion requires recorded test outcomes and a reproducible test environment.

## Implementation checkpoint

Migration 013, cursor paging, explicit group membership, durable request replay and the local outbox dispatcher are implemented. The PostgreSQL integration scenario verifies 250 messages, unauthorized access, 50 concurrent joins, replay after removal of HTTP idempotency state and recovery through the history API. The browser-based multi-account test, actual process termination drill and Redis cross-replica dispatcher remain open. The local dispatcher currently polls in the API process and holds row locks while publishing local socket notifications. It is an intermediate step toward the independently restartable leased worker described above.

## Verified milestone acceptance and dependency remediation

The local first milestone passed real PostgreSQL API checks and a Playwright run with two authenticated browser contexts. The browser harness loaded the newest messages, fetched earlier history, sent a message while dispatch was paused, killed the API process, restarted it, confirmed the pending outbox row was acknowledged, and checked that the recipient rendered each recovered and live message once. An unrelated third account could not read the conversation or see the private group attachment. CI runs the same harness with the isolated Compose database.

Compatible npm security upgrades resolved all client advisories. The server's remaining Cheerio dependency advisories were resolved by replacing it with patched parse5 and bounded iterative text traversal. Both npm audit reports returned zero vulnerabilities. Server lint, 191 tests and build passed. Client lint, eight unit tests and build passed. Real integration and browser checks passed after the upgrade. The multi-replica Redis transport and leased worker remain the next infrastructure milestone.

### Distributed delivery checkpoint

Migration 014 adds expiring fenced outbox claims, retry delay and failed-event quarantine. Set REDIS_URL on API replicas and run npm run worker:messages as a separate process. Without Redis, the single API starts its local dispatcher. The real socket test sends through API A and receives through API B via Redis, then stops the worker, creates another pending event with an expired claim and verifies the restarted worker reclaims and acknowledges it. Message history remains the durable recovery mechanism. Redis pub/sub events can be missed or repeated. Multi-replica presence aggregation, proxy affinity, load benchmarking and operational alerting belong to the next infrastructure work.

## First milestone acceptance record

The first development milestone (integration fixtures, cursor history, concurrency, durable identity, outbox, and recovery demonstrations) is verified. The full browser timeline loads all 250 fixture messages exactly once. Concurrent insertion produces 20 distinct consecutive sequence numbers while older pages retain their original boundaries. Fifty independent join requests produce one membership and one persisted notification, repeated leave succeeds, and the creator cannot leave. The public feed returns bounded pages (50, 50, 1 for 101 fixtures). Popular feed ordering can change between offset pages when votes change. Redis-backed API replicas and the standalone worker pass cross-replica delivery, API restart and expired-lease recovery. Tests cover inaccessible private group content and attachments, not a real R2 service. Server checks passed (191 tests), client checks passed (8 tests), and npm audits returned zero vulnerabilities. The next product milestone is module pages and personalization; later load benchmarks and AI admission control remain in the roadmap.

## Second development milestone — module discovery and personalization

Migration 015 stores explicit year-specific module associations on public forum posts, private per-user module and topic follows, and search indexes. The module catalogue and detail endpoints reuse the validated NUSMods client and expose source timestamps and stale status. Community queries remain independent of the provider. Study groups are code-scoped across years, as existing groups lack an academic-year field. The module detail page links to group creation, tagged question publishing, and the existing AI assistant with the selected academic year. Profile Topics manages private follow preferences, and the Following feed includes public posts matching any followed topic or exact module/year pair. Existing untagged discussions remain accessible in All discussions.

The isolated PostgreSQL test covers validated module facts, 20 simultaneous follows, user isolation, exact module/year filtering, study group discovery/join, union-based personalized feed, unavailable provider behavior and repeated unfollow. The real Chromium test covers follow persistence across reload, topic preferences, another user's independent follow state, group discovery and joining, tagged question publication during a simulated provider outage, personalized feed visibility, and the prior messaging recovery suite. All 191 server and 8 client tests, both builds and both audit gates passed locally. Live NUSMods smoke verification and remote CI are recorded separately.

### Milestone 3 — Distributed AI admission and overload protection

Implemented shared Redis token-bucket admission and renewable user/global leases, atomic capacity checks, and immediate overload rejection (zero pending AI requests). Defaults are one concurrent request per user, four globally, five burst tokens, ten tokens/minute, and a ten-second lease. All replicas must use the same Redis instance and configuration. Production AI admission fails closed without Redis or during coordination failure. Local development can use process-local limits. Existing per-IP API protection and the atomic PostgreSQL daily quota remain in effect. Replay uses the transport token bucket but does not run the provider or increment daily usage again.

SSE waits for socket drain for up to five seconds and stops on disconnect or request cancellation. Heartbeats skip full buffers. A request deadline covers admission, generation and stream delivery. Migration 016 records processing deadlines, and the recovery sweep marks expired assistant exchanges interrupted. Lease renewal cannot revoke external work that an upstream provider already accepted. Generation and embedding emit separate content-free demand telemetry; generation retries are disabled and query embedding uses a single SDK attempt.

The local Redis/PostgreSQL integration fixture verified two independent Redis clients and two HTTP application instances with a deterministic fake AI provider: two active requests and two excess requests produced immediate 503 responses with Retry-After, health and group reads passed, shared per-user and burst limits held, lease renewal survived beyond the initial TTL, terminating a separate process recovered its expired lease, and coordination failure shed requests. Provider 429, invalid output, timeout, successful recovery, quota-safe replay and abandoned database exchange recovery passed. The direct Redis double-capacity rejection took approximately 1–2 ms in the local fixture. This is a functional saturation drill; production throughput and provider-specific capacity require separately budgeted measurements.

## Fourth development milestone — retrieval evaluation and source availability

The offline experiment uses PostgreSQL full-text search, pgvector cosine search and the original 55/45 reciprocal-rank fusion, against a transaction-scoped fictional corpus of 30 passages. The fixed 116-query set has 60 development positives, 40 held-out positives, 12 unrelated queries and four ambiguous queries. Passage labels are fixed before search. See [benchmark results](docs/retrieval-benchmark.v1.json). Held-out keyword hit@5 was 80%, recall@5 56.25%; vector and hybrid reached 100% on this intentionally simple synonym-dictionary fixture. All three returned candidates for the four ambiguous queries. This demonstrates the ranking and measurement pipeline, not Gemini semantic quality or factual answer accuracy. Real provider false-answer rate, token cost per supported answer, and production capacity remain unmeasured; those require separately approved provider access.

The authenticated source-availability endpoint reports registered official sources, current published verification timestamps, expiry and official URLs without invoking the provider. The assistant UI offers an expandable view and dates saved answers. Calendar context now requires the same document and adjacent chunk indexes, preventing cross-document ID adjacency from supplying the wrong heading. A local transaction validates expired sources are excluded by all ranking modes and exposed as expired in the availability API logic. Manual monthly refresh and existing expiry gates are retained. CI runs the synthetic benchmark alongside the existing integration tests.

[Release coverage inventory](docs/AI_RELEASE_COVERAGE.md) accounts for all 150 product cases with explicit pending or unsupported status. The owner-approved prior Phase 5 agent review remains valid for its exact evidence only. Production remains disabled pending case-level evidence, provider budget and data-setting verification, rollback and approved ingestion arrangements.

## Fifth development milestone — account safety

Migration 017 introduces moderator roles, transactional moderation audit records, mutual contact blocking, hashed expiring recovery tokens, session versions and a durable account-file cleanup queue. The privacy UI offers blocking/unblocking, moderator review and account deletion. Password reset invalidates existing HTTP sessions and disconnects authenticated socket rooms. Direct contact checks share an advisory lock with blocking operations, and the outbox filters queued direct delivery when the recipient is blocked. Signed downloads expire after five minutes.

Registration is currently open; NUSHub does not verify NUS affiliation. Shared text remains anonymized after account deletion, personal AI conversations and other owned data cascade with account deletion, attachment records are removed and storage keys queued, and report snapshots/audits are retained for moderation. Password account deletion requires current password plus explicit confirmation. Production Google-only deletion and real mail relay delivery require further verification. A configurable private HTTPS relay accepts recovery requests and is disabled until configured; the local harness injects a fake delivery function. File cleanup is disabled by default pending approved storage access. No paid APIs were invoked.

The isolated database acceptance scenario tests moderator access/revocation, audit, blocked direct creation/messages and queued delivery, unblocking, same recovery response for existing/unknown accounts, single-use reset, session revocation and anonymized deletion.

## Sixth development milestone — local deployment, observability and reliability evidence

The loopback demo launcher runs two API replicas, a Redis-backed message worker and the frontend through a local reverse proxy. A private metrics endpoint and dashboard expose bounded HTTP p95/p99 histograms, error/rejection rates, pool acquisition wait, pool saturation, outbox age and delivery lag, local active AI leases and provider usage counters. These are process-local metrics; a production OpenTelemetry collector and SDK are still needed to satisfy the original telemetry requirement fully.

The scripted local benchmark uses 100 users, 50 conversations, 12,500 history messages and 250 posts. On Windows with an Intel i7-13800H, 20 logical CPUs, 31.6 GiB RAM and Node 24.20, three short runs per concurrency (10/50/100) compared a 500 ms/20-event dispatcher against a 100 ms/40-event dispatcher. At 50 users, baseline delivery p95 ranged 822–1,556 ms; tuned delivery p95 ranged 382–504 ms. Feed p95 ranged 55–84 ms and history p95 75–106 ms after tuning. All measured runs had zero unexpected HTTP errors, missing deliveries and duplicate socket notifications. Tuned recovery of a committed message after worker termination took 1.43 seconds. These are short local closed-loop measurements; they do not establish sustained production capacity.

Evidence: [baseline](docs/local-load-baseline.json), [tuned benchmark](docs/local-load-report.json), [architecture decisions](docs/ARCHITECTURE_DECISIONS.md), [incident drill](docs/LOCAL_INCIDENT_DRILL.md), and [demo guide](docs/LOCAL_DEMO.md). The Node HTTP/Socket.IO harness ran locally. A k6 script is provided but k6 was not installed in the environment. Real Gemini benchmarking, public deployment, student recruitment, and a recorded demo remain pending. Paid providers were not called.

### OpenTelemetry and k6 verification

The optional SDK exports content-free counters, histograms and lease gauges using the OTLP HTTP protocol. Local metrics remain available when export is disabled. The loopback receiver integration verifies exported counter, latency histogram and active gauge data without using a hosted collector. A self-hosted collector configuration is included at `scripts/otel-collector.yaml`.

Installed and executed k6 1.2.3 locally. The HTTP-only workload ran three five-second repetitions per 10/50/100 users against one replica, using 100 synthetic accounts, 50 conversations, 12,500 messages and 250 posts. At 50 users, all three combined feed/history p95 values were below 300 ms (222–253 ms). At 100 users, p95 was 480–503 ms and the strict threshold failed in all three repetitions. All nine runs reported zero HTTP failures. Raw evidence is in [k6-load-report.json](docs/k6-load-report.json). The earlier two-replica Node/Socket.IO benchmark remains a separate workload and should not be compared directly to k6's single-replica results.

The authenticated desktop browser recording passed the entire community acceptance scenario, including actual API restart, Redis cross-replica worker delivery, expired lease recovery and duplicate-free rendering. The sender recording additionally opens the official source availability panel with AI disabled. Published [sender recording](docs/nushub-demo.webm) (65 seconds) and [recipient recording](docs/nushub-recipient-demo.webm) (58 seconds). The local recording is silent and uses synthetic accounts. A polished 90-second cut, mobile acceptance and student pilot remain open.

### Mobile acceptance and private pilot preparation

The full authenticated browser scenario passed at a 390×844 touch viewport. It verifies module follows, study-group join, tagged discussion, 250-message paging, actual API restart, cross-replica delivery, duplicate-free rendering and the assistant source panel, including viewport overflow checks. CI now includes a dedicated mobile run.

Migration 018 adds hashed, expiring one-time invitations bound to email. REGISTRATION_MODE=invite_only restricts registration and admitted sessions; the operator command creates a private invitation without transmitting it. Local database integration verifies missing/incorrect-email, expired and concurrent redemption. See [pilot readiness](docs/PILOT_READINESS.md). Real student recruitment and external deployment remain subject to the owner's approval and provider configuration.

Pilot hardening added authentication for anonymous community reads in invite-only mode and Google-subject reauthentication for account deletion. Password deletion and pilot admission integrations continue to pass. The optional Google deletion UI compiles, but a real signed Google credential has not been tested because external provider authorization is still pending.

The compiled deployment rehearsal passed on the actual server entry point with PostgreSQL and Redis. A synthetic invite registers successfully, anonymous feed access is rejected, recovery delivery reaches an authenticated loopback HTTP mail relay, password reset revokes the old session, and subsequent account deletion revokes the replacement session. CI now runs this separate deployment scenario. External release remains unverified.

The mobile acceptance scenario also verifies searching the module directory and opening a prerequisite fact from an explicitly labeled synthetic module source before simulating a provider outage. No live NUSMods request is required for this acceptance path.

The revised desktop recording is 89 seconds and demonstrates synthetic module search and prerequisite facts, group join, tagged discussion, committed-message recovery, and official source availability. The corresponding recipient view is 97 seconds. Both are actual successful browser acceptance recordings. OpenTelemetry now includes distinct API or worker service names and per-process instance identity; the loopback export test verifies those resource attributes. The compiled deployment rehearsal CI run passed.

### Existing production deployment verification

With owner approval for existing services at no additional cost, the canonical Vercel frontend and Render API passed HTTPS readiness. A small synthetic-only production smoke test passed registration, source availability, AI disabled state, feed, moderator denial, post creation/deletion, blocked direct send/unblock, account deletion and revoked sessions. See [production smoke evidence](docs/PRODUCTION_SMOKE.md). Real student recruitment is explicitly deferred by the owner. No new infrastructure was provisioned and no Gemini call was made.

Production desktop and mobile browser smoke verification passed against the actual HTTPS frontend and backend. A single synthetic account was used and removed afterward. GitHub production health verification is enabled for the two existing public origins and the manual run passed. Real recruitment is deferred; additional production mail, Google identity and storage provider checks remain release gates before real student admission.

## Seventh development milestone — performance and distributed messaging

The first performance checkpoint limits feed and message history rows before aggregating related data, adds feed/comment/attachment indexes in migration 019, and uses the indexed UUID session lookup. PostgreSQL community and module integration checks passed. The two-replica HTTP workload now measures feed and history independently: three 100-user runs returned combined p95 182–198 ms, feed p95 148–168 ms, history p95 190–205 ms, and zero failed requests. The earlier 100-user single-replica baseline was 480–503 ms; replica count also changed, so this comparison is not an isolated query optimization measurement. See [short run evidence](docs/k6-milestone7-report.json).

The sustained local benchmark is in progress. Remaining work includes verified content-free socket delivery, distributed presence, failure drills, hot-room benchmarks, SQL plan profiling and deployment topology verification.

Hot-room profiling submits 100 writes concurrently against one room and ten rooms in the same isolated database. The first run measured p95 142 ms for one room and 35 ms across ten rooms, with zero duplicate sequences. The transaction rollback drill verified that neither the message nor outbox row survives a failed pre-commit transaction. A separate outbox drill simulated acknowledgement loss after partial publication and verified retry, duplicate notice and a single durable message. The operations endpoint reports warnings when the oldest pending event exceeds ten seconds, events enter quarantine, or pool callers wait. These are local signals; external alert routing is not configured.

Redis outage drill uses a loopback TCP proxy to disconnect only the test replicas and worker while leaving the shared Redis fixture running. The committed history remained accessible and the worker recovered delivery after connectivity restoration in about 2.05 seconds without restart. [Raw report](docs/redis-outage-report.json). The local reverse proxy now pins Engine.IO polling session IDs to the originating replica. Two authenticated polling-only clients passed connection and cross-replica notification delivery. The production topology is still unverified; additional deployment capacity must be authorized if not available on the current plan.

The 15-minute two-replica soak at 100 users completed with 615,738 HTTP requests, 0 failures, combined p95 181 ms, feed p95 150 ms and history p95 191 ms. Runtime sampling captured 91 points. PostgreSQL EXPLAIN ANALYZE selected the public recent-feed index and sequence index for latest/catch-up history; the tiny user table used sequential scanning. A matched single-replica comparison registered p95 399–445 ms versus the earlier 480–503 ms. Pool max 20 delivered 195–218 ms compared with pool max 10 at 182–198 ms for the two-replica short workload, so pool max 10 remains the default. See [Milestone 7 performance report](docs/MILESTONE7_PERFORMANCE.md).

The nine-run mixed HTTP/Socket.IO workload on two replicas, Redis and an independent worker passed with zero unexpected errors, missing messages or duplicate notices. At 100 users, feed p95 was 109–120 ms, history p95 143–172 ms, send p95 202–205 ms and delivery p95 628–762 ms. Worker recovery took 1.60 seconds. [Raw mixed workload report](docs/milestone7-socket-load.json). The performance report includes a deployment and monitoring checklist. Hosted topology and alert receiver verification remain subject to available capacity and owner approval.

### No-cost distributed lab completion

The owner approved the local distributed topology as the Milestone 7 acceptance environment. Docker Compose now runs the compiled frontend behind NGINX, two compiled APIs, PostgreSQL, Redis, an independent worker, OpenTelemetry Collector, Prometheus, Grafana, Alertmanager and a local webhook receiver. The real acceptance drill verified two upstream APIs, private and authorized messaging, four healthy scrape targets, OTLP series from separate processes, the eight-panel dashboard, actual delayed-outbox and scrape-unavailable firing/resolution webhooks, worker recovery and repeated healthy gateway calls with one replica stopped. Promtool verified the quarantine and pool-wait rule transitions. The 195 server tests and previous load/fault evidence remain valid. See [distributed setup](docs/DISTRIBUTED_LAB.md) and [lab acceptance evidence](docs/distributed-lab-report.json). Public multi-replica hosting is a separately deferred optional upgrade; no new paid service is needed for this milestone.

## Remaining development roadmap (Milestones 8–12)

Milestone 7 is complete under the approved local distributed acceptance topology. The public demo remains on existing hosting. The remaining milestones describe planned work; acceptance records must identify simulated, archived, live and production evidence separately.

### Milestone 8 — Advanced RAG and AI engineering

- Freeze a versioned, hash-bound benchmark based on official documents, alongside the fictional benchmark. Label passages before tuning; partition by topic family and hold out queries, old-year distractors, ambiguity and unsupported cases. Use archived snapshots for offline experiments and keep freshness enforcement unchanged in serving.
- Evaluate keyword, vector and hybrid retrieval using real local semantic embeddings; compare chunking sizes, overlap and fusion weights on development cases, then score the frozen held-out set once. Measure hit@1/5, passage recall@5, MRR, evidence retrieval latency and negative candidate rates. Explicitly report misses and invalidate comparisons when corpus or model changes.
- Build repeatable offline evaluation and CI gates, including case-level E001–E150 mapping to executable checks, agent-reviewed evidence, or explicit unsupported/pending dispositions. Test prompt injection, malformed tool arguments, untrusted document metadata, stale evidence, conflicts and citations. Distinguish retrieval candidates from generated answers and review factual grounding separately.
- Add local embedding/model evaluation with explicit model revisions, token/latency measurements where available, no secrets and no network at inference. Real Gemini quality, provider capacity, token spend and cost per supported answer remain subject to explicit capped authorization. Owner permits public official-source retrieval and free local-model downloads only; no Gemini calls.
- Verify immutable knowledge publication, failed-refresh preservation and rollback/republication with fresh approval. Add a read-only freshness audit and operator workflow for monthly manual refresh. Do not extend expiry or activate production AI automatically; expired sources remain unavailable. Authorized production source transport and provider privacy/budget gates must be met before enabling AI.
- Acceptance: reproducible scripts, raw benchmark results and release coverage ledger, test reports and updated README; all feasible local gates pass. External provider-only gates retain precise pending status until the owner authorizes the necessary calls.

### Milestone 9 — Production security and account lifecycle

- Verify authorized recovery email, Google sign-in/reauthentication and deletion, real signed attachment URLs and object cleanup on a disposable account. Use existing services only after cost and privacy review.
- Harden cross-replica authorization and session revocation, review shared abuse protection, and run systematic OWASP-oriented integration tests for ownership, injection, CSRF/CORS, ID enumeration, abuse and upload limits.
- Document account deletion/anonymization, retention, moderation audit, consent and support. Execute database backup/restore and rollback drills on isolated fixtures, verify migration compatibility and record recovery objectives.
- Acceptance: synthetic lifecycle from registration to deletion, inaccessible revoked sessions and objects, audited moderator actions, reproducible backups and restored application, security CI. External integrations are explicit gates before real pilot admission.

### Milestone 10 — Advanced observability and reliability

- Extend OpenTelemetry to correlated request/worker/database spans and structured logs with trace/request IDs and bounded, content-free attributes. Verify parent/child context and outbox correlation across process boundaries.
- Expand Grafana with p95/p99 latency, request/error/rejection rates, queue/delivery lag, pool saturation, active AI leases and usage. Document SLI/SLO definitions and alert thresholds; test alert firing and recovery without a hosted collector.
- Run longer local sustained/failure workloads, inspect CPU/memory/event loop and connection usage, test Redis/backend/worker/database interruptions and record incident response and recovery evidence.
- Acceptance: reproducible traces, dashboards, alerts and load/fault reports with measurements and explicit limitations.

### Milestone 11 — Product functionality and UX

- Add bounded searchable modules, discussions and groups; evaluate indexes/ranking and authorization. Add personalized recommendations using explicitly followed topics/modules, bookmarks, configurable notifications and preference persistence.
- Improve accessibility and mobile navigation, loading, retry, empty, offline and error states; optimize frontend bundles with measured code splitting and asset improvements. Preserve existing behavior and avoid paid AI for core functionality.
- Acceptance: desktop/mobile Playwright journeys, inaccessible private results, persisted preferences and bookmarks, measured bundle/performance improvements, keyboard and accessibility checks, server/client tests.

### Milestone 12 — Final release and portfolio evidence

- Reconcile acceptance gates, publish architecture diagrams, technical case study, benchmark and incident evidence, polished demo and reproducible startup instructions. Draft measured CV bullets and interview explanations; tag a stable release after final CI and synthetic smoke.
- Prepare opt-in, invite-only student pilot after the owner approves recruitment and external provider/security gates. Define minimum feedback and usage signals, privacy, deletion, support and exit procedure. Record genuine pilot results without exposing personal data.
- Acceptance: clean repository and passing CI, reproducible no-cost demo, accurate public claims, release notes and portfolio materials. Student recruitment and publicly scaled hosting remain separately owner-approved operational steps.

### Milestone 8 acceptance — completed (owner-approved no-cost scope)

The original 116-question fictional benchmark is supplemented by a frozen 100-query official-archive experiment using pinned local BGE-small semantic embeddings and PostgreSQL/pgvector. Held-out vector and hybrid hit@5 and passage recall@5 were 44/45 (97.8%); keyword hit@5 was 10/45 (22.2%). All 15 negatives had vector/hybrid candidates. Local extractive QA abstained on all 15 negatives, but only answered 8/45 positives (seven complete and supported by agent review). The conservative model is experimental and does not replace production generation. The benchmark was reproduced with the corpus/model lock. The release coverage ledger records all 150 cases and maps 72 to scoped local or historical evidence; remaining unsupported/unverified dispositions are explicit. Safety regressions, the read-only freshness audit and real SQL approved version rollback passed. See [Milestone 8 report](docs/MILESTONE8_RAG.md). All 200 server tests and the required GitHub CI, security analysis and production smoke checks passed at commit 981f2b3. The owner explicitly accepted closure of Milestone 8 under the no-cost scope. No additional API or hosting fees were incurred. Real Gemini evaluation (including factual quality, latency, token cost and capacity), provider data-setting review and authorized fresh production source delivery are deferred to a future production AI release. These gates must be satisfied before enabling production AI; the existing monthly manual review and expiry policy remains in force. Milestone 9 is the next development milestone.

### Milestone 9 acceptance — completed (owner-approved no-cost scope)

Shared Redis abuse counters, database-backed socket reconciliation and private signed attachment URLs are implemented. Migration 020 removes legacy credential-bearing generic replay entries. Local identity tests validate RSA signatures through the Google library and cover subject collision, audience, expiry/freshness and account deletion. SeaweedFS provides a real private S3-compatible upload/download/physical cleanup fixture. PostgreSQL backup/restore recovered 20 checksummed migrations, pgvector and the synthetic record, then booted the compiled API and verified authenticated access in about 1.93 seconds. See [security and recovery report](docs/MILESTONE9_SECURITY.md) and [backup evidence](docs/milestone9-backup-report.json). No paid provider calls were made. All 202 server tests, required GitHub CI checks, security analysis and production smoke tests passed at commit 0a3ad48. The owner accepted Milestone 9 closure under the no-cost scope and deferred genuine Google authentication and reauthentication, production mailbox recovery delivery, and live Cloudflare R2 signed-object access and cleanup. These remain production release and real-pilot prerequisites. No additional API or hosting fees were incurred. Milestone 10 followed.


### Milestone 10 acceptance � completed locally

OpenTelemetry connects API, database and outbox worker spans through migration 021; the local Jaeger trace verifies cross-process context and contains 31 content-free spans. Grafana has 18 panels, Prometheus alert rule fixtures pass, and the live worker interruption fires and resolves both queue and scrape alerts. Two API replicas survive gateway failover, Redis delivery recovers in 2.06 seconds, and the PostgreSQL interruption preserves committed history with recovery 1.43 seconds after restart (12.80 seconds from outage measurement). The 30-minute, 100-user k6 soak processes 1,147,760 requests with 151.45 ms combined p95 and 0.0074% HTTP failures. Resource samples and limitations are recorded in the [reliability report](docs/MILESTONE10_RELIABILITY.md). All 204 server tests and build passed locally. No additional hosted service or paid API was used. Milestone 11 followed.


### Milestone 11 acceptance — completed locally

Migration 022 adds GIN full-text indexes, personal bookmarks and notification preferences. Discovery limits queries to 100 characters and returns at most 20 discussion and 20 group results; module catalogue results remain capped at 50. Recommendations prioritize exact academic-year module follows, then followed topics. Current membership is checked on private search and bookmark lookup. In a rolled-back fixture of 10,000 posts and 1,000 groups, indexed selective search took 0.751 ms and 0.127 ms respectively. The main JS chunk fell from 503,407 to 303,793 bytes and the largest campus asset from 1,831,765 to 335,983 bytes. Desktop and mobile Playwright journeys, 204 server tests, 8 client tests, builds and lint passed locally. See the [product report](docs/MILESTONE11_PRODUCT.md). No additional provider or paid API was used. Milestone 12 followed.


### Milestone 12 acceptance — portfolio release scope

The final release reconciles all 12 development milestones in [release readiness](docs/RELEASE_READINESS.md), publishes [architecture diagrams, case study, CV bullets and interview explanations](docs/PORTFOLIO.md), provides a recorded offline synthetic demo with nine verified checkpoints and two revoked synthetic accounts, and documents reproducible startup and [release notes](RELEASE_NOTES.md). The [pilot protocol](docs/PILOT_READINESS.md) defines consent, minimum aggregate feedback, support, deletion and exit criteria; real recruitment and genuine evidence remain deferred until owner approval and provider gates. The final code checkpoint passed required CI, security analysis, production readiness and the authorized synthetic production smoke after one rate-limit cooldown. The final documentation checkpoint records these results for the stable v1.0.0 source tag. No additional paid services are used.


## Post-v1.0 no-cost engineering roadmap

The v1.0.0 release remains the stable baseline. Implement these improvements using local synthetic fixtures, existing dependencies and existing free CI. Production credentials, paid APIs, new external services and real student recruitment require owner approval.

### Milestone 13 — Advanced testing and production engineering

- Seeded generative concurrency tests for idempotent message sends, conflicting retries, outsider access, pagination/sequence invariants and atomic outbox creation. Record the random generator initialization values and run the checks against real PostgreSQL in CI. Expand failure coverage and security regression checks.
- Rehearse upgrade from a populated older migration prefix with concurrent migrators; test transactional DDL rollback, checksum drift and older-release refusal. Document forward-only migration policy, isolated backup restoration and safe release rollback.
- Automate local backup integrity validation, restore verification, retention and operational runbook. Prepare production automation design without reading production data or provisioning services.
- Acceptance: deterministic seeds, real SQL invariant checks, migration upgrade/failure/rollback tests, backup restore report, CI and documented recovery tradeoffs.

### Milestone 14 — Accessibility and frontend performance

- Add automated keyboard, accessible-name, semantic landmark and responsive checks to Chromium journeys. Audit existing routes, repair reproducible accessibility regressions and document scope.
- Measure cold navigation, route resource bytes, interaction and layout stability using compiled production assets and controlled local browser runs. Establish budgets and regression gates grounded in baseline measurements.
- Acceptance: desktop and mobile evidence, accessibility audit, reproducible browser performance report and passing CI.

### Milestone 15 — Offline RAG improvements and regression audit

- Reuse pinned local open-source embeddings and QA artifacts. Evaluate retrieval/reranking and abstention on frozen development/held-out splits, record answer coverage and failure categories, preserve freshness and citation gates. Avoid live provider calls.
- Review feature and security acceptance matrix across identity, private content, messaging, AI admission and data lifecycle. Add regression tests for discovered defects; document external gates and limitations.
- Acceptance: reproducible offline benchmark, evidence-backed security/feature audit, no unsupported improvements claimed.

### Milestone 16 — Dependency and release automation

- Review existing Dependabot updates, grouped dependency review and CI security policy. Add local release preflight, migration ledger checks, release evidence generation and reproducible rollback instructions. Keep version bumps reviewed and preserve stable tag history.
- Acceptance: automated no-cost checks, clear release checklist, documented dependency and rollback process, final CI and updated portfolio evidence.


### Post-v1.0 local acceptance evidence

- Milestone 13: four generated schedules, 145 send copies for 48 logical sends, no duplicate sequences, 48 outbox events, pagination and conflicting replay denial; concurrent migration upgrade and rollback verified; checksum-verified 22-migration restore in 3.05 seconds. [Report](docs/MILESTONE13_ENGINEERING.md).
- Milestone 14: 16 compiled desktop/mobile route visits, resource and layout budgets, keyboard and accessibility-tree checks, no horizontal overflow. [Report](docs/MILESTONE14_QUALITY.md).
- Milestone 15: actual pinned-model offline QA rerun, development-selected reranking improved held-out MRR from 0.9259 to 0.9556 and hit@1 from 88.9% to 93.3%; abstention threshold retained. Feature/security regression matrix and CI-discovered proxy recovery fix. [Report](docs/MILESTONE15_OFFLINE_AUDIT.md).
- Milestone 16: existing grouped Dependabot and required CI reviewed, exact prior-release migration and lockfile integrity preflight added, release/rollback procedure documented. [Report](docs/MILESTONE16_RELEASE_AUTOMATION.md).

Production backup scheduling/storage, live provider tests and recruitment remain gated. No new external paid service was used.
