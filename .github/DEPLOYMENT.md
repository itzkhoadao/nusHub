# CI/CD Operations

NUSHub uses GitHub Actions as its delivery gate and the existing Vercel and
Render Git integrations as its deployment mechanism. Provider-side deployment
must wait for the stable `CI / Required` check before production promotion.

## Delivery path

1. A pull request runs client and server verification in parallel, reviews new
   dependencies, scans commits for secrets, and performs CodeQL analysis.
2. `CI / Required` fails unless every required job succeeds. This is the one
   stable check that branch and deployment protection should require.
3. A merge to `main` repeats the complete gate and creates SHA-256 checksummed
   client and server build artifacts retained for 14 days.
4. Vercel and Render deploy the verified `main` revision through their Git
   integrations.
5. After production smoke testing is configured, a successful Vercel
   production deployment triggers `Production verification`, which checks the
   frontend shell and, when configured, the backend readiness endpoint.

No production credentials are stored in the workflow. GitHub Actions has
read-only repository permissions by default, and every third-party action is
pinned to an immutable commit. Dependabot keeps those pins and both npm lock
files current.

## One-time GitHub configuration

Create or update the `main` branch ruleset in **Settings > Rules > Rulesets**:

- require a pull request before merging (zero approvals is practical for a
  sole maintainer);
- require `CI / Required` and `Security / CodeQL` to pass;
- require branches to be up to date before merging;
- block force pushes and branch deletion;
- require conversation resolution.

In **Settings > Environments > Production**, restrict deployments to `main`.
Add these repository variables in **Settings > Secrets and variables >
Actions > Variables**:

- `PRODUCTION_SMOKE_ENABLED`: set this to `true` only after the frontend target
  is publicly reachable or the Vercel automation bypass secret below is set.
  Until then, the production verification job is intentionally skipped rather
  than reporting a false deployment failure.
- `PRODUCTION_WEB_URL`: the canonical HTTPS frontend origin. This is optional
  for `*.vercel.app` deployments but required for a custom domain.
- `PRODUCTION_API_URL`: the canonical HTTPS backend origin. When present, the
  production workflow requires `GET /health/ready` to return
  `{ "status": "ready" }`.

These values are public origins, not secrets. Do not add credentials to either
variable.

Enable GitHub private vulnerability reporting under **Settings > Security >
Code security and analysis** so reports described in `SECURITY.md` remain
private.

## One-time Vercel configuration

In the Vercel project settings:

- keep `main` as the production branch and `client` as the root directory;
- add a Deployment Check that requires `CI / Required` before production
  promotion;
- keep `VITE_API_URL` and OAuth identifiers in Vercel environment settings;
- do not expose backend credentials through `VITE_` variables because Vite
  embeds them in public browser assets.

If Vercel Deployment Protection covers the generated deployment URL, create an
automation bypass secret in Vercel and store the same value as the GitHub
Actions secret `VERCEL_AUTOMATION_BYPASS_SECRET`. The smoke workflow sends it
only in Vercel's protection-bypass header. Then set
`PRODUCTION_SMOKE_ENABLED=true`. Prefer setting `PRODUCTION_WEB_URL` to the
canonical production domain so the test also verifies domain promotion.

Vercel may build a candidate immediately, but the Deployment Check prevents a
failed revision from being promoted to production.

## One-time Render configuration

For the backend web service:

- keep `server` as the root directory;
- use `npm ci --omit=dev && npm run build` as the build command;
- use `npm start` as the start command;
- choose **After CI Checks Pass** for Auto-Deploy;
- set the health check path to `/health/ready`;
- store `DATABASE_URL`, `JWT_SECRET`, provider keys, and storage credentials
  only in Render's encrypted environment settings.

The server applies forward-only database migrations before opening its HTTP
listener. A failed migration therefore prevents an unhealthy release from
passing the readiness check.

Before deploying migration `012`, enable the PostgreSQL `vector` extension in
the production database and confirm the application migration role is allowed
to use it. Verify it from an administrative SQL console with:

```sql
SELECT extversion FROM pg_extension WHERE extname = 'vector';
```

Deploy the server migration before running any knowledge manifest. Ingestion
is an explicit operator job (`npm run ai:ingest -- --manifest <path>`), not a
web-server startup task. Review the manifest URLs and metadata, keep the old
published snapshot available during the run, and verify the resulting
`ai_ingestion_runs` row before enabling the new assistant scope. A failed run
does not replace the current snapshot.

## Rollback

Application rollback requires checking the target revision's migration ledger first. The migration runner refuses to start an older release if the database contains a migration absent from its source tree. Redeploying a prior commit is appropriate only when the ledger is compatible. If incompatible, prefer a forward corrective migration and a compatible application release. Never edit or delete an applied migration. A database restore requires a new isolated database, validation and a controlled owner-approved cutover with reconciliation of post-backup writes and fulfilled deletion requests. See [the recovery runbook](../docs/MILESTONE13_ENGINEERING.md).

After a rollback, manually run **Production verification** with the canonical
frontend URL and confirm both smoke checks pass.

## Account safety and AI deployment settings

- Apply migrations through 018 before serving traffic. Session validation depends on the persisted session version.
- Use one shared Redis deployment for cross-replica messaging and AI admission. Run the standalone message worker when Redis is configured.
- Keep `AI_ENABLED=false` until the release policy and provider budget are approved. Redis coordination is required for production AI admission.
- Configure the recovery mail endpoint and bearer token only for a trusted private HTTPS relay. The expected request contains recipient, subject and plain-text link; reset tokens must not appear in logs. The reset link places the token in a URL fragment. Local CI uses an injected fake relay.
- Enable `ACCOUNT_FILE_CLEANUP_ENABLED` only after configuring and reviewing the storage deletion integration. Account deletion removes attachment records and queues storage keys. Pending cleanup requires monitoring and a retry path.
- Signed downloads expire after five minutes. Review public object URLs, existing links and access policies before enabling uploads.
- The student pilot remains gated on production recovery delivery, Google-only account deletion, release verification and operational testing.

For a private student pilot, use a segregated database, set REGISTRATION_MODE=invite_only, and follow [pilot readiness](../docs/PILOT_READINESS.md). Do not activate an existing open-demo database as the private pilot.
