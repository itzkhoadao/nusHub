# Milestone 13 — Advanced testing and production engineering

## Real database concurrency properties

Run `API_RATE_LIMIT_MAX=2000 npx tsx database/concurrencyPropertiesCli.ts` from `server` with the local integration environment. The elevated rate limit is confined to the synthetic test process. Set `CONCURRENCY_SEED` to an unsigned 32-bit integer to reproduce a schedule. The seeded generator chooses senders, duplicate counts, ordering and cursor partition; independent UUID keys distinguish test runs. Eight requests run concurrently per batch. An in-progress idempotency response is retried with the same key, with a bounded retry count. All logical requests must yield exactly one row and outbox event, a contiguous unique sequence, identical replay identity, conflicting-body denial, outsider rejection and correct history partition. Four seeds generated 145 scheduled copies, 48 messages and 48 outbox events. [Raw evidence](milestone13-concurrency.json). Scheduling is reproducible; actual database interleavings depend on machine scheduling.

## Migration compatibility

`npx tsx database/migrationCompatibilityCli.ts` creates a unique local database and applies migration 001–012, inserts five legacy messages, then runs three concurrent migrators against the complete 022 prefix. It checks exact legacy message preservation, sequence backfill and one ledger entry per version. An older migration directory is rejected; a modified applied checksum is rejected. A synthetic next migration creates a table and raises a SQL error; the table and ledger row are rolled back. Correcting that unapplied migration and retrying succeeds. The test never changes applied repository migrations. Cleanup drops only the generated fixture database.

## Backup and recovery

`node scripts/database-recovery-drill.mjs docs/milestone13-recovery.json` uses the existing isolated Compose fixture, creates a dump with `pg_dump -Fc`, verifies SHA-256 after reading the temporary archive, confirms a single-byte corruption is detectable, restores to a unique database and boots the compiled API against it. The check covers the complete checksum ledger, pgvector, a synthetic record and authenticated access. All archives and the restored database are removed after the drill. [Raw recovery evidence](milestone13-recovery.json). The measured 3.05 seconds applies to the local 107 KB archive.

## Production recovery design

- Use a provider-approved private encrypted backup destination, separate credentials and least-privilege database roles. Schedule daily backups only when storage and compute limits are approved. Keep seven daily and four weekly copies as a proposed retention policy. Store checksums and a revision/migration manifest independently of archives; restrict access to both.
- Alert on failed backup, missing daily artifact or checksum mismatch. Restore periodically in an isolated database, record duration and row/ledger checks, and verify readiness and a synthetic authenticated journey. Never restore over active data. Purge expired copies only after independently verifying the retention policy and at least one recent recoverable copy.
- Before a release, confirm prior CI and backup, inspect migrations for backwards compatibility, record current tag and deployment configuration. The application refuses an older binary if the live ledger contains newer migrations. If the schema is compatible, redeploy the prior verified revision only after an isolated check. If incompatible, prefer a forward corrective migration; a controlled restore into a new database requires owner-approved downtime, reconciliation of post-backup writes and account deletions, and validation before switching traffic.
- Proposed pilot RPO 24 hours, RTO 60 minutes remain conditional on an approved production backup destination and rehearsal. The no-cost local CI exercises the backup and recovery mechanics. No production data, credential or external backup service is accessed.
