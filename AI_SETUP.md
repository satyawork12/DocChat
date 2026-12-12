# AI Setup & Engineering Notes

## 1. AI Tooling & Rules Used
- **Primary AI Rules File**: [`CLAUDE.md`](./CLAUDE.md) defines the non-negotiable product invariants enforced across every module:
  1. Strict `user_id` tenant isolation on every SQL query, FTS5 query, and disk path.
  2. Active-version-only RAG (`is_active = 1` + purging old `chunks_fts` entries inside a transaction).
  3. Two-stage grounding & abstention (pre-LLM relevance gate + post-LLM verified citation requirement).
  4. Coordinate-based (`pdfjs-dist`) PDF table reconstruction into Markdown tables + header-repeating chunking.
  5. Auto-generated document briefs on ingestion.
  6. Atomic hard delete across DB, FTS5, and disk.
- **Core Workflow & Prompts**:
  - Designed shared TypeScript DTO contracts first (`packages/shared/src/index.ts`) so API routes and Next.js components never drifted on types.
  - Built and tested the layout-aware PDF parser + chunker + SQLite FTS5 RAG service behind an `LlmProvider` interface before wiring Express routes and the Next.js UI.
  - Wrote automated integration tests (`apps/api/src/tests/rag.test.ts`) using `pdf-lib` to generate real multi-page table PDFs and assert isolation, versioning, abstention, and hard delete via real HTTP requests.

---

## 2. One Place the AI Was Wrong — and How We Caught It

### What went wrong
During RAG lexical matching and test evaluation (`apps/api/src/services/rag.ts` and the deterministic test provider in `apps/api/src/tests/rag.test.ts`), the initial implementation checked whether query terms appeared in retrieved chunks using naive substring matching (`lowerContent.includes(token)`) and missed filtering common short stop words like `"and"`.

### How we caught it
When running `npm test`, the **out-of-scope abstention test** (`"What is the CEO home street address and favorite color?"`) **failed** (`Expected abstained: true, got false`):
1. The substring check matched `"and"` inside `"Standard"` in the SLA pricing PDF, and combined with weak overlap caused a false-positive non-abstention instead of cleanly abstaining!
2. A second test assertion after hard-deleting `vendor_policy.md` (`"What is the early termination penalty fee?"`) also revealed that another active document (`sla_pricing.pdf`) legitimately contained both `"penalty"` and `"fee"`, reminding us that deletion tests must query content unique to the deleted document while verifying 0 remaining DB/FTS/disk rows.

### The fix
- Updated `apps/api/src/services/rag.ts` to filter stop words and match exact lexical hits using **whole-word boundary regexes** (`/(^|[^a-z0-9])term([^a-z0-9]|$)/i`) instead of `.includes(term)`, preventing short tokens from falsely matching inside unrelated words.
- Verified with `npm test` (`2/2` passing) and end-to-end browser verification that out-of-scope questions trigger the amber **Abstained** guard reliably.

*(Additional real-world catches during verification: stripping accidental Unicode curly quotes `“...”` pasted into Windows `OPENAI_API_KEY` environment variables in `config.ts`, adding `optimizePackageImports: ['lucide-react']` in `next.config.ts` so `next build` completed cleanly instead of stalling, and preserving upstream HTTP error codes such as `429` in `routes/documents.ts` rather than masking them as `400`.)*
