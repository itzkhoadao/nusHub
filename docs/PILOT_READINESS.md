# Pilot operations and release readiness

The local demo is independent of the private pilot. The pilot should use a separate database and Redis instance, a separate HTTPS origin, and REGISTRATION_MODE=invite_only. Existing open-demo accounts do not receive pilot admission automatically. Non-authentication API routes require an admitted session in that mode, including public feed reads. Socket handshakes check admission too.

## Local rehearsal

1. Apply the numbered migrations through 020 using a disposable database.
2. Set REGISTRATION_MODE=invite_only. Issue a seven-day, email-bound single-use invitation with `npx tsx database/pilotInviteCli.ts student@example.test` from server/. Convey the printed link privately only when the recipient has agreed to participate.
3. Register using the invitation and test group participation, messaging, reporting, account recovery and deletion.
4. Run the desktop and mobile acceptance tests and the pilot invitation integration test.
5. Confirm recovery delivery, moderator coverage, privacy policy and file cleanup before inviting real participants.

## Release gate

The owner closed Milestone 9 on the verified local scope. The three external provider checks below are deferred until production release and remain prerequisites for a real student pilot.

| Requirement | Evidence |
| --- | --- |
| Desktop and mobile journey | Local Chromium acceptance |
| Invitation-only access | Local database integration, concurrent redemption and expiry |
| AI cost and privacy | AI remains disabled pending approval |
| Recovery delivery | Local authenticated HTTP relay verified; live mailbox delivery deferred |
| Object storage deletion | Real local S3-compatible physical removal verified; live R2 verification deferred |
| Existing Google-only account deletion | Local RSA signature, subject, audience and fresh-token lifecycle verified; live Google authentication and deletion deferred |
| Deployment | Loopback rehearsal and existing production HTTPS smoke verified |
| Student pilot | Real recruitment deferred by owner; synthetic acceptance verified |

Do not claim an official university affiliation or a public production pilot until the applicable gates are met. Recruitment must be voluntary. Invite a small cohort only after the owner confirms approved infrastructure, support contact and consent process. Collect only the minimum necessary feedback, keep reports private, and define a time-boxed pilot with a clear exit/deletion path.

### Compiled deployment rehearsal

Run `node scripts/pilot-deployment-rehearsal.mjs` from the repository root after building the server. It starts the compiled backend entry point, migrates the disposable database, connects Redis, uses invite-only registration, exercises a real HTTP recovery-relay request to a loopback receiver, resets the password, verifies old-session denial, signs in and deletes the synthetic account. This rehearsal is included in CI. No email is transmitted externally.
