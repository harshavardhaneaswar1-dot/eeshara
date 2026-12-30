# Work history

<!--
This file powers the "Work history" tab on Settings -> Activity in the app.

HOW THE AI UPDATES THIS PAGE
- Put the newest entry at the TOP, directly under "## Work log".
- Use exactly this shape (the short commit hash at the end is optional):

### YYYY-MM-DD - Short title (abc1234)
- Area: Settings / RAG / Downloads / Player / ...
- What changed, in one plain-English line per bullet.

- After editing, run `npm run activity` locally to rebuild the in-app
  snapshot (src/generated/activity.ts).
- Never paste secrets, API keys, tokens or passwords in this file.
-->

## Work log

### 2026-12-31 - Validate AI intelligence and request Android APK build
- Area: CI / Android build
- Confirmed AI intelligence regression tests, TypeScript typecheck and lint all passed on master at commit 36ea6a5.
- Triggered the Android APK workflow after the validation gate; build result and artifact availability must be confirmed from GitHub Actions.



### 2026-12-30 - Implement Gemini embedding failover and model-aware retrieval
- Area: RAG / Gemini embeddings / GitHub CI
- Added Embedding 2 primary and Embedding 001 fallback paths with independent in-process API-key cursors.
- Persisted the actual embedding model and vector dimensions per indexed chunk; retrieval creates and compares vectors within matching model spaces.
- Removed fixed document and PDF limits while preserving PDF extraction checkpoints; documented large-file device-memory constraints.
- Added a deterministic primary-key exhaustion/fallback regression case.
- Kept APK builds manual-only; full AI regression, TypeScript and lint results remain unverified pending CI.


### 2026-12-30 - Complete UI and RAG audit follow-through (c7261a2)
- Area: UI / RAG / Settings / CI
- Standardized player sheet control dimensions and rounded styling; added route-level recovery boundaries.
- Replaced Downloader system alerts with themed error toasts and a themed cancellation sheet.
- Added protected-history budget overflow reporting while preserving the latest 20 messages.
- Added deterministic Recall@k and MRR evaluation helpers with regression coverage.
- Kept Android APK builds skipped with [no-apk].


### 2026-12-30 - Fix PDF page-marker test fixture
- Replaced a literal backslash-n with a real newline so the incomplete-page marker fixture exercises the parser's line-based marker format.


### 2026-12-30 - Close remaining RAG regression coverage gaps
- Added a reverse-completion document-index race test to prove concurrent embeddings merge instead of overwriting newer documents.
- Added a deterministic semantic-ranking fixture (MRR@1), recent-session candidate fairness test and incomplete-PDF-marker test.
- Added malformed chat-message recovery coverage so one invalid message does not discard a valid conversation.
- Reconciled M1 with the regression contracts now exercised; live Gemini benchmark quality remains an explicit evaluation limitation.


### 2026-12-30 - Add reliable on-demand knowledge search and memoized Home sections
- Extracted local knowledge search into a tested helper with query normalization, 1–6 result bounds, diagnostics on embedding failure, lexical fallback and AbortSignal handling.
- Connected the assistant's search_knowledge tool to the helper and added regression tests for success, limit bounds, embedding failure, empty query and cancellation.
- Verified Home section construction uses useMemo and its FlatList render callback uses useCallback; corrected its literal newline source typo.


### 2026-12-30 - Report document indexing embedding failures
- Document chunk embedding failures and incomplete vector batches now create intelligence diagnostics before the indexing error is returned.
- Cancellation remains silent, and a failed re-index still preserves the existing document.
- Added a regression assertion that document embedding failure reaches the diagnostics callback.


### 2026-12-30 - Normalize PDF checkpoint assertions across VM contexts
- Converted checkpoint arrays into host-runtime values before comparing them in the regression test.


### 2026-12-30 - Remove stale PDF index function tail
- Removed the obsolete duplicate indexPdfDocument tail left behind during checkpoint-resume integration.


