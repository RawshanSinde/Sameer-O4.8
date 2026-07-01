# Etherpad Architecture Analysis & Recreation Strategy

## Executive Summary

Etherpad is a production-grade, real-time collaborative document editor that has been actively maintained since 2009. This analysis covers the official Etherpad repository structure, core architectural components, and provides a comprehensive implementation strategy for recreating the system.

**Repository**: https://github.com/ether/etherpad-lite  
**Current Version**: 3.3.1  
**Languages**: TypeScript (84.7%), JavaScript, CSS, HTML  
**Technology Stack**: Node.js, Express, Socket.IO, SQLite/PostgreSQL/MySQL

---

## Part 1: Official Etherpad Repository Structure

### Root Directory Structure

```
etherpad-lite/
├── .github/              # GitHub Actions CI/CD
├── admin/                # Admin web interface
├── bin/                  # Scripts (run, install, debugRun)
├── doc/                  # Documentation
├── src/                  # Main source code
│   ├── node/             # Backend code
│   ├── static/           # Static assets
│   └── templates/        # Server-side templates
├── ui/                   # Frontend code
├── var/                  # Variable/data directory
├── docker-compose.yml    # Docker orchestration
├── Dockerfile            # Docker image
├── package.json          # Root workspace config
└── pnpm-workspace.yaml   # pnpm monorepo config
```

### Backend Structure (`src/node/`)

#### Database Layer (`src/node/db/`)
```
db/
├── API.ts                    # REST API method implementations
├── AuthorManager.ts          # Author/user lifecycle
├── DB.ts                     # Database abstraction layer
├── GroupManager.ts           # Group/organization management
├── Pad.ts                    # Core Pad document model
├── PadDeletionManager.ts     # Pad deletion logic
├── PadManager.ts             # Pad lifecycle (create, retrieve, delete)
├── ReadOnlyManager.ts        # Read-only pad token generation
├── SecurityManager.ts        # Access control & security checks
├── SessionManager.ts         # Session creation/retrieval
└── SessionStore.ts           # Session persistence
```

**Key Responsibilities**:
- `Pad.ts`: Represents a single collaborative document
- `PadManager.ts`: Manages pad creation, access, deletion
- `AuthorManager.ts`: Manages author records with colors and display names
- `SessionManager.ts`: Maps users to pads and tracks active sessions
- `DB.ts`: Abstracts database operations (SQLite, MySQL, PostgreSQL)
- `API.ts`: Core business logic for pad operations

#### Handler Layer (`src/node/handler/`)
```
handler/
├── APIHandler.ts             # HTTP REST API handler
├── APIKeyHandler.ts          # API key validation
├── ExportHandler.ts          # Pad export (HTML, TXT, PDF)
├── ImportHandler.ts          # Document import
├── PadMessageHandler.ts       # Real-time pad message handler
├── SocketIORouter.ts         # WebSocket event routing
└── RestAPI.ts                # REST API endpoint definitions
```

**Key Responsibilities**:
- `PadMessageHandler.ts`: Handles all real-time collaboration messages
- `SocketIORouter.ts`: Routes WebSocket events to appropriate handlers
- `ExportHandler.ts`: Exports pads in multiple formats
- `ImportHandler.ts`: Imports content into pads

#### Template Engine (`src/node/eejs/`)
- Etherpad Easy Markup (EEJS): Template language for rendering
- Plugin-extensible template system

#### Plugin Hooks (`src/node/hooks/`)
```
hooks/
├── eejsBlock_*              # Plugin blocks
├── expressCreateServer      # Server initialization hooks
├── padCreate                # Pad creation hooks
└── socketio                 # WebSocket event hooks
```

#### Security (`src/node/security/`)
- Token generation and validation
- CSRF protection
- Access control checks
- Rate limiting

#### Utilities (`src/node/utils/`)
- Helper functions for validation, conversion, logging

#### Entry Point
```
server.ts                    # Main server entry point
metrics.ts                   # Prometheus metrics
prometheus.ts                # Metrics collection
prom-instruments.ts          # Metric instruments
stats.ts                     # Statistics tracking
```

### Frontend Structure (`ui/`)

