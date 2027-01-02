# Eeshara AI Intelligence Engine

Status: implementation in progress  
Branch: `feature/ai-intelligence-engine-v1`

## Goals

Build four cooperating capabilities for the existing Android-first Expo/React Native app:

1. Conversation compression
2. Long-term memory
3. Retrieval-augmented generation (RAG)
4. Context, latency, and API-cost optimization

The existing music assistant, tool handlers, Gemini/FreeAI provider routing, persona, attachments, and live player context must continue to work.

## Repository facts established during inspection

- The app is Expo SDK 58, React Native 0.88, TypeScript 6.
- There is no application backend or user account system; app data is stored locally.
- Chat sessions currently live in one AsyncStorage JSON value under `@music:chat-sessions-v1`, capped at 30 sessions.
- A chat session stores its full visible message array, including tool traces, sources, attachments, and images.
- The assistant currently trims model history to an approximate 2,000-token budget using four characters per token. This drops older turns from the request but does not create a summary.
- The Memory screen currently manages up to 20 user-authored notes (500 characters each) under `@music/memory-v1`.
- The memory store is not currently passed into `requestChatReply`; it is not yet automatic conversational memory.
- `src/api/chat-ai.ts` owns provider adapters, key-ring fallback, tool routing, prompt construction, and music/app context.
- Gemini is the automatic text route; FreeAI's auto routes are selectable text-only options. Attachments currently require Gemini.
- Tavily is used for live web search. It is not a persistent private conversation/document retrieval index.
- Existing open draft PRs #2–#4 are independent of this feature branch's planned chat changes. Do not merge or rewrite them as part of this work.

## Fixed product decisions

- Compression trigger: 70% of Eeshara's configured conversation-context budget.
- Preserve the latest 20 messages verbatim in every normal chat request.
- Original messages are the source of truth and must not be deleted or rewritten by compression.
- Store summaries with version and source-message coverage metadata.
- Memory records and conversation summaries are separate concepts.
- Retrieval must return source message/document references so exact historical details can be checked.
- Live player state and music-library actions remain live tool/context data; never substitute stale memory for them.
- Background extraction/indexing must not delay the user's current answer.
- No APK build, release, or merge without explicit approval.

## Architectural boundary

`src/intelligence/` is the proposed home for orchestration-independent services:

- `conversation/`: token estimation, context budgeting, and context assembly
- `compression/`: summary generation, validation, and checkpoint management
- `memory/`: candidate extraction, deduplication, persistence, and retrieval
- `retrieval/`: conversation/document search and ranking
- `rag/`: document ingestion, chunking, and indexing
- `optimization/`: caching, background work, metrics, and provider-aware budgeting
- `evaluation/`: deterministic Recall@k and MRR helpers used by offline regression fixtures

The actual directory layout may be adjusted after checking existing dependencies and storage constraints. Avoid adding a database or embedding dependency until its native-build impact and SDK 58 compatibility have been verified.

## Context construction

The normal chat request should eventually contain:

1. Existing system/persona/safety instructions
2. Compact app context (language, date/time, live player state)
3. Relevant long-term memories
4. Current conversation summary/checkpoint
5. Relevant retrieved historical messages or document chunks
6. Latest 20 original messages
7. Current user turn

Deduplicate context and apply a token budget before sending it to a provider.

## Compression behavior

- Estimate request tokens with a documented, conservative estimator; do not call four characters per token an exact tokenizer.
- The 70% trigger applies to the configured Eeshara context budget, not a guessed provider maximum.
- Keep the latest 20 messages unchanged.
- Summarize only older messages not already covered by the current checkpoint.
- Summary fields: topics, user-stated facts, preferences, decisions and rationale, completed work, pending tasks, unresolved questions, corrections, and source message IDs.
- Distinguish confirmed user decisions from assistant suggestions.
- Validate the summary before saving it.
- Save a new version atomically; retain the previous valid version if generation or validation fails.
- If the 20-message protected window alone exceeds the available budget, preserve it unchanged and emit a user-visible warning that the request may exceed the usual context limit.

## Memory behavior

- Preserve the existing manual memory screen and its edit/delete/clear controls.
- Add automatic memory candidates separately from user-authored notes.
- Only retain useful, durable, non-sensitive facts/preferences/project decisions.
- Keep provenance (source conversation/message IDs), timestamps, and confidence.
- Deduplicate and update existing facts; explicit newer corrections supersede older values.
- Make memory deletion propagate to its retrieval index.
- Do not treat transient player state or one-off chat content as durable memory.

## RAG scope

Build in stages:

1. Local lexical search over stored conversation messages and summaries.
2. Retrieve matching original message windows for exact details.
3. Document ingestion/chunking and source metadata.
4. Gemini Embedding 2 semantic retrieval for documents, memory notes, and older conversation context.
5. Hybrid lexical + semantic ranking, compact local vector caching, and lexical fallback when Gemini is unavailable.
6. PDF ingestion splits documents into six-page batches, reads them with Gemini (including OCR for scanned pages), and indexes the extracted text with Gemini Embedding 2 and page labels. Limits: 100 pages and 14 MB per PDF.

Do not label live Tavily web search as private RAG. External web results remain a separate retrieval source with their own URLs and citations.

## Optimization and observability

- Model-aware input/output budgets and safety reserve.
- Compact app/player context and avoid injecting irrelevant memory.
- Async summary and memory work after the answer where safe.
- Incremental indexing and bounded caches with invalidation.
- Retry/timeout behavior that does not duplicate side-effecting music tools.
- Record content-free local AI telemetry: estimated prompt/retrieved/completion tokens, summary savings, retrieval and total latency, provider/model attempts, retrieval counts/relevance and failure category. Keep the newest 200 records and expose them in Eeshara Nurse; never store prompt/retrieved text, file names, API keys or raw error messages.
- Keep API keys in SecureStore; never log keys or full sensitive prompt contents.

## Implementation sequence

1. Finish architecture/dependency/storage review and document current request flow.
2. Implement durable summary metadata and token-aware compression while preserving original messages.
3. Connect existing manual memory to prompt construction; then add controlled automatic memory extraction.
4. Add local conversation retrieval with original-message references.
5. Add document ingestion and Gemini Embedding 2 semantic/hybrid retrieval. No new native dependency is required.
6. Integrate one context builder with Gemini and FreeAI, preserving attachment restrictions and tool behavior.
7. Add regression tests/fixtures, typecheck/lint, performance checks, and a final implementation report.

## Acceptance criteria

- No original chat message is lost or modified by compression.
- The latest 20 messages are preserved unchanged.
- Compression starts at the configured 70% threshold.
- A failed compression leaves the previous valid checkpoint intact.
- User corrections beat stale memory.
- Memory and document retrieval are relevant, source-linked, and user-deletable.
- Provider switching does not corrupt or duplicate conversation/tool history.
- Existing music tools, attachments, persona, and Live Talk remain unaffected.
- No APK build or merge is triggered as part of implementation unless separately approved.
