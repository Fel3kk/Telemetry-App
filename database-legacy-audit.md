# Legacy and database review — 10 December 2026

## Legacy inventory
- The inspected project source contains no `index.html` or `index..html`.
- `public/app/embed.html` remains active, with `script.js`, `styles.css`, `identity.js` and `chart-theme.js` supporting it.
- `src/routes/index.tsx` embeds the legacy upload experience. `src/routes/season.$season.track.$track.$view.tsx` still embeds standings, season progress, qualifying results, starting grid, race story, graphs, laps and practice.
- Qualifying Simulation, ERS Map, AI Race Engineer, Season Stats, Records and Telemetry Comparison have native views. Legacy removal is not complete; deleting the remaining HTML would remove working features and graphs.

## Database evidence and limitations
- The browser source points to an existing external backend. The project's managed Cloud diagnostic commands report no connected backend for both development and production; exec-based database access is also unavailable.
- Consequently table/index sizes, allocated storage, slow-query statistics, query plans, sustained database load and deployed schedules remain unverified. No instance resize, storage reclamation or measured savings recommendation is justified.
- Recorded usage from 27 November 2026 to 10 December 2026 at 11:48 UTC contains 4.142094 requested credits for Gateway and 0.340208500 requested credits for functions, separate from 29.38 requested Build credits. No database meter appeared in that window; this does not establish zero database activity or costs. Gateway activity has not been attributed to an app call path by this review.

## Prioritized, unmeasured candidates
1. **Lighter dashboard lists.** `src/lib/f1-shell.ts:80` requests `race_story` and `stints` for every listed session; `fetchCareerCounts` fetches one row per session. Split metadata lists from selected summaries and details, with cached counts. Preserve DNF badges and classifications by supplying the specific required summary fields. Verify response bytes and requests during a signed-in dashboard workflow; this reduces transferred data, not stored telemetry.
2. **Weekend-only analysis reads and shared caches.** `src/lib/telemetry-queries.ts:47` fetches results, race stories and stints for a season before filtering the track in the browser. Comparison and native helpers use separate cache keys. Resolve actual stored track aliases from the lightweight list, constrain analysis reads to their matching names, and share owner/career-scoped query entries. Verify identical sessions and chart values plus request/byte counts across navigation. Do not blindly filter by normalized slugs, which may differ from stored names.
3. **Measure before changing indexes or storage.** Inspect actual indexes and bounded query plans for owner/career/season/date lookups before proposing a composite index. Indexes add storage and write work. Compare table, TOAST and index sizes with allocated storage before considering lossless storage restructuring; no captured player or AI telemetry may be pruned. Faster queries alone do not reduce an hourly database rate.

## Additional correctness candidate
`public/app/script.js:2138` replaces matching uploads by deleting existing rows before inserting. A failed insert can leave the old session unavailable. A future atomic replacement requires careful session identity and uniqueness checks; no upload or database behavior was changed in this audit.

## Changes and checks
- Repaired inherited Chart.js scale typing and the missing Retry button import; guarded missing canvas contexts without a non-null assertion.
- Latest preview build reports `build OK`.
- Browser check: home redirects to the sign-in page with no runtime errors; `/app/embed.html` returns HTTP 200.
- Signed-in data flows and database performance remain unverified because an authorized database diagnostic connection/session was not available.
- No database schema, database contents, telemetry, chart styling or legacy assets were changed or deleted.

## Next measurement
Obtain read-only diagnostics for the actual external backend: table/TOAST/index and allocated sizes, existing indexes, bounded slow-query statistics and plain query plans. Pair these with signed-in dashboard and weekend-navigation request counts/bytes before implementing database optimizations.