```
ui/
├── src/
│   ├── main.ts              # Entry point (Vite)
│   ├── style.css            # Main stylesheet
│   ├── consent.ts           # GDPR consent handling
│   └── [components]/        # React/framework components
├── pad.html                 # Pad editor HTML template
├── login.html               # Login page
├── consent.html             # Consent page
├── package.json             # Frontend dependencies
├── vite.config.ts           # Vite build config
└── tsconfig.json            # TypeScript config
```

**Key Components**:
- Rich text editor using ContentEditable
- User presence panel
- Chat sidebar
- Revision history/timeslider
- Toolbar with formatting options
- Admin interface

---

## Part 2: Etherpad Major Subsystems & Workflows

### 1. Real-Time Collaboration Engine

#### Operational Transformation (OT) - "Easysync"
Etherpad uses a custom OT implementation called Easysync for conflict-free concurrent editing.

**Key Concepts**:
- **Changesets**: Compressed descriptions of text changes
- **Pool**: Attribute pool for formatting (bold, italic, colors, etc.)
- **Atext**: Attributed text (text + inline attributes)

**Workflow**:
1. User makes edit → creates changeset
2. Changeset sent to server via Socket.IO
3. Server validates changeset against current document version
4. Server applies changeset → updates document state
5. Server broadcasts changeset to all other clients
6. Clients apply changeset → UI updates

#### Message Protocol
```
Types of messages:
- CLIENT_READY: Establish connection
- CHANGESET_REQ: Submit user changes
- CHANGESET: Broadcast change
- USER_CHANGES: Notify user joined/left
- USER_COLOR: Set user color
- CURSOR_UPDATE: Cursor position
- CHAT_MESSAGE: Chat message
```

### 2. Pad Lifecycle Management

```
Create Pad
    ↓
Initialize Pad (empty document)
    ↓
User connects → Create Session
    ↓
User edits (send changesets)
    ↓
Revisions saved periodically
    ↓
User disconnects → Session ends
    ↓
[Pad persists in database]
    ↓
Pad may be deleted or exported
```

**Key Features**:
- Automatic pad creation from URL (`/p/padname`)
- Unique pad IDs
- Pad metadata (created, last edited, revision count)
- Persistent storage across sessions
- Read-only access tokens
- Deletion tokens (for guest access)

### 3. User Presence & Attribution

#### Author Management
```
Per Author:
├── Author ID (UUID)
├── Color (auto-assigned)
├── Display Name
├── Created timestamp
└── Last seen timestamp
```

**Workflow**:
1. User joins → New author created
2. Author assigned unique color
3. All text edits attributed to author
4. Color displayed in real-time
5. User presence panel shows active authors

### 4. Session Management

```
Session {
  session_id: UUID
  author_id: UUID
  pad_id: padname
  user: { name, color }
  socket: WebSocket connection
  created_at: timestamp
  last_activity: timestamp
}
```

**Key Operations**:
- Create session on user join
- Track active sessions per pad
- Broadcast user list to all clients
- Clean up sessions on disconnect
- Persist session data

### 5. Revision History & Timeslider

#### Revision Storage
```
Per Revision:
├── revision_number (0, 1, 2, ...)
├── changeset
├── author_id
├── timestamp
├── attributed_text (full document at this revision)
└── meta (optional markers)
```

**Timeslider Workflow**:
1. User clicks on past revision number
2. Server constructs document state at that revision
3. Document displayed in read-only mode
4. User can scrub through revisions
5. Can export or compare revisions

### 6. Chat System

```
Chat Message {
  message_id: UUID
  pad_id: padname
  author_id: UUID
  author_name: string
  text: string
  timestamp: number
}
```

**Features**:
- Real-time message broadcast
- Persistent storage
- Author attribution
- Timestamp tracking
- Retrieval on pad load

### 7. Import/Export System

#### Export Formats
- **HTML**: Full formatting preserved
- **Text**: Plain text content
- **PDF**: Formatted document (with plugin)
- **Markdown**: With markdown plugin

**Export Workflow**:
1. Client requests export
2. Server retrieves latest pad content
3. Server renders to requested format
4. Returns file download

