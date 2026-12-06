<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Keep qualifying playback in the native React shell with pure timing helpers; summary uploads contain lap times, not measured movement coordinates.
- Keep racing-line points normalized and calibrated per track in one owner-published site collection shared by Qualifying and ERS; device storage is export-only and replacement artwork requires independent calibration.
- Load AI debrief sessions through the tested browser query helper with explicit database-column aliases, so stored position names cannot diverge from analysis fields.
- Keep legacy constructor lookup regression tests against the analyzer's actual helper code; explicit session seasons prevent cross-season fallback and grid-backfill contamination.
- Resolve legacy constructors through the shared browser identity rules, preferring season telemetry over historical manual assignments; exact-first unambiguous surname matching prevents custom-upload duplicates without guessing between full names.
- Native teammate grouping uses telemetry-first canonical constructor identities; manual assignments are only missing-data fallbacks to prevent stale overrides.
- Native telemetry comparisons fetch a lightweight weekend list and only the selected owner-scoped session; pair measurements by recorded lap numbers and preserve missing values rather than inventing telemetry.
- ERS touch input uses SVG coordinate transforms and rejects scrolling gestures; zoom scrolls the map rather than changing calibrated points.
- Account track saves read back the owner-scoped row before confirming success, so a failed write cannot appear synced.
- Solve qualifying speed estimates in pure physics helpers using recorded per-driver speed ceilings when available; cache versioned profiles by track, session, geometry, timings and speed provenance so changes invalidate deterministic playback.
- Analyze qualifying curvature on a periodic, meter-windowed derived curve without changing the published line; use sector constraints only with calibrated sector locations, never equal-distance thirds, to avoid inventing corner timing.
- Native weekend views share category-aware session selection and lap adapters; show available classification independently of position traces to prevent summary uploads from hiding results.
- Cache full session payloads only in memory, scoped to the active session token, career and season; avoid repeated synchronous browser-storage serialization of large telemetry while preserving all stored fields.
