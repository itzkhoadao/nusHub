# Local demo and benchmark

The demo uses only loopback services. Start the existing disposable PostgreSQL/Redis Compose fixture and install the server and client dependencies as described in the root README.

From the repository root:

```bash
node scripts/local-demo.mjs
```

Open http://127.0.0.1:5510 for the application and http://127.0.0.1:5510/local-operations for the dashboard. The launcher starts two local API replicas, a standalone worker and a Vite frontend. It generates an ephemeral JWT signing key and a private metrics token. The reverse proxy distributes HTTP traffic across replicas, and the demo frontend uses WebSocket-only transport to avoid polling affinity requirements. Stop the launcher with Ctrl+C.

A fresh account can be created on the local demo. NUSMods requests use the existing module integration if browsing the live catalogue. For entirely offline module and recovery verification, use the browser fixture described below.

Run the following separately with the demo stopped, and use an isolated fixture database:

```bash
node scripts/load-benchmark.mjs
```

The load harness uses 100 synthetic users, 50 direct conversations, 12,500 history messages and 250 posts. It performs a two-second warmup and three three-second runs at 10, 50 and 100 simulated users, alternating feed/history reads and periodically sending messages. It measures per-operation p95, intentional rejections, unexpected failures, Socket.IO delivery lag and duplicate events. It terminates the worker and verifies recovery after restart. Results are saved to `docs/local-load-report.json`.

The k6-compatible HTTP script is available under `scripts/http-load.k6.js`. It requires a separately installed k6 executable and a JSON file containing synthetic tokens and conversation IDs. It was run separately at 10, 50 and 100 users; see [k6 evidence](k6-load-report.json). Execute with K6_BINARY set to the k6 executable path and K6_ONLY=true before launching scripts/load-benchmark.mjs. The script seeds and removes its own fixture credentials. No hosted load-testing service is required.

## 90-second demo storyboard

- 0–20 seconds: discover a module by academic year, see prerequisites and follow the module.
- 20–40 seconds: join a group and publish a tagged question.
- 40–65 seconds: two synthetic students use separate sessions. Stop the worker, send a message, restart the worker and show the recovered conversation.
- 65–80 seconds: open the AI assistant and its official source availability panel. Explain the expiry and disabled-provider state.
- 80–90 seconds: show the operations dashboard, queue age and delivery measurements.

The browser acceptance script is a reproducible automated demonstration of the community and messaging journey. The recorded [sender demonstration](nushub-demo.webm) is 89 seconds and the [recipient view](nushub-recipient-demo.webm) is 97 seconds. They capture actual authenticated browser acceptance, synthetic module discovery and prerequisite facts, simulated provider unavailability, follow/join, process recovery and the source-availability panel. Record again by setting RECORD_DEMO=true and running node client/scripts/community-browser-check.mjs against the disposable fixture. The approximately 90-second sender recording is silent. An actual student pilot remains pending.
