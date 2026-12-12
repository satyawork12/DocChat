# CLAUDE.md — ViralLens DocChat Engineering Rules

## Project Overview
Multi-tenant "Chat With Your Documents" RAG web application built with TypeScript throughout:
- **Frontend**: Next.js (App Router) + Tailwind CSS (`apps/web`)
- **Backend**: Express + TypeScript (`apps/api`)
- **Shared Contracts**: TypeScript types & Zod schemas (`packages/shared`)
- **Storage**: Embedded SQLite (`node:sqlite` + FTS5) with BLOB float32 vector storage and per-user disk upload directories.

## Non-Negotiable Product Invariants
1. **Strict Tenant Isolation**: Every query against `documents`, `document_versions`, `chunks`, `chunks_fts`, `chat_threads`, and `chat_messages` MUST filter by `user_id = req.userId`. Never leak another user's chunks, citations, or metadata.
2. **Active-Version-Only Retrieval**: Uploading a newer version of a document MUST supersede prior versions (`is_active = 0`) and remove prior version entries from `chunks_fts` inside a single SQLite transaction. Retrieval MUST query only `is_active = 1`.
3. **Abstain Rather Than Hallucinate**: If retrieved evidence falls below the minimum relevance threshold OR the LLM determines the retrieved context lacks the answer, return an explicit abstention (`abstained: true`) with zero invented facts. Every factual claim must cite `[1]`, `[2]` mapped to exact verified source chunks (document title, version, page range, section, excerpt).
4. **Table-Aware PDF Parsing**: Never flatten PDFs into raw stream text. Use coordinate-based (`pdfjs-dist`) line & column clustering to reconstruct Markdown tables (`| col | col |`) and keep table rows intact during chunking (repeating table headers across split chunks).
5. **Document Onboarding Briefs**: On ingestion, generate a concise brief (doc type, summary, key topics, starter questions) so users understand documents authored by others.
6. **True Hard Delete**: Deleting a document MUST atomically remove all versions, chunks, embeddings, FTS5 rows, and raw uploaded files from disk.

## Commands
- `npm run dev` — Start API (`:4000`) and Web (`:3000`) together
- `npm test` — Run backend integration & RAG invariant tests
- `npm run typecheck` — Type-check all workspaces
- `npm run build` — Build shared, API, and Next.js production bundles

## Security Hygiene
- Never commit `.env` or API keys.
- Sanitize accidental wrapping quotes on env keys in `config.ts`.
- Validate all inputs with Zod and enforce per-user ownership checks before any read/write/delete.
