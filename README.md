# Syncora

**Syncora** is a workspace-first real-time team collaboration, WebRTC video meeting, and AI project intelligence platform built with React, Node.js, Express, MongoDB, Socket.IO, and WebRTC.

Instead of treating meetings as isolated calls, Syncora connects project execution end-to-end:

`Workspace → Collaboration → Meetings → Artifacts → Tasks → Execution`

---

## Key Features

- **Workspace Management & Role-Based Access Control**
  - Multi-workspace organization with `owner`, `admin`, and `member` roles.
  - Registered-user pending workspace invitations (`Accept` / `Decline` workflow) alongside direct member management, activity audit feed, and cascade cleanup on workspace deletion.
- **Real-Time Communication & Collaboration**
  - Persistent workspace chat with live Socket.IO delivery and real-time online member presence.
  - Collaborative HTML5 whiteboard with real-time stroke synchronization, remote cursor presence, undo/redo history, and room-membership socket authorization.
  - Shared Markdown/text notes and file sharing with workspace access control and automatic storage cleanup.
- **Full-Mesh WebRTC Video Meetings & Screen Sharing**
  - Instant and scheduled meetings with attendance tracking and meeting lifecycle management (`scheduled` → `live` → `ended`).
  - Authenticated Socket.IO WebRTC signaling (`offer`, `answer`, ICE candidate buffering, restart/reconnection recovery, and clean leave/end media teardown).
  - Camera/microphone toggles with audio-only graceful fallback and browser-native screen sharing (`getDisplayMedia`) featuring a dedicated presenter stage and automatic camera state restoration.
- **Kanban Task Board & Meeting-Linked Artifacts**
  - Switchable `List View` and drag-and-drop / keyboard-accessible `Kanban Board` (`To Do`, `In Progress`, `Done`, `Blocked`) with priority, status, assignee, and text filters.
  - In-call **Notes & Tasks** drawer and meeting history **Artifacts** modal linking tasks, notes, and files directly to their source meeting (`From Meeting` / `AI Generated` badges).
- **Provider-Abstracted AI Meeting Intelligence & Project Insights**
  - Clean provider abstraction (`mock` offline deterministic provider and OpenAI-compatible HTTP provider) for audio transcription (`/audio/transcriptions`), chronological transcript pagination, executive summaries, key points, decisions, and action-item extraction.
  - Workspace **Project Insights** dashboard aggregating recent meetings, recorded decisions, blocked/overdue task metrics, and recommended next steps.
- **Human-in-the-Loop Action-Item Review, Search & Notifications**
  - Interactive review panel to edit titles, priorities, assignees, and due dates, dismiss suggestions, or batch-approve action items into workspace tasks (`Linked to Task` status with duplicate prevention).
  - Real-time in-app notifications (`notification:new` over Socket.IO) for workspace invitations, task assignments, and AI intelligence readiness, plus editable user profiles and unified global workspace search across tasks, notes, files, chat, and meetings.
- **Security & Production Readiness**
  - Short-lived JWT access tokens + rotating `HttpOnly` refresh cookies backed by MongoDB session records.
  - `Helmet` HTTP security headers, configurable `express-rate-limit` protection on authentication, file upload, and AI endpoints, strict Zod validation, `local` / S3-compatible object storage drivers, configurable STUN/TURN ICE servers, and optional Redis Socket.IO adapter for horizontal scaling.

---

## System Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                        React 19 + Vite Frontend                         │
│  AuthContext · REST Client · Socket.IO Client · WebRTC Full-Mesh Hook   │
└───────────────┬─────────────────────────────┬───────────────────────────┘
                │ HTTPS / REST (JWT + Cookie) │ WSS / Socket.IO
                ▼                             ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    Express 5 API + Socket.IO Server                     │
│  Helmet · Rate Limiters · Zod Validators · Workspace RBAC · Services    │
│  ├── REST Controllers (Auth, Users, Workspaces, Meetings, Intelligence) │
│  ├── Socket Rooms (user:id, workspace:id, whiteboard:id, meeting:id)    │
│  ├── Optional Redis Pub/Sub Adapter (@socket.io/redis-adapter)          │
│  └── AI Provider Abstraction (Mock Provider | OpenAI-Compatible API)    │
└───────────────┬─────────────────────────────┬───────────────────────────┘
                │                             │
                ▼                             ▼
