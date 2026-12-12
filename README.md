# ViralLens DocChat

A full-stack, multi-tenant **Chat With Your Documents** application built from scratch in TypeScript using **Next.js + Tailwind CSS** (`apps/web`), **Express** (`apps/api`), and a custom **table-aware hybrid RAG pipeline** backed by embedded **SQLite + FTS5**.

---

## 1. Quick Start (One Command)

### Prerequisites
- **Node.js 22+** (uses Node 22's built-in `node:sqlite` + FTS5—no C++ compiler, Docker, or external database required)
- **npm 10+**

### Run in 3 steps
```bash
git clone <repo-url> virallens-doc-chat
cd virallens-doc-chat
npm install
```

Configure environment (optional if running in offline `local` mode):
```bash
cp .env.example .env
# Add your OPENAI_API_KEY in .env (or set LLM_PROVIDER=local to run offline with zero API key)
```

Start both the Express API (`http://localhost:4000`) and Next.js frontend (`http://localhost:3000`) with **one command**:
```bash
npm run dev
```

Or build and start the production servers:
```bash
npm run build
npm start
```

Run all TypeScript checks and automated integration tests:
```bash
npm run typecheck
npm test
```

---

## 2. How It Works (Architecture)

```
┌───────────────────────────┐         HTTP + httpOnly JWT Cookie         ┌────────────────────────────────────┐
│  Next.js 15 + Tailwind    │ ◄────────────────────────────────────────► │  Express API (TypeScript)          │
│  apps/web (:3000)         │                                            │  apps/api (:4000)                  │
│                           │                                            │                                    │
│  • Auth (Sign up/Sign in) │                                            │  • Scrypt + HS256 JWT Auth         │
│  • Upload & Version UI    │                                            │  • Layout-Aware PDF Table Parser   │
│  • Auto-Brief Inspector   │                                            │  • Structure-Preserving Chunker    │
│  • Scoped Chat + [1] Cite │                                            │  • Hybrid Vector + FTS5 Retrieval  │
│  • Verified Sources Drawer│                                            │  • Strict Grounding & Abstention   │
└───────────────────────────┘                                            └─────────────────┬──────────────────┘
                                                                                           │
                                                                                           ▼
                                                                         ┌────────────────────────────────────┐
                                                                         │  SQLite (node:sqlite) + Disk Store │
                                                                         │  • users, documents, versions      │
                                                                         │  • chunks (Float32Array BLOBs)     │
                                                                         │  • chunks_fts (FTS5 BM25)          │
                                                                         │  • data/uploads/<userId>/...       │
                                                                         └────────────────────────────────────┘
```

### How Each User Requirement Is Solved

1. **Trustworthy Grounded Answers & Abstention**
   - Answers are generated under a strict JSON grounding contract requiring inline citations (`[1]`, `[2]`) tied to retrieved chunk IDs.
   - A two-stage abstention gate prevents guessing:
     - **Pre-LLM gate**: If a user has no active chunks, or both vector similarity (`< 0.21`) and whole-word lexical/FTS5 match fail, the backend abstains immediately (`abstained: true`) without risking hallucination.
     - **Post-LLM gate**: If the model marks `abstained: true` or emits an answer with zero verifiable citations in `1..K`, the response is rejected and replaced with an explicit abstention card.
   - Clicking any `[1]` badge opens the **Verified Sources** inspector showing the document title, active version (`v2 active`), page range, section heading, chunk type (`Table` vs `Passage`), and extracted source excerpt.

2. **Strict Multi-Tenant Privacy**
   - Passwords are salted and hashed with `crypto.scryptSync` and compared with `crypto.timingSafeEqual`.
   - Sessions use `httpOnly`, `SameSite=Lax` signed JWT cookies (plus `Bearer` header support for API clients).
   - Every SQL query, vector scan, FTS5 search, chat message, and file deletion enforces `user_id = req.user.id`. Cross-user document/thread access returns `404`.

3. **Document Versioning (`v1` -> `v2`)**
   - Uploading a file with the same normalized filename or using **"Upload New Version"** atomically creates `version_number + 1`, marks all prior versions `is_active = 0`, purges prior versions' `chunks_fts` entries, and indexes only the new version.
   - Both vector retrieval and FTS5 keyword retrieval filter strictly on `dv.is_active = 1`, guaranteeing superseded versions never leak into chat answers while preserving version history in the Document Inspector modal.

4. **Table-Heavy PDF & Document Parsing**
   - `apps/api/src/services/parser.ts` uses `pdfjs-dist` directly (not flat text extraction) to read `(x, y, width, height, str)` coordinates per page.
   - Items are clustered by Y-coordinate into visual lines, split into cells by horizontal whitespace gaps, clustered across X-column anchors, and reconstructed into **GitHub-flavored Markdown tables** (`| Col1 | Col2 |`).
   - Also parses `.docx` tables/headings (`mammoth`), `.csv`, `.md`, and `.txt`.
   - `chunker.ts` never splits a table mid-row; oversized tables split at row boundaries and **repeat the Markdown table header row** on every chunk.

5. **"What's In This Document?" Auto-Briefs**
   - On upload, the ingestion pipeline extracts document type, a concise summary, key topics, and 3–4 clickable starter questions so users can orient themselves immediately in unfamiliar documents.

6. **True Hard Delete**
   - `DELETE /api/documents/:id` runs inside an atomic SQLite transaction (`DELETE FROM chunks_fts` + `DELETE FROM documents`, cascading `document_versions` and `chunks`) and unlinks all stored version files from `data/uploads/<userId>/`.

---

## 3. Key Decisions & Trade-offs

| Decision | Choice Made | Alternative Considered | Why / Trade-off |
| --- | --- | --- | --- |
| **Database & Search** | Node 22 built-in `node:sqlite` + FTS5 + Float32 BLOB vector scan | Postgres + `pgvector` + Docker | Zero-config single-command startup (`npm run dev`) with zero external DB setup for reviewers; sub-millisecond per-user vector scan up to ~20k chunks. Trade-off: single-node storage; would move to `pgvector`/Qdrant for multi-instance horizontal scaling. |
| **PDF Table Parsing** | Custom TypeScript coordinate clustering on `pdfjs-dist` | Python `pdfplumber` / LlamaParse API / flat `pdf-parse` | Keeps the entire stack 100% TypeScript with zero Python runtime or third-party parser dependency while accurately reconstructing multi-column PDF tables and exact page numbers. Trade-off: relies on embedded PDF text (no OCR for scanned images). |
| **Hybrid Retrieval** | Dense embeddings + SQLite FTS5 BM25 fused via Reciprocal Rank Fusion (RRF) | Pure dense cosine similarity | Tables, SKUs, dollar figures, and clause numbers fail pure dense search; RRF fuses exact lexical hits with semantic similarity. |
| **LLM Provider Modes** | `OpenAiLlmProvider` (`text-embedding-3-small` + `gpt-4o-mini`) + optional `LocalExtractiveLlmProvider` (`LLM_PROVIDER=local`) | Hard-coded OpenAI only | Enables full-fidelity generative RAG when an OpenAI key with credits is available, while still letting reviewers test table extraction, versioning, citations, and abstention offline without API billing. |
| **Auth Storage** | `httpOnly` JWT cookie + `scrypt` password hashing | OAuth / NextAuth / Clerk | Self-contained multi-tenant auth with zero third-party SaaS keys required. |

---

## 4. What We Chose Not to Build (and Why)

- **OCR for scanned image-only PDFs**: Requires Tesseract or vision-LLM per-page rendering, adding latency, cost, and binary dependencies. Instead, image-only PDFs return a clear `422` message.
- **Token-by-token streaming SSE**: Because we enforce a post-generation structured JSON verification & citation-remapping gate before showing an answer, returning verified JSON prevents streaming unverified claims that might need to be retracted mid-stream.
- **Document sharing / team ACLs / RBAC**: Early user feedback emphasized strict privacy ("Nobody else should ever see them"). Shipping single-owner strict tenant isolation eliminates accidental cross-tenant sharing bugs in v1.
- **Background job queue (BullMQ / Redis)**: Synchronous ingestion gives immediate upload confirmation and brief generation in v1 without requiring Redis; for 200+ page PDFs in v2, moving ingestion to an async worker with status polling is straightforward.

---

## 5. Biggest Product Risks

1. **Silent PDF Extraction Loss on Scanned or Borderless Complex Layouts**: PDFs with multi-page spanning tables, rotated pages, or multi-column magazine layouts can still scramble reading order or miss OCR-only scans. Mitigation: surface page/table counts immediately on upload and show exact extracted excerpts in the Verified Sources drawer so users spot parsing issues before trusting an answer.
2. **False Abstention vs. False Confidence Threshold Tuning**: Setting similarity/lexical thresholds too high frustrates users with abstentions on paraphrased questions; setting them too low risks hallucinated answers on high-stakes contracts. Mitigation: combine hybrid RRF with explicit LLM abstention + mandatory inline citation checks.
3. **LLM Citation Misattribution**: An LLM can occasionally attach `[1]` to a sentence slightly paraphrased beyond what chunk `[1]` actually says. Mitigation: always display the verbatim source excerpt next to `[1]` in the right-hand inspector so users verify primary evidence directly.
4. **Cross-Chunk Context Splits**: Even with table-header repetition and overlap, answers requiring aggregation across 15+ scattered rows (e.g., "sum all invoices across 40 pages") exceed top-K chunk retrieval limits.
5. **Single-Node SQLite Scaling**: Works cleanly up to tens of thousands of chunks per user, but multi-instance deployment or 1M+ chunks would require migrating the `chunks` table to Postgres + `pgvector` and object storage (S3).