#### Import Workflow
1. User uploads file
2. Server parses content
3. Creates new pad or appends to existing
4. Converts formatting to Etherpad format
5. Creates revision entry

### 8. Permission & Access Control

```
Access Levels:
├── Public (anyone can access)
├── Protected (password required)
├── Group-only
├── Read-only (with token)
└── Private (admin only)
```

**Mechanisms**:
- Session tokens for authenticated users
- Read-only tokens for shared access
- Deletion tokens for pad deletion
- IP-based restrictions (optional)
- User authentication (OAuth/LDAP plugin)

### 9. Plugin System

#### Hook System
Plugins can hook into:
- `expressCreateServer`: Server initialization
- `socketio`: WebSocket events
- `padCreate`: Pad creation
- `eejsBlock_*`: Template rendering
- Custom hooks defined by plugins

#### Plugin Discovery & Loading
1. Plugins in `/node_modules` (ep_* namespace)
2. Loaded at startup
3. Hooks registered
4. Features integrated into app

---

## Part 3: Database & Storage Architecture

### Database Schema (Conceptual)

```sql
-- Pads
pads {
  pad_id: TEXT PRIMARY KEY,
  created_at: TIMESTAMP,
  updated_at: TIMESTAMP,
  deleted: BOOLEAN,
  public: BOOLEAN
}

-- Pad Content (Attributed Text)
pad_atext {
  pad_id: TEXT,
  revision: INTEGER,
  atext: TEXT,
  pool: TEXT
}

-- Changesets (per revision)
pad_changeset {
  pad_id: TEXT,
  revision: INTEGER,
  changeset: TEXT,
  meta: TEXT,
  author_id: TEXT,
  timestamp: BIGINT
}

-- Authors
authors {
  author_id: TEXT PRIMARY KEY,
  color: TEXT,
  name: TEXT,
  created_at: TIMESTAMP
}

-- Sessions
sessions {
  session_id: TEXT PRIMARY KEY,
  pad_id: TEXT,
  author_id: TEXT,
  user_agent: TEXT,
  created_at: TIMESTAMP,
  expires_at: TIMESTAMP
}

-- Chat Messages
pad_chat {
  message_id: UUID PRIMARY KEY,
  pad_id: TEXT,
  author_id: TEXT,
  text: TEXT,
  timestamp: BIGINT
}

-- Groups (for multi-pad organization)
groups {
  group_id: TEXT PRIMARY KEY,
  name: TEXT,
  created_at: TIMESTAMP
}

group_pads {
  group_id: TEXT,
  pad_id: TEXT,
  FOREIGN KEY (group_id) REFERENCES groups(group_id),
  FOREIGN KEY (pad_id) REFERENCES pads(pad_id)
}
```

### UeberDB Abstraction

Etherpad uses **UeberDB** - a database abstraction layer:
- Supports multiple backends (SQLite, MySQL, PostgreSQL, Redis, etc.)
- Simple key-value interface
- Transaction support
- Connection pooling

**Usage**:
```
db.set(key, value)     // Store data
db.get(key)            // Retrieve data
db.remove(key)         // Delete data
db.findKeys(prefix)    // Find all keys with prefix
```

---

## Part 4: Real-Time Communication Protocol

### Socket.IO Event Flow

#### Client → Server Events

```
CLIENT_READY
├── Sent when client loads pad
└── Server responds with: document state, author list, chat

USER_CHANGES
├── Sent when user joins/cursor moves
└── Includes: author_id, color, display_name

CHANGESET_REQ
├── Sent when user edits
└── Includes: changeset, revision, author_id

CHAT_MESSAGE
├── Sent when user sends chat message
└── Server broadcasts to all clients

CURSOR_UPDATE
├── Sent when cursor position changes
└── Broadcasts real-time cursor positions

DISCONNECT
└── Client disconnects gracefully
```

#### Server → Client Events

```
CHANGESET
├── Broadcast of new changeset from server
└── All clients receive and apply to document

USER_NEWINFO
├── New user joined or info updated
└── Includes: author color, display name

USER_LEAVE
├── User disconnected from pad
└── Author ID of disconnected user

CHAT_MESSAGE
├── Broadcast of new chat message
└── Includes: author info, timestamp, message

ACCEPT_COMMIT
├── Confirmation of changeset acceptance
└── Includes: revision number

DISCONNECT
└── Server initiated disconnect
```

