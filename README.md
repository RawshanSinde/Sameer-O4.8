# Etherpad Recreation

A faithful, from-scratch recreation of [Etherpad](https://etherpad.org) — a real-time
collaborative document editor. It reproduces Etherpad's core architecture (the
**Easysync changeset / operational-transformation** engine, the **pad / revision /
author** data model, the **CLIENT_READY → USER_CHANGES → NEW_CHANGES** message
protocol) and its user experience (toolbar, presence list, chat, timeslider history,
import/export), built on **Node.js + Express + Socket.IO + SQLite**.

> The goal is fidelity to Etherpad's behaviour and workflows, not a generic editor.

---

## 1. Architecture Analysis

Etherpad's design rests on a few big ideas, all reproduced here:

| Etherpad concept | What it does | Where it lives here |
|---|---|---|
| **Easysync / Changeset** | Compact, composable, transformable description of an edit. Enables OT-based concurrent editing. | `shared/Changeset.js` |
| **AttributePool** | Interns `[key,value]` attribute pairs to integers so changesets stay compact. | `shared/AttributePool.js` |
| **atext** | "Attributed text" = `{ text, attribs }`: the document plus an attribute run-list. | used throughout |
| **Pad** | A document: head revision, atext, pool, chat, saved revisions. | `server/db/Pad.js` |
| **Revisions** | Linear, append-only list of changesets; never destroyed (history is non-destructive). | `server/db/Pad.js` |
| **AuthorManager** | Maps a browser token → persistent author id with a colour + name. | `server/db/AuthorManager.js` |
| **PadMessageHandler** | The realtime brain: handshake, server-side OT, broadcast, chat, presence. | `server/handler/PadMessageHandler.js` |
| **UeberDB** | Key/value store abstraction over SQL. | `server/db/DB.js` (SQLite) |
| **CollabClient / ace2** | Browser side: turns DOM edits into changesets, applies remote ones, rebases in-flight edits. | `public/js/pad.js`, `EditorDom.js` |
| **Timeslider** | Scrub & restore revisions. | `public/timeslider.html`, `public/js/timeslider.js` |

### Collaboration model (operational transformation)

Each pad is a linear sequence of revisions. A client edits against the revision it
last saw (`baseRev`) and sends a **changeset**. If the server's head has advanced,
the server **`follow`s** (transforms) the incoming changeset through every revision
the client hadn't seen, so it applies cleanly to head — exactly Etherpad's approach.
The client keeps at most **one in-flight changeset**, buffers further local edits,
and rebases both its in-flight and buffered edits when remote `NEW_CHANGES` arrive.
This guarantees all clients converge on identical document state.

---

## 2. Repository Subsystem Analysis

```
Subsystem            Upstream Etherpad             This project
-------------------  ----------------------------  -----------------------------
Changeset engine     src/static/js/Changeset.ts    shared/Changeset.js
Attribute pool       src/static/js/AttributePool   shared/AttributePool.js
Pad model            src/node/db/Pad.ts            server/db/Pad.js
Pad lifecycle        src/node/db/PadManager.ts     server/db/PadManager.js
Authors/colors       src/node/db/AuthorManager.ts  server/db/AuthorManager.js
Storage (UeberDB)    ueberdb2                       server/db/DB.js (SQLite)
Realtime protocol    PadMessageHandler.ts          server/handler/PadMessageHandler.js
Export               ExportHtml/ExportTxt          server/handler/ExportHandler.js
Import               ImportHandler.ts              server/handler/ImportHandler.js
HTTP/Socket server   server.ts / SocketIORouter    server/index.js
Editor (client)      ace2 / collab_client          public/js/pad.js + EditorDom.js
Timeslider           timeslider.js                 public/js/timeslider.js
```

---

## 3. Folder Structure

```
etherpad-replication-attemptS/
├── package.json
├── README.md
├── ARCHITECTURE_ANALYSIS.md
├── shared/                     # code shared by server + browser
│   ├── AttributePool.js
│   └── Changeset.js            # Easysync OT engine
├── server/
│   ├── index.js                # Express + Socket.IO entry point
│   ├── db/
│   │   ├── DB.js               # SQLite key/value (UeberDB-style)
│   │   ├── Pad.js              # pad/revision/chat model
│   │   ├── PadManager.js       # pad lifecycle + caching
│   │   └── AuthorManager.js    # authors, colours, names
│   └── handler/
│       ├── PadMessageHandler.js  # realtime collaboration protocol + server OT
│       ├── ExportHandler.js      # atext -> txt / html
│       └── ImportHandler.js      # txt / html -> pad
├── public/
│   ├── index.html              # landing page (create/open pads)
│   ├── pad.html                # the editor
│   ├── timeslider.html         # revision history
│   ├── css/style.css
│   └── js/
│       ├── AttribsCodec.js     # atext <-> per-char/line attributes
│       ├── EditorDom.js        # contenteditable <-> atext bridge + caret mapping
│       ├── pad.js              # client collaboration controller
│       └── timeslider.js
├── tests/
│   └── changeset.test.js
└── var/                        # SQLite database (created at runtime)
```

