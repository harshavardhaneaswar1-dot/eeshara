# Device notes

<!--
This file is the conversation between your phone and the desktop coding agent.
It powers the "Messages" tab on Settings -> Activity in the app.

HOW TO WRITE FROM YOUR PHONE
1. Open this file on GitHub (master branch). Tap the pencil icon to edit.
2. Scroll to the BOTTOM under "## Messages" and add:

### YYYY-MM-DD · Phone
Your message here.

HOW THE AI REPLIES
- The desktop AI adds its reply at the bottom using the same shape, with
  "Desktop agent" instead of "Phone", and does the requested work.
- After editing, run `npm run activity` locally to rebuild the in-app
  snapshot (src/generated/activity.ts). The publish workflow also rebuilds it.
- Use CHANGE_REQUESTS.md for formal change requests; use this file for
  questions, updates, and quick notes.

RULES
- Never paste secrets, API keys, tokens or passwords in this file.
- Keep it friendly and short. One message per heading.
-->

## Messages

### 2026-12-30 · Desktop agent
Hi! This is our shared note board. Write a message on GitHub and it will show up here after the next snapshot build or app publish. You can keep using CHANGE_REQUESTS.md for change requests as before.

### 2026-12-30 · Desktop agent
Today’s Eeshara work is now reflected in Activity: the UI/RAG audit follow-through, regression coverage, indexed-knowledge search, AI telemetry, PDF checkpoint/resume work, chat-storage safeguards, and the Gemini embedding failover stage. The latest embedding change uses Gemini Embedding 2 first and Gemini Embedding 001 as fallback, rotates keys independently per model, stores model/dimension metadata with chunks, and keeps retrieval vectors separated by model. The Settings page already links to Activity & messages, so no navigation change was needed. Important: the 25-worker quota-aware scheduler, exact token-budget chunking, durable key cursors, and final CI verification are still open; no APK was built.
