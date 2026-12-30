# Eeshara updates

<!--
This file powers the "Updates" tab on Settings -> Activity in the app.

HOW THE AI UPDATES THIS PAGE
- Put the newest entry at the TOP, directly under "## Updates".
- Use exactly this shape:

### YYYY-MM-DD - Short title
- One plain-English change per line.
- Keep lines short, avoid file names and developer jargon.

- After editing, run `npm run activity` locally. The publish workflow also
  runs it, which rebuilds the in-app snapshot (src/generated/activity.ts).
- Never paste secrets, API keys, tokens or passwords in this file.
-->

## Updates

### 2026-12-30 - Add Gemini embedding model failover
- Added Gemini Embedding 2 as the primary document-embedding model and Gemini Embedding 001 as the automatic fallback.
- Added independent API-key rotation for each model and record the actual model and vector dimensions on indexed chunks.
- Retrieval now builds a query vector for each stored model space and compares only compatible vectors.
- Removed former fixed document and PDF size/page caps while retaining existing PDF extraction checkpoints; device memory and storage remain practical limits.
- Added a regression fixture for primary-key exhaustion and fallback selection. Full regression, TypeScript and lint verification is still pending.
- Android APK build remains disabled for ordinary pushes.


### 2026-12-30 - Complete UI and RAG audit follow-through
- Standardized player sheet control dimensions and rounded styling.
- Added route-level recovery boundaries to the catch-all and native tab layout.
- Replaced Downloader system alerts with themed error toasts and a themed cancellation sheet.
- Added a user-visible protected-history budget warning while preserving the latest 20 messages.
- Added deterministic Recall@k and MRR helpers to the AI regression suite.
- Android APK remains skipped with [no-apk].


### 2026-12-30 - Expand RAG and storage regression coverage
- Added tests for concurrent document indexing, fair retrieval across saved sessions, missing PDF page markers and recovery from malformed chat messages.
- Added a deterministic semantic-ranking fixture; real-device and live-model relevance benchmarking remains separate.


### 2026-12-30 - Add reliable on-demand indexed knowledge search
- The assistant can now search user-indexed documents again when the initial excerpts are insufficient.
- Search requests normalize the query, cap result counts, report embedding errors, use lexical fallback and respect cancellation.
- Home section construction and its list renderer are memoized to reduce unnecessary work during unrelated updates.


### 2026-12-30 - Report document indexing embedding failures
- Document chunk embedding failures now appear in Eeshara Nurse diagnostics instead of failing without an intelligence-layer record.
- Cancellation is not reported as an error; failed indexing still preserves the existing document.


### 2026-12-30 - Add local AI request telemetry
- Assistant requests now record estimated prompt/retrieved/completion tokens, summary savings, retrieval/total latency, provider attempts, retrieval counts/relevance and failure categories.
- Eeshara Nurse displays averages and success rate, exports the numeric records and clears them with diagnostic history.
- Local telemetry is capped at 200 records and excludes prompt text, retrieved content, file names, API keys and raw provider errors.


### 2026-12-30 - Resume PDF extraction from durable page checkpoints
- Successfully extracted PDF pages are checkpointed locally by content hash.
- Re-importing the same PDF resumes from missing pages rather than repeating completed page requests.
- Checkpoints are removed after successful indexing, bounded to eight recent partial imports, and removed on app reset.
- Added a regression scenario for a failure after the first three pages and a successful resume.


### 2026-12-30 - Remove vestigial document chunk identifiers
- Removed the unused per-chunk id field; documentId remains for persistence and grouping.
- Existing stored chunks with the old extra id field remain compatible.
- Reconciled audit details for current retrieval and UI implementations.


### 2026-12-30 - Verify standalone RAG query-vector fallback
- Added tests for direct document, conversation and memory retrieval without a supplied query vector.
- Confirmed shared-vector orchestration remains the efficient assistant path; null continues to mean lexical-only.


### 2026-12-30 - Clarify Downloader and compact narrow track rows
- Renamed the torrent-client destination to Downloader so it is distinct from offline Downloads in Library.
- Narrow track rows hide secondary source/lyrics badges while preserving that information in the row's accessibility label.
- Reconciled the documented Home virtualization, app-wide diagnostics cleanup and single-source search selector as intentional behavior.


### 2026-12-30 - Improve Library navigation and reconcile UI findings
- The Library segment strip now scrolls the selected segment into view on narrow screens.
- Added an explicit accessibility label and permission-focused hint to the magnet input.
- Reconciled existing fixes for the unused player component, torrent data-use notice, Files/Library labels, mini-player actions, reset warning, settings navigation, all-time stats, Downloads mini-player and media tile sizing.