### 2026-12-30 - Implement content-free AI observability
- Added a bounded local AI metrics store and a provider-attempt callback.
- Instrumented assistant requests for estimated tokens, summary savings, total/retrieval latency, source counts, relevance, model attempts and failures.
- Added telemetry panels to Eeshara Nurse, included records in export and cleared telemetry with diagnostics.
- Added regression tests for persistence, retrieval, clearing and exclusion of sensitive/unrecognized fields.


### 2026-12-30 - Make PDF checkpoint test cross-runtime safe
- Compared checkpoint page values without relying on array prototype identity across the test VM boundary.


### 2026-12-30 - Complete durable PDF extraction resume
- Added content-addressed PDF extraction checkpoints with serialized merge writes and bounded retention.
- Saved each completed page range and made retries request only uncovered pages.
- Cleared checkpoints after successful indexing; app reset also removes abandoned checkpoints.
- Added regression coverage for mid-document failure, resume and reset cleanup.


### 2026-12-30 - Remove vestigial document chunk identifiers
- Removed the unused per-chunk id from new document chunks and relaxed validation to keep older stored chunks readable.
- Added a regression assertion that documentId persists and the unused chunk id is not written.
- Updated audit descriptions to match verified source behavior.


### 2026-12-30 - Verify standalone RAG query-vector fallback
- Added regression coverage for standalone document, conversation and memory retrieval when no shared query vector is supplied.
- Confirmed the assistant can continue supplying one shared vector to avoid duplicate query embeddings.
- Reconciled Toast positioning and Artists count-up findings with their current implementations.


### 2026-12-30 - Clarify Downloader and compact narrow track rows
- Renamed the Downloads tab and screen heading to Downloader, avoiding ambiguity with Library's offline Downloads.
- Added a compact track-row layout below 380 dp; source and lyrics details remain in the accessibility label.
- Closed false-positive findings for bounded Home virtualization, restored app-wide diagnostics hooks and single-source search modes.


### 2026-12-30 - Supply the required child for the hero-card press target
- Added a non-interactive fill child to the accessible card-open press target to satisfy the shared PressableScale component contract.


### 2026-12-30 - Fix retrieval regression test naming and zero-limit behavior
- Corrected a test variable collision found by the AI regression workflow.
- Preserved the document-search contract that a zero result limit returns an empty string.


### 2026-12-30 - Correct CI type errors in Library navigation and magnet input
- Used the ScrollView instance ref type expected by the current React Native component API.
- Removed the duplicate magnet input accessibility label while retaining its explanatory hint.


### 2026-12-30 - Finish Library and UI audit follow-through
- Added selected-segment auto-scroll for narrow Library layouts.
- Added accessible labeling to the magnet input.
- Verified and closed UI findings already addressed in source: player component cleanup, torrent notice, Files/Library labels, mini-player actions, reset scope, settings back/save behavior, all-time stats, Downloads mini-player and fixed media tile widths.
- Corrected the H4 false positive: embedding eviction is intentionally tied to successful durable session removal.


### 2026-12-30 - Add PDF batch recovery
- Multi-page PDF batch failures now split into smaller ranges and retry down to individual pages.
- Added a regression scenario where multi-page requests fail but single-page extraction succeeds.
- Kept the durable partial-progress/resume limitation open rather than marking the whole PDF finding complete.


### 2026-12-30 - Add contextual retrieval query construction
- Added a bounded recent-turn query builder for short follow-up questions.
- Shared the contextual query across memory, conversation and document retrieval and query embedding.
- Added tests for follow-up and standalone query behavior.


### 2026-12-30 - Trim retrieval indexing overhead
- Avoided redundant SecureStore active-slot writes for successful PDF requests using the already active key.
- Collapsed excessive blank-line runs before document chunking.
- Rechecked shared lexical normalization across retrievers.


### 2026-12-30 - Repair chat-history storage failure handling
- Failed save, pin and delete writes preserve the last durable chat snapshot.
- Rename, duplicate, pin, delete and assistant-driven rename report storage errors.
- Added regression checks for storage-full failures.


### 2026-12-30 - Make chat attachment history durable
- Area: Chat / Files
- Persisted text attachments in app document storage, matching the existing image and PDF handling.
- Attachment-copy failures now stop the send flow with a clear error rather than saving an unreliable temporary URI.

