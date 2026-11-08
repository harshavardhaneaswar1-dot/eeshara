# Chat history audit — Eeshara vs open-source AI chat apps

Date: 2026-11-07

Reference implementations read on GitHub:

- **LibreChat** — `client/src/components/Conversations/*` (Conversations, Convo, ConvoOptions, PinnedSection, RenameForm, chatFilters)
- **Open WebUI** — `src/lib/components/layout/Sidebar/*` (Sidebar, ChatItem, ChatMenu, Folders) and `chat/Settings/ArchivedChats`
- **LobeChat** — `src/features/AgentSidebar/Topic/*` (item menu, time-mode groups, search bar, topic manager)
- **Cherry Studio** — README feature list (local history, conversation search, export)

## What Eeshara had before this pass

`src/state/chat-sessions.ts` keeps up to 30 sessions in AsyncStorage. Each session stores an id, a title taken from the first user line (44 chars), `updatedAt`, and role/text messages. The assistant sheet listed them newest-first with an age label and a delete button.

Missing versus every reference app: search, date grouping, rename, duplicate/fork, archive, folders/projects, export/share, multi-select, unread state, and restoration of the last open chat. Titles are truncated first lines instead of generated names. Pin/favourite shipped on 2026-11-08.

## What the reference apps do

| Capability | LibreChat | Open WebUI | LobeChat | Eeshara |
|---|---|---|---|---|
| Search chats | Conversation + message search | Sidebar search modal | Topic search bar | **Shipped** — title + message text, local |
| Date grouping | Date sections + status groups | Date-ordered list | By time mode, grouped accordion | **Shipped** — Today / Yesterday / 7 days / 30 days / Older |
| Row context | Title, endpoint, badges | Hover preview, read state | Meta hover card, message preview | **Shipped** — matched/last line + message count + age |
| Rename | `RenameForm` | `ChatMenu` → rename | Rename modal | **Shipped** — inline editor |
| Pin / favourite | `PinnedSection`, pin/unpin | Pinned chats section | Pin/unpin + Favorites | **Shipped** — Pin/Unpin in the row menu; pinned section above the date groups |
| Duplicate / fork | Message and conversation forks | Clone chat | Duplicate topic | **Shipped** — duplicate with a new id |
| Archive | Archive/restore + archived view | Archive + archived chats screen | Archive/complete | Missing |
| Folders / projects | Projects | Nested folders, drag/move | Folder menu item | Missing |
| Export / share | Markdown, JSON, CSV, image, links | TXT, PDF, JSON, share | Share/export reply or topic | **Shipped** — share transcript; file export missing |
| Multi-select | — | Selection bus, bulk archive/delete | Topic manager bulk actions | Missing |
| Unread state | — | `lastReadAt` | — | Missing |
| Auto title | — | `generateTitle` | Auto-rename | First user line, truncated |
| Temporary chat | Yes | — | — | Missing |
| Restore last chat | Yes | Yes | Yes | New id every mount |

## Shipped in this pass (`assistant-tab.tsx`)

- Client-side search across session titles and message text, with clear and no-match states.
- Calendar-day grouping: Today, Yesterday, Previous 7 days, Previous 30 days, Older.
- Richer rows: last message (or the matching message while searching), message count, relative age.
- Per-row overflow menu: Rename (inline editor), Duplicate, Share transcript, Delete.
- Active-session highlight and delete confirmation preserved.
- 44pt targets, accessibility labels, and search hints preserved.
- Pin/Unpin from the row menu: pinned conversations move to a "Pinned" section
  above the date groups, keep their pin through autosave and rename, and are
  marked with a pin icon and a spoken "Pinned" in the row's accessibility label.

## Recommended next, in order

1. ~~**Pin / favourite**~~ — shipped 2026-11-08.
2. **Archive** — needs an `archivedAt` field, an archived view, and store filters.
3. **Folders / projects** — needs a folder model and membership persistence.
4. **Multi-select bulk delete/archive** — screen-local selection plus existing store helpers (archive needs state).
5. **Export transcript as a file** — Markdown/JSON sharing beyond the plain-text share sheet.
6. **Generated titles** — use the first assistant reply plus a short title heuristic; a model-generated title needs an API call.
7. **Temporary chat** — skip persistence for the active session; hide it from search.
8. **Restore last active chat** — persist the active session id and rehydrate on mount; needs a small state helper.

Items 5 fits the current UI-only scope; 1–4 and 6–8 need state or API work.