---

## 4. Storage Design

A single SQLite table `store(key TEXT PRIMARY KEY, value TEXT)` holds JSON values,
mirroring Etherpad's UeberDB key conventions:

```
pad:PADID                 -> { head, atext, pool, chatHead, savedRevisions, ... }
pad:PADID:revs:N          -> { changeset, meta:{author,timestamp}, atext, text, pool }
pad:PADID:chat:N          -> { text, authorId, userName, time }
globalAuthor:AUTHORID     -> { colorId, name, timestamp, padIDs }
token2author:TOKEN        -> "a.<id>"
```

Each revision stores both its **changeset** (for provenance/history) and the
**resulting atext** (so the timeslider can jump to any revision in O(1) without
replaying from zero). History is **append-only** — "restore" creates a *new* head
revision equal to the old content, so nothing is ever lost.

---

## 5. Implementation Plan (executed)

1. Port the **Changeset/Easysync** engine and **AttributePool** (shared).
2. Build the **SQLite** store and the **Pad / PadManager / AuthorManager** models.
3. Implement the **PadMessageHandler** realtime protocol with **server-side OT**.
4. Add **Export/Import** handlers and REST endpoints for history.
5. Build the **client editor** (`EditorDom` caret mapping + `pad.js` collab loop).
6. Reproduce the **UI**: toolbar, presence sidebar, chat panel, timeslider.
7. Test the engine + model; smoke-test the server.

---

## 6. Setup Instructions

Requirements: Node.js 18+ (tested on Node 25).

```bash
npm install
npm start            # http://localhost:3201
# or auto-reload during development:
npm run dev
```

Open <http://localhost:3201>, click **New Pad** (or type a name). Open the same
`/p/<name>` URL in a second browser/incognito window to collaborate live.

Environment variables:
- `PORT` (default `3201`)
- `DB_FILE` (default `var/etherpad.db`)

---

## 7. Testing Plan

**Automated** (`npm test`) — exercises the core engine and model:
- changeset insert / delete (`makeSplice` + `applyToText`)
- `compose` of sequential edits
- `follow` (OT transform) — concurrent inserts converge
- Pad creation, revisions, and per-revision text (timeslider)
- chat persistence

**Manual / integration checklist:**
1. Open a pad in two windows; type in both → text converges, no lost characters.
2. Select text → **Bold/Italic/Underline** (and `Ctrl+B/I/U`) → formatting persists & syncs.
3. Apply **headings, bullet/number lists, alignment, links**.
4. Set your **name**; confirm the other window's user list + colour update; watch join/leave counts.
5. Open **Chat**, send messages both ways; reload → history persists with timestamps.
6. **Import/Export**: export TXT/HTML; import a `.txt`/`.html` file → pad reloads to imported content.
7. **History**: open the timeslider, scrub revisions, **Restore** an old one → new head revision created.
8. Reload the pad → content, chat and revisions are all persisted.

---

## 8. Feature Comparison with Etherpad

| Feature | Etherpad | This project | Notes |
|---|---|---|---|
| Auto-create pad from URL `/p/:id` | ✅ | ✅ | identical workflow |
| Unique pad URLs / persistent storage | ✅ | ✅ | SQLite |
| Pad metadata | ✅ | ✅ | head, created, public status |
| Real-time multi-user editing | ✅ | ✅ | Socket.IO |
| Changeset / Easysync OT engine | ✅ | ✅ | ported faithfully |
| Server-side rebase (`follow`) | ✅ | ✅ | transforms over missed revisions |
| Conflict resolution / convergence | ✅ | ✅ | one in-flight + buffer model |
| User display names | ✅ | ✅ | persisted per token |
| User colours (palette) | ✅ | ✅ | 64-colour palette |
| Active user list | ✅ | ✅ | sidebar |
| Join / leave updates | ✅ | ✅ | live user list |
| Bold / Italic / Underline / Strike | ✅ | ✅ | toolbar + shortcuts |
| Lists (ordered/unordered), indent | ✅ | ✅ | line attributes |
| Headings | ✅ | ✅ | h1–h3 |
| Text alignment | ✅ | ✅ | left/center/right |
| Hyperlinks | ✅ | ✅ | inline link attribute |
| Keyboard shortcuts | ✅ | ✅ | Ctrl+B/I/U, undo/redo, copy/paste/select-all |
| Chat (realtime, history, timestamps) | ✅ | ✅ | persisted |
| Revision history / timeslider | ✅ | ✅ | scrub + metadata |
| Restore revision (non-destructive) | ✅ | ✅ | appends new revision |
| Export TXT / HTML | ✅ | ✅ | |
| Import TXT / HTML | ✅ | ✅ | replaces content as new revision |
| Authorship colours (per-author text) | ✅ | ⚠️ | attribute supported; UI emphasis lighter |
| Plugins / admin / auth | ✅ | ❌ | out of scope for this recreation |

Legend: ✅ implemented · ⚠️ partial · ❌ not implemented.

---

## License

Apache-2.0, matching upstream Etherpad.
