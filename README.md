# Syncora

Syncora is a workspace-first collaborative platform where meetings are integrated into the broader flow of project work. It is designed as a collaborative workspace with chat, tasks, notes, files, whiteboard activity, and meeting intelligence, rather than a generic video-conferencing product.

## Project goal

The product hierarchy is:

User -> Workspace -> Meetings -> Meeting artifacts -> Workspace knowledge / tasks

The architecture follows a clear separation between:

- REST APIs for persistent data and resource management
- Socket.IO for real-time collaboration and signaling
- WebRTC for media transport
- AI services for transcription, summarization, and action-item generation

## Repository structure

```text
syncora/
├── backend/                     # Express + MongoDB + Socket.IO APIs
├── frontend/                    # React + Vite + client-side app shell
├── docs/                        # Architecture, API, database, realtime, AI, security docs
├── .env.example                 # Environment variable template
├── .gitignore
├── README.md
└── .git
```

## Project status

- Prompt 0 architecture blueprint: complete.
- Phase 1 project foundation: complete and validated.
- Phase 2 authentication: complete and validated (backend and frontend).
- Phase 3 workspaces: complete and validated (workspace lifecycle, member management, role-based authorization, and UI).
- Phase 4 collaboration: in progress (Sub-phase 4A Workspace Chat complete and validated; Sub-phase 4B Notes and Tasks ready to begin).

The application includes the React + Vite frontend shell, Express + MongoDB backend, and Socket.IO real-time infrastructure. Authentication is fully functional with short-lived memory JWTs, rotating HttpOnly refresh tokens, and route guards. The workspace system supports workspace creation, listing, detail views, member management, settings, and soft deletion. Workspace Chat (Sub-phase 4A) is fully implemented with persistent message history and real-time Socket.IO broadcasts. Subsequent collaboration features (notes, tasks, files, whiteboard), WebRTC meetings, and AI features have not yet been implemented.


## Run locally

Prerequisites: Node.js 20 or newer and a MongoDB instance (local MongoDB is
expected at `mongodb://127.0.0.1:27017/syncora` by default).

1. Copy `.env.example` to `backend/.env` and replace the placeholder JWT
   secrets with separate, locally generated random values. The file is ignored
   by Git.
2. Start the backend:

   ```powershell
   cd backend
   npm install
   npm run dev
   ```

3. In another terminal, start the frontend:

   ```powershell
   cd frontend
   npm install
   npm run dev
   ```

4. Open `http://localhost:5173`. The dashboard health card checks
   `http://localhost:5000/api/health`; it distinguishes an unreachable API
   from an API whose MongoDB connection is unavailable.

The API starts even when MongoDB is unavailable so its degraded health state
can be inspected during setup. The health endpoint responds `503` until the
database is connected. Do not treat that response as a successful readiness
check.

## Checks

```powershell
cd backend
npm test

cd ..\frontend
npm test
npm run build
```

## Future phase flow

1. Project foundation
2. Authentication
3. Workspaces
4. Collaboration
5. Meetings + WebRTC
6. Meeting-workspace integration
7. AI meeting intelligence
8. AI workspace automation
9. Product polish
10. Production readiness

## Documentation index

- [Architecture overview](./docs/architecture/overview.md)
- [System architecture](./docs/architecture/system-architecture.md)
- [Frontend architecture](./docs/frontend/architecture.md)
- [Backend architecture](./docs/backend/architecture.md)
- [Database schema](./docs/database/schema.md)
- [API map](./docs/api/api-map.md)
- [Socket.IO architecture](./docs/realtime/socket-architecture.md)
- [WebRTC architecture](./docs/webrtc/webrtc-architecture.md)
- [AI architecture](./docs/ai/ai-architecture.md)
- [Security architecture](./docs/security/security-architecture.md)
- [Project structure](./docs/development/project-structure.md)
- [Implementation roadmap](./docs/development/implementation-roadmap.md)
- [Testing strategy](./docs/development/testing-strategy.md)
- [Dependency guide](./docs/development/dependencies.md)

## Core principles

- Workspace-first product model
- Backend authorization is mandatory
- REST, Socket.IO, and WebRTC responsibilities remain separate
- Meeting artifacts persist beyond the live meeting
- AI is abstracted behind replaceable interfaces
- Object storage abstraction is required for future cloud deployment
- Security and validation are built in from the start
