# 2-Minute Demo Walkthrough Script

## Part 1: Product Demo (~90 seconds)
1. **Sign up & Privacy**: Create a brand-new account (`Sign up`), highlighting private workspace isolation.
2. **Upload Table-Heavy PDF (`v1`)**: Drag-and-drop `acme_sla_v1.pdf`, showing immediate indexing and page/table counts.
3. **Auto-Brief ("What's inside?")**: Open the Document Brief modal to show the auto-generated summary, doc type (`Contract / Agreement`), key topics, and clickable suggested questions.
4. **Upload New Version (`v2`)**: Click `Upload New Version` inside the modal and upload `acme_sla_v2.pdf`. Point out that `v2` is marked **Active in RAG** while `v1` is marked **Superseded (excluded from answers)**.
5. **Grounded QA + Table Citations**: Ask *"What is the Enterprise monthly fee, penalty cap, and termination notice?"* Show that the answer cites `v2` values (`$5,900/mo`, `$150,000`, `60 days`), renders the extracted table cleanly, and clicking `[1]` opens the **Verified Sources** drawer with exact document, version, page number, and source table.
6. **Abstention Guard**: Ask *"What is the CEO personal mobile phone number?"* Show the explicit amber **Not Found in Your Active Documents (Abstained)** state with zero hallucination.
7. **Hard Delete**: Delete the document and confirm `My Documents (0)` — all versions, vectors, FTS5 entries, and files on disk are purged.

## Part 2: The One Decision I'd Defend Hardest (~30 seconds)
**Reconstructing PDF tables into structure-preserving Markdown chunks + Hybrid (Vector + FTS5 BM25) Retrieval, paired with a mandatory two-stage Abstention Gate:**
- Most take-home RAG demos just pipe `pdf-parse` into fixed 500-token chunks and hope vector search works. That breaks every real-world contract and pricing sheet because flattening PDFs destroys column alignment, splits table rows mid-record, and dense embeddings miss exact SKUs/dollar amounts.
- Clustering PDF text items by `(x, y)` coordinates into Markdown tables, repeating table headers across chunk splits, fusing BM25 with vector similarity, and enforcing pre- and post-LLM abstention directly solves the #1 user failure mode: *"A wrong answer is worse than no answer, and my files are long PDFs full of tables."*
