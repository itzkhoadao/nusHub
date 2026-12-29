# Security Policy

## Reporting a vulnerability

Please do not disclose a suspected vulnerability in a public issue or discussion.
Use GitHub's private vulnerability reporting form instead:

https://github.com/itzkhoadao/nusHub/security/advisories/new

Include the affected route or component, reproduction steps, potential impact,
and any suggested remediation. Do not include real user credentials or personal
data. Reports will be acknowledged as soon as practical and coordinated fixes
will be prioritized according to severity.

## Supported version

Security fixes are applied to the current `main` branch. This project does not
currently maintain older release branches.

## Account safety controls

The current implementation includes database-backed session revocation, hashed expiring single-use password reset tokens, moderator role checks and audit records, mutual direct-contact blocking and short-lived signed downloads. Password reset and account deletion disconnect existing socket sessions. Account deletion anonymizes shared text, removes owned attachment records, and queues file cleanup. Moderation records may be retained.

Cross-replica rate limits, periodic socket session reconciliation, identity signature validation and signed storage deletion are verified in isolated local tests. Milestone 9 is complete in the approved no-cost scope. Production recovery mail, live Google identity and real storage cleanup are deferred and require verified provider configuration before real student admission. See [Milestone 9 security and recovery evidence](docs/MILESTONE9_SECURITY.md). Report security issues privately through the channel above.