### 2026-12-30 - Recover PDF extraction from failed multi-page batches
- Failed multi-page PDF requests now retry as smaller page ranges down to individual pages.
- Cancellation is never retried, and a failed single page still reports an error rather than silently indexing incomplete content.
- Partial page progress is not yet persisted; the remaining resume/checkpoint limitation stays open in DRAWBACKS.md.


### 2026-12-30 - Improve retrieval for short follow-up questions
- Short or referential follow-up questions now include a bounded recent-turn context when building the shared retrieval query.
- Standalone longer questions remain unchanged to avoid adding irrelevant history.
- Added regression tests for both query paths.


### 2026-12-30 - Reduce embedding and document-index overhead
- PDF extraction only persists a Gemini key-slot change when fallback actually changes the active slot.
- Document text normalization collapses excessive blank lines before chunking.
- Confirmed lexical retrieval uses locale-independent lowercase normalization across retrievers.


### 2026-12-30 - Keep chat history consistent when storage fails
- Failed chat saves, renames, duplicates, pins and deletes now report the failure instead of showing a false success.
- Failed writes preserve the last durable chat list rather than replacing the in-memory cache.
- Added regression coverage for simulated storage-full failures.


### 2026-12-30 - Keep chat attachments available in history
- Text attachments are now copied into app storage before being saved with a chat.
- If an attachment cannot be copied, the app reports the problem instead of saving a temporary picker link.

### 2026-12-30 - GitHub validation on master
- Typecheck, lint and AI regression checks now run on relevant pushes to master.
- Search suggestion layout issue is recorded as completed in Activity.

### 2026-12-30 - Search suggestions layout repair
- Recent searches no longer create a second scroll area while suggestions are visible.
- Verified player and Home fixes are now marked complete in the Activity checklist.

### 2026-12-30 - Activity completed-status parsing
- The Activity snapshot builder now recognises completed tags on front-end drawback items.
- Existing completed and open statuses remain intact when the snapshot is regenerated.


### 2026-12-30 - Drawbacks checklist in Activity
- Activity page now has a Drawbacks tab with every review item, grouped by area.
- Filter by Open or Done, and tap any item to read the full description.

### 2026-12-30 - Activity page in Settings
- New Activity page shows recent updates, work history, and messages between your phone and the desktop.
- "Write a message" opens GitHub so you can send a note from the app.
- The App updates screen now shows real recent improvements instead of fixed text.

### 2026-12-30 - Front-end fixes
- Local and torrent tracks are labelled "Local" / "Saved file" and no longer show empty duration.
- Mini-player artwork opens the full player, and swiping down asks before stopping.
- Library panes keep their scroll position, and Home refresh works across all shelves.
- Stats totals now count all saved plays, and Settings warns before leaving with unsaved changes.
- Chat images and PDFs are copied into app storage so saved chats keep their attachments.

### 2026-12-29 - Smarter chat and PDFs
- You can add PDF files to the assistant and ask questions about them.
- Long PDFs are split safely and retried if a page fails.
- Chat history, memory notes, and documents are saved more reliably.
- Bad or unrelated search results are ignored so answers stay on topic.


### 2026-12-30 - Add AI Documents manager
- Added Settings > AI Documents with multi-file import, category filters, progress, retryable failures and indexed-document management.
- Reused the existing local RAG index and PDF pipeline; added image OCR and common spreadsheet, DOCX and text extraction.
- Displayed original upload size and quantized embedding payload size; source files remain untouched.
- APK build intentionally skipped.


### 2026-12-30 - Introduce coordinated AI retrieval architecture
- Added a retrieval orchestrator to coordinate existing memory, conversation and document retrieval.
- Added a request-scoped lightweight co-occurrence knowledge graph for bounded query expansion.
- Added retrieval evidence assessment with supported, partial and insufficient states.
- Added one bounded graph-guided retry when first-pass evidence is weak; cancellation remains respected.
- Added content-free telemetry for evidence status/count and second-pass usage.
- Preserved the existing RAG index, embedding model and source storage.
- APK build intentionally skipped.

### 2026-12-30 - Gemini embedding failover foundation
- Added Gemini Embedding 2 as the primary document embedding model and Gemini Embedding 001 as automatic fallback after the primary model exhausts the configured key ring.
- Added independent in-process round-robin API-key cursors for the two embedding models; successful requests advance their model's cursor.
- Persisted the embedding model and actual vector dimension per indexed chunk, and query each stored model space separately so vectors from different models are never compared.
- Removed the fixed app-side document character, stored-chunk, PDF byte-size and PDF page-count ceilings; device memory and storage remain practical limits.
- Existing six-page PDF extraction batches and extraction checkpoints are preserved.
- The 25-worker quota-aware scheduler and exact tokenizer-based 7K/1K chunking remain outstanding; no APK build was run.