---

## Part 5: Key Workflows & Interaction Patterns

### Workflow 1: User Joins Pad

```
1. User opens URL: /p/mypad
2. Server checks if pad exists
   - If not: Create new pad with default content
3. Server creates new session
4. Client connects via Socket.IO
5. Client sends CLIENT_READY
6. Server responds with:
   - Complete document state (atext + pool)
   - Current revision number
   - List of active users
   - Chat message history
7. Client renders document
8. Client broadcasts USER_NEWINFO
9. Other clients receive USER_NEWINFO
10. Server broadcasts updated user list to all
```

### Workflow 2: User Edits Pad

```
1. User types in editor
2. Editor generates changeset (changes + format)
3. Client sends CHANGESET_REQ to server
4. Server:
   - Validates changeset against current revision
   - Applies changeset to document
   - Stores changeset in history
   - Updates atext (attributed text)
   - Increments revision number
5. Server broadcasts CHANGESET to all clients
6. Each client:
   - Validates changeset against its revision
   - Transforms own pending changes if needed
   - Applies changeset to document
   - Increments local revision number
   - Updates UI
7. All users see change in near-real-time
```

### Workflow 3: User Leaves Pad

```
1. User closes browser/tab or clicks leave
2. Socket.IO detects disconnect
3. Server:
   - Removes session
   - Marks author as inactive
4. Server broadcasts USER_LEAVE event
5. Other clients:
   - Remove user from presence list
   - Update UI
```

### Workflow 4: Access Control Check

```
1. User requests pad: /p/mypad
2. Server checks:
   - Is pad public?
   - Is user authenticated?
   - Does user have read permission?
   - Does user have write permission?
3. If authenticated:
   - Check user ID against pad ACL
4. If guest access:
   - Check if read-only token provided
5. Grant or deny access
```

### Workflow 5: Export Pad

```
1. User clicks Export → Format (HTML, TXT)
2. Client sends export request with format
3. Server:
   - Retrieves latest pad content
   - Converts atext to specified format
   - Handles special formatting (colors, fonts, etc.)
   - Generates file
4. Server sends file download
5. Client downloads file
```

---

## Part 6: Feature Breakdown

### Core Features

#### 1. Pad Management
- ✓ Create pad from URL (auto-create)
- ✓ List pads (admin interface)
- ✓ Delete pad
- ✓ Archive pad
- ✓ Pad metadata (created, modified, size)
- ✓ Pad access control

#### 2. Real-Time Editing
- ✓ Concurrent user editing
- ✓ Changeset synchronization
- ✓ Conflict resolution (via OT)
- ✓ Change notifications
- ✓ Version tracking

#### 3. User Presence
- ✓ Active user list
- ✓ User colors (auto-assigned)
- ✓ Display names (customizable)
- ✓ Join notifications
- ✓ Leave notifications
- ✓ User cursor positions (with plugin)

#### 4. Text Formatting
- ✓ Bold
- ✓ Italic
- ✓ Underline
- ✓ Strikethrough
- ✓ Lists (ordered/unordered)
- ✓ Headings (H1-H6)
- ✓ Quotes/blockquotes
- ✓ Code blocks
- ✓ Text color (with plugin)
- ✓ Background color (with plugin)
- ✓ Text alignment (with plugin)

#### 5. Chat System
- ✓ In-pad messaging
- ✓ Message history persistence
- ✓ Author attribution
- ✓ Timestamps
- ✓ Real-time broadcast
- ✓ Notification of new messages

#### 6. Revision History
- ✓ Changeset storage
- ✓ Revision metadata
- ✓ Timeslider navigation
- ✓ Revision annotations
- ✓ Restore previous revision
- ✓ Comparison view (with plugin)

#### 7. Import/Export
- ✓ Plain text export
- ✓ HTML export
- ✓ Document import (HTML, TXT, DOCX with plugin)
- ✓ PDF export (with plugin)
- ✓ Markdown export (with plugin)

