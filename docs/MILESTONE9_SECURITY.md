# Milestone 9 — Production security and account lifecycle

**Status: completed under the owner-approved no-cost scope.** All 202 server tests, required CI, security analysis and production smoke passed at commit 0a3ad48. Genuine Google identity, production mailbox delivery and live R2 verification are deferred to production release. No additional paid services were used.

## Verified controls

- Redis coordinates API and authentication rate counters across replicas with atomic increment and expiry. Authentication fails closed during Redis failure. Ordinary API requests fall back to per-process limits to preserve availability; the shared quota resumes when Redis returns. Single-replica deployments without Redis retain local limits.
- HTTP sessions are checked against PostgreSQL before replay. Socket handshakes verify the token and session; periodic reconciliation checks local sockets against the database every five seconds, including token expiry. Redis disconnect broadcasts provide immediate revocation on healthy connections; reconciliation covers missed broadcasts. Failure to establish validity disconnects local sockets. In-flight operations may finish before revocation; account deletion additionally checks session version inside its transaction.
- Google identity is bound to provider subject, with no automatic account merge by matching email. Reauthentication requires a verified email and a fresh, nonfuture token. Migration 020 removes legacy cached bearer tokens and anonymous authentication replay entries. Authentication still requires an idempotency header but re-evaluates credentials rather than storing or replaying issued tokens.
- Attachment metadata rejects nonpositive, noninteger, oversized and unsupported files. Chat and forum attachment URLs are signed for five minutes and client-supplied URLs are ignored. A privately configured bucket is required; public bucket access can bypass application authorization. Previously issued links may remain valid until expiry or physical deletion.

## Acceptance evidence

| Scenario | Evidence |
| --- | --- |
| Distributed sessions and shared rate limit | scripts/security-replica-check.mjs: two independent API processes, revocation without broadcast, old HTTP credentials rejected, shared auth threshold, CORS, malformed login and deletion |
| Password recovery and account lifecycle | accountSafetyIntegrationCli.ts and scripts/pilot-deployment-rehearsal.mjs: single-use expiry, password reset, existing-session denial, authenticated local HTTP mail relay, moderator audit, blocking, anonymization and deletion |
| Google-shaped signed credential lifecycle | googleIdentityIntegrationCli.ts: Google library verifies locally generated RSA signatures, issuer and audience; wrong signature, wrong audience, unverified email, colliding subject, stale and future reauthentication rejected; no cached bearer token; deletion revokes session |
| S3-compatible object lifecycle | scripts/storage-security-check.mjs: authenticated SeaweedFS fixture, signed PUT and GET, outsider denied, unsigned download denied, client URL ignored, physical cleanup and attachment record deletion |
| PostgreSQL recovery | scripts/database-recovery-drill.mjs: pg_dump and pg_restore to a unique disposable database, checksummed migration ledger through 020, pgvector and synthetic record restored, compiled API readiness and authenticated access |
| Abuse and regression checks | server unit suite plus existing real database, desktop/mobile and distributed failure CI scenarios |

The local recovery drill restored the fixture to a ready authenticated API in approximately 1.93 seconds. This is a small fixture result, not a production recovery guarantee. Proposed pilot recovery objectives are RPO 24 hours and RTO 60 minutes, conditional on daily encrypted backups, separate storage, documented restoration and a larger staging drill. Backups must remain private and access-controlled; delete temporary rehearsal archives after verification. Roll back by restoring into a new isolated database and testing the application revision before a controlled cutover. Never restore over an active database. Production backup retention and capacity must be approved before pilot admission.

## Data handling and consent

A pilot participant receives an explicit invitation, a summary of the purpose and stored data, and a support contact before registration. Participation is voluntary. Explain that NUSHub is a student project without official university affiliation. Collect only information required for authentication, community participation and optional feedback. Avoid real personal or sensitive student information in demo fixtures and logs.

Account deletion removes profile and authentication records, owned AI conversations and attachment metadata; shared posts and text conversations can remain anonymized, with user identifiers removed. Group ownership is reassigned where another member exists. File removal is asynchronous through the durable cleanup queue, and failures are retried. Moderator reports and audit records may remain for safety and accountability. Retain only necessary report details, review them periodically, restrict access to authorized moderators and document a deletion/retention schedule with the owner before inviting real students. Backups may temporarily retain removed data until the approved rotation expires; restoration must reconcile previously fulfilled deletion requests before admitting users.

Use the private GitHub vulnerability reporting channel documented in SECURITY.md for security issues. A dedicated student support contact and a time-limited pilot retention schedule require owner approval before the pilot. Do not recruit real students until provider-integrated recovery, privacy and storage verification is complete.

## Reproduction

From the repository root, with the community integration fixture running and server built:

```sh
node scripts/security-replica-check.mjs
node scripts/database-recovery-drill.mjs
docker compose -f infra/security/compose.yaml up -d
node scripts/storage-security-check.mjs
docker compose -f infra/security/compose.yaml down
```

Run the local Google signature test from server/ with DATABASE_URL pointed at the disposable integration database. No provider keys are required. The local S3 endpoint is restricted to test mode and loopback. These tests are wired into the existing CI workflow.

## Deferred production provider verification

The local configuration has an existing Google client and R2 credentials, but no recovery mail relay. Real Google account consent/credential flow requires a disposable account controlled by the owner, and live R2 verification requires confirmation of the actual bucket's private configuration, Standard storage class and remaining free usage. The free-tier allowance alone does not establish the current account's billable usage. No live provider calls or paid services were used for these tests. The owner deferred genuine mailbox delivery, live Google identity and real R2 object verification and cleanup for this milestone. They remain prerequisites before real student admission.
