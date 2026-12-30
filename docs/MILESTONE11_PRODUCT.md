# Milestone 11 — Product functionality and UX

## Discovery and personalization

The Discover page searches discussions and study groups through the authenticated `/api/discovery/search?q=...` endpoint, and independently searches the existing module catalogue for the current academic year. Database results use `plainto_tsquery` with the simple dictionary, rank by `ts_rank` and break ties by timestamp and ID. Search accepts 2–100 characters; each community type returns at most 20 results, the catalogue returns at most 50. Token-based lexical search requires all query terms. The existing forum and group substring searches have bounded inputs. Module search favors exact code and prefix matches.

Recommendations return up to 20 forum posts, prioritizing exact academic year/code matches from explicit module follows, followed by topics and recency. Each result identifies its matching reason. Saved bookmarks persist in PostgreSQL with a composite primary key and list up to 100 newest visible entries. Bookmark reads and creation enforce current visibility in SQL, including membership checks for private group discussion posts. Removal is idempotent. Account deletion cascades preferences and bookmarks. Notification preferences govern new upvote, comment and reply notifications at insertion time and suppress their corresponding live socket events. Existing notification history remains visible. Endpoints use authenticated account identity, private no-store caching and parameterized SQL. No model is required.

## Query plan experiment

Run `npx tsx database/discoveryPlanCli.ts ../docs/milestone11-discovery-plans.json` from `server` using the isolated PostgreSQL fixture. The script inserts 10,000 posts and 1,000 groups, with ten selective matches per type, analyzes the relations, and rolls back the transaction. Native `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` confirms both GIN indexes are selected. The forced scan disables index and bitmap scans for comparison.

| Query | Indexed execution | Forced sequential scan |
| --- | ---: | ---: |
| Discussions | 0.751 ms | 19.470 ms |
| Groups | 0.127 ms | 1.720 ms |

The [raw plans](milestone11-discovery-plans.json) are single-machine measurements for a selective query. Broad terms can match many records and favor a different plan. Ranking is validated using the module and follow-priority fixture. Student relevance evaluation remains for a future pilot.

## Client performance and accessibility

Route-level dynamic imports and a suspense fallback load pages on demand. The shared error boundary supplies reload recovery for failed route chunks. The main JavaScript entry shrank from 503,407 bytes to 303,793 bytes (39.7%). The final observed gzip size was 96.00 kB. This measures the entry chunk; shared and route-specific chunks also contribute to page load. The 2448 × 3264 campus photo was resized to 1200 × 1600 at JPEG quality 84, reducing bytes from 1,831,765 to 335,983 (81.7%). The carousel defers distant images, respects reduced motion and exposes selected-slide state.

Mobile navigation exposes chat directly, and discovery and saved content are reachable via the topbar. The account menu retains profile access. Keyboard skip navigation, labeled inputs, active navigation semantics, loading feedback, retry controls and an offline banner are included. Feed and group retrieval distinguish errors from empty results; group requests are cancelled when filters change. Browser acceptance at 390 × 844 verifies no horizontal overflow at tested pages, keyboard skip focus, offline feedback and retry after a synthetic 503. The accessibility coverage is targeted, with no comprehensive WCAG audit claim.

## Verification

`server/database/moduleIntegrationCli.ts` covers authentication, membership revocation, private search and bookmark invisibility, idempotent writes, account isolation, academic-year recommendations and notification suppression. `client/scripts/community-browser-check.mjs` exercises real HTTP and database persistence across two synthetic browser contexts, including search, recommendations, saved state after reload, keyboard focus, offline and error recovery, existing chat history and crash recovery. Run normally and with `MOBILE_ACCEPTANCE=true`. External browser traffic is blocked; the test server injects an unavailable module source and the browser supplies deterministic module fixtures. Production catalogue behavior is preserved.

Local verification passed 204 server tests, eight client tests, lint/build suites, the PostgreSQL integration and query-plan experiment, and desktop/mobile Chromium acceptance. GitHub CI runs the expanded fixture and browser journeys in the existing required checks. No additional services or paid APIs were used.