#### 8. Keyboard Shortcuts
- ✓ Undo (Ctrl+Z / Cmd+Z)
- ✓ Redo (Ctrl+Y / Ctrl+Shift+Z / Cmd+Shift+Z)
- ✓ Bold (Ctrl+B / Cmd+B)
- ✓ Italic (Ctrl+I / Cmd+I)
- ✓ Underline (Ctrl+U / Cmd+U)
- ✓ Select All (Ctrl+A / Cmd+A)
- ✓ Copy, Paste, Cut (standard)
- ✓ List formatting (Ctrl+Shift+1, Ctrl+Shift+5, etc.)

#### 9. Admin Interface
- ✓ Plugin management
- ✓ Pad administration
- ✓ User management
- ✓ Settings configuration
- ✓ Log viewing
- ✓ Server statistics

#### 10. Security
- ✓ Session management
- ✓ CSRF protection
- ✓ XSS prevention
- ✓ Authentication (OAuth/LDAP via plugins)
- ✓ Read-only access tokens
- ✓ Deletion protection
- ✓ Rate limiting

---

## Part 7: Implementation Strategy

### Phase 1: Foundation (Week 1)

**Objectives**:
- Set up project structure
- Implement backend scaffolding
- Implement database layer
- Implement basic HTTP server

**Tasks**:
1. Create folder structure
2. Set up Express server
3. Implement UeberDB abstraction
4. Create basic database schema
5. Implement Pad and PadManager classes
6. Implement basic CRUD operations

### Phase 2: Real-Time Foundation (Week 2)

**Objectives**:
- Set up Socket.IO
- Implement real-time message handling
- Implement changeset processing

**Tasks**:
1. Set up Socket.IO server
2. Implement basic WebSocket routing
3. Implement Easysync changeset parsing
4. Implement changeset application
5. Implement basic synchronization
6. Add author/session management

### Phase 3: Core Collaboration (Week 3)

**Objectives**:
- Full real-time editing support
- User presence system
- Revision tracking

**Tasks**:
1. Implement changeset validation
2. Implement operational transformation
3. Implement user presence broadcasting
4. Implement revision history storage
5. Implement timeslider functionality
6. Add metadata tracking

### Phase 4: Frontend UI (Week 4)

**Objectives**:
- Build editor interface
- Implement UI components
- Connect to backend

**Tasks**:
1. Create main layout template
2. Build rich text editor component
3. Build user presence panel
4. Build chat sidebar
5. Build revision history UI
6. Build toolbar with formatting options

### Phase 5: Advanced Features (Week 5)

**Objectives**:
- Chat system
- Import/Export
- Admin interface

**Tasks**:
1. Implement chat message system
2. Implement export (HTML, TXT)
3. Implement import functionality
4. Build basic admin interface
5. Add plugin system basics
6. Implement basic authentication

### Phase 6: Polish & Testing (Week 6)

**Objectives**:
- Test all features
- Fix bugs
- Optimize performance
- Documentation

**Tasks**:
1. Load testing
2. Bug fixes
3. Performance optimization
4. Write documentation
5. Create setup guide
6. Add example configurations

---

## Part 8: Folder Structure (Proposed)