┌──────────────────────────────┐  ┌───────────────────────────────────────┐
│   MongoDB (Mongoose 8 ODM)   │  │ Object Storage (Local Disk | S3 API)  │
└──────────────────────────────┘  └───────────────────────────────────────┘
```

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, React Router 7, Vite 7, Socket.IO Client, native WebRTC (`RTCPeerConnection`, `getUserMedia`, `getDisplayMedia`) |
| **Backend** | Node.js (>=20), Express 5, Socket.IO 4, Mongoose 8, Zod 4, Pino, Multer, Helmet, `express-rate-limit` |
| **Database & Scaling** | MongoDB, `@socket.io/redis-adapter`, `redis` |
| **Storage & AI** | Local filesystem / `@aws-sdk/client-s3` (S3-compatible), provider-abstracted OpenAI-compatible & deterministic mock AI drivers |
| **Testing** | Vitest, React Testing Library, `node:test`, Supertest, `mongodb-memory-server`, Playwright (Google Chrome E2E) |

---

## Project Structure

```text
Syncora/
├── .env.example
├── .gitignore
├── README.md
├── scripts/
│   └── test-browser.mjs                 # Multi-user Google Chrome E2E runner
├── backend/
│   ├── package.json
│   ├── scripts/
│   │   ├── dev-db.js                    # Local MongoDB development runner
│   │   └── setup-dual-users.js          # Multi-user local test fixture helper
│   └── src/
│       ├── app.js                       # Express app, Helmet, CORS, routes, errors
│       ├── server.js                    # HTTP + Socket.IO + optional Redis bootstrap
│       ├── ai/                          # Provider factory, Zod schemas, mock & OpenAI drivers
│       ├── config/                      # Env validation, CORS, auth cookies, DB, logger
│       ├── controllers/                 # REST route handlers
│       ├── lib/storage/                 # Storage factory, local disk & S3 drivers
│       ├── middleware/                  # JWT auth, rate limiters, upload, validation
│       ├── models/                      # Mongoose schemas (Workspace, Task, Meeting, AI, etc.)
│       ├── routes/                      # Express routers (/auth, /users, /workspaces, /meetings, /notifications)
│       ├── services/                    # Business logic, RBAC checks, cascade cleanup, AI pipeline
│       ├── socket/                      # Socket.IO auth middleware & room event handlers
│       ├── tests/                       # Node integration & security test suites
│       ├── utils/                       # ApiError & JWT utilities
│       └── validators/                  # Request & payload Zod schemas
└── frontend/
    ├── package.json
    ├── playwright.config.js
    ├── e2e/                             # Playwright browser smoke & WebRTC E2E specs
    └── src/
        ├── App.jsx
        ├── api/                         # Typed REST API client & Socket.IO client factory
        ├── components/                  # Workspace, Meeting, Auth, Sidebar, Brand UI modules
        ├── config/                      # STUN/TURN ICE server resolution (VITE_ICE_SERVERS)
        ├── constants/
        ├── hooks/                       # useMeetingRoom (WebRTC + screen share), useWorkspacePresence
        ├── layouts/                     # AppLayout (topbar notifications bell & profile modal)
        ├── pages/                       # Auth, Dashboard, Workspaces, MeetingRoom pages
        ├── state/                       # AuthContext (token refresh & resilient socket lifecycle)
        ├── styles/
        └── tests/                       # Vitest + React Testing Library flow suites
