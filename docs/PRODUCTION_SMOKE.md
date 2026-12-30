# Production smoke verification

Verified against the existing public deployment using a small, synthetic-only smoke test. No new services or paid APIs were enabled.

- Frontend: https://nushub.vercel.app returned HTTPS 200; the public bundle identified the Render origin.
- Backend: https://nushub.onrender.com returned 200 for /health/live and /health/ready.
- Vercel deployment metadata reported success for commit 2a4a6bb.
- Two disposable accounts registered, AI reported disabled (503), source availability and forum feed returned 200, and ordinary users received 403 for moderator reports.
- One temporary synthetic post was created and deleted.
- An empty direct conversation was created, authorized history was read, blocking prevented sending, and unblocking succeeded.
- Both synthetic accounts were deleted, and their old sessions returned 401. An anonymous empty conversation record may remain under existing retention behavior.

Reproduce only with explicit production testing approval: set CONFIRM_PRODUCTION_SYNTHETIC=true and run node scripts/production-synthetic-smoke.mjs. Do not load-test production.

Real recruitment is deferred. Production mail, live Google reauthentication, Gemini and object-storage cleanup were excluded. Invite-only operation is verified in the isolated rehearsal and is not activated on the public demo.

The existing public demo passed deployed desktop and 390×844 mobile browser smoke verification, using one temporary synthetic account. Sign-in, source availability with AI disabled and blocked-account settings were verified. The account was deleted and its session revoked afterward. Browser routes blocked unrelated external requests. The operator-approved production smoke workflow now has canonical public URLs configured and both the manual and deployment-triggered checks passed. See [production verification](https://github.com/itzkhoadao/nusHub/actions/runs/52122281033).


## v1.0 release verification

The final small synthetic API smoke passed after one initial HTTP 429 and a full 15-minute rate-limit cooldown. The retry checked registration, AI disabled, source and feed availability, moderator denial, synthetic post creation, discovery search, bookmark persistence, notification preference save/read, post deletion, authorized chat history, blocking/unblocking, deletion of both synthetic accounts and denial of revoked sessions. No changes to production limit configuration were made. See [status-only raw evidence](portfolio/production-smoke.json). The deployed app shell and backend readiness also passed [production CI](https://github.com/itzkhoadao/nusHub/actions/runs/52770469759).