```
etherpad-recreation/
├── src/
│   ├── backend/
│   │   ├── index.ts                  # Entry point
│   │   ├── server.ts                 # Express + Socket.IO setup
│   │   ├── config.ts                 # Configuration
│   │   ├── database/
│   │   │   ├── db.ts                 # Database abstraction
│   │   │   ├── migrations.ts         # Schema setup
│   │   │   └── models/
│   │   │       ├── Pad.ts            # Pad model
│   │   │       ├── PadManager.ts     # Pad management
│   │   │       ├── Author.ts         # Author model
│   │   │       ├── AuthorManager.ts  # Author management
│   │   │       ├── Session.ts        # Session model
│   │   │       ├── SessionManager.ts # Session management
│   │   │       ├── Revision.ts       # Revision model
│   │   │       ├── ChatMessage.ts    # Chat model
│   │   │       └── GroupManager.ts   # Group management
│   │   ├── handlers/
│   │   │   ├── socketHandler.ts      # Socket.IO routing
│   │   │   ├── padMessageHandler.ts  # Pad messages
│   │   │   ├── apiHandler.ts         # REST API
│   │   │   ├── exportHandler.ts      # Export functionality
│   │   │   ├── importHandler.ts      # Import functionality
│   │   │   └── adminHandler.ts       # Admin endpoints
│   │   ├── services/
│   │   │   ├── easysync.ts           # Changeset processing
│   │   │   ├── operationalTransform.ts # OT implementation
│   │   │   ├── security.ts           # Security utilities
│   │   │   ├── export.ts             # Export service
│   │   │   ├── import.ts             # Import service
│   │   │   ├── chat.ts               # Chat service
│   │   │   └── revision.ts           # Revision service
│   │   ├── utils/
│   │   │   ├── logger.ts             # Logging
│   │   │   ├── validation.ts         # Input validation
│   │   │   ├── errors.ts             # Error definitions
│   │   │   └── helpers.ts            # Helper functions
│   │   └── middleware/
│   │       ├── auth.ts               # Authentication
│   │       ├── cors.ts               # CORS
│   │       ├── errorHandler.ts       # Error handling
│   │       └── logger.ts             # Request logging
│   ├── frontend/
│   │   ├── index.html                # Main HTML
│   │   ├── main.ts                   # Entry point
│   │   ├── App.svelte                # Root component
│   │   ├── components/
│   │   │   ├── Editor.svelte         # Rich text editor
│   │   │   ├── Toolbar.svelte        # Formatting toolbar
│   │   │   ├── UserList.svelte       # Active users
│   │   │   ├── ChatPanel.svelte      # Chat sidebar
│   │   │   ├── Timeslider.svelte     # Revision history
│   │   │   └── AdminPanel.svelte     # Admin interface
│   │   ├── services/
│   │   │   ├── socket.ts             # Socket.IO client
│   │   │   ├── editor.ts             # Editor logic
│   │   │   ├── sync.ts               # Synchronization
│   │   │   └── api.ts                # API calls
│   │   ├── styles/
│   │   │   ├── main.css              # Main styles
│   │   │   ├── editor.css            # Editor styles
│   │   │   └── dark.css              # Dark theme
│   │   └── utils/
│   │       ├── helpers.ts            # Utility functions
│   │       ├── constants.ts          # Constants
│   │       └── types.ts              # TypeScript types
│   └── types/
│       ├── index.ts                  # Shared types
│       ├── Pad.ts                    # Pad types
│       ├── Author.ts                 # Author types
│       ├── Message.ts                # Message types
│       └── API.ts                    # API types
├── tests/
│   ├── backend/
│   │   ├── pad.test.ts
│   │   ├── sync.test.ts
│   │   └── ...
│   └── frontend/
│       └── ...
├── docs/
│   ├── ARCHITECTURE.md               # This file
│   ├── API.md                        # API documentation
│   ├── SETUP.md                      # Setup guide
│   ├── DEPLOYMENT.md                 # Deployment guide
│   └── PLUGINS.md                    # Plugin development
├── config/
│   ├── settings.json.template        # Configuration template
│   └── database.config.ts            # Database configuration
├── docker/
│   ├── Dockerfile
│   └── docker-compose.yml
├── package.json                      # Root package config
├── tsconfig.json                     # TypeScript config
├── vite.config.ts                    # Frontend build config
└── README.md
```

---

## Part 9: Data Flow Diagrams

### Real-Time Edit Synchronization

```
User A (Client)          Server              User B (Client)
   |                        |                     |
   | Type text              |                     |
   | Generate changeset      |                     |
   | CHANGESET_REQ --------> |                     |
   |                    Apply changeset            |
   |                    Store in history           |
   |                    Increment revision         |
   |                        | CHANGESET --------> |
   |                        |               Apply changeset
   |                        |               Update UI
   |                        |
   | ACCEPT_COMMIT <------- |
   | Update UI              |
```

### Session Lifecycle