```

---

## API & Real-Time Overview

### REST Endpoints

- **Health & Auth (`/api/health`, `/api/auth`)** — Database readiness check, user registration, login, rotating refresh-cookie session renewal, and logout.
- **Users & Notifications (`/api/users`, `/api/notifications`)** — User profile retrieval/editing (`name`, `title`, `bio`), notification listing, single/bulk read updates.
- **Workspaces (`/api/workspaces`)** — Workspace CRUD, pending invitation dispatch & accept/decline responses, member roles, real-time chat history, notes, Kanban tasks, file upload/download/delete, whiteboard state, activity timeline, global search (`GET /:workspaceId/search`), and AI project insights (`GET /:workspaceId/insights`).
- **Meetings & Intelligence (`/api/meetings`)** — Meeting scheduling/instant rooms, participant attendance, join/leave state, meeting-linked artifacts (`GET /:meetingId/artifacts`), text/audio transcript ingestion & pagination, AI summary generation, and human-in-the-loop action-item approval/dismissal.

### Socket.IO Channels & Events

- `user:{userId}` — Real-time delivery of `notification:new` events.
- `workspace:{workspaceId}` — Workspace presence updates (`presence:state`) and real-time chat (`chat:message`).
- `whiteboard:{workspaceId}` — Membership-validated stroke sync, cursor updates, and board clear broadcasts.
- `meeting:{meetingId}` — WebRTC mesh signaling (`webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate`), screen-sharing presence (`webrtc:screen-share-started` / `stopped`), live meeting termination, and transcript/intelligence updates.

---

## Environment Configuration

Copy `.env.example` into `backend/.env` before starting the server outside tests:

| Variable | Description | Default |
| --- | --- | --- |
| `NODE_ENV` | Runtime mode (`development`, `test`, `production`) | `development` |
| `PORT` | Backend HTTP/Socket.IO port | `5000` |
| `CLIENT_URL` / `CORS_ORIGIN` | Allowed frontend origin(s) for CORS | `http://localhost:5173` |
| `COOKIE_SECURE` | Refresh cookie `Secure` flag (`true` / `false`) | `true` in production |
| `MONGODB_URI` | MongoDB connection string | `mongodb://127.0.0.1:27017/syncora` |
| `JWT_ACCESS_SECRET` | Signing secret (>= 32 chars, required outside `test`) | — |
| `RATE_LIMIT_ENABLED` | Enable rate limiting (`true` / `false`) | `true` in production |
| `AI_PROVIDER` | AI backend driver (`mock` or `openai`) | `mock` |
| `AI_API_KEY` / `AI_BASE_URL` | API key and base URL for OpenAI-compatible models | `https://api.openai.com/v1` |
| `AI_MODEL` / `AI_TRANSCRIBE_MODEL` | Chat completion and audio transcription models | `gpt-4o-mini` / `whisper-1` |
| `STORAGE_DRIVER` | Object storage backend (`local` or `s3`) | `local` |
| `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | S3-compatible bucket configuration when `STORAGE_DRIVER=s3` | — |
| `REDIS_URL` | Optional Redis URL for Socket.IO pub/sub scaling | — |
| `VITE_ICE_SERVERS` | JSON array or comma-separated STUN/TURN URLs for frontend WebRTC | Public Google STUN |

---

## Getting Started

### Prerequisites

- **Node.js 20+** and **npm**
- **MongoDB** running locally at `mongodb://127.0.0.1:27017` (or use the bundled local development runner)

### Installation

```bash
npm --prefix backend install
npm --prefix frontend install
```

### Local Development

1. Configure `backend/.env` based on `.env.example` (set a 32+ character `JWT_ACCESS_SECRET`).
2. Start MongoDB (either your local daemon or the development runner):

```bash
node backend/scripts/dev-db.js
```

3. Start the backend API & Socket.IO server (port `5000`):

```bash
npm --prefix backend run dev
```

4. Start the frontend Vite dev server (port `5173`):

```bash
npm --prefix frontend run dev
```

5. Open `http://localhost:5173` in your browser.

---

## Testing & Verification

Run the automated test suites and production build:

```bash
# Backend integration, Socket.IO, AI, and security suites
npm --prefix backend test -- --test-concurrency=1

# Frontend Vitest + React Testing Library suites
npm --prefix frontend test -- --fileParallelism=false --run

# Frontend production bundle
npm --prefix frontend run build
```

To execute the multi-user Google Chrome WebRTC & screen-sharing Playwright E2E suite (with MongoDB, backend, and frontend servers running):

```bash
node scripts/test-browser.mjs
```

---

## Author

Sole author: **Ayushi Kesarwani**
