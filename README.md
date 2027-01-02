# PersoAI

Personalized study assistant. Answers questions from the learner's own documents using RAG: hybrid retrieval (BM25 + BGE-M3) with re-ranking, cited sources, and refusal when evidence is missing.

| Part | Stack | Port |
| --- | --- | --- |
| `frontend/` | Next.js 14 | 3000 |
| `backend/` | NestJS 10 | 4000 |
| `ai-service/` | Python, FastAPI | 5000 |
| PostgreSQL 16 | `docker-compose.yml` | 5432 |

## Setup

```powershell
docker compose up -d
cd ai-service; python -m venv .venv; .\.venv\Scripts\python -m pip install -r requirements.txt; cd ..
cd backend; npm install; cd ..
cd frontend; npm install; cd ..
```

BGE-M3 (about 2.3 GB) downloads into `data/models/` on first run.

Programming practice (Python, Java, C++) runs student code in throwaway containers. Pull the images once (set `CODE_RUNNER=off` to disable):

```
docker pull python:3.13-alpine
docker pull eclipse-temurin:21-jdk-alpine
docker pull gcc:14
```

The backend and ai-service share a key in `data/ai-service.key`, created at the first start; ai-service refuses any other caller. AI limits per student are set in `backend/.env.example` (`AI_USER_DAILY_USD`, `AI_DAILY_USD`).

## Run

Development (all services in one terminal, stop with Ctrl+C):

```powershell
npm run dev
```

Production build on this computer (opens one window per service; add `-SkipBuild` to reuse the last build):

```powershell
powershell -ExecutionPolicy Bypass -File .\start-prod.ps1
```

Open http://localhost:3000.

## Invite-only beta

```powershell
npm run beta                      # build and publish (npm run beta:fast skips the build)
npm run invite -- a@example.com   # emails a personal sign-up link (--no-mail: print only)
npm run invite:list
npm run stop                      # stop the app and take it off the Internet
```

The computer stays awake while the tunnel window is open, and the database is copied once a day to `data/backup/` (14 days kept).
`npm run tunnel` reopens only the Cloudflare tunnel of a beta that is already running. The public address is `BETA_DOMAIN` in `backend/.env` (see `start-prod.ps1`).