```
User Opens /p/mypad
   |
   v
Server checks pad exists
   |
   +-- If not: Create pad
   |
   v
Client connects via Socket.IO
   |
   v
Client: CLIENT_READY
   |
   v
Server responds with:
  - Document state (atext + pool)
  - Revision number
  - Active users
  - Chat history
   |
   v
Client renders document
   |
   v
Client: USER_NEWINFO
   |
   v
Server broadcasts USER_NEWINFO to others
   |
   v
Other clients update user list
```

---

## Part 10: Technology Decisions & Rationale

### Backend Stack

| Component | Choice | Rationale |
|-----------|--------|-----------|
| Runtime | Node.js >= 24 | Etherpad uses Node.js; mature ecosystem |
| Framework | Express | Lightweight, widely used, well-documented |
| Real-time | Socket.IO | Automatic fallback, great DX, production-ready |
| Database | SQLite (dev) / PostgreSQL (prod) | Flexible abstraction like Etherpad |
| Language | TypeScript | Type safety, better IDE support, compile-time checks |

### Frontend Stack

| Component | Choice | Rationale |
|-----------|--------|-----------|
| Language | TypeScript | Type safety, consistency with backend |
| Build | Vite | Fast builds, modern tooling, Etherpad uses it |
| Framework | Svelte/React | Lightweight, reactive, component-based |
| Editor | ContentEditable | Standard approach, native browser support |
| Real-time | Socket.IO client | Matches server, seamless communication |

### Synchronization Approach

| Aspect | Decision | Rationale |
|--------|----------|-----------|
| Sync Strategy | Operational Transformation (Easysync) | Proven in Etherpad, supports concurrent editing |
| Version Control | Changeset-based | Efficient, supports history/undo |
| Conflict Resolution | Transform & compose | Non-blocking, preserves causality |
| History Storage | Revision snapshots + changesets | Balance between efficiency and query performance |

---

## Part 11: Feature Parity Matrix

### Comparison with Original Etherpad

| Feature | Etherpad | Recreation | Status |
|---------|----------|------------|--------|
| Real-time editing | ✓ | ✓ | Core |
| Multiple users | ✓ | ✓ | Core |
| User colors | ✓ | ✓ | Core |
| Chat | ✓ | ✓ | Core |
| Revision history | ✓ | ✓ | Core |
| Export (HTML, TXT) | ✓ | ✓ | Core |
| Import (HTML, TXT) | ✓ | ✓ | Core |
| Keyboard shortcuts | ✓ | ✓ | Core |
| Rich text formatting | ✓ | ✓ | Core |
| Admin interface | ✓ | ✓ | Extended |
| Plugin system | ✓ | ✓ | Extended |
| Read-only access | ✓ | ✓ | Security |
| Groups | ✓ | ✓ | Extended |
| Authentication | ✓ | ✓ | Security |
| Metrics/Monitoring | ✓ | ✓ | Operations |

---

## Part 12: Critical Success Factors

1. **Operational Transformation**: Reliable changeset merging is essential
2. **WebSocket Stability**: Real-time sync depends on stable connections
3. **Database Persistence**: Lossless data storage and retrieval
4. **Conflict Resolution**: Deterministic handling of concurrent edits
5. **Performance**: Sub-100ms user interaction latency
6. **Scalability**: Support for many users on same pad

---

## Part 13: Next Steps

1. **Detailed Specification**: Define exact API contracts for each component
2. **Database Schema Design**: Finalize schema for all entity types
3. **Protocol Definition**: Document Socket.IO message formats
4. **Architecture Patterns**: Define patterns for common operations
5. **Code Generation**: Create scaffolding for rapid development
6. **Test Strategy**: Plan comprehensive test coverage
7. **Performance Testing**: Establish performance baselines

---

## References & Documentation

- **Easysync Protocol**: https://github.com/ether/etherpad-lite/blob/develop/doc/easysync/easysync-full-description.pdf
- **Official Docs**: https://github.com/ether/etherpad-lite/tree/develop/doc
- **HTTP API**: https://github.com/ether/etherpad-lite/wiki/HTTP-API
- **Plugin Development**: https://github.com/ether/etherpad-lite/wiki/Plugin-development

---

*Analysis completed: June 16, 2026*  
*Based on Etherpad 3.3.1 official repository*