### 2026-12-30 - Enable master validation and finish Search finding
- Area: Search / Settings / Activity / CI
- Enabled the existing no-APK validation workflow on relevant master pushes.
- Marked the Search stacked-scroll finding complete after the rendering guard was added.

### 2026-12-30 - Search layout and verified checklist cleanup
- Area: Search, Player, Home, Settings / Activity
- Hid the recent-search list while live suggestions are shown, removing stacked scroll areas.
- Reconciled six existing drawback statuses against the current implementation without changing prior completed records.
- Added a commit-message guard so pushes marked [no-apk] skip the Android APK job; no APK is requested for this repair.

### 2026-12-30 - Preserve completed drawback statuses
- Area: Settings / Activity
- Updated the Activity snapshot parser to recognise [COMPLETED], [DONE], and [FIXED] tags on front-end drawback entries.
- Kept the existing severity and item-number parsing intact.
- Runtime regeneration and app tests are pending local verification.


### 2026-12-30 - Drawbacks review inside Activity
- Area: Settings
- Added a Drawbacks tab listing all 100 review items from DRAWBACKS.md.
- Items are grouped by area, colour-coded by severity, and filterable by Open or Done.
- Tapping an item expands its full description.

### 2026-12-30 - Activity page and messages
- Area: Settings
- Added an Activity page with Updates, Work history, and Messages tabs.
- Added UPDATES.md, WORK_LOG.md, and DEVICE_NOTES.md as the editable sources.
- Added a local build step that packs those files into the app.

### 2026-12-30 - Front-end UX and safety copy (514be7e)
- Area: Player, Library, Search, Home, Stats, Settings, Downloads, Assistant
- Fixed duration labels, mini-player actions, library scroll retention, and Home refresh.
- Added local-track labels and removed YouTube links for saved files.
- Persisted chat attachments, clarified torrent copy, and improved reset and unsaved-change guards.

### 2026-12-29 - Chat, memory, and retrieval safety (dadb788)
- Area: Assistant, Memory, RAG
- Added hybrid scoring for conversation and memory retrieval with per-source failure handling.
- Made embedding cache and chat-session saving safer, and blocked memory writes after load failures.
- Added PDF missing-page retries, long-document splitting, and parallel assistant retrieval.

### 2026-12-29 - RAG context and document store fixes (a94934c)
- Area: RAG
- Added shared lexical scoring and diagnostic issue tracking.
- Fixed context limits, session budget, summary limits, and per-document storage with safe eviction.

### 2026-12-29 - PDF ingestion for document RAG (d807034)
- Area: RAG, Assistant
- Added PDF text extraction and document management in the Memory screen.


### 2026-12-30 - Implement AI Documents manager
- Added Settings route, multi-file queue, category filters, processing states and retry actions.
- Reused the existing RAG document store and PDF ingestion; added OCR and office/text extraction.
- Added indexed-document listing/removal and upload/embedding size reporting.
- Preserved original files; no APK build requested.


### 2026-12-30 - Eeshara AI retrieval architecture integration
- Connected memory, conversation and document retrieval through a unified orchestrator.
- Added request-scoped knowledge graph construction and compact query expansion.
- Added retrieval evidence assessment and a single bounded second pass.
- Added privacy-safe retrieval telemetry fields and regression coverage for graph expansion and evidence assessment.
- Kept the existing RAG/document index and all source files intact.
- APK build skipped as requested.

### 2026-12-30 - Gemini embedding failover foundation
- Area: Embeddings, RAG, PDF ingestion
- Added model-specific API-key round-robin cursors and automatic primary-to-fallback embedding failover.
- Added per-chunk model/dimension metadata and model-matched query embeddings for document retrieval.
- Removed fixed document character/chunk and PDF size/page caps without changing the existing six-page extraction batching or checkpoint persistence.
- Added a regression fixture for primary-key exhaustion and fallback model selection.
- Remaining: 25-worker scheduling with quota-aware throttling, exact token-budget chunking, durable per-model cursor persistence, and full validation results.
- APK build skipped.
