# OCR Scanner Project Status

## Overview
A web-based OCR application for extracting, managing, and searching recipes from PDF cookbooks. It uses OpenAI's GPT models for intelligent extraction and `pgvector` for semantic search.

## Tech Stack
- **Frontend**: React (Vite), Vanilla CSS (Glassmorphism design), Lucide Icons
- **Backend**: Bun, Hono (Server), OpenAI SDK, AWS S3 SDK
- **Database**: NeonDB (PostgreSQL with `pgvector` extension), Drizzle ORM
- **Storage**: Backblaze B2 (S3-compatible) for PDF uploads
- **Infrastructure**: Docker & Docker Compose

## Recent Updates (December 2025)
### 1. UX & Feature Enhancements
- **PDF Upload UI**: ✅ Added drag-and-drop PDF upload with beautiful glassmorphism UI. PDFs are automatically uploaded to Backblaze B2 and saved locally for scanning.
- **Recipe Editor UI**: Replaced raw JSON editing with a structured, user-friendly interface for dynamically managing ingredients and instructions.
- **Scanning Workflow**: Refactored scanning to use asynchronous jobs with polling, allowing for a real-time progress bar in the UI.
- **Smart Descriptions**: Updated the AI scanning prompt to automatically generate appetizing descriptions for extracted recipes.
- **Database Management**: Added a "Reset Database" (Nuke) button in the Dashboard for easy development iteration.

### 2. Infrastructure & Stability
- **Dockerization**: Fully dockerized the application (Frontend + Backend) with `docker-compose`. Removed local Postgres in favor of NeonDB.
- **B2 Storage**: Integrated Backblaze B2 for cloud PDF storage via S3-compatible API.
- **Configuration**: Refactored frontend to use a centralized `config.ts`, enabling dynamic API URL configuration via environment variables.
- **Embedding Stability**: Switched default embedding model to `text-embedding-ada-002` and implemented graceful fallbacks.

## Current State
- **Status**: Stable & Runnable.
- **Backend**: Running on Port `3002`.
- **Frontend**: Running on Port `5173`.
- **Scanning**: Robust, uses an in-memory job queue `scanJobs` map.
- **Persistence**: Data stored in NeonDB; Recipes mirrored as JSON files in `./recipes`.
- **Storage**: PDFs uploaded to Backblaze B2 and saved locally in `./scans`.

## Instructions for Next Session
### How to Run
**Option 1: Docker (Recommended)**
```bash
# Start all services
docker-compose up --build
```
- **App URL**: `http://localhost:5173`
- **PDF Upload**: Drag-and-drop PDFs directly in the browser!

**Option 2: Local Development**
1. Backend: `bun run server.ts` (Auto-reloads).
2. Frontend: `cd frontend && bun run dev`.

### Environment Variables (.env)
**Required:**
- `DATABASE_URL`: NeonDB connection string.
- `OPENAI_API_KEY`: OpenAI API key.

**Optional (OpenAI):**
- `OPENAI_BASE_URL`: For custom providers like ZhipuAI, DeepSeek, etc.
- `OPENAI_MODEL`: Chat model (e.g., `gpt-4o`, `glm-4`).
- `OPENAI_EMBEDDING_MODEL`: Embedding model (defaults to `text-embedding-ada-002`).

**Optional (S3-compatible storage):**
- `S3_ENDPOINT`: S3 endpoint URL (e.g., `https://s3.us-west-000.backblazeb2.com` for Backblaze).
- `S3_REGION`: Region (e.g., `us-east-1`, `us-west-000`).
- `S3_ACCESS_KEY_ID`: Access key ID.
- `S3_SECRET_ACCESS_KEY`: Secret access key.
- `S3_BUCKET`: Bucket name (e.g., `ocr-scanner-pdfs`).

### Next Steps / TODOs
1. ~~**File Upload UI**~~: ✅ Completed! Users can now drag-and-drop PDFs directly in the browser.
2. **Scanning Optimization**: The current PDF parser reads the entire file into memory. For very large cookbooks, implementing a streaming or page-by-page read would improve performance.
3. **Semantic Search Tuning**: If the user's provider lacks embeddings, explore integrating a local embedding model (e.g., via `transformers.js` or a separate microservice).
4. **Testing**: Add integration tests for the full scan-to-save pipeline.